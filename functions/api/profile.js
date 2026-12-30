// /api/profile
// GET  —— 取自己的云端成绩快照（需登录）
// POST —— 上传本地快照，服务端逐字段「就高合并」（游客进度登录后不丢、只涨不跌）
// v39 新增云同步：金币（earned/spent 双计数器，余额=earned-spent）与抽卡图鉴（owned 逐人取高星）
// v40 新增分模式积分（pts_easy/normal/hard/elite）+ score_log 流水（日/周榜聚合用，7 天清理）
// v45 新增成就解锁记录云同步（achievements map 并集合并，云端优先）
import { json, fail, getUserFromRequest } from './_lib.js';

const LIMITS = {
  pts: 100000000, bestStreak: 100000, totalPlayed: 1000000, totalWins: 1000000,
  taBest: 100000, dailyDays: 36500,
  ptsRt: 100000, rtPlayed: 1000000, rtWins: 1000000, rtLosses: 1000000,
  coinsEarned: 1000000000, coinsSpent: 1000000000, gachaTotal: 100000000, gachaDup: 100000000,
  dailyData: 36600, achData: 400
};
function clampInt(v, max) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < 0) return 0;
  return n > max ? max : n;
}

// 图鉴 {球员名: 星数1-5}：只接受普通对象，条目 ≤ 600，键长 1-32，值为 1-5 的整数
function sanitizeOwned(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out = {};
  let n = 0;
  for (const k of Object.keys(v)) {
    if (n >= 600) break;
    const name = String(k);
    if (!name || name.length > 32) continue;
    if (typeof v[k] !== 'number' || !Number.isFinite(v[k])) continue; // 拒绝布尔/数组/字符串（Number(true)===1 的坑）
    const stars = Math.floor(v[k]);
    if (stars <= 0) continue;
    out[name] = Math.min(5, stars);
    n++;
  }
  return out;
}
function parseOwned(s) {
  try { return sanitizeOwned(JSON.parse(s || '{}')); } catch (e) { return {}; }
}
// 两端图鉴合并：同一球员取较高星数
function mergeOwned(a, b) {
  const out = {};
  for (const k of Object.keys(a)) out[k] = a[k];
  for (const k of Object.keys(b)) out[k] = Math.max(out[k] || 0, b[k]);
  return out;
}

// 比较结果的合法维度白名单（对应前端 cmp() 的 9 个键），值只接受 ≤2 字符的方向标记，防止任意 JSON 入库撑爆行
const DAILY_RESULT_KEYS = ['association','birthYear','discipline','individualTitles','teamTitles','totalTitles','highestRank','status','hand'];
function sanitizeResult(r) {
  const out = {};
  for (const k of DAILY_RESULT_KEYS) {
    const v = r[k];
    if (typeof v === 'string' && v.length <= 2) out[k] = v;
  }
  return out;
}

// v41 每日题战绩 map：{date(YYYY-MM-DD): {won:boolean, n:0-8, rows:[{name,r}], bonus?:连签奖励羽球币}}
// 只接受普通对象，条目 ≤ 36600，键为日期格式，值结构合法
function sanitizeDailyMap(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out = {};
  let n = 0;
  for (const k of Object.keys(v)) {
    if (n >= LIMITS.dailyData) break;
    const date = String(k);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue; // 严格 YYYY-MM-DD
    const rec = v[k];
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) continue;
    const won = !!rec.won;
    const tries = Math.max(0, Math.min(8, Math.floor(Number(rec.n)) || 0));
    let rows = rec.rows;
    if (!Array.isArray(rows)) rows = [];
    rows = rows.slice(0, 8).map(r => {
      if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
      const name = String(r.name || '').slice(0, 32);
      if (!name) return null;
      const result = r.r && typeof r.r === 'object' && !Array.isArray(r.r) ? sanitizeResult(r.r) : {};
      return { name, r: result };
    }).filter(x => x);
    const entry = { won, n: tries, rows };
    // v54 连签里程碑奖励（3/7/30 天 → 200/600/2000）：记录用于历史回放展示，封顶 3000 防伪造
    const bonus = Math.max(0, Math.min(3000, Math.floor(Number(rec.bonus)) || 0));
    if (bonus) entry.bonus = bonus;
    out[date] = entry;
    n++;
  }
  return out;
}
function parseDailyMap(s) {
  try { return sanitizeDailyMap(JSON.parse(s || '{}')); } catch (e) { return {}; }
}
// 两端每日战绩合并：并集（同日天然唯一不会冲突；保留 a 优先，避免本地伪造覆盖云端已玩记录）
function mergeDailyMap(a, b) {
  const out = {};
  for (const k of Object.keys(a)) out[k] = a[k];
  for (const k of Object.keys(b)) if (!out[k]) out[k] = b[k];
  return out;
}

// v45 成就解锁记录 map：{成就id: 解锁时间戳(ms)}
// 只接受普通对象，条目 ≤ 400，键为 1-64 位字母数字下划线，值为正整数时间戳
function sanitizeAchMap(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out = {};
  let n = 0;
  for (const k of Object.keys(v)) {
    if (n >= LIMITS.achData) break;
    const id = String(k);
    if (!id || id.length > 64 || !/^[A-Za-z0-9_]+$/.test(id)) continue;
    const ts = Number(v[k]);
    if (!Number.isFinite(ts) || ts <= 0) continue;
    out[id] = Math.floor(ts);
    n++;
  }
  return out;
}
function parseAchMap(s) {
  try { return sanitizeAchMap(JSON.parse(s || '{}')); } catch (e) { return {}; }
}
// 两端成就合并：并集（同一成就两端都解锁时保留云端优先 a[k]，避免本地伪造更早时间戳覆盖云端）
function mergeAchMap(a, b) {
  const out = {};
  for (const k of Object.keys(a)) out[k] = a[k];
  for (const k of Object.keys(b)) if (!out[k]) out[k] = b[k];
  return out;
}

function toCamel(r) {
  const coinsEarned = r.coins_earned | 0, coinsSpent = r.coins_spent | 0;
  return {
    pts: r.pts, ptsEasy: r.pts_easy|0, ptsNormal: r.pts_normal|0, ptsHard: r.pts_hard|0, ptsElite: r.pts_elite|0,
    bestStreak: r.best_streak,
    totalPlayed: r.total_played, totalWins: r.total_wins,
    taBest: r.ta_best, dailyDays: r.daily_days,
    ptsRt: r.pts_rt == null ? 1000 : r.pts_rt|0, rtPlayed: r.rt_played|0, rtWins: r.rt_wins|0, rtLosses: r.rt_losses|0,
    coins: coinsEarned - coinsSpent,       // 当前余额（派生值，不入库）
    coinsEarned, coinsSpent,
    gachaOwned: parseOwned(r.gacha_owned),
    gachaTotal: r.gacha_total | 0, gachaDup: r.gacha_dup | 0,
    dailyData: parseDailyMap(r.daily_data),
    achievements: parseAchMap(r.achievements)
  };
}
const SELECT = 'SELECT pts, pts_easy, pts_normal, pts_hard, pts_elite, best_streak, total_played, total_wins, ta_best, daily_days, pts_rt, rt_played, rt_wins, rt_losses, coins_earned, coins_spent, gacha_owned, gacha_total, gacha_dup, daily_data, achievements FROM profiles WHERE user_id = ?';
const ZERO = { pts: 0, ptsEasy: 0, ptsNormal: 0, ptsHard: 0, ptsElite: 0, bestStreak: 0, totalPlayed: 0, totalWins: 0, taBest: 0, dailyDays: 0, ptsRt: 1000, rtPlayed: 0, rtWins: 0, rtLosses: 0, coins: 0, coinsEarned: 0, coinsSpent: 0, gachaOwned: {}, gachaTotal: 0, gachaDup: 0, dailyData: {}, achievements: {} };

export async function onRequestGet({ request, env }) {
  const user = await getUserFromRequest(env, request);
  if (!user) return fail('未登录', 401);
  const row = await env.DB.prepare(SELECT).bind(user.id).first();
  return json({ ok: true, profile: row ? toCamel(row) : ZERO });
}

const MODE_COLS = [
  ['easy', 'pts_easy'],
  ['normal', 'pts_normal'],
  ['hard', 'pts_hard'],
  ['elite', 'pts_elite']
];

export async function onRequestPost({ request, env, waitUntil }) {
  const user = await getUserFromRequest(env, request);
  if (!user) return fail('未登录', 401);
  let body;
  try { body = await request.json(); } catch (e) { return fail('请求格式错误'); }

  // 图鉴需先与云端旧值在 JS 里逐人合并（SQL 无法做 JSON 深度合并）
  const existing = await env.DB.prepare(SELECT).bind(user.id).first();
  const mergedOwned = existing ? mergeOwned(parseOwned(existing.gacha_owned), sanitizeOwned(body.gachaOwned)) : sanitizeOwned(body.gachaOwned);
  // v41：每日战绩 map 也需在 JS 里并集合并（同日天然唯一，保留云端优先避免本地伪造覆盖）
  const mergedDaily = existing ? mergeDailyMap(parseDailyMap(existing.daily_data), sanitizeDailyMap(body.dailyData)) : sanitizeDailyMap(body.dailyData);
  // v45：成就 map 并集合并（云端优先 a[k] 不被本地覆盖，避免本地伪造更早时间戳）
  const mergedAch = existing ? mergeAchMap(parseAchMap(existing.achievements), sanitizeAchMap(body.achievements)) : sanitizeAchMap(body.achievements);

  const p = {
    pts: clampInt(body.pts, LIMITS.pts),
    ptsEasy: clampInt(body.ptsEasy, LIMITS.pts),
    ptsNormal: clampInt(body.ptsNormal, LIMITS.pts),
    ptsHard: clampInt(body.ptsHard, LIMITS.pts),
    ptsElite: clampInt(body.ptsElite, LIMITS.pts),
    bestStreak: clampInt(body.bestStreak, LIMITS.bestStreak),
    totalPlayed: clampInt(body.totalPlayed, LIMITS.totalPlayed),
    totalWins: clampInt(body.totalWins, LIMITS.totalWins),
    taBest: clampInt(body.taBest, LIMITS.taBest),
    dailyDays: clampInt(body.dailyDays, LIMITS.dailyDays),
    // ptsRt/rtPlayed/rtWins/rtLosses 为实时对战服务端权威字段，只经 /api/rt 结算更新，不接受客户端上传
    coinsEarned: clampInt(body.coinsEarned, LIMITS.coinsEarned),
    coinsSpent: clampInt(body.coinsSpent, LIMITS.coinsSpent),
    gachaOwned: JSON.stringify(mergedOwned),
    gachaTotal: clampInt(body.gachaTotal, LIMITS.gachaTotal),
    gachaDup: clampInt(body.gachaDup, LIMITS.gachaDup),
    dailyData: JSON.stringify(mergedDaily),
    achievements: JSON.stringify(mergedAch)
  };

  // 计算各模式积分增量（就高合并后的实际增长），写入 score_log 流水（日/周榜聚合用）
  // 语义：只记录本次上传"贡献到云端"的增量；被就高掉的（其他设备已更高）不记，避免虚增
  const deltas = [];
  for (const [mode, col] of MODE_COLS) {
    const before = existing ? (existing[col] | 0) : 0;
    const after = Math.max(before, p['pts' + mode.charAt(0).toUpperCase() + mode.slice(1)]);
    if (after > before) deltas.push({ mode, pts: after - before });
  }

  // UPSERT + 逐字段就高（裸列名代表云端旧值，excluded 代表本次上传值；gacha_owned 已在上方预合并）
  await env.DB.prepare(
    `INSERT INTO profiles (user_id, pts, pts_easy, pts_normal, pts_hard, pts_elite, best_streak, total_played, total_wins, ta_best, daily_days, coins_earned, coins_spent, gacha_owned, gacha_total, gacha_dup, daily_data, achievements, updated_at)
     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET
       pts = MAX(pts, excluded.pts),
       pts_easy = MAX(pts_easy, excluded.pts_easy),
       pts_normal = MAX(pts_normal, excluded.pts_normal),
       pts_hard = MAX(pts_hard, excluded.pts_hard),
       pts_elite = MAX(pts_elite, excluded.pts_elite),
       best_streak = MAX(best_streak, excluded.best_streak),
       total_played = MAX(total_played, excluded.total_played),
       total_wins = MAX(total_wins, excluded.total_wins),
       ta_best = MAX(ta_best, excluded.ta_best),
       daily_days = MAX(daily_days, excluded.daily_days),
       coins_earned = MAX(coins_earned, excluded.coins_earned),
       coins_spent = MAX(coins_spent, excluded.coins_spent),
       gacha_owned = excluded.gacha_owned,
       gacha_total = MAX(gacha_total, excluded.gacha_total),
       gacha_dup = MAX(gacha_dup, excluded.gacha_dup),
       daily_data = excluded.daily_data,
       achievements = excluded.achievements,
       updated_at = datetime('now')`
  ).bind(user.id, p.pts, p.ptsEasy, p.ptsNormal, p.ptsHard, p.ptsElite, p.bestStreak, p.totalPlayed, p.totalWins, p.taBest, p.dailyDays,
         p.coinsEarned, p.coinsSpent, p.gachaOwned, p.gachaTotal, p.gachaDup, p.dailyData, p.achievements).run();

  // 写入流水（各模式增量分别一条记录）+ 异步清理 7 天前旧数据（不阻塞响应）
  if (deltas.length > 0) {
    for (const d of deltas) {
      await env.DB.prepare('INSERT INTO score_log (user_id, pts, mode) VALUES (?, ?, ?)').bind(user.id, d.pts, d.mode).run();
    }
  }
  if (waitUntil) waitUntil(env.DB.prepare("DELETE FROM score_log WHERE created_at < datetime('now','-7 days')").run());

  const row = await env.DB.prepare(SELECT).bind(user.id).first();
  return json({ ok: true, profile: toCamel(row) });
}

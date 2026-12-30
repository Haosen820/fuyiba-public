// /api/bracket —— 签表竞猜（赛事签表 + 四强/冠军预测 + 命中排行）
// POST body.action:
//   submit {event, size, slots:[sid...], semis:[sid×4], champion, dataVer}
//                                          → {ok, event, board, myEntry, stats}
//   mine                                   → {ok, entries:[...]}（我参与过的所有赛事，战绩页）
// GET  ?event=<id>                         → {ok, event, board, myEntry, stats}
// GET  ?event=<id>&user=<userId>           → {ok, entry}（查看指定用户签表，分享用）
// event 元数据（含 result/hit）一律以 br_events 为权威；submit 截止前可反复修改。
import { json, fail, getUserFromRequest } from './_lib.js';

function clampInt(v, min, max) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}
// JSON sid 数组 → JS 数组（坏数据退化为 []）
function parseJsonArr(s) {
  if (!s) return [];
  try { const a = JSON.parse(s); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}
// JSON 二维胜者表 → JS 数组（行数 ≤5、每行 ≤16、值仅允许 null 或整数，否则整段丢弃）
function parseWin(s) {
  if (!s) return null;
  let a;
  try { a = JSON.parse(s); } catch (e) { return null; }
  if (!Array.isArray(a) || a.length > 5) return null;
  const out = [];
  for (const row of a) {
    if (!Array.isArray(row) || row.length > 16) return null;
    out.push(row.map(v => (v == null ? null : Math.floor(Number(v)))).map(v => (Number.isFinite(v) ? v : null)));
  }
  return out;
}
// deadline 为北京时间 ISO 串：无时区则按 +08:00 解析，纯日期补到当天结束
function deadlinePassed(deadline) {
  if (!deadline) return false;
  let s = String(deadline).trim();
  if (!s) return false;
  if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) {
    s = s.replace(' ', 'T');
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += 'T23:59:59';
    s += '+08:00';
  }
  const d = new Date(s);
  if (isNaN(d.getTime())) return false;
  return Date.now() > d.getTime();
}

async function getEvent(env, id) {
  const ev = await env.DB.prepare(
    `SELECT id, name, disc, size, deadline, result_semis, result_champion, updated_at
     FROM br_events WHERE id = ?`
  ).bind(id).first();
  return ev || null;
}
// event → 输出对象（result 仅在开奖后非 null）
function eventOut(ev) {
  let result = null;
  if (ev.result_semis != null && ev.result_champion != null) {
    result = { semis: parseJsonArr(ev.result_semis), champion: ev.result_champion };
  }
  return { id: ev.id, name: ev.name, disc: ev.disc, size: ev.size,
           deadline: ev.deadline, result };
}
// board 行 → 输出（不含 slots；hit 未开奖时为 null）
function entryBoardOut(r) {
  return {
    userId: r.user_id,
    username: r.username,
    champion: r.champion,
    semis: parseJsonArr(r.semis),
    hitChampion: r.hit_champion,
    hitSemis: r.hit_semis,
    createdAt: r.created_at
  };
}
// 指定用户签表 → 输出（含 slots/win/size，分享用）
function entryDetailOut(r) {
  return {
    userId: r.user_id,
    username: r.username,
    slots: parseJsonArr(r.slots),
    win: parseWin(r.win),
    semis: parseJsonArr(r.semis),
    champion: r.champion,
    size: r.size,
    hitChampion: r.hit_champion,
    hitSemis: r.hit_semis,
    createdAt: r.created_at
  };
}
// 赛事总览：event 元数据 + board + myEntry + stats（myEntry 仅登录时查）
async function buildEventView(env, ev, user) {
  const eventId = ev.id;
  const boardRows = await env.DB.prepare(
    `SELECT e.user_id, u.username, e.champion, e.semis, e.slots, e.hit_champion, e.hit_semis, e.created_at, e.updated_at
     FROM br_entries e JOIN users u ON u.id = e.user_id
     WHERE e.event_id = ?
     ORDER BY e.hit_champion DESC, e.hit_semis DESC, e.updated_at ASC`
  ).bind(eventId).all().then(r => r.results || []);

  let myEntry = null;
  if (user) {
    const my = await env.DB.prepare(
      `SELECT size, slots, win, semis, champion, hit_champion, hit_semis
       FROM br_entries WHERE event_id = ? AND user_id = ?`
    ).bind(eventId, user.id).first();
    if (my) {
      myEntry = {
        slots: parseJsonArr(my.slots),
        win: parseWin(my.win),
        semis: parseJsonArr(my.semis),
        champion: my.champion,
        size: my.size,
        hitChampion: my.hit_champion,
        hitSemis: my.hit_semis
      };
    }
  }

  const statsRow = await env.DB.prepare(
    'SELECT COUNT(*) AS c FROM br_entries WHERE event_id = ?'
  ).bind(eventId).first();

  return {
    event: eventOut(ev),
    board: boardRows.map(entryBoardOut),
    myEntry,
    stats: { count: statsRow.c | 0 }
  };
}

export async function onRequestGet({ request, env }) {
  const params = new URL(request.url).searchParams;
  const eventId = String(params.get('event') || '').trim();
  if (!eventId) return fail('缺少赛事参数');

  // 查看指定用户签表（分享用，无需登录）
  const userParam = params.get('user');
  if (userParam) {
    const userId = parseInt(userParam, 10);
    if (!Number.isFinite(userId) || userId <= 0) return fail('用户参数非法');
    const row = await env.DB.prepare(
      `SELECT e.user_id, u.username, e.size, e.slots, e.win, e.semis, e.champion, e.hit_champion, e.hit_semis, e.created_at
       FROM br_entries e JOIN users u ON u.id = e.user_id
       WHERE e.event_id = ? AND e.user_id = ?`
    ).bind(eventId, userId).first();
    if (!row) return fail('该用户未提交签表', 404);
    return json({ ok: true, entry: entryDetailOut(row) });
  }

  // 赛事总览（board + myEntry）
  const ev = await getEvent(env, eventId);
  if (!ev) return fail('赛事不存在', 404);
  const user = await getUserFromRequest(env, request);
  const view = await buildEventView(env, ev, user);
  return json({ ok: true, ...view });
}

export async function onRequestPost({ request, env }) {
  const user = await getUserFromRequest(env, request);
  if (!user) return fail('未登录', 401);
  let body;
  try { body = await request.json(); } catch (e) { return fail('请求格式错误'); }
  const action = String(body.action || '');

  // —— 提交 / 修改签表 ——
  if (action === 'submit') {
    const eventId = String(body.event || '').trim();
    if (!eventId) return fail('缺少赛事参数');
    const ev = await getEvent(env, eventId);
    if (!ev) return fail('赛事不存在', 404);
    if (deadlinePassed(ev.deadline)) return fail('已过提交截止时间', 403);

    const size = ev.size;                                  // 规模以 br_events 为权威
    if (Number(body.size) !== size) return fail('签表规模不匹配');
    if (!Array.isArray(body.slots) || body.slots.length !== size) return fail('签表长度需为 ' + size);
    const slots = body.slots.map(s => Math.floor(Number(s)));
    if (!slots.every(n => Number.isFinite(n))) return fail('签表 sid 非法');
    if (new Set(slots).size !== size) return fail('签表内不能有重复球员');

    const winJson = Array.isArray(body.win) ? JSON.stringify(body.win.map(row =>
      Array.isArray(row) ? row.map(v => (v == null ? null : Math.floor(Number(v)))) : []
    )) : null;

    if (!Array.isArray(body.semis) || body.semis.length !== 4) return fail('四强预测需为 4 个 sid');
    const semis = body.semis.map(s => Math.floor(Number(s)));
    if (!semis.every(n => Number.isFinite(n))) return fail('四强 sid 非法');
    if (new Set(semis).size !== 4) return fail('四强预测不能重复');
    if (!semis.every(s => slots.includes(s))) return fail('四强必须在签表内');

    const champion = Math.floor(Number(body.champion));
    if (!Number.isFinite(champion)) return fail('冠军 sid 非法');
    if (!semis.includes(champion)) return fail('冠军必须在四强内');

    const dataVer = clampInt(body.dataVer, 1, 9999);

    await env.DB.prepare(
      `INSERT INTO br_entries (event_id, user_id, size, slots, win, semis, champion, data_ver)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT(event_id, user_id) DO UPDATE SET
         slots = excluded.slots, win = excluded.win, semis = excluded.semis, champion = excluded.champion,
         data_ver = excluded.data_ver, updated_at = datetime('now')`
    ).bind(eventId, user.id, size, JSON.stringify(slots), winJson, JSON.stringify(semis), champion, dataVer).run();

    const view = await buildEventView(env, ev, user);
    return json({ ok: true, ...view });
  }

  // —— 我参与过的所有赛事（战绩页）——
  if (action === 'mine') {
    const rows = await env.DB.prepare(
      `SELECT e.event_id, e.size, e.slots, e.semis, e.champion, e.hit_champion, e.hit_semis, e.created_at, e.updated_at,
              ev.name, ev.disc, ev.deadline, ev.result_semis, ev.result_champion
       FROM br_entries e JOIN br_events ev ON ev.id = e.event_id
       WHERE e.user_id = ?
       ORDER BY e.updated_at DESC`
    ).bind(user.id).all().then(r => r.results || []);

    const entries = rows.map(r => ({
      event: eventOut({
        id: r.event_id, name: r.name, disc: r.disc, size: r.size,
        deadline: r.deadline, result_semis: r.result_semis, result_champion: r.result_champion
      }),
      slots: parseJsonArr(r.slots),
      semis: parseJsonArr(r.semis),
      champion: r.champion,
      hitChampion: r.hit_champion,
      hitSemis: r.hit_semis,
      createdAt: r.created_at
    }));
    return json({ ok: true, entries });
  }

  return fail('未知操作');
}

// GET /api/profile/space        当前登录用户的个人空间（Steam 风格展示页）
// GET /api/profile/space?u=xxx  查看任一用户的公开个人空间（只读）
// 聚合：主站云端资料（profiles，缺失表时自动降级为 0）、赛事中心羽坛预言战绩、纪念币、羽坛预言/纪念币成就。
import { json, fail, getUserFromRequest } from '../_lib.js';
import { getMyCoins } from '../_tc/settlement.js';

const TIER_CN = { bronze: '铜牌', silver: '银牌', gold: '金牌', diamond: '钻石' };
const TIER_TABLE = ['bronze', 'silver', 'gold', 'diamond'];

function parseJson(s, d) {
  try { const v = JSON.parse(s); return v == null ? d : v; } catch (e) { return d; }
}
async function all(env, sql, args = []) {
  try {
    const st = env.DB.prepare(sql);
    const res = args.length ? await st.bind(...args).all() : await st.all();
    return (res && res.results) || [];
  } catch (e) { return []; }
}
async function first(env, sql, args = []) {
  try {
    const st = env.DB.prepare(sql);
    return args.length ? await st.bind(...args).first() : await st.first();
  } catch (e) { return null; }
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const username = (url.searchParams.get('u') || '').trim();
  const viewer = await getUserFromRequest(env, request);

  let target = null;
  if (username) {
    if (username.length > 32 || !/^[\w\u4e00-\u9fa5-]+$/.test(username)) return fail('用户名格式不正确', 400);
    target = await first(env, 'SELECT id, username, created_at FROM users WHERE username = ?', [username]);
    if (!target) return fail('用户不存在', 404);
  } else {
    if (!viewer) return fail('未登录', 401);
    target = await first(env, 'SELECT id, username, created_at FROM users WHERE id = ?', [viewer.id]);
    if (!target) return fail('用户不存在', 404);
  }
  const isSelf = !!viewer && Number(viewer.id) === Number(target.id);
  const uid = target.id;

  // ---- 主站云端资料 + 赛事中心数据并行查询（减少我的空间加载延迟；本地 dev 无 profiles 表时自动降级为 0）----
  const [pRow, mineRes, scoreRows, predRow] = await Promise.all([
    first(env,
      `SELECT pts, pts_easy, pts_normal, pts_hard, pts_elite, best_streak, total_played, total_wins,
              ta_best, daily_days, pts_rt, rt_played, rt_wins, rt_losses, coins_earned, coins_spent,
              gacha_owned, gacha_total, gacha_dup, daily_data, achievements
       FROM profiles WHERE user_id = ?`, [uid]),
    getMyCoins(env, uid).catch(() => ({ awards: [] })),
    all(env,
      `SELECT ps.pickem_event_id, ps.score, ps.max_score, ps.correct_count, ps.wrong_count, ps.tier, ps.settled_at,
              e.title AS event_title, e.tournament_id, t.name AS tournament_name
       FROM prediction_scores ps
       LEFT JOIN pickem_events e ON e.id = ps.pickem_event_id
       LEFT JOIN tournaments t ON t.id = e.tournament_id
       WHERE ps.user_id = ? ORDER BY ps.settled_at DESC`, [uid]),
    first(env,
      `SELECT COUNT(*) AS picks, COUNT(DISTINCT pickem_event_id) AS events,
              MIN(created_at) AS first_at, MAX(updated_at) AS last_at
       FROM predictions WHERE user_id = ?`, [uid])
  ]);
  const awards = (mineRes && mineRes.awards) || [];
  const gachaOwned = pRow ? parseJson(pRow.gacha_owned, {}) : {};
  const dailyData = pRow ? parseJson(pRow.daily_data, {}) : {};
  const mainAchievements = pRow ? parseJson(pRow.achievements, {}) : {};
  const coinsEarned = pRow ? (pRow.coins_earned | 0) : 0;
  const coinsSpent = pRow ? (pRow.coins_spent | 0) : 0;
  const profile = {
    hasCloudProfile: !!pRow,
    pts: pRow ? (pRow.pts | 0) : 0,
    ptsEasy: pRow ? (pRow.pts_easy | 0) : 0,
    ptsNormal: pRow ? (pRow.pts_normal | 0) : 0,
    ptsHard: pRow ? (pRow.pts_hard | 0) : 0,
    ptsElite: pRow ? (pRow.pts_elite | 0) : 0,
    bestStreak: pRow ? (pRow.best_streak | 0) : 0,
    totalPlayed: pRow ? (pRow.total_played | 0) : 0,
    totalWins: pRow ? (pRow.total_wins | 0) : 0,
    taBest: pRow ? (pRow.ta_best | 0) : 0,
    dailyDays: pRow ? (pRow.daily_days | 0) : 0,
    ptsRt: pRow && pRow.pts_rt != null ? (pRow.pts_rt | 0) : 1000,
    rtPlayed: pRow ? (pRow.rt_played | 0) : 0,
    rtWins: pRow ? (pRow.rt_wins | 0) : 0,
    rtLosses: pRow ? (pRow.rt_losses | 0) : 0,
    coins: coinsEarned - coinsSpent,
    coinsEarned,
    coinsSpent,
    gachaCount: Object.keys(gachaOwned || {}).length,
    gachaTotal: pRow ? (pRow.gacha_total | 0) : 0,
    gachaDup: pRow ? (pRow.gacha_dup | 0) : 0,
    dailyCount: Object.keys(dailyData || {}).length,
    achievements: (mainAchievements && typeof mainAchievements === 'object' && !Array.isArray(mainAchievements)) ? mainAchievements : {}
  };

  // ---- 赛事中心：纪念币、预测、结算成绩 ----
  const scores = scoreRows.map(s => ({
    pickemEventId: s.pickem_event_id,
    eventTitle: s.event_title || null,
    tournamentId: s.tournament_id || null,
    tournamentName: s.tournament_name || s.event_title || '赛事',
    score: s.score | 0,
    maxScore: s.max_score | 0,
    correctCount: s.correct_count | 0,
    wrongCount: s.wrong_count | 0,
    tier: s.tier || null,
    tierLabel: TIER_CN[s.tier] || s.tier || null,
    settledAt: s.settled_at
  }));

  const predictions = predRow ? (predRow.picks | 0) : 0;
  const predictionEvents = predRow ? (predRow.events | 0) : 0;

  const tierCounts = { bronze: 0, silver: 0, gold: 0, diamond: 0 };
  for (const a of awards) if (tierCounts[a.tier] != null) tierCounts[a.tier]++;
  let totalScore = 0, totalMax = 0, bestScore = 0, bestRate = 0;
  for (const s of scores) {
    totalScore += s.score;
    totalMax += s.maxScore;
    if (s.score > bestScore) bestScore = s.score;
    if (s.maxScore > 0) bestRate = Math.max(bestRate, s.score / s.maxScore);
  }
  const avgRate = totalMax > 0 ? totalScore / totalMax : 0;
  const finalMaxScore = scores.reduce((m, s) => Math.max(m, s.maxScore), 0);

  // ---- 羽坛预言 / 纪念币成就（服务端权威计算，解锁时间取对应记录时间）----
  const awardsAsc = awards.slice().sort((a, b) => String(a.awardedAt).localeCompare(String(b.awardedAt)));
  const scoresAsc = scores.slice().sort((a, b) => String(a.settledAt).localeCompare(String(b.settledAt)));
  const tcAchievements = [];
  const unlock = (id, at, extra = {}) => { if (at) tcAchievements.push({ id, unlockedAt: at, ...extra }); };
  unlock('tc_first_predict', predictions > 0 ? predRow.first_at : null);
  unlock('tc_first_settled', scoresAsc[0] ? scoresAsc[0].settledAt : null);
  unlock('tc_first_coin', awardsAsc[0] ? awardsAsc[0].awardedAt : null);
  const goldAward = awardsAsc.find(a => a.tier === 'gold');
  unlock('tc_gold', goldAward ? goldAward.awardedAt : null);
  const diamondAward = awardsAsc.find(a => a.tier === 'diamond');
  unlock('tc_diamond', diamondAward ? diamondAward.awardedAt : null);
  if (TIER_TABLE.every(t => tierCounts[t] > 0)) unlock('tc_collector', awardsAsc[awardsAsc.length - 1].awardedAt);
  const highRate = scoresAsc.find(s => s.maxScore > 0 && s.score / s.maxScore >= 0.8);
  unlock('tc_high_rate', highRate ? highRate.settledAt : null);
  const perfect = scoresAsc.find(s => s.maxScore > 0 && s.score === s.maxScore);
  unlock('tc_perfect', perfect ? perfect.settledAt : null);
  if (new Set(scores.map(s => s.pickemEventId)).size >= 2) unlock('tc_multi_event', scoresAsc[scoresAsc.length - 1].settledAt);

  // ---- 最近动态（纪念币授予 + 羽坛预言结算）----
  const timeline = [];
  for (const a of awards) {
    timeline.push({
      type: 'award', date: a.awardedAt, tier: a.tier,
      title: `获得「${a.name || '纪念币'}」`,
      detail: `${a.tournamentName || '赛事'} · ${a.score}/${a.maxScore} 分${a.serial != null ? ' · No. ' + String(a.serial).padStart(4, '0') : ''}`,
      awardId: a.awardId
    });
  }
  for (const s of scores) {
    timeline.push({
      type: 'settle', date: s.settledAt, tier: s.tier,
      title: `完成羽坛预言结算 · ${s.tournamentName}`,
      detail: `${s.score}/${s.maxScore} 分${s.tierLabel ? ' · ' + s.tierLabel : ''}`
    });
  }
  timeline.sort((a, b) => String(b.date).localeCompare(String(a.date)));

  return json({
    ok: true,
    space: {
      isSelf,
      user: { id: target.id, username: target.username, createdAt: target.created_at },
      profile,
      tc: {
        predictions, predictionEvents,
        firstPredictAt: predRow ? predRow.first_at : null,
        lastPredictAt: predRow ? predRow.last_at : null,
        settledEvents: scores.length,
        totalScore, totalMax, bestScore, bestRate, avgRate, finalMaxScore,
        tierCounts,
        awardsCount: awards.length,
        awards,
        scores,
        tcAchievements
      },
      timeline: timeline.slice(0, 12)
    }
  });
}

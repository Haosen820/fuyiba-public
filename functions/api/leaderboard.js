// GET /api/leaderboard?type=rank|ta|daily|weekly&mode=easy|normal|hard|elite
//   type=rank（默认）+ mode → 分模式积分榜；不带 mode → 总分榜
//   type=ta → 限时挑战榜（三模式最大 correct）
//   type=daily/weekly → 今日/本周新增积分榜（查 score_log 聚合，只记就高后真实增量）
// v40 新增分模式榜 + 日/周榜
import { json, getUserFromRequest } from './_lib.js';

const TYPES = ['rank', 'ta', 'daily', 'weekly'];
// rt = 实时对战 ELO（pts_rt，全员初始 1000，故对战榜人人上榜）
const MODE_COLS = { easy: 'pts_easy', normal: 'pts_normal', hard: 'pts_hard', elite: 'pts_elite', rt: 'pts_rt' };

export async function onRequestGet({ request, env }) {
  const sp = new URL(request.url).searchParams;
  const type = TYPES.includes(sp.get('type')) ? sp.get('type') : 'rank';
  const mode = sp.get('mode');
  const modeCol = (type === 'rank' && mode && MODE_COLS[mode]) ? MODE_COLS[mode] : null; // 仅 rank 榜生效

  // ---------- 日/周榜：查 score_log 聚合 ----------
  if (type === 'daily' || type === 'weekly') {
    // since 是代码内固定字面量（非用户输入），安全拼接
    const since = type === 'daily'
      ? "datetime('now','start of day')"
      : "datetime('now','-7 days')";
    const rows = await env.DB.prepare(
      `SELECT u.username, SUM(s.pts) AS pts, COUNT(*) AS rounds
       FROM score_log s JOIN users u ON u.id = s.user_id
       WHERE s.created_at >= ${since}
       GROUP BY s.user_id
       ORDER BY pts DESC, u.username ASC
       LIMIT 50`
    ).all();
    const list = rows.results.map((r, i) => ({
      rank: i + 1, username: r.username, pts: r.pts | 0, rounds: r.rounds | 0
    }));

    let me = null;
    const user = await getUserFromRequest(env, request);
    if (user) {
      const mine = await env.DB.prepare(
        `SELECT SUM(pts) AS pts, COUNT(*) AS rounds FROM score_log WHERE user_id = ? AND created_at >= ${since}`
      ).bind(user.id).first();
      if (mine && (mine.rounds | 0) > 0) {
        const higher = await env.DB.prepare(
          `SELECT COUNT(*) AS c FROM (
            SELECT user_id, SUM(pts) AS p FROM score_log
            WHERE created_at >= ${since}
            GROUP BY user_id HAVING p > ?
          )`
        ).bind(mine.pts | 0).first();
        me = { rank: (higher.c | 0) + 1, username: user.username, pts: mine.pts | 0, rounds: mine.rounds | 0 };
      } else {
        me = { rank: null, username: user.username, pts: 0, rounds: 0 };
      }
    }
    return json({ ok: true, type, list, me });
  }

  // ---------- rank / ta 榜：查 profiles ----------
  const col = type === 'ta' ? 'p.ta_best' : (modeCol ? 'p.' + modeCol : 'p.pts');
  const colRaw = type === 'ta' ? 'ta_best' : (modeCol || 'pts');

  const rows = await env.DB.prepare(
    `SELECT u.username, p.pts, p.pts_easy, p.pts_normal, p.pts_hard, p.pts_elite, p.pts_rt, p.best_streak, p.ta_best, p.total_played, p.total_wins
     FROM profiles p JOIN users u ON u.id = p.user_id
     WHERE ${col} > 0
     ORDER BY ${col} DESC, p.updated_at ASC
     LIMIT 50`
  ).all();

  const list = rows.results.map((r, i) => ({
    rank: i + 1,
    username: r.username,
    pts: modeCol ? r[modeCol] : r.pts,   // 分模式时返回该模式分；否则总分
    totalPts: r.pts,                      // 总分（分模式榜也带）
    bestStreak: r.best_streak,
    taBest: r.ta_best,
    totalPlayed: r.total_played,
    totalWins: r.total_wins
  }));

  // 登录用户附带自己的名次（该榜分数为 0 时 rank 为 null）
  let me = null;
  const user = await getUserFromRequest(env, request);
  if (user) {
    const mine = await env.DB.prepare(
      'SELECT pts, pts_easy, pts_normal, pts_hard, pts_elite, pts_rt, best_streak, ta_best, total_played, total_wins FROM profiles WHERE user_id = ?'
    ).bind(user.id).first();
    const myVal = mine ? (modeCol ? mine[modeCol] : mine[colRaw]) : 0;
    if (mine && myVal > 0) {
      const higher = await env.DB.prepare(`SELECT COUNT(*) AS c FROM profiles WHERE ${colRaw} > ?`)
        .bind(myVal).first();
      me = {
        rank: (higher.c || 0) + 1,
        username: user.username,
        pts: modeCol ? mine[modeCol] : mine.pts,
        totalPts: mine.pts,
        bestStreak: mine.best_streak,
        taBest: mine.ta_best,
        totalPlayed: mine.total_played,
        totalWins: mine.total_wins
      };
    } else if (mine) {
      me = { rank: null, username: user.username, pts: modeCol ? mine[modeCol] : mine.pts, totalPts: mine.pts, bestStreak: mine.best_streak, taBest: mine.ta_best, totalPlayed: mine.total_played, totalWins: mine.total_wins };
    } else {
      me = { rank: null, username: user.username, pts: 0, totalPts: 0, bestStreak: 0, taBest: 0, totalPlayed: 0, totalWins: 0 };
    }
  }

  return json({ ok: true, type, mode: modeCol ? mode : null, list, me });
}

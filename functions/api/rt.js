// /api/rt —— 实时对战（Realtime 1v1，经典球员竞猜）
// POST action:
//   create   {kind:'friend'|'mm', diff, qper:3|5, bo:1|3|5, dataVer} → {code,room}
//   join     {code}                       → {room}（好友码加入；mm 房也允许）
//   cancel   {code}                       房主在 waiting 阶段取消
//   start    {code}                       房主开局（双人到齐），幂等
//   hb       {code}                       心跳（刷新本人 seen）
//   turn     {code,round,idx,won,n}       单题作答；gain 服务端复算；UPSERT 幂等
//   forfeit  {code}                       主动弃权，立即判调用者负（walkover K=16）
//   finalize {code}                       结算（ELO 零和 + 每胜 +100 币日封 3000），幂等
// GET ?code=XXXXXX → {room,players,turns,match}
import { json, fail, getUserFromRequest } from './_lib.js';

const DIFFS = new Set(['easy', 'normal', 'hard']);
const QPERS = new Set([3, 5]);
const BOS = new Set([1, 3, 5]);
const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MM_TTL_SEC = 90;        // 随机匹配房可被配对的窗口
const OPP_STALE_SEC = 60;    // 对手心跳超时 → 可立即获胜
const TURN_OPP_CARD_SEC = 20; // 卡顿提示阈值（前端用）
const MAX_SD = 3;            // 突然死亡最多 3 题
const DAILY_COIN = 100;
const DAILY_COIN_CAP = 3000;
const K_ELO = 32;
const K_WALKOVER = 16;

// 与前端 SCORE_RULES 完全一致（base + (8-n)*step），服务端权威复算
const SCORE_RULES = {
  easy:   { base: 20, step: 2 },
  normal: { base: 60, step: 5 },
  hard:   { base: 100, step: 10 }
};
function calcGain(diff, won, n0) {
  if (!won) return 0;
  const n = Math.max(1, Math.min(8, Math.floor(Number(n0)) || 8));
  const r = SCORE_RULES[diff];
  return r.base + (8 - n) * r.step;
}
function clampInt(v, min, max) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}
function genCode() {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  let s = '';
  for (const x of b) s += CODE_ALPHABET[x % CODE_ALPHABET.length];
  return s;
}
function roomOut(r) {
  return {
    code: r.code, hostId: r.host_id, guestId: r.guest_id, kind: r.kind,
    diff: r.diff, qper: r.qper, bo: r.bo, dataVer: r.data_ver,
    status: r.status, createdAt: r.created_at, startedAt: r.started_at, finishedAt: r.finished_at,
    hostAgeSec: r.host_age | 0, guestAgeSec: r.guest_age | 0
  };
}
async function getRoom(env, code) {
  return await env.DB.prepare(
    `SELECT r.*,
            CAST((julianday('now')-julianday(r.host_seen))*86400 AS INTEGER) AS host_age,
            CAST((julianday('now')-julianday(r.guest_seen))*86400 AS INTEGER) AS guest_age
     FROM rt_rooms r WHERE r.code = ?`
  ).bind(code).first();
}
async function getPlayers(env, room) {
  const ids = [room.host_id];
  if (room.guest_id) ids.push(room.guest_id);
  const ph = ids.map(() => '?').join(',');
  const rows = await env.DB.prepare(
    `SELECT id AS userId, username, pts_rt AS ptsRt, rt_played AS rtPlayed,
            rt_wins AS rtWins, rt_losses AS rtLosses, coins_earned AS coinsEarned
     FROM users u LEFT JOIN profiles p ON p.user_id = u.id
     WHERE u.id IN (${ph})`
  ).bind(...ids).all();
  return (rows.results || []).map(x => ({
    ...x,
    ptsRt: x.ptsRt ?? 1000, rtPlayed: x.rtPlayed | 0, rtWins: x.rtWins | 0,
    rtLosses: x.rtLosses | 0, coinsEarned: x.coinsEarned | 0
  }));
}
async function getTurnsMap(env, code) {
  const rows = await env.DB.prepare(
    'SELECT user_id, round, idx, won, n, gain FROM rt_turns WHERE code = ? ORDER BY round, idx'
  ).bind(code).all().then(r => r.results || []);
  const map = {};
  for (const t of rows) {
    (map[t.user_id] ||= {})[t.round] ||= {};
    map[t.user_id][t.round][t.idx] = { w: t.won | 0, n: t.n | 0, g: t.gain | 0 };
  }
  return map;
}
async function getMatch(env, code) {
  const m = await env.DB.prepare('SELECT * FROM rt_matches WHERE code = ?').bind(code).first();
  return m ? matchOut(m) : null;
}
function matchOut(m) {
  const parse = s => { try { return JSON.parse(s || '[]'); } catch (e) { return []; } };
  return {
    code: m.code, hostId: m.host_id, guestId: m.guest_id,
    diff: m.diff, qper: m.qper, bo: m.bo,
    hostRounds: parse(m.host_rounds), guestRounds: parse(m.guest_rounds),
    roundsDetail: parse(m.rounds_json),
    winnerId: m.winner_id, walkover: m.walkover | 0,
    hostDelta: m.host_delta | 0, guestDelta: m.guest_delta | 0,
    hostCoins: m.host_coins | 0, guestCoins: m.guest_coins | 0
  };
}
// 聚合某用户常规回合（0..bo-1）数据：每回合 {total, done, detail:[]}
function roundsOf(userTurns, bo, qper) {
  const out = [];
  for (let r = 0; r < bo; r++) {
    const rd = (userTurns && userTurns[r]) || {};
    const detail = [];
    let total = 0, count = 0;
    for (let i = 0; i < qper; i++) {
      const q = rd[i];
      if (q) { detail.push(q); total += q.g; count++; }
      else detail.push(null);
    }
    out.push({ total, done: count >= qper, detail });
  }
  return out;
}
function sdOf(userTurns, r) {
  const q = userTurns && userTurns[r] && userTurns[r][0];
  return q || null;
}

// —— 核心结算：返回 {winnerId:'host'|'guest'|null, hostRounds, guestRounds, decided, sdRound} ——
function decide(room, turnsMap) {
  const { bo, qper, host_id: H, guest_id: G } = room;
  const hr = roundsOf(turnsMap[H], bo, qper);
  const gr = roundsOf(turnsMap[G], bo, qper);
  const decided = [];
  let hw = 0, gw = 0;
  for (let r = 0; r < bo; r++) {
    if (!hr[r].done || !gr[r].done) break; // 该回合双方未都完成
    decided.push(r);
    if (hr[r].total > gr[r].total) hw++;
    else if (gr[r].total > hr[r].total) gw++;
  }
  const hostRoundTotals = hr.map(x => x.total);
  const guestRoundTotals = gr.map(x => x.total);
  const hostDone = hr.map(x => x.done);
  const guestDone = gr.map(x => x.done);
  const target = Math.ceil(bo / 2);
  // 收集实际进行过的突然死亡轮（round=bo 起），供落库取证
  let sdUsed = [];
  const finishSd = (winnerId, r) => ({ winnerId, hw, gw,
    hostRounds: hostRoundTotals, guestRounds: guestRoundTotals, hostDone, guestDone,
    decided, sdRound: r, sdUsed: sdUsed.slice() });
  if (hw >= target || gw >= target) {
    return { winnerId: hw > gw ? H : G, hw, gw, hostRounds: hostRoundTotals, guestRounds: guestRoundTotals, hostDone, guestDone, decided, sdRound: null, sdUsed: [] };
  }
  if (decided.length >= bo) {
    if (hw === gw) {
      // 突然死亡
      for (let s = 0; s < MAX_SD; s++) {
        const r = bo + s;
        const a = sdOf(turnsMap[H], r), b = sdOf(turnsMap[G], r);
        if (a || b) sdUsed.push({ round: r, a, b });
        if (!a || !b) return { pending: true, hw, gw, hostRounds: hostRoundTotals, guestRounds: guestRoundTotals, hostDone, guestDone, decided, sdRound: r, sdUsed: sdUsed.slice() };
        if (!!a.w !== !!b.w) return finishSd(a.w ? H : G, r);
        if (a.w && b.w && a.g !== b.g) return finishSd(a.g > b.g ? H : G, r);
      }
      return finishSd(null, bo + MAX_SD - 1); // 三题尽仍平：平局
    }
    return { winnerId: hw > gw ? H : G, hw, gw, hostRounds: hostRoundTotals, guestRounds: guestRoundTotals, hostDone, guestDone, decided, sdRound: null, sdUsed: [] };
  }
  return { pending: true, hw, gw, hostRounds: hostRoundTotals, guestRounds: guestRoundTotals, hostDone, guestDone, decided, sdRound: null, sdUsed: [] };
}

export async function onRequestGet({ request, env }) {
  const code = (new URL(request.url).searchParams.get('code') || '').toUpperCase().trim();
  if (!CODE_RE.test(code)) return fail('房间码格式错误');
  const room = await getRoom(env, code);
  if (!room) return fail('房间不存在或已过期', 404);
  const [players, turns, match] = await Promise.all([
    getPlayers(env, room), getTurnsMap(env, code), getMatch(env, code)
  ]);
  return json({ ok: true, room: roomOut(room), players, turns, match });
}

export async function onRequestPost({ request, env, waitUntil }) {
  const user = await getUserFromRequest(env, request);
  if (!user) return fail('未登录', 401);
  let body;
  try { body = await request.json(); } catch (e) { return fail('请求格式错误'); }
  const action = String(body.action || '');
  const code = String(body.code || '').toUpperCase().trim();

  // —— 创建房间（kind=mm 时先尝试原子配对 ——
  if (action === 'create') {
    const kind = body.kind === 'mm' ? 'mm' : 'friend';
    const diff = String(body.diff || '');
    const qper = clampInt(body.qper, 3, 5);
    const bo = clampInt(body.bo, 1, 5);
    const dataVer = clampInt(body.dataVer, 1, 9999);
    if (!DIFFS.has(diff)) return fail('难度不合法');
    if (!QPERS.has(qper)) return fail('每回合题数不合法');
    if (!BOS.has(bo)) return fail('赛制不合法');

    if (kind === 'mm') {
      const cand = await env.DB.prepare(
        `SELECT code FROM rt_rooms
         WHERE status='waiting' AND kind='mm' AND guest_id IS NULL AND host_id <> ?
           AND diff=? AND qper=? AND bo=? AND data_ver=?
           AND created_at >= datetime('now', ?)
         ORDER BY created_at LIMIT 1`
      ).bind(user.id, diff, qper, bo, dataVer, `-${MM_TTL_SEC} seconds`).first();
      if (cand) {
        const claim = await env.DB.prepare(
          `UPDATE rt_rooms SET guest_id=?, guest_seen=datetime('now')
           WHERE code=? AND status='waiting' AND guest_id IS NULL`
        ).bind(user.id, cand.code).run();
        if (claim.meta.changes === 1) {
          const room = await getRoom(env, cand.code);
          return json({ ok: true, code: cand.code, room: roomOut(room), matched: true });
        }
      }
    }

    let newCode = null;
    for (let i = 0; i < 8; i++) {
      const c = genCode();
      const hit = await env.DB.prepare('SELECT 1 FROM rt_rooms WHERE code = ?').bind(c).first();
      if (!hit) { newCode = c; break; }
    }
    if (!newCode) return fail('房间已满，请重试', 503);
    await env.DB.prepare(
      `INSERT INTO rt_rooms (code, host_id, guest_id, kind, diff, qper, bo, data_ver)
       VALUES (?1,?2,NULL,?3,?4,?5,?6,?7)`
    ).bind(newCode, user.id, kind, diff, qper, bo, dataVer).run();
    const room = await getRoom(env, newCode);
    return json({ ok: true, code: newCode, room: roomOut(room), matched: false });
  }

  // —— 对战战绩：本人最近 20 场 + 云端聚合（换设备不丢战绩）——
  if (action === 'history') {
    const rows = await env.DB.prepare(
      `SELECT m.*, hu.username AS host_name, gu.username AS guest_name
       FROM rt_matches m
       LEFT JOIN users hu ON hu.id = m.host_id
       LEFT JOIN users gu ON gu.id = m.guest_id
       WHERE m.host_id = ? OR m.guest_id = ?
       ORDER BY m.created_at DESC LIMIT 20`
    ).bind(user.id, user.id).all();
    const aggRow = await env.DB.prepare(
      `SELECT COUNT(*) AS played,
              SUM(CASE WHEN winner_id = ? THEN 1 ELSE 0 END) AS wins,
              SUM(CASE WHEN winner_id IS NOT NULL AND winner_id <> ? THEN 1 ELSE 0 END) AS losses
       FROM rt_matches WHERE host_id = ? OR guest_id = ?`
    ).bind(user.id, user.id, user.id, user.id).first();
    const parse = s => { try { return JSON.parse(s || '[]'); } catch (e) { return []; } };
    const matches = (rows.results || []).map(m => {
      const isHost = m.host_id === user.id;
      return {
        code: m.code, diff: m.diff, qper: m.qper, bo: m.bo,
        walkover: m.walkover | 0, createdAt: m.created_at,
        mySide: isHost ? 'host' : 'guest',
        oppName: (isHost ? m.guest_name : m.host_name) || '对手',
        meWon: m.winner_id === user.id, drawn: m.winner_id == null,
        myDelta: (isHost ? m.host_delta : m.guest_delta) | 0,
        myCoins: (isHost ? m.host_coins : m.guest_coins) | 0,
        myRounds: parse(isHost ? m.host_rounds : m.guest_rounds),
        oppRounds: parse(isHost ? m.guest_rounds : m.host_rounds),
        roundsDetail: parse(m.rounds_json)
      };
    });
    return json({
      ok: true, matches,
      agg: { played: aggRow.played | 0, wins: aggRow.wins | 0, losses: aggRow.losses | 0 }
    });
  }

  if (!CODE_RE.test(code)) return fail('房间码格式错误');
  const room = await getRoom(env, code);
  if (!room) return fail('房间不存在或已过期', 404);
  const isHost = room.host_id === user.id;
  const isGuest = room.guest_id === user.id;
  const member = isHost || isGuest;

  // —— 加入房间 ——
  if (action === 'join') {
    if (isHost) return fail('你已是该房间房主');
    if (room.status !== 'waiting') return fail('对局已开始或已结束', 403);
    if (room.guest_id && !isGuest) return fail('房间已有两名玩家', 403);
    if (!isGuest) {
      const claim = await env.DB.prepare(
        `UPDATE rt_rooms SET guest_id=?, guest_seen=datetime('now')
         WHERE code=? AND status='waiting' AND guest_id IS NULL`
      ).bind(user.id, code).run();
      if (claim.meta.changes !== 1) return fail('房间已被其他玩家抢先加入', 409);
    }
    const fresh = await getRoom(env, code);
    return json({ ok: true, room: roomOut(fresh) });
  }

  if (!member) return fail('你不在该房间内', 403);

  // —— 幂等短路：对局已结算时，forfeit/finalize 重放直接返回既有 match（须在状态守卫之前）——
  if (action === 'forfeit' || action === 'finalize') {
    const settled = await getMatch(env, code);
    if (settled) return json({ ok: true, match: settled, idempotent: true });
  }

  // —— 取消（仅 waiting 的房主）——
  if (action === 'cancel') {
    if (!isHost) return fail('只有房主可以取消房间', 403);
    if (room.status !== 'waiting') return fail('对局已开始，无法取消', 400);
    await env.DB.prepare("UPDATE rt_rooms SET status='aborted', finished_at=datetime('now') WHERE code=?").bind(code).run();
    return json({ ok: true });
  }

  // —— 离开（waiting 阶段的 guest 释放位置；对局中请走 forfeit）——
  if (action === 'leave') {
    if (room.status !== 'waiting') return fail('对局已开始，无法退出房间', 400);
    if (isGuest) {
      await env.DB.prepare(
        "UPDATE rt_rooms SET guest_id=NULL, guest_seen=NULL WHERE code=? AND guest_id=? AND status='waiting'"
      ).bind(code, user.id).run();
    }
    return json({ ok: true });
  }

  // —— 心跳 ——
  if (action === 'hb') {
    await env.DB.prepare(
      isHost ? 'UPDATE rt_rooms SET host_seen=datetime(\'now\') WHERE code=?'
             : 'UPDATE rt_rooms SET guest_seen=datetime(\'now\') WHERE code=?'
    ).bind(code).run();
    return json({ ok: true });
  }

  // —— 开局（仅房主、双人到齐、waiting）——
  if (action === 'start') {
    if (!isHost) return fail('只有房主可以开始', 403);
    if (!room.guest_id) return fail('对手还未加入', 400);
    if (room.status === 'playing') return json({ ok: true, room: roomOut(room) }); // 幂等
    if (room.status !== 'waiting') return fail('房间状态不允许开始', 400);
    await env.DB.prepare(
      "UPDATE rt_rooms SET status='playing', started_at=datetime('now'), host_seen=datetime('now'), guest_seen=datetime('now') WHERE code=?"
    ).bind(code).run();
    const fresh = await getRoom(env, code);
    return json({ ok: true, room: roomOut(fresh) });
  }

  if (room.status !== 'playing') return fail('对局不在进行中', 400);

  // —— 单题作答（服务端复算 gain，UPSERT 幂等）——
  if (action === 'turn') {
    const round = clampInt(body.round, 0, room.bo + MAX_SD - 1);
    const idx0 = clampInt(body.idx, 0, room.qper - 1);
    const won = !!body.won;
    const n = Math.max(1, Math.min(8, Math.floor(Number(body.n)) || 8));
    const isSd = round >= room.bo;
    if (isSd && round > room.bo + MAX_SD - 1) return fail('加赛轮次越界', 400);
    const idx = isSd ? 0 : idx0;
    const gain = calcGain(room.diff, won, n);
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO rt_turns (code,user_id,round,idx,won,n,gain) VALUES (?1,?2,?3,?4,?5,?6,?7)
         ON CONFLICT(code,user_id,round,idx) DO UPDATE SET won=excluded.won, n=excluded.n, gain=excluded.gain`
      ).bind(code, user.id, round, idx, won ? 1 : 0, n, gain),
      env.DB.prepare(
        isHost ? 'UPDATE rt_rooms SET host_seen=datetime(\'now\') WHERE code=?'
               : 'UPDATE rt_rooms SET guest_seen=datetime(\'now\') WHERE code=?'
      ).bind(code)
    ]);
    const [fresh, turns] = await Promise.all([getRoom(env, code), getTurnsMap(env, code)]);
    return json({ ok: true, room: roomOut(fresh), turns });
  }

  // —— 弃权（立即判调用者负，无需等心跳超时；已完成回合保留得分）——
  if (action === 'forfeit') {
    const existing = await getMatch(env, code);
    if (existing) return json({ ok: true, match: existing });
    const winnerId = isHost ? room.guest_id : room.host_id;
    const turnsMap = await getTurnsMap(env, code);
    return await settle(env, room, winnerId, /*walkover*/ 1, turnsMap, waitUntil);
  }

  // —— 结算 ——
  if (action === 'finalize') {
    const existing = await getMatch(env, code);
    if (existing) return json({ ok: true, match: existing, idempotent: true });
    const turnsMap = await getTurnsMap(env, code);
    const oppAge = isHost ? (room.guest_age | 0) : (room.host_age | 0);
    const selfAge = isHost ? (room.host_age | 0) : (room.guest_age | 0);
    const d = decide(room, turnsMap);
    if (d.pending) {
      // 顺序关键：先判双方都超时（aborted 无人领奖），再判单方掉线（调用者 walkover 胜）
      if (selfAge > OPP_STALE_SEC && oppAge > OPP_STALE_SEC) {
        await env.DB.prepare("UPDATE rt_rooms SET status='aborted', finished_at=datetime('now') WHERE code=?").bind(code).run();
        return json({ ok: true, aborted: true });
      }
      if (oppAge > OPP_STALE_SEC) {
        // 对手掉线：调用者获胜（未完成回合对方 0 分）
        return await settle(env, room, user.id, 1, turnsMap, waitUntil);
      }
      return fail('等待对手完成本回合…', 409);
    }
    return await settle(env, room, d.winnerId, 0, turnsMap, waitUntil, d);
  }

  return fail('未知操作');
}

// —— 落库结算：rt_matches + ELO + 金币 + score_log（幂等由调用前 getMatch 保证）——
async function settle(env, room, winnerId, walkover, turnsMap, waitUntil, preDecide) {
  const code = room.code;
  const H = room.host_id, G = room.guest_id;
  const d = preDecide || decide(room, turnsMap);
  // 落库回合总分：未完成回合（弃权/掉线方）记 0；其后追加实际进行过的突然死亡轮单题分
  const hostRounds = (d.hostRounds || []).map((v, i) => (d.hostDone && d.hostDone[i]) ? v : 0);
  const guestRounds = (d.guestRounds || []).map((v, i) => (d.guestDone && d.guestDone[i]) ? v : 0);
  // 明细：双方都完成的常规回合 + 每个突然死亡轮（决定冠军的加赛题必须留痕）
  const roundsDetail = (d.decided || []).map(r => ({
    round: r,
    host: ((turnsMap[H] || {})[r] || null),
    guest: ((turnsMap[G] || {})[r] || null)
  }));
  for (const sd of (d.sdUsed || [])) {
    hostRounds.push(sd.a ? (sd.a.g | 0) : 0);
    guestRounds.push(sd.b ? (sd.b.g | 0) : 0);
    roundsDetail.push({
      round: sd.round,
      host: sd.a ? { 0: sd.a } : null,
      guest: sd.b ? { 0: sd.b } : null
    });
  }

  const [hp, gp] = await Promise.all([
    env.DB.prepare('SELECT pts_rt FROM profiles WHERE user_id=?').bind(H).first(),
    env.DB.prepare('SELECT pts_rt FROM profiles WHERE user_id=?').bind(G).first()
  ]);
  const rh = hp ? (hp.pts_rt | 0) : 1000;
  const rg = gp ? (gp.pts_rt | 0) : 1000;
  const wHost = winnerId === H;
  const wGuest = winnerId === G;
  const W = winnerId == null ? 0.5 : (wHost ? 1 : 0);
  const K = walkover ? K_WALKOVER : K_ELO;
  const eHost = 1 / (1 + Math.pow(10, (rg - rh) / 400));
  const hostDelta = Math.round(K * (W - eHost)); // W: 主胜1/客胜0/平0.5
  const guestDelta = -hostDelta;                // 零和

  // 金币：胜者当日已发奖胜场 < DAILY_COIN_CAP/DAILY_COIN 才发（服务端计数，防刷）
  // 日界按北京时间 0 点（UTC+8），与玩家自然日感知一致
  let hostCoins = 0, guestCoins = 0;
  if (winnerId != null) {
    const cntRow = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM rt_matches
       WHERE winner_id = ? AND created_at >= datetime('now','+8 hours','start of day','-8 hours')
         AND ((host_id=? AND host_coins>0) OR (guest_id=? AND guest_coins>0))`
    ).bind(winnerId, winnerId, winnerId).first();
    if ((cntRow.c | 0) * DAILY_COIN < DAILY_COIN_CAP) {
      if (wHost) hostCoins = DAILY_COIN; else guestCoins = DAILY_COIN;
    }
  }

  // 并发结算竞速：先抢占式插 match（同主键 DO NOTHING），抢不到者直接返回既有结果，绝不重复发奖/加减分
  const claim = await env.DB.prepare(
    `INSERT INTO rt_matches
      (code,host_id,guest_id,diff,qper,bo,host_rounds,guest_rounds,rounds_json,winner_id,walkover,
       host_delta,guest_delta,host_coins,guest_coins)
     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)
     ON CONFLICT(code) DO NOTHING`
  ).bind(code, H, G, room.diff, room.qper, room.bo,
    JSON.stringify(hostRounds), JSON.stringify(guestRounds), JSON.stringify(roundsDetail),
    winnerId, walkover, hostDelta, guestDelta, hostCoins, guestCoins).run();
  if (claim.meta.changes === 0) {
    const existing = await getMatch(env, code);
    return json({ ok: true, match: existing, idempotent: true });
  }

  const stmts = [
    env.DB.prepare(
      `UPDATE rt_rooms SET status='finished', finished_at=datetime('now') WHERE code=?`
    ).bind(code)
  ];
  // profiles 可能尚无行（注册不建行）：有则递增，无则插入与 profile.js 同构的完整行
  const profStmt = (uid, delta, wins, losses, coins) => hp_gp_has(uid)
    ? env.DB.prepare(
        `UPDATE profiles SET pts_rt=pts_rt+?, rt_played=rt_played+1,
           rt_wins=rt_wins+?, rt_losses=rt_losses+?, coins_earned=coins_earned+? WHERE user_id=?`)
        .bind(delta, wins, losses, coins, uid)
    : env.DB.prepare(
        `INSERT INTO profiles (user_id, pts, pts_easy, pts_normal, pts_hard, pts_elite, best_streak,
           total_played, total_wins, ta_best, daily_days, coins_earned, coins_spent,
           gacha_owned, gacha_total, gacha_dup, daily_data, achievements, updated_at,
           pts_rt, rt_played, rt_wins, rt_losses)
         VALUES (?,0,0,0,0,0,0,0,0,0,0,?,0,'{}',0,0,'{}','{}',datetime('now'),?,1,?,?)`)
        .bind(uid, coins, 1000 + delta, wins, losses);
  const has = new Map();
  has.set(H, !!hp); has.set(G, !!gp);
  function hp_gp_has(uid) { return has.get(uid); }
  stmts.push(profStmt(H, hostDelta, wHost ? 1 : 0, (!wHost && winnerId != null) ? 1 : 0, hostCoins));
  stmts.push(profStmt(G, guestDelta, wGuest ? 1 : 0, (!wGuest && winnerId != null) ? 1 : 0, guestCoins));
  stmts.push(env.DB.prepare('INSERT INTO score_log (user_id, pts, mode) VALUES (?,?,?)').bind(H, hostDelta, 'rt'));
  stmts.push(env.DB.prepare('INSERT INTO score_log (user_id, pts, mode) VALUES (?,?,?)').bind(G, guestDelta, 'rt'));
  await env.DB.batch(stmts);

  if (waitUntil) waitUntil((async () => {
    try {
      await env.DB.prepare(
        `DELETE FROM rt_turns WHERE code IN (SELECT code FROM rt_rooms
           WHERE status IN ('finished','aborted') AND finished_at < datetime('now','-7 days'))`
      ).run();
      await env.DB.prepare(
        "DELETE FROM rt_rooms WHERE status IN ('finished','aborted') AND finished_at < datetime('now','-7 days')"
      ).run();
      // 孤儿房：2 小时前未开局的 waiting 房（房主离场未取消）、1 天前卡住的 playing 房
      await env.DB.prepare(
        `DELETE FROM rt_turns WHERE code IN (SELECT code FROM rt_rooms
           WHERE (status='waiting' AND created_at < datetime('now','-2 hours'))
              OR (status='playing' AND started_at < datetime('now','-1 day')))`
      ).run();
      await env.DB.prepare(
        `DELETE FROM rt_rooms
         WHERE (status='waiting' AND created_at < datetime('now','-2 hours'))
            OR (status='playing' AND started_at < datetime('now','-1 day'))`
      ).run();
      await env.DB.prepare("DELETE FROM rt_matches WHERE created_at < datetime('now','-180 days')").run();
    } catch (e) {}
  })());

  const match = await getMatch(env, code);
  const players = await getPlayers(env, await getRoom(env, code));
  return json({ ok: true, match, players });
}

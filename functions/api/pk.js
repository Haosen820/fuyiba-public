// /api/pk —— 好友 PK（异步房间码同题对战）
// POST body.action:
//   create {diff, dataVer}                 → {code, room}
//   join   {code}                          → {room, myRun}   （myRun=null 表示还没答）
//   submit {code, score, correct, durationMs, dataVer, detail:[{won,n}×5]} → {room, runs}
// GET  ?code=XXXXXX                        → {room, runs}   房间排行榜
// 娱乐模式：不产生段位分/金币，提交不做防伪，仅 clamp；7 天自动清理
import { json, fail, getUserFromRequest } from './_lib.js';

const DIFFS = new Set(['easy', 'normal', 'hard']);
const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/; // 无歧义字符（去 0/O/1/I）
const PK_LEN = 5;
const MAX_RUNNERS = 20;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function clampInt(v, min, max) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}
function sanitizeDetail(v) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, PK_LEN).map(q => {
    if (!q || typeof q !== 'object') return { won: false, n: 8 };
    return { won: !!q.won, n: Math.max(0, Math.min(8, Math.floor(Number(q.n)) || 0)) };
  });
}
function genCode() {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  let s = '';
  for (const x of b) s += CODE_ALPHABET[x % CODE_ALPHABET.length];
  return s;
}
async function getRoom(env, code) {
  const room = await env.DB.prepare(
    `SELECT r.code, r.host_id, r.diff, r.data_ver, r.created_at, u.username AS host_name
     FROM pk_rooms r JOIN users u ON u.id = r.host_id WHERE r.code = ?`
  ).bind(code).first();
  return room || null;
}
async function listRuns(env, code) {
  return await env.DB.prepare(
    `SELECT r.user_id, u.username, r.score, r.correct, r.duration_ms, r.data_ver, r.detail, r.created_at
     FROM pk_runs r JOIN users u ON u.id = r.user_id
     WHERE r.code = ? ORDER BY r.score DESC, r.duration_ms ASC, r.created_at ASC`
  ).bind(code).all().then(r => r.results || []);
}
function roomOut(r) {
  return { code: r.code, diff: r.diff, dataVer: r.data_ver, hostId: r.host_id,
           hostName: r.host_name, createdAt: r.created_at };
}
function runOut(r) {
  let detail = [];
  try { detail = JSON.parse(r.detail || '[]'); } catch (e) {}
  return { userId: r.user_id, username: r.username, score: r.score | 0,
           correct: r.correct | 0, durationMs: r.duration_ms | 0,
           dataVer: r.data_ver | 0, detail, finishedAt: r.created_at };
}

export async function onRequestGet({ request, env }) {
  const code = (new URL(request.url).searchParams.get('code') || '').toUpperCase().trim();
  if (!CODE_RE.test(code)) return fail('房间码格式错误');
  const room = await getRoom(env, code);
  if (!room) return fail('房间不存在或已过期', 404);
  const runs = await listRuns(env, code);
  return json({ ok: true, room: roomOut(room), runs: runs.map(runOut) });
}

export async function onRequestPost({ request, env, waitUntil }) {
  const user = await getUserFromRequest(env, request);
  if (!user) return fail('未登录', 401);
  let body;
  try { body = await request.json(); } catch (e) { return fail('请求格式错误'); }
  const action = String(body.action || '');

  // —— 创建房间 ——
  if (action === 'create') {
    const diff = String(body.diff || '');
    if (!DIFFS.has(diff)) return fail('难度不合法');
    const dataVer = clampInt(body.dataVer, 1, 9999);
    // 生成不冲突的房间码（最多试 8 次）
    let code = null;
    for (let i = 0; i < 8; i++) {
      const c = genCode();
      const hit = await env.DB.prepare('SELECT 1 FROM pk_rooms WHERE code = ?').bind(c).first();
      if (!hit) { code = c; break; }
    }
    if (!code) return fail('房间已满，请重试', 503);
    await env.DB.prepare(
      'INSERT INTO pk_rooms (code, host_id, diff, data_ver) VALUES (?1, ?2, ?3, ?4)'
    ).bind(code, user.id, diff, dataVer).run();
    const room = await getRoom(env, code);
    return json({ ok: true, code, room: roomOut(room) });
  }

  const code = String(body.code || '').toUpperCase().trim();
  if (!CODE_RE.test(code)) return fail('房间码格式错误');
  const room = await getRoom(env, code);
  if (!room) return fail('房间不存在或已过期', 404);

  // —— 加入房间（查询信息 + 自己是否已答）——
  if (action === 'join') {
    const my = await env.DB.prepare('SELECT * FROM pk_runs WHERE code = ? AND user_id = ?')
      .bind(code, user.id).first();
    return json({
      ok: true, room: roomOut(room),
      myRun: my ? runOut({ ...my, username: user.username }) : null
    });
  }

  // —— 提交成绩 ——
  if (action === 'submit') {
    const dup = await env.DB.prepare('SELECT 1 FROM pk_runs WHERE code = ? AND user_id = ?')
      .bind(code, user.id).first();
    if (dup) return fail('你已完成本场 PK，不能重复提交', 409);
    const cntRow = await env.DB.prepare('SELECT COUNT(*) AS c FROM pk_runs WHERE code = ?')
      .bind(code).first();
    if ((cntRow.c | 0) >= MAX_RUNNERS) return fail('房间人数已达上限（20 人）', 403);

    const diff = room.diff;
    const maxPer = diff === 'easy' ? 36 : diff === 'normal' ? 100 : 180; // 单题满分上限（仅用于 clamp）
    const score = clampInt(body.score, 0, maxPer * PK_LEN);
    const correct = clampInt(body.correct, 0, PK_LEN);
    const durationMs = clampInt(body.durationMs, 0, 24 * 3600 * 1000);
    const dataVer = clampInt(body.dataVer, 1, 9999);
    let detail = sanitizeDetail(body.detail);
    // detail 补齐 5 题（不足视为失败）
    while (detail.length < PK_LEN) detail.push({ won: false, n: 8 });

    await env.DB.prepare(
      `INSERT INTO pk_runs (code, user_id, score, correct, duration_ms, data_ver, detail)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
    ).bind(code, user.id, score, correct, durationMs, dataVer, JSON.stringify(detail)).run();

    // 异步清理 7 天前的房间与成绩（不阻塞响应）
    if (waitUntil) waitUntil((async () => {
      try {
        await env.DB.prepare("DELETE FROM pk_runs WHERE created_at < datetime('now','-7 days')").run();
        await env.DB.prepare("DELETE FROM pk_rooms WHERE created_at < datetime('now','-7 days')").run();
      } catch (e) {}
    })());

    const runs = await listRuns(env, code);
    return json({ ok: true, room: roomOut(room), runs: runs.map(runOut) });
  }

  return fail('未知操作');
}

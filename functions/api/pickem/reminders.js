// GET /api/pickem/reminders — 2027 赛季预热预约提醒：公开预约计数 + 登录用户自己的预约
// POST /api/pickem/reminders — { editionId, action: 'add' | 'remove' }（需登录）
// 说明：0003 迁移未执行时 GET 返回 available:false（前端使用本机预约兜底），POST 返回 503 REMINDERS_UNAVAILABLE。
import { optionalUser, requireUser, readJsonBody, apiError, logError } from '../_tc/http.js';
import { json } from '../_lib.js';

const EDITION_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;

async function readState(env, userId) {
  const counts = {};
  let mine = [];
  let available = true;
  try {
    const rows = await env.DB.prepare('SELECT edition_id, COUNT(*) AS c FROM pickem_reminders GROUP BY edition_id').all();
    for (const r of (rows.results || [])) counts[r.edition_id] = Number(r.c) || 0;
    if (userId != null) {
      const own = await env.DB.prepare('SELECT edition_id FROM pickem_reminders WHERE user_id = ?').bind(userId).all();
      mine = (own.results || []).map(r => r.edition_id);
    }
  } catch (e) {
    available = false;
  }
  return { available, counts, mine };
}

export async function onRequestGet({ request, env }) {
  try {
    const user = await optionalUser(env, request);
    const state = await readState(env, user ? user.id : null);
    return json({ ok: true, ...state });
  } catch (e) {
    logError('GET /api/pickem/reminders', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await requireUser(env, request);
    if (auth.error) return auth.error;
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return apiError(parsed.code, parsed.error, parsed.status);
    const editionId = String(parsed.body.editionId || '').trim();
    const action = String(parsed.body.action || 'add');
    if (!EDITION_RE.test(editionId)) return apiError('VALIDATION_FAILED', '赛事版本不合法', 400);
    if (!['add', 'remove'].includes(action)) return apiError('VALIDATION_FAILED', 'action 只能为 add 或 remove', 400);
    try {
      if (action === 'add') {
        await env.DB.prepare('INSERT OR IGNORE INTO pickem_reminders (user_id, edition_id, created_at) VALUES (?, ?, ?)')
          .bind(auth.user.id, editionId, new Date().toISOString()).run();
      } else {
        await env.DB.prepare('DELETE FROM pickem_reminders WHERE user_id = ? AND edition_id = ?')
          .bind(auth.user.id, editionId).run();
      }
    } catch (e) {
      return apiError('REMINDERS_UNAVAILABLE', '预约提醒尚未启用，请稍后再试', 503);
    }
    const state = await readState(env, auth.user.id);
    return json({ ok: true, ...state });
  } catch (e) {
    logError('POST /api/pickem/reminders', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

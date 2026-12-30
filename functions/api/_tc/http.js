// 赛事中心 API 公共 HTTP 辅助：复用主站 functions/api/_lib.js 的会话与错误格式
// 约定：成功 { ok:true, ... }；失败 { ok:false, error:'中文说明', code:'错误码' }
// 错误码见《技术设计报告 V2.0》§8.5（与主站既有 {ok:false,error} 兼容，新增可选 code 字段）
import { json, getUserFromRequest } from '../_lib.js';

export function ok(data = {}, status = 200) {
  return json({ ok: true, ...data }, status);
}

export function apiError(code, message, status = 400, extra = {}) {
  return json({ ok: false, code, error: message, ...extra }, status);
}

export function fromServiceError(res) {
  if (!res || res.ok) return null;
  const status = res.status || (
    res.code === 'UNAUTHENTICATED' ? 401 :
    res.code === 'FORBIDDEN' ? 403 :
    res.code === 'NOT_FOUND' || res.code === 'DRAW_NOT_PUBLISHED' ? 404 :
    ['STAGE_LOCKED', 'EVENT_NOT_OPEN', 'DRAW_VERSION_CONFLICT', 'DEPENDENT', 'RESULT_PENDING', 'CONFLICTS_OPEN', 'UNRESOLVED_ENTITIES', 'SIDES_TBD'].includes(res.code) ? 409 :
    res.code === 'INTERNAL_ERROR' || res.code === 'UPSTREAM_UNAVAILABLE' ? 500 : 400
  );
  const extra = {};
  for (const k of ['pending', 'conflicts', 'unresolved', 'details', 'effectiveStatus', 'runId', 'partialSaved']) {
    if (res[k] !== undefined) extra[k] = res[k];
  }
  return apiError(res.code || 'VALIDATION_FAILED', res.error || '请求失败', status, extra);
}

export async function optionalUser(env, request) {
  try {
    return await getUserFromRequest(env, request);
  } catch (e) {
    return null;
  }
}

export async function requireUser(env, request) {
  const user = await optionalUser(env, request);
  if (!user) return { user: null, error: apiError('UNAUTHENTICATED', '请先登录', 401) };
  return { user, error: null };
}

// 管理员鉴权：权限来自 D1 admin_users（RBAC），不靠 URL 隐藏；表为空或未授权一律 403
export async function requireAdmin(env, request) {
  const user = await optionalUser(env, request);
  if (!user) return { user: null, error: apiError('UNAUTHENTICATED', '请先登录', 401) };
  let row = null;
  try {
    row = await env.DB.prepare('SELECT role FROM admin_users WHERE user_id = ?').bind(user.id).first();
  } catch (e) {
    row = null;
  }
  if (!row || row.role !== 'ADMIN') return { user, error: apiError('FORBIDDEN', '需要管理员权限', 403) };
  return { user, role: row.role, actor: { id: user.id, name: user.username }, error: null };
}

export async function readJsonBody(request, { maxBytes = 64 * 1024 } = {}) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > maxBytes) return { ok: false, code: 'VALIDATION_FAILED', error: '请求体过大', status: 413 };
  let text = '';
  try { text = await request.text(); } catch (e) { return { ok: false, code: 'VALIDATION_FAILED', error: '读取请求体失败', status: 400 }; }
  if (text.length > maxBytes) return { ok: false, code: 'VALIDATION_FAILED', error: '请求体过大', status: 413 };
  if (!text) return { ok: true, body: {} };
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, code: 'VALIDATION_FAILED', error: '请求体必须为 JSON 对象', status: 400 };
    return { ok: true, body };
  } catch (e) {
    return { ok: false, code: 'VALIDATION_FAILED', error: '请求体不是合法 JSON', status: 400 };
  }
}

export function requireReason(body) {
  const reason = body && typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason) return { ok: false, code: 'VALIDATION_FAILED', error: '必须填写操作原因（reason）', status: 400 };
  if (reason.length > 500) return { ok: false, code: 'VALIDATION_FAILED', error: '操作原因过长（最多 500 字）', status: 400 };
  return { ok: true, reason };
}

export function logError(scope, e) {
  try { console.error('[tournament-center] ' + scope + ':', e && e.stack ? e.stack : e); } catch (err) {}
}

// 动态路由参数解码：Cloudflare Pages 会把 params 原样保留为 URL 编码形式（例如 stageId 里的 %3A），
// 而本地 dev-server 已经解码过；统一安全解码一次，避免「pickem-x%3Ar1」查不到阶段/签表版本/场次。
export function decodeParam(v) {
  const s = String(v == null ? '' : v);
  if (!s || s.indexOf('%') < 0) return s;
  try { return decodeURIComponent(s); } catch (e) { return s; }
}

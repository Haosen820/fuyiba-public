// POST /api/admin/events/conflicts/:conflictId/resolve — 处理来源/数据冲突（管理员）
import { requireAdmin, readJsonBody, requireReason, apiError, ok, logError } from '../../../../_tc/http.js';
import { resolveConflict } from '../../../../_tc/sync.js';

export async function onRequestPost({ request, env, params }) {
  try {
    const auth = await requireAdmin(env, request);
    if (auth.error) return auth.error;
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return apiError(parsed.code, parsed.error, parsed.status);
    const rc = requireReason(parsed.body);
    if (!rc.ok) return apiError(rc.code, rc.error, rc.status);
    const resolution = typeof parsed.body.resolution === 'string' ? parsed.body.resolution.trim() : '';
    if (!resolution) return apiError('VALIDATION_FAILED', '必须填写处理结论（resolution）', 400);
    if (resolution.length > 500) return apiError('VALIDATION_FAILED', '处理结论过长（最多 500 字）', 400);

    const conflictId = parseInt(params.conflictId, 10);
    if (!Number.isInteger(conflictId) || conflictId <= 0) return apiError('NOT_FOUND', '冲突记录不存在', 404);
    const res = await resolveConflict(env, { conflictId, resolution, actor: auth.actor, reason: rc.reason, now: new Date().toISOString() });
    if (!res.ok) return apiError(res.code || 'NOT_FOUND', res.error || '处理失败', res.code === 'NOT_FOUND' ? 404 : 400);
    return ok(res);
  } catch (e) {
    logError('POST /api/admin/events/conflicts/:id/resolve', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

// POST /api/admin/events/unresolved/:unresolvedId/resolve — 将未映射来源实体映射到内部实体 ID（管理员）
import { requireAdmin, readJsonBody, requireReason, apiError, ok, logError } from '../../../../_tc/http.js';
import { resolveUnresolvedEntity } from '../../../../_tc/sync.js';

export async function onRequestPost({ request, env, params }) {
  try {
    const auth = await requireAdmin(env, request);
    if (auth.error) return auth.error;
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return apiError(parsed.code, parsed.error, parsed.status);
    const rc = requireReason(parsed.body);
    if (!rc.ok) return apiError(rc.code, rc.error, rc.status);
    const entityId = typeof parsed.body.entityId === 'string' ? parsed.body.entityId.trim() : '';
    if (!entityId) return apiError('VALIDATION_FAILED', '必须填写目标内部实体 ID（entityId）', 400);

    const unresolvedId = parseInt(params.unresolvedId, 10);
    if (!Number.isInteger(unresolvedId) || unresolvedId <= 0) return apiError('NOT_FOUND', '未映射记录不存在', 404);
    const res = await resolveUnresolvedEntity(env, { unresolvedId, entityId, actor: auth.actor, reason: rc.reason, now: new Date().toISOString() });
    if (!res.ok) return apiError(res.code || 'NOT_FOUND', res.error || '处理失败', res.code === 'NOT_FOUND' ? 404 : res.code === 'INVALID_ENTITY' ? 400 : 400);
    return ok(res);
  } catch (e) {
    logError('POST /api/admin/events/unresolved/:id/resolve', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

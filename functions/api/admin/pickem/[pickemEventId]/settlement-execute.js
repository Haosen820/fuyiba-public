// POST /api/admin/pickem/:pickemEventId/settlement-execute — 执行结算并幂等发放荣誉币（管理员）
import { requireAdmin, readJsonBody, requireReason, fromServiceError, apiError, logError, decodeParam } from '../../../_tc/http.js';
import { executeSettlement } from '../../../_tc/settlement.js';
import { json } from '../../../_lib.js';

export async function onRequestPost({ request, env, params }) {
  try {
    const auth = await requireAdmin(env, request);
    if (auth.error) return auth.error;
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return apiError(parsed.code, parsed.error, parsed.status);
    const rc = requireReason(parsed.body);
    if (!rc.ok) return apiError(rc.code, rc.error, rc.status);
    const res = await executeSettlement(env, decodeParam(params.pickemEventId), {
      actor: auth.actor, reason: rc.reason, now: new Date().toISOString()
    });
    if (!res.ok) return fromServiceError(res);
    return json(res);
  } catch (e) {
    logError('POST /api/admin/pickem/:id/settlement-execute', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

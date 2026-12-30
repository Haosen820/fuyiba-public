// POST /api/admin/pickem/:pickemEventId/settlement-preview — 只读结算预览（管理员，不写成绩/发币）
import { requireAdmin, fromServiceError, apiError, logError, decodeParam } from '../../../_tc/http.js';
import { previewSettlement } from '../../../_tc/settlement.js';
import { json } from '../../../_lib.js';

export async function onRequestPost({ request, env, params }) {
  try {
    const auth = await requireAdmin(env, request);
    if (auth.error) return auth.error;
    const data = await previewSettlement(env, decodeParam(params.pickemEventId), { now: new Date().toISOString() });
    if (!data.ok) return fromServiceError(data);
    return json(data);
  } catch (e) {
    logError('POST /api/admin/pickem/:id/settlement-preview', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

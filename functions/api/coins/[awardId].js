// GET /api/coins/:awardId — 单条纪念币获得详情（仅本人可见，避免枚举）
import { getAwardDetail } from '../_tc/settlement.js';
import { requireUser, fromServiceError, apiError, logError } from '../_tc/http.js';
import { json } from '../_lib.js';

export async function onRequestGet({ request, env, params }) {
  try {
    const auth = await requireUser(env, request);
    if (auth.error) return auth.error;
    const awardId = parseInt(params.awardId, 10);
    if (!Number.isInteger(awardId) || awardId <= 0) return apiError('NOT_FOUND', '纪念币不存在', 404);
    const data = await getAwardDetail(env, auth.user.id, awardId);
    if (!data.ok) return fromServiceError(data);
    return json(data);
  } catch (e) {
    logError('GET /api/coins/:awardId', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

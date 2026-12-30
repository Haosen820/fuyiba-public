// GET /api/pickem/:pickemEventId — 活动规则、阶段、题目；登录后附自己的预测与成绩
import { getPickemDetail } from '../../_tc/pickem.js';
import { optionalUser, fromServiceError, apiError, logError, decodeParam } from '../../_tc/http.js';
import { json } from '../../_lib.js';

export async function onRequestGet({ request, env, params }) {
  try {
    const user = await optionalUser(env, request);
    const data = await getPickemDetail(env, decodeParam(params.pickemEventId), {
      now: new Date().toISOString(), userId: user ? user.id : null
    });
    if (!data.ok) return fromServiceError(data);
    return json(data);
  } catch (e) {
    logError('GET /api/pickem/:id', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

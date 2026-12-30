// PUT /api/pickem/:pickemEventId/stages/:stageId/predictions — 批量保存一个阶段的预测（登录）
import { saveStagePredictions } from '../../../../_tc/pickem.js';
import { requireUser, readJsonBody, fromServiceError, apiError, logError, decodeParam } from '../../../../_tc/http.js';
import { json } from '../../../../_lib.js';

export async function onRequestPut({ request, env, params }) {
  try {
    const auth = await requireUser(env, request);
    if (auth.error) return auth.error;
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return apiError(parsed.code, parsed.error, parsed.status);
    const res = await saveStagePredictions(env, decodeParam(params.pickemEventId), decodeParam(params.stageId), auth.user, parsed.body, {
      now: new Date().toISOString()
    });
    if (!res.ok) return fromServiceError(res);
    return json(res);
  } catch (e) {
    logError('PUT /api/pickem/:id/stages/:stageId/predictions', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

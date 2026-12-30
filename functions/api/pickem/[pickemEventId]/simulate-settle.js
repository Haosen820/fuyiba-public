// POST /api/pickem/:pickemEventId/simulate-settle — 模拟体验活动：手动锁盘并立即结算
// 仅对 rules_json.mode === 'simulation' 的演练活动开放；正式活动返回 409 NOT_SIMULATION_EVENT。
import { requireUser, fromServiceError, apiError, logError, decodeParam } from '../../_tc/http.js';
import { simulateLockAndSettle } from '../../_tc/simulation.js';
import { json } from '../../_lib.js';

export async function onRequestPost({ request, env, params }) {
  try {
    const auth = await requireUser(env, request);
    if (auth.error) return auth.error;
    const res = await simulateLockAndSettle(env, decodeParam(params.pickemEventId), auth.user, { now: new Date().toISOString() });
    if (!res.ok) return fromServiceError(res);
    return json(res);
  } catch (e) {
    logError('POST /api/pickem/:id/simulate-settle', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

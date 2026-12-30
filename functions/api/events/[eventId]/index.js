// GET /api/events/:eventId — 赛事详情（公开）
import { getPublicEvent } from '../../_tc/repo.js';
import { optionalUser, fromServiceError, apiError, logError, decodeParam } from '../../_tc/http.js';
import { json } from '../../_lib.js';

export async function onRequestGet({ request, env, params }) {
  try {
    const user = await optionalUser(env, request);
    const data = await getPublicEvent(env, decodeParam(params.eventId), { now: new Date().toISOString(), userId: user ? user.id : null });
    if (!data.ok) return fromServiceError(data);
    return json(data);
  } catch (e) {
    logError('GET /api/events/:id', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

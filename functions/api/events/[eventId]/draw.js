// GET /api/events/:eventId/draw?discipline=MS — 当前已发布签表版本（公开）
import { getPublicDraw } from '../../_tc/repo.js';
import { fromServiceError, apiError, logError, decodeParam } from '../../_tc/http.js';
import { json } from '../../_lib.js';

export async function onRequestGet({ request, env, params }) {
  try {
    const url = new URL(request.url);
    const data = await getPublicDraw(env, decodeParam(params.eventId), url.searchParams.get('discipline'));
    if (!data.ok) return fromServiceError(data);
    return json(data);
  } catch (e) {
    logError('GET /api/events/:id/draw', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

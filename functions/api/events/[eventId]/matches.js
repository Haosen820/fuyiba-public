// GET /api/events/:eventId/matches?discipline=MS — 赛程、比分、赛果状态（公开）
import { getPublicMatches } from '../../_tc/repo.js';
import { fromServiceError, apiError, logError, decodeParam } from '../../_tc/http.js';
import { json } from '../../_lib.js';

export async function onRequestGet({ request, env, params }) {
  try {
    const url = new URL(request.url);
    const data = await getPublicMatches(env, decodeParam(params.eventId), url.searchParams.get('discipline'));
    if (!data.ok) return fromServiceError(data);
    return json(data);
  } catch (e) {
    logError('GET /api/events/:id/matches', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

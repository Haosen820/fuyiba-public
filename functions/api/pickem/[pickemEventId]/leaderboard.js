// GET /api/pickem/:pickemEventId/leaderboard — 排行榜（公开，字段最小化）
import { getLeaderboard } from '../../_tc/settlement.js';
import { optionalUser, fromServiceError, apiError, logError, decodeParam } from '../../_tc/http.js';
import { json } from '../../_lib.js';

export async function onRequestGet({ request, env, params }) {
  try {
    const user = await optionalUser(env, request);
    const url = new URL(request.url);
    const limit = parseInt(url.searchParams.get('limit') || '100', 10) || 100;
    const data = await getLeaderboard(env, decodeParam(params.pickemEventId), { limit, viewerUserId: user ? user.id : null });
    if (!data.ok) return fromServiceError(data);
    return json(data);
  } catch (e) {
    logError('GET /api/pickem/:id/leaderboard', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

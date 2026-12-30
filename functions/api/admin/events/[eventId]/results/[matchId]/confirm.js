// POST /api/admin/events/:eventId/results/:matchId/confirm — 确认或修订单场赛果（管理员）
import { requireAdmin, readJsonBody, requireReason, fromServiceError, apiError, logError, decodeParam } from '../../../../../_tc/http.js';
import { confirmMatchResult } from '../../../../../_tc/sync.js';
import { json } from '../../../../../_lib.js';

export async function onRequestPost({ request, env, params }) {
  try {
    const auth = await requireAdmin(env, request);
    if (auth.error) return auth.error;
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return apiError(parsed.code, parsed.error, parsed.status);
    const rc = requireReason(parsed.body);
    if (!rc.ok) return apiError(rc.code, rc.error, rc.status);
    const body = parsed.body;

    const matchId = decodeParam(params.matchId);
    const eventId = decodeParam(params.eventId);
    const m = await env.DB.prepare(
      `SELECT m.id FROM matches m JOIN tournament_disciplines d ON d.id = m.discipline_id
       WHERE m.id = ? AND d.tournament_id = ?`
    ).bind(matchId, eventId).first();
    if (!m) return apiError('NOT_FOUND', '场次不存在或不属于该赛事', 404);

    const res = await confirmMatchResult(env, {
      matchId,
      status: body.status,
      winnerEntityId: body.winnerEntityId,
      score: body.score,
      resolution: body.resolution,
      actor: auth.actor,
      reason: rc.reason,
      now: new Date().toISOString()
    });
    if (!res.ok) return fromServiceError(res);
    return json(res);
  } catch (e) {
    logError('POST /api/admin/events/:id/results/:matchId/confirm', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

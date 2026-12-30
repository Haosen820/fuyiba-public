// POST /api/admin/events/:eventId/draw/:versionId/approve — 审核并发布签表版本（管理员）
import { requireAdmin, readJsonBody, requireReason, fromServiceError, apiError, logError, decodeParam } from '../../../../../_tc/http.js';
import { approveDrawVersion } from '../../../../../_tc/sync.js';
import { json } from '../../../../../_lib.js';

export async function onRequestPost({ request, env, params }) {
  try {
    const auth = await requireAdmin(env, request);
    if (auth.error) return auth.error;
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return apiError(parsed.code, parsed.error, parsed.status);
    const rc = requireReason(parsed.body);
    if (!rc.ok) return apiError(rc.code, rc.error, rc.status);

    const versionId = decodeParam(params.versionId);
    const eventId = decodeParam(params.eventId);
    const dv = await env.DB.prepare(
      `SELECT dv.id FROM draw_versions dv JOIN tournament_disciplines d ON d.id = dv.discipline_id
       WHERE dv.id = ? AND d.tournament_id = ?`
    ).bind(versionId, eventId).first();
    if (!dv) return apiError('NOT_FOUND', '签表版本不存在或不属于该赛事', 404);

    const res = await approveDrawVersion(env, {
      versionId, actor: auth.actor, reason: rc.reason, now: new Date().toISOString()
    });
    if (!res.ok) return fromServiceError(res);
    return json(res);
  } catch (e) {
    logError('POST /api/admin/events/:id/draw/:versionId/approve', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

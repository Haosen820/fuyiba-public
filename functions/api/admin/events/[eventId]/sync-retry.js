// POST /api/admin/events/:eventId/sync-retry — 重新拉取该赛事来源快照并幂等同步（管理员）
import { requireAdmin, readJsonBody, requireReason, apiError, ok, logError, decodeParam } from '../../../_tc/http.js';
import { syncEventWithRaw, writeAudit } from '../../../_tc/sync.js';
import { getProvider } from '../../../_tc/providers/index.js';

export async function onRequestPost({ request, env, params }) {
  try {
    const auth = await requireAdmin(env, request);
    if (auth.error) return auth.error;
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return apiError(parsed.code, parsed.error, parsed.status);
    const rc = requireReason(parsed.body);
    if (!rc.ok) return apiError(rc.code, rc.error, rc.status);

    const event = await env.DB.prepare('SELECT * FROM tournaments WHERE id = ?').bind(decodeParam(params.eventId)).first();
    if (!event) return apiError('NOT_FOUND', '赛事不存在', 404);
    const provider = getProvider(event.source_provider);
    if (!provider) return apiError('UPSTREAM_UNAVAILABLE', '该赛事的数据来源尚未注册', 503);
    let raw;
    try {
      raw = provider.getEvent(event.source_event_id);
    } catch (e) {
      return apiError('UPSTREAM_UNAVAILABLE', (e && e.message) || '数据来源暂不可用', 502);
    }
    const now = new Date().toISOString();
    const result = await syncEventWithRaw(env, raw, {
      kind: 'manual-retry', triggeredBy: auth.actor.name, tournamentId: event.id, now
    });
    await writeAudit(env, {
      actor: auth.actor, action: 'sync.retry', targetType: 'tournament', targetId: event.id,
      reason: rc.reason,
      before: { lastSyncedAt: event.last_synced_at || null },
      after: { runId: result.runId, status: result.status, summary: result.summary },
      now: new Date().toISOString()
    });
    if (!result.ok) return apiError('UPSTREAM_UNAVAILABLE', result.error || '同步失败', 502, { runId: result.runId });
    return ok({ runId: result.runId, status: result.status, summary: result.summary });
  } catch (e) {
    logError('POST /api/admin/events/:id/sync-retry', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

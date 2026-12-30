// POST /api/admin/events/:eventId/demo-simulate — 仅演示数据：把进行中的演示赛事推进为完整赛果并同步
// 安全边界：必须管理员 + 必须 data_status=demo + 必须 IN_PROGRESS；真实赛事永远不可调用。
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
    if (event.data_status !== 'demo') return apiError('FORBIDDEN', '仅演示数据赛事支持模拟完赛', 403);
    if (event.status !== 'IN_PROGRESS') return apiError('VALIDATION_FAILED', '只有进行中的演示赛事可以模拟完赛', 409);
    const provider = getProvider(event.source_provider);
    if (!provider || !provider.supportsFinalSimulation) return apiError('FORBIDDEN', '当前数据来源不支持模拟完赛', 403);
    let raw;
    try {
      raw = provider.getFinalEvent(event.source_event_id);
    } catch (e) {
      return apiError('UPSTREAM_UNAVAILABLE', (e && e.message) || '模拟数据源不可用', 502);
    }
    const now = new Date().toISOString();
    const result = await syncEventWithRaw(env, raw, {
      kind: 'demo-simulate', triggeredBy: auth.actor.name, tournamentId: event.id, now
    });
    await writeAudit(env, {
      actor: auth.actor, action: 'demo.simulate', targetType: 'tournament', targetId: event.id,
      reason: rc.reason,
      before: { status: event.status, sourceUpdatedAt: event.source_updated_at || null },
      after: { runId: result.runId, status: result.status, summary: result.summary, demoOnly: true },
      now: new Date().toISOString()
    });
    if (!result.ok) return apiError('UPSTREAM_UNAVAILABLE', result.error || '模拟同步失败', 502, { runId: result.runId });
    return ok({ runId: result.runId, status: result.status, summary: result.summary, demoOnly: true });
  } catch (e) {
    logError('POST /api/admin/events/:id/demo-simulate', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

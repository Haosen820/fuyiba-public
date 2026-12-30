// GET /api/admin/events/overview — 管理端运营概览（同步、签表审批、待确认赛果、冲突、结算、审计）
import { getAdminOverview } from '../../_tc/repo.js';
import { requireAdmin, apiError, logError } from '../../_tc/http.js';
import { json } from '../../_lib.js';

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAdmin(env, request);
    if (auth.error) return auth.error;
    const data = await getAdminOverview(env, { now: new Date().toISOString() });
    return json(data);
  } catch (e) {
    logError('GET /api/admin/events/overview', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

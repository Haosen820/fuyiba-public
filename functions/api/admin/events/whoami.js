// GET /api/admin/events/whoami — 当前登录用户的管理权限（用于前端决定是否显示管理台）
import { requireAdmin, ok, logError } from '../../_tc/http.js';

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireAdmin(env, request);
    if (auth.error) return auth.error;
    return ok({ role: auth.role, actor: auth.actor });
  } catch (e) {
    logError('GET /api/admin/events/whoami', e);
    return ok({ role: null });
  }
}

// GET /api/events — 赛事大厅列表（公开，仅返回已发布签表的赛事）
import { listPublicEvents } from '../_tc/repo.js';
import { optionalUser, apiError, logError } from '../_tc/http.js';
import { json } from '../_lib.js';

const STATUSES = ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];

export async function onRequestGet({ request, env }) {
  try {
    const url = new URL(request.url);
    const statusRaw = url.searchParams.get('status');
    const status = statusRaw ? statusRaw.toUpperCase() : null;
    if (status && !STATUSES.includes(status)) return apiError('VALIDATION_FAILED', '状态筛选参数非法', 400);
    const discipline = url.searchParams.get('discipline') || null;
    const user = await optionalUser(env, request);
    const data = await listPublicEvents(env, {
      status, discipline, now: new Date().toISOString(), userId: user ? user.id : null
    });
    return json(data);
  } catch (e) {
    logError('GET /api/events', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

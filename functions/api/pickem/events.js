// GET /api/pickem/events — 活动发现列表（公开；登录后附加自己的参与与成绩摘要）
import { listPickemEvents } from '../_tc/pickem.js';
import { optionalUser, apiError, logError } from '../_tc/http.js';
import { json } from '../_lib.js';

export async function onRequestGet({ request, env }) {
  try {
    const user = await optionalUser(env, request);
    const data = await listPickemEvents(env, { now: new Date().toISOString(), userId: user ? user.id : null });
    return json(data);
  } catch (e) {
    logError('GET /api/pickem/events', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

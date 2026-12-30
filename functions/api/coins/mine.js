// GET /api/coins/mine — 本人荣誉纪念币（登录）
import { getMyCoins } from '../_tc/settlement.js';
import { requireUser, apiError, logError } from '../_tc/http.js';
import { json } from '../_lib.js';

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireUser(env, request);
    if (auth.error) return auth.error;
    const data = await getMyCoins(env, auth.user.id);
    return json(data);
  } catch (e) {
    logError('GET /api/coins/mine', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

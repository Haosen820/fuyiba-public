// GET /api/coins/gallery — 公开纪念币图鉴元数据（定义 / 示例门槛 / 未启用挑战说明）
import { getCoinGallery } from '../_tc/settlement.js';
import { apiError, logError } from '../_tc/http.js';
import { json } from '../_lib.js';

export async function onRequestGet({ env }) {
  try {
    const data = await getCoinGallery(env);
    return json(data);
  } catch (e) {
    logError('GET /api/coins/gallery', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

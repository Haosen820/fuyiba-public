// POST /api/account/delete  {password, confirm}
// 注销账号：校验密码 + 键入「注销」二次确认 → 删除云端成绩与账号 → 清掉本机会话
// 注意：本机金币/图鉴/进度属设备数据，不随账号删除，注销后作为游客数据继续保留
import { json, fail, getUserFromRequest, verifyUserPassword, revokeCurrentSession } from '../_lib.js';

export async function onRequestPost({ request, env }) {
  const user = await getUserFromRequest(env, request);
  if (!user) return fail('未登录', 401);

  let body;
  try { body = await request.json(); } catch (e) { return fail('请求格式错误'); }

  if (body.confirm !== '注销') return fail('请输入「注销」以确认');
  if (!(await verifyUserPassword(env, user.id, body.password))) return fail('密码错误', 401);

  try {
    await env.DB.prepare('DELETE FROM profiles WHERE user_id = ?').bind(user.id).run();
    await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();
    await revokeCurrentSession(env, request);
    await env.SESSIONS.delete('pwv:' + user.id);
    // 其他设备的会话因 users 行已不存在而自然失效（KV 键会在 7 天内到期自动清理）
    return json({ ok: true });
  } catch (e) {
    return fail('注销失败，请稍后再试', 500);
  }
}
// POST /api/account/username  {newUsername, password}
// 改用户名：校验密码 → 检查新名合法且未被占用 → 更新（user_id 不变，云端成绩自动跟随）
import { json, fail, getUserFromRequest, verifyUserPassword, validateUsername } from '../_lib.js';

export async function onRequestPost({ request, env }) {
  const user = await getUserFromRequest(env, request);
  if (!user) return fail('未登录', 401);

  let body;
  try { body = await request.json(); } catch (e) { return fail('请求格式错误'); }

  const nameErr = validateUsername(body.newUsername);
  if (nameErr) return fail(nameErr);
  const newUsername = body.newUsername.trim();
  if (newUsername === user.username) return fail('新用户名与当前用户名相同');
  if (!(await verifyUserPassword(env, user.id, body.password))) return fail('密码错误', 401);

  try {
    await env.DB.prepare('UPDATE users SET username = ? WHERE id = ?').bind(newUsername, user.id).run();
    return json({ ok: true, user: { id: user.id, username: newUsername } });
  } catch (e) {
    if (String(e).includes('UNIQUE')) return fail('用户名已被占用', 409);
    return fail('修改失败，请稍后再试', 500);
  }
}
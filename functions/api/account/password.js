// POST /api/account/password  {oldPassword, newPassword}
// 改密码：校验原密码 → 更新盐与哈希 → 递增密码版本（其他设备旧会话立即失效）→ 当前设备换发新会话
import { json, fail, getUserFromRequest, verifyUserPassword, randomSalt, hashPassword,
         validatePassword, bumpSessionEpoch, createSession } from '../_lib.js';

export async function onRequestPost({ request, env }) {
  const user = await getUserFromRequest(env, request);
  if (!user) return fail('未登录', 401);

  let body;
  try { body = await request.json(); } catch (e) { return fail('请求格式错误'); }

  const pwErr = validatePassword(body.newPassword);
  if (pwErr) return fail('新' + pwErr);
  if (body.newPassword === body.oldPassword) return fail('新密码不能与原密码相同');
  if (!(await verifyUserPassword(env, user.id, body.oldPassword))) return fail('原密码错误', 401);

  try {
    const salt = randomSalt();
    const hash = await hashPassword(body.newPassword, salt);
    await env.DB.prepare('UPDATE users SET pass_hash = ?, salt = ? WHERE id = ?')
      .bind(hash, salt, user.id).run();
    await bumpSessionEpoch(env, user.id);
    const token = await createSession(env, user.id);
    return json({ ok: true, token, user: { id: user.id, username: user.username } });
  } catch (e) {
    return fail('修改失败，请稍后再试', 500);
  }
}
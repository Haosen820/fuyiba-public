// POST /api/login  {username, password}
import { json, fail, hashPassword, createSession, hitRateLimit, clearRateLimit, clientIp, validateUsername, validatePassword } from './_lib.js';

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch (e) { return fail('请求格式错误'); }

  const nameErr = validateUsername(body.username);
  const pwErr = validatePassword(body.password);
  if (nameErr || pwErr) return fail('用户名或密码错误', 401);

  const username = body.username.trim();
  const ip = clientIp(request);

  // 15 分钟内最多 5 次
  if (!(await hitRateLimit(env, ip, username))) {
    return fail('尝试次数过多，请 15 分钟后再试', 429);
  }

  const row = await env.DB
    .prepare('SELECT id, pass_hash, salt FROM users WHERE username = ?')
    .bind(username)
    .first();

  if (!row) {
    // 用户不存在也跑一次哈希，避免响应时间差异暴露用户名是否存在
    await hashPassword('timing-equalizer', 'AAAAAAAAAAAAAAAAAAAAAA==');
    return fail('用户名或密码错误', 401);
  }

  const hash = await hashPassword(body.password, row.salt);
  if (hash !== row.pass_hash) return fail('用户名或密码错误', 401);

  await clearRateLimit(env, ip, username);
  const token = await createSession(env, row.id);
  return json({ ok: true, token, user: { id: row.id, username } });
}

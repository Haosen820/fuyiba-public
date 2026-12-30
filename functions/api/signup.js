// POST /api/signup  {username, password}
import { json, fail, randomSalt, hashPassword, createSession, validateUsername, validatePassword } from './_lib.js';

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch (e) { return fail('请求格式错误'); }

  const nameErr = validateUsername(body.username);
  if (nameErr) return fail(nameErr);
  const pwErr = validatePassword(body.password);
  if (pwErr) return fail(pwErr);

  const username = body.username.trim();
  const salt = randomSalt();
  const hash = await hashPassword(body.password, salt);

  try {
    const result = await env.DB
      .prepare('INSERT INTO users (username, pass_hash, salt) VALUES (?, ?, ?)')
      .bind(username, hash, salt)
      .run();
    const userId = result.meta.last_row_id;
    const token = await createSession(env, userId);
    return json({ ok: true, token, user: { id: userId, username } });
  } catch (e) {
    if (String(e).includes('UNIQUE')) return fail('用户名已被占用', 409);
    return fail('注册失败，请稍后再试', 500);
  }
}

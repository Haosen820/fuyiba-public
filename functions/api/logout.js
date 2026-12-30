// POST /api/logout  (Authorization: Bearer <token>)
import { json, fail } from './_lib.js';

export async function onRequestPost({ request, env }) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return fail('未登录', 401);
  const token = auth.slice(7).trim();
  if (token) await env.SESSIONS.delete('session:' + token);
  return json({ ok: true });
}

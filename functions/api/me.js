// GET /api/me  (Authorization: Bearer <token>)
import { json, fail, getUserFromRequest } from './_lib.js';

export async function onRequestGet({ request, env }) {
  const user = await getUserFromRequest(env, request);
  if (!user) return fail('未登录', 401);
  return json({ ok: true, user: { id: user.id, username: user.username, created_at: user.created_at } });
}

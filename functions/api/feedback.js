// 用户反馈 / 数据纠错
// POST /api/feedback — 提交反馈（无需登录；登录则记录用户名），写入 D1 feedback 表
// GET  /api/feedback — 管理员查看最新 100 条反馈（需 admin_users 中 role=ADMIN）
import { json, fail, getUserFromRequest, clientIp } from './_lib.js';

const TYPES = { data: '数据纠错', bug: 'Bug 反馈', idea: '功能建议', other: '其他' };

export async function onRequestPost({ request, env }) {
  try {
    let body;
    try { body = await request.json(); } catch (e) { return fail('请求格式不正确', 400); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('请求格式不正确', 400);

    const type = TYPES[body.type] ? body.type : 'other';
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (content.length < 2) return fail('请填写反馈内容（至少 2 个字）', 400);
    if (content.length > 1000) return fail('反馈内容最多 1000 字', 400);
    const player = typeof body.player === 'string' ? body.player.trim().slice(0, 50) : '';
    const contact = typeof body.contact === 'string' ? body.contact.trim().slice(0, 100) : '';
    const page = typeof body.page === 'string' ? body.page.trim().slice(0, 200) : '';

    // 简单防刷：同一 IP 20 秒内只能提交一次（KV）
    const ip = clientIp(request);
    const rlKey = 'fb_rl:' + ip;
    try {
      if (await env.SESSIONS.get(rlKey)) return fail('提交太频繁，请稍后再试', 429);
      await env.SESSIONS.put(rlKey, '1', { expirationTtl: 20 });
    } catch (e) {}

    const user = await getUserFromRequest(env, request).catch(() => null);
    const ua = (request.headers.get('User-Agent') || '').slice(0, 200);

    await env.DB.prepare(
      `INSERT INTO feedback (type, content, player, contact, page, user_id, username, ua, ip)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(type, content, player, contact, page, user ? user.id : null, user ? user.username : null, ua, ip).run();

    return json({ ok: true, message: '感谢反馈！' });
  } catch (e) {
    const msg = String((e && e.message) || '');
    if (/no such table/i.test(msg)) {
      return fail('反馈功能尚未初始化，请稍后再试', 503);
    }
    console.error('[feedback] POST error:', e);
    return fail('提交失败，请稍后再试', 500);
  }
}

export async function onRequestGet({ request, env }) {
  try {
    const user = await getUserFromRequest(env, request);
    if (!user) return fail('请先登录', 401);
    let role = null;
    try {
      const row = await env.DB.prepare('SELECT role FROM admin_users WHERE user_id = ?').bind(user.id).first();
      role = row && row.role;
    } catch (e) {}
    if (role !== 'ADMIN') return fail('需要管理员权限', 403);

    const { results } = await env.DB.prepare(
      `SELECT id, type, content, player, contact, page, username, created_at, status
       FROM feedback ORDER BY id DESC LIMIT 100`
    ).all();
    return json({ ok: true, items: results || [] });
  } catch (e) {
    console.error('[feedback] GET error:', e);
    return fail('读取失败', 500);
  }
}

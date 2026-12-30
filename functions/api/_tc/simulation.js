// 模拟体验活动（rules_json.mode === 'simulation'）专用：手动锁盘并立即结算
// 仅允许模拟体验活动调用；普通活动仍严格按服务端时间锁定，不受此接口影响。
import { executeSettlement } from './settlement.js';

export async function simulateLockAndSettle(env, pickemEventId, user, { now = new Date().toISOString() } = {}) {
  if (!user || user.id == null) return { ok: false, code: 'UNAUTHENTICATED', error: '请先登录', status: 401 };
  // 模拟开奖/锁盘只允许管理员触发，普通用户不能抢先锁盘结算
  const adminRow = await env.DB.prepare('SELECT role FROM admin_users WHERE user_id = ?').bind(user.id).first();
  if (!adminRow || adminRow.role !== 'ADMIN') {
    return { ok: false, code: 'FORBIDDEN', error: '仅管理员可以模拟开奖并结算', status: 403 };
  }
  const e = await env.DB.prepare('SELECT * FROM pickem_events WHERE id = ?').bind(pickemEventId).first();
  if (!e || e.status === 'DRAFT') return { ok: false, code: 'NOT_FOUND', error: '活动不存在', status: 404 };
  let rules = {};
  try { rules = JSON.parse(e.rules_json || '{}') || {}; } catch (err) { rules = {}; }
  if (rules.mode !== 'simulation') {
    return { ok: false, code: 'NOT_SIMULATION_EVENT', error: '仅模拟体验活动支持手动锁盘与结算，正式活动按服务端时间自动锁定', status: 409 };
  }
  if (e.status === 'PUBLISHED') {
    // 模拟体验：把尚未截止的阶段立即锁定（正式活动绝不执行此操作）
    await env.DB.prepare('UPDATE pickem_stages SET locks_at = ? WHERE pickem_event_id = ? AND locks_at > ?').bind(now, pickemEventId, now).run();
    await env.DB.prepare('UPDATE pickem_events SET updated_at = ? WHERE id = ?').bind(now, pickemEventId).run();
    try {
      await env.DB.prepare(
        `INSERT INTO admin_audit_logs (actor_user_id, actor_name, action, target_type, target_id, reason, before_json, after_json, created_at)
         VALUES (?, ?, 'pickem.simulation_lock', 'pickem_event', ?, ?, NULL, ?, ?)`
      ).bind(user.id, user.username, pickemEventId, '模拟体验活动：手动触发锁盘（仅演练）', JSON.stringify({ now }), now).run();
    } catch (err) { /* 审计写入失败不阻断体验，结算本身另有审计 */ }
  } else if (e.status !== 'SETTLED') {
    return { ok: false, code: 'EVENT_CLOSED', error: '活动当前状态不可结算', status: 409 };
  }
  const settlement = await executeSettlement(env, pickemEventId, {
    actor: { id: user.id, name: user.username },
    reason: '模拟体验：手动触发锁盘并结算（仅演练活动）',
    now
  });
  return settlement;
}

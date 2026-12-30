// /api/coins/beta-claim — 2026-12-25 羽一把 Beta 测试限定纪念币（黑红 Beta 币）
// GET  查询领取窗口与模板信息（公开）
// POST 登录用户领取：每个账号限一枚，唯一发放键防重复
import { requireUser, apiError, logError } from '../_tc/http.js';
import { json } from '../_lib.js';

const BETA = {
  keyPrefix: 'beta:2026-12-25:user:',
  name: 'Beta 测试纪念币',
  description: '2026-12-25 参与羽一把 Beta 测试的限定纪念币（黑红模板，每账号限一枚）',
  // 北京时间 2026-12-25 00:00 起可领，窗口开到 2026-12-26 23:59:59（方便今晚测试完的同学补领）
  start: '2026-12-24T16:00:00.000Z',
  end: '2026-12-26T15:59:59.000Z',
  deadlineLabel: '2026-12-26 24:00（北京时间）'
};

function windowOpen(nowMs) {
  const t = nowMs != null ? nowMs : Date.now();
  return t >= Date.parse(BETA.start) && t <= Date.parse(BETA.end);
}

export async function onRequestGet() {
  const open = windowOpen();
  return json({
    ok: true,
    editionId: 'beta-tester-2026',
    name: BETA.name,
    description: BETA.description,
    open,
    start: BETA.start,
    end: BETA.end,
    deadlineLabel: BETA.deadlineLabel
  });
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await requireUser(env, request);
    if (auth.error) return auth.error;
    const userId = auth.user.id;
    const awardKey = BETA.keyPrefix + userId;
    const existing = await env.DB.prepare(
      "SELECT id FROM coin_awards WHERE user_id = ? AND (award_key = ? OR challenge_type = 'BETA_TEST') ORDER BY id ASC LIMIT 1"
    ).bind(userId, awardKey).first();
    if (existing) {
      return json({ ok: true, alreadyClaimed: true, awardId: existing.id, name: BETA.name });
    }
    const nowMs = Date.now();
    if (!windowOpen(nowMs)) {
      return apiError('WINDOW_CLOSED', `Beta 币领取窗口已结束（${BETA.deadlineLabel} 截止）`, 400);
    }
    const nowIso = new Date(nowMs).toISOString();
    await env.DB.prepare(
      `INSERT OR IGNORE INTO tournaments (id, name, name_en, level, venue, city, country, start_date, end_date, status, data_status,
         source_provider, source_event_id, source_updated_at, last_synced_at, created_at, updated_at)
       VALUES ('beta-test-2026', '羽一把 Beta 测试', NULL, 'Beta 测试', NULL, NULL, NULL, '2026-12-25', '2026-12-25', 'COMPLETED', 'verified',
         'system', 'beta-test-2026', ?, ?, ?, ?)`
    ).bind(nowIso, nowIso, nowIso, nowIso).run();
    const ins = await env.DB.prepare(
      `INSERT OR IGNORE INTO coin_awards (award_key, user_id, pickem_event_id, tournament_id, discipline, challenge_type, coin_definition_id, tier, score, max_score, ruleset_version, settlement_run_id, awarded_at)
       VALUES (?, ?, 'beta-2026-12-25', 'beta-test-2026', 'BETA', 'BETA_TEST', 'beta-tester-2026', 'beta', 0, 0, 'beta-2026-v1', 0, ?)`
    ).bind(awardKey, userId, nowIso).run();
    const row = await env.DB.prepare('SELECT id FROM coin_awards WHERE award_key = ?').bind(awardKey).first();
    return json({
      ok: true,
      alreadyClaimed: !(ins && ins.meta && Number(ins.meta.changes) > 0) && !!row,
      awardId: row ? row.id : null,
      name: BETA.name
    });
  } catch (e) {
    logError('POST /api/coins/beta-claim', e);
    return apiError('INTERNAL_ERROR', '领取 Beta 币失败，请稍后再试', 500);
  }
}

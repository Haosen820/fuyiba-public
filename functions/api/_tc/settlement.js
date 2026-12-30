// 赛事中心 · PICK'EM 结算与纪念币发放（确定性计分 / 严格幂等 / 可审计）
// 设计依据：《技术设计报告 V2.0》§9 / §10 / §14
import {
  scorePredictions, effectivePickemStatus, canonicalJson, sha256Hex, TIER_LABELS, SAMPLE_THRESHOLDS,
  isBye
} from './rules.js';

function parseJson(text, fallback = null) {
  try { return text ? JSON.parse(text) : fallback; } catch (e) { return fallback; }
}

// CS 式阶段过关纪念币规则（等级图鉴/收藏室共用）
const CS_TIER_GUIDE = [
  { tier: 'bronze', label: '铜', rule: '参与竞猜并保存/完成任一阶段' },
  { tier: 'silver', label: '银', rule: '3 个阶段中通过 1 个阶段' },
  { tier: 'gold', label: '金', rule: '通过 2 个阶段' },
  { tier: 'diamond', label: '钻石', rule: '3 个阶段全部通过' }
];
const CS_TIER_GUIDE_NOTE = '每阶段猜对一半及以上即过关（小组赛 16 题对 8 题、32 强 16 题对 8 题、16 强 8 题对 4 题、8 强/4 强/决赛 7 题对 4 题）；旧活动按发布时冻结的规则版本计算。';

export function awardKeyFor(pickemEventId, tier, userId) {
  return `SINGLE_EVENT:${pickemEventId}:${tier}:${userId}`;
}

// 汇总并校验结算输入；任何前置条件不满足都拒绝（不产生半成品）
export async function buildSettlementInput(env, pickemEventId, { now = new Date().toISOString() } = {}) {
  const event = await env.DB.prepare('SELECT * FROM pickem_events WHERE id = ?').bind(pickemEventId).first();
  if (!event) return { ok: false, code: 'NOT_FOUND', error: '活动不存在' };
  const stages = (await env.DB.prepare('SELECT * FROM pickem_stages WHERE pickem_event_id = ? ORDER BY sort_order, round').bind(pickemEventId).all()).results || [];
  const disc = await env.DB.prepare('SELECT * FROM tournament_disciplines WHERE id = ?').bind(event.discipline_id).first();
  if (!disc) return { ok: false, code: 'NOT_FOUND', error: '项目不存在' };
  const tournament = await env.DB.prepare('SELECT * FROM tournaments WHERE id = ?').bind(disc.tournament_id).first();

  const storedStatus = String(event.status);
  const effStatus = effectivePickemStatus(event, stages, now);
  if (storedStatus === 'SUSPENDED' || storedStatus === 'CANCELLED' || storedStatus === 'DRAFT') {
    return { ok: false, code: 'EVENT_NOT_OPEN', error: '活动状态不允许结算：' + storedStatus };
  }
  if (storedStatus === 'PUBLISHED' && effStatus !== 'LOCKED') {
    return { ok: false, code: 'STAGE_LOCKED', error: '活动尚未全部截止，不能结算', effectiveStatus: effStatus };
  }

  // 来源冲突 / 未映射实体 / 待审核签表
  const conflicts = (await env.DB.prepare(
    "SELECT id, kind, field, value_b, match_id FROM data_conflicts WHERE status='OPEN' AND severity='BLOCKING' AND (discipline_id = ? OR tournament_id = ?)"
  ).bind(disc.id, disc.tournament_id).all()).results || [];
  if (conflicts.length) {
    return { ok: false, code: 'CONFLICTS_OPEN', error: '存在未处理的阻断性数据冲突', conflicts };
  }
  const unresolved = (await env.DB.prepare(
    "SELECT id, external_id, display_name FROM unresolved_entities WHERE status='OPEN' AND provider = ?"
  ).bind(tournament ? tournament.source_provider : '').all()).results || [];
  if (unresolved.length) {
    return { ok: false, code: 'UNRESOLVED_ENTITIES', error: '存在未映射的参赛实体', unresolved };
  }

  const drawVersionId = disc.current_draw_version_id;
  if (!drawVersionId) return { ok: false, code: 'DRAW_NOT_PUBLISHED', error: '尚未发布签表版本' };
  const dv = await env.DB.prepare('SELECT * FROM draw_versions WHERE id = ?').bind(drawVersionId).first();
  if (!dv || dv.status !== 'APPROVED') return { ok: false, code: 'DRAW_NOT_PUBLISHED', error: '当前签表版本不是已发布状态' };

  const matches = (await env.DB.prepare(
    'SELECT * FROM matches WHERE discipline_id = ? ORDER BY round, position'
  ).bind(disc.id).all()).results || [];
  if (!matches.length) return { ok: false, code: 'DRAW_NOT_PUBLISHED', error: '签表尚未生成场次' };

  const pending = matches.filter(m => !isBye(m) && m.status !== 'FINAL' && m.status !== 'REVISED' && m.status !== 'VOID')
    .map(m => ({ matchId: m.id, round: m.round, position: m.position, status: m.status }));
  if (pending.length) {
    return { ok: false, code: 'RESULT_PENDING', error: '存在未确认赛果的场次，暂缓结算', pending };
  }

  const rules = parseJson(event.rules_json, null);
  if (!rules || rules.rulesetVersion !== event.ruleset_version) {
    return { ok: false, code: 'VALIDATION_FAILED', error: '活动规则版本数据不完整' };
  }
  // 活动可配置「不发放纪念币」：关闭后不计算等级、不写 coin_awards，只保留分数与排名
  const coinAwards = rules.coinAwards !== false;
  const thresholds = coinAwards && Array.isArray(rules.thresholds) ? rules.thresholds : [];
  const coinRule = coinAwards && rules.coinRule && rules.coinRule.mode === 'cs_stage_pass' ? rules.coinRule : null;

  const predictions = (await env.DB.prepare(
    'SELECT * FROM predictions WHERE pickem_event_id = ? ORDER BY user_id, match_id'
  ).bind(pickemEventId).all()).results || [];
  if (!predictions.length) return { ok: false, code: 'NO_PREDICTIONS', error: '没有可结算的预测' };

  const byUser = new Map();
  for (const p of predictions) {
    if (!byUser.has(p.user_id)) byUser.set(p.user_id, []);
    byUser.get(p.user_id).push({ matchId: p.match_id, winnerEntityId: p.winner_entity_id });
  }

  const scoreMatches = matches.map(m => ({
    id: m.id, round: m.round, position: m.position,
    sideA: m.side_a, sideB: m.side_b,
    status: m.status, resolution: m.resolution, winnerId: m.winner_id, score: m.score,
    resultVersion: m.result_version
  }));

  const users = [];
  const format = rules.format || 'knockout';
  for (const [userId, preds] of byUser.entries()) {
    const scored = scorePredictions({ predictions: preds, matches: scoreMatches, stages, thresholds, coinRule, format });
    if (!scored.ok) return scored;
    users.push({ userId, scored });
  }
  users.sort((a, b) => b.scored.score - a.scored.score || b.scored.correctCount - a.scored.correctCount || a.userId - b.userId);

  const inputHash = await sha256Hex(canonicalJson({
    pickemEventId,
    drawVersionId,
    rulesetVersion: event.ruleset_version,
    results: matches.map(m => [m.id, m.status, m.winner_id || null, m.score || null, m.resolution || null, m.result_version]).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)
  }));

  return {
    ok: true,
    input: {
      event, stages, disc, tournament, rules, thresholds, coinRule,
      drawVersionId, matches: scoreMatches, users, inputHash,
      effectiveStatus: effStatus, storedStatus, now
    }
  };
}

async function loadCoinDefs(env) {
  const rows = (await env.DB.prepare("SELECT * FROM coin_definitions WHERE challenge_type='SINGLE_EVENT' AND active=1").all()).results || [];
  return new Map(rows.map(r => [r.tier, r]));
}

async function loadUsernames(env, userIds) {
  const map = new Map();
  if (!userIds.length) return map;
  const placeholders = userIds.map(() => '?').join(',');
  const rows = (await env.DB.prepare(`SELECT id, username FROM users WHERE id IN (${placeholders})`).bind(...userIds).all()).results || [];
  for (const r of rows) map.set(r.id, r.username);
  return map;
}

// 只读结算预览（不写任何成绩/发币事实）
export async function previewSettlement(env, pickemEventId, { now = new Date().toISOString() } = {}) {
  const built = await buildSettlementInput(env, pickemEventId, { now });
  if (!built.ok) return built;
  const { event, disc, tournament, thresholds, drawVersionId, users, inputHash, rules } = built.input;
  const coinAwards = rules.coinAwards !== false;

  const prevScores = (await env.DB.prepare('SELECT * FROM prediction_scores WHERE pickem_event_id = ?').bind(pickemEventId).all()).results || [];
  const prevByUser = new Map(prevScores.map(r => [r.user_id, r]));
  const existingAwards = (await env.DB.prepare('SELECT award_key, user_id, tier FROM coin_awards WHERE pickem_event_id = ?').bind(pickemEventId).all()).results || [];
  const existingKeys = new Set(existingAwards.map(a => a.award_key));
  const defs = await loadCoinDefs(env);
  const usernames = await loadUsernames(env, users.map(u => u.userId));

  const existingRun = await env.DB.prepare(
    "SELECT * FROM settlement_runs WHERE pickem_event_id = ? AND input_hash = ? AND ruleset_version = ? AND status = 'COMPLETED' LIMIT 1"
  ).bind(pickemEventId, inputHash, event.ruleset_version).first();

  const previewUsers = [];
  const newAwards = [];
  for (const u of users) {
    const prev = prevByUser.get(u.userId);
    const tier = u.scored.tier;
    const def = tier ? defs.get(tier) : null;
    const key = tier ? awardKeyFor(pickemEventId, tier, u.userId) : null;
    const isNew = !!key && !existingKeys.has(key);
    let award = null;
    if (tier && def) {
      award = { definitionId: def.id, tier, name: def.name, isNew, awardKey: key };
      if (isNew) newAwards.push({ userId: u.userId, username: usernames.get(u.userId) || ('用户' + u.userId), tier, definitionId: def.id, name: def.name, awardKey: key });
    }
    previewUsers.push({
      userId: u.userId,
      username: usernames.get(u.userId) || ('用户' + u.userId),
      score: u.scored.score,
      maxScore: u.scored.maxScore,
      correctCount: u.scored.correctCount,
      wrongCount: u.scored.wrongCount,
      missingCount: u.scored.missingCount,
      voidCount: u.scored.voidCount,
      tier,
      previousScore: prev ? prev.score : null,
      previousTier: prev ? prev.tier : null,
      changed: !prev || prev.score !== u.scored.score || (prev.tier || null) !== (tier || null),
      award
    });
  }

  return {
    ok: true,
    pickemEventId,
    inputHash,
    rulesetVersion: event.ruleset_version,
    drawVersionId,
    maxScore: users.length ? users[0].scored.maxScore : 0,
    alreadySettled: !!existingRun,
    existingRunId: existingRun ? existingRun.id : null,
    thresholds,
    coinRule: built.input.coinRule || null,
    coinAwards,
    tournament: tournament ? { id: tournament.id, name: tournament.name } : null,
    discipline: disc.discipline,
    users: previewUsers,
    newAwards,
    summary: {
      users: previewUsers.length,
      newAwards: newAwards.length,
      tierCounts: countTiers(previewUsers)
    }
  };
}

function countTiers(users) {
  const out = { bronze: 0, silver: 0, gold: 0, diamond: 0, none: 0 };
  for (const u of users) out[u.tier || 'none'] = (out[u.tier || 'none'] || 0) + 1;
  return out;
}

// 执行结算：同一输入重复执行返回既有结果；发币依赖 award_key 唯一键与 OR IGNORE
export async function executeSettlement(env, pickemEventId, { actor, reason, now = new Date().toISOString() } = {}) {
  const built = await buildSettlementInput(env, pickemEventId, { now });
  if (!built.ok) return built;
  const { event, stages, disc, tournament, thresholds, drawVersionId, users, inputHash, rules } = built.input;
  const coinAwards = rules.coinAwards !== false;

  const existing = await env.DB.prepare(
    "SELECT * FROM settlement_runs WHERE pickem_event_id = ? AND input_hash = ? AND ruleset_version = ? AND status = 'COMPLETED' LIMIT 1"
  ).bind(pickemEventId, inputHash, event.ruleset_version).first();
  if (existing) {
    return {
      ok: true, idempotent: true, runId: existing.id,
      summary: parseJson(existing.summary_json, {}),
      inputHash
    };
  }

  const runRes = await env.DB.prepare(
    `INSERT INTO settlement_runs (pickem_event_id, status, input_hash, ruleset_version, draw_version_id, ran_by, trigger_reason, created_at)
     VALUES (?, 'RUNNING', ?, ?, ?, ?, ?, ?)`
  ).bind(
    pickemEventId, inputHash, event.ruleset_version, drawVersionId,
    actor ? (actor.name || String(actor.id || 'admin')) : 'system', reason || null, now
  ).run();
  const runId = runRes.meta.last_row_id;

  try {
    const usernames = await loadUsernames(env, users.map(u => u.userId));
    const defs = await loadCoinDefs(env);
    const prevScores = (await env.DB.prepare('SELECT user_id FROM prediction_scores WHERE pickem_event_id = ?').bind(pickemEventId).all()).results || [];
    const hadScores = prevScores.length > 0;

    // 1) 逐题明细（分批写入，失败后重跑安全）
    const itemStmts = [];
    for (const u of users) {
      for (const d of u.scored.detail) {
        const outcome = d.outcome; // correct | wrong | missing | void
        itemStmts.push(env.DB.prepare(
          `INSERT INTO settlement_items (settlement_run_id, user_id, pickem_event_id, stage_id, match_id, pick_entity_id, actual_winner_id, outcome, is_correct, points, max_points, result_version, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          runId, u.userId, pickemEventId, d.stageId || (d.round != null ? pickemEventId + ':r' + d.round : ''), d.matchId,
          d.pick || null, d.actual || null, outcome, outcome === 'correct' ? 1 : 0,
          d.points || 0, d.maxPoints || 0, d.resultVersion == null ? null : d.resultVersion, now
        ));
      }
    }
    for (let i = 0; i < itemStmts.length; i += 40) {
      await env.DB.batch(itemStmts.slice(i, i + 40));
    }

    // 2) 成绩、发币、活动状态与 run 收尾（同一事务写入）
    const finalStmts = [];
    const awarded = [];
    const existingAwardKeys = new Set(
      ((await env.DB.prepare('SELECT award_key FROM coin_awards WHERE pickem_event_id = ?').bind(pickemEventId).all()).results || []).map(r => r.award_key)
    );
    for (const u of users) {
      const s = u.scored;
      finalStmts.push(env.DB.prepare(
        `INSERT INTO prediction_scores (user_id, pickem_event_id, score, max_score, correct_count, wrong_count, void_count, tier, ruleset_version, draw_version_id, detail_json, settlement_run_id, settled_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, pickem_event_id) DO UPDATE SET
           score=excluded.score, max_score=excluded.max_score, correct_count=excluded.correct_count, wrong_count=excluded.wrong_count,
           void_count=excluded.void_count, tier=excluded.tier, ruleset_version=excluded.ruleset_version,
           draw_version_id=excluded.draw_version_id, detail_json=excluded.detail_json, settlement_run_id=excluded.settlement_run_id, settled_at=excluded.settled_at`
      ).bind(
        u.userId, pickemEventId, s.score, s.maxScore, s.correctCount, s.wrongCount, s.voidCount,
        s.tier || null, event.ruleset_version, drawVersionId, JSON.stringify(s.detail), runId, now
      ));
      if (coinAwards && s.tier && defs.has(s.tier)) {
        const def = defs.get(s.tier);
        const key = awardKeyFor(pickemEventId, s.tier, u.userId);
        if (existingAwardKeys.has(key)) continue; // 修订/重跑不重复发币
        finalStmts.push(env.DB.prepare(
          `INSERT OR IGNORE INTO coin_awards (award_key, user_id, pickem_event_id, tournament_id, discipline, challenge_type, coin_definition_id, tier, score, max_score, ruleset_version, settlement_run_id, awarded_at)
           VALUES (?, ?, ?, ?, ?, 'SINGLE_EVENT', ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          key, u.userId, pickemEventId, disc.tournament_id, disc.discipline, def.id,
          s.tier, s.score, s.maxScore, event.ruleset_version, runId, now
        ));
        existingAwardKeys.add(key);
        awarded.push({ userId: u.userId, username: usernames.get(u.userId) || ('用户' + u.userId), tier: s.tier, definitionId: def.id, awardKey: key });
      }
    }
    const summary = {
      inputHash,
      rulesetVersion: event.ruleset_version,
      drawVersionId,
      users: users.length,
      coinAwards,
      tierCounts: countTiers(users.map(u => ({ tier: u.scored.tier }))),
      awarded: awarded.length,
      awardKeys: awarded.map(a => a.awardKey),
      correction: hadScores
    };
    finalStmts.push(env.DB.prepare(
      "UPDATE pickem_events SET status='SETTLED', settled_at=?, updated_at=? WHERE id=?"
    ).bind(now, now, pickemEventId));
    finalStmts.push(env.DB.prepare(
      "UPDATE settlement_runs SET status='COMPLETED', summary_json=?, finished_at=? WHERE id=?"
    ).bind(JSON.stringify(summary), now, runId));
    finalStmts.push(env.DB.prepare(
      `INSERT INTO admin_audit_logs (actor_user_id, actor_name, action, target_type, target_id, reason, before_json, after_json, created_at)
       VALUES (?, ?, 'settlement.execute', 'pickem_event', ?, ?, ?, ?, ?)`
    ).bind(
      actor && actor.id != null ? actor.id : null, actor && actor.name ? actor.name : 'system',
      pickemEventId, reason || null,
      JSON.stringify({ status: event.status, settledAt: event.settled_at || null }),
      JSON.stringify({ runId, inputHash, users: users.length, awarded: awarded.length, correction: hadScores }),
      now
    ));
    await env.DB.batch(finalStmts);

    return { ok: true, idempotent: false, runId, inputHash, summary, awarded };
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    try {
      await env.DB.prepare("UPDATE settlement_runs SET status='FAILED', summary_json=?, finished_at=? WHERE id=?")
        .bind(JSON.stringify({ error: msg }), new Date().toISOString(), runId).run();
    } catch (e2) {}
    // 并发情况下可能已有同 hash 的成功 run
    const raced = await env.DB.prepare(
      "SELECT * FROM settlement_runs WHERE pickem_event_id = ? AND input_hash = ? AND ruleset_version = ? AND status = 'COMPLETED' LIMIT 1"
    ).bind(pickemEventId, inputHash, event.ruleset_version).first();
    if (raced) return { ok: true, idempotent: true, runId: raced.id, summary: parseJson(raced.summary_json, {}) };
    return { ok: false, code: 'INTERNAL_ERROR', error: '结算失败：' + msg, runId };
  }
}

// 公开排行榜（字段最小化：不返回 user_id / 预测明细）
export async function getLeaderboard(env, pickemEventId, { limit = 100, viewerUserId = null } = {}) {
  // 活动信息与榜单查询互不依赖：并行发出
  const [event, rowsRes] = await Promise.all([
    env.DB.prepare('SELECT id, title, status, ruleset_version FROM pickem_events WHERE id = ?').bind(pickemEventId).first(),
    env.DB.prepare(
      `SELECT s.user_id, s.score, s.max_score, s.correct_count, s.wrong_count, s.void_count, s.tier, s.settled_at, u.username
       FROM prediction_scores s LEFT JOIN users u ON u.id = s.user_id
       WHERE s.pickem_event_id = ?
       ORDER BY s.score DESC, s.correct_count DESC, s.settled_at ASC, s.user_id ASC LIMIT ?`
    ).bind(pickemEventId, Math.min(Math.max(Number(limit) || 100, 1), 200)).all()
  ]);
  if (!event) return { ok: false, code: 'NOT_FOUND', error: '活动不存在' };
  const rows = rowsRes.results || [];
  return {
    ok: true,
    pickemEventId,
    settled: event.status === 'SETTLED',
    entries: rows.map((r, i) => ({
      rank: i + 1,
      username: r.username || ('用户' + r.user_id),
      score: r.score,
      maxScore: r.max_score,
      correctCount: r.correct_count,
      tier: r.tier || null,
      tierLabel: r.tier ? (TIER_LABELS[r.tier] || r.tier) : null,
      isMe: viewerUserId != null && r.user_id === viewerUserId,
      settledAt: r.settled_at
    }))
  };
}

// 公开收藏室图鉴元数据（四级定义 + 示例门槛 + 未启用挑战说明）
export async function getCoinGallery(env) {
  const defs = (await env.DB.prepare("SELECT * FROM coin_definitions WHERE active=1 ORDER BY CASE tier WHEN 'bronze' THEN 1 WHEN 'silver' THEN 2 WHEN 'gold' THEN 3 WHEN 'diamond' THEN 4 ELSE 9 END").all()).results || [];
  return {
    ok: true,
    definitions: defs.map(d => ({
      id: d.id, tier: d.tier, tierLabel: TIER_LABELS[d.tier] || d.tier, name: d.name,
      description: d.description, challengeType: d.challenge_type, assetKey: d.asset_key
    })),
    tierGuide: CS_TIER_GUIDE.map(t => ({ ...t })),
    tierGuideNote: CS_TIER_GUIDE_NOTE,
    pendingChallenges: [
      { key: 'FULL_EVENT', label: '黑红挑战币 · 全项目挑战', status: 'PENDING_DECISION', note: '规则待项目负责人确认，暂未启用' },
      { key: 'TEAM_CHALLENGE', label: '黑红挑战币 · 团体赛挑战', status: 'PENDING_DECISION', note: '规则待项目负责人确认，暂未启用' }
    ]
  };
}

export async function getMyCoins(env, userId) {
  // 4 条查询互不依赖，并行执行以减少我的空间/收藏室接口延迟（生产 D1 每条查询一次网络往返）
  const [rowsRes, defsRes, scoresRes, serialRes] = await Promise.all([
    env.DB.prepare(
      `SELECT ca.*, cd.name AS coin_name, cd.description AS coin_description, cd.asset_key, cd.design_json,
              t.name AS tournament_name, e.title AS event_title
       FROM coin_awards ca
       LEFT JOIN coin_definitions cd ON cd.id = ca.coin_definition_id
       LEFT JOIN tournaments t ON t.id = ca.tournament_id
       LEFT JOIN pickem_events e ON e.id = ca.pickem_event_id
       WHERE ca.user_id = ?
       ORDER BY ca.awarded_at DESC, ca.id DESC`
    ).bind(userId).all(),
    env.DB.prepare("SELECT * FROM coin_definitions WHERE active=1 ORDER BY CASE tier WHEN 'bronze' THEN 1 WHEN 'silver' THEN 2 WHEN 'gold' THEN 3 WHEN 'diamond' THEN 4 ELSE 9 END").all(),
    env.DB.prepare(
      'SELECT pickem_event_id, correct_count, wrong_count, void_count, max_score FROM prediction_scores WHERE user_id = ?'
    ).bind(userId).all(),
    // 授予编号：同一场赛事内，按「首次提交预测的时间」先后排序（早提交者编号更小）；
    // 非发币记录自增 ID（后者会因重置/测试跳号）。同一站内唯一，未获奖者不占用发币编号。
    env.DB.prepare(
      `SELECT ca.id AS id, ROW_NUMBER() OVER (
          PARTITION BY ca.pickem_event_id
          ORDER BY COALESCE(pm.first_submit, ca.awarded_at) ASC, ca.id ASC
        ) AS serial
       FROM coin_awards ca
       LEFT JOIN (
         SELECT pickem_event_id, user_id, MIN(created_at) AS first_submit
         FROM predictions GROUP BY pickem_event_id, user_id
       ) pm ON pm.pickem_event_id = ca.pickem_event_id AND pm.user_id = ca.user_id`
    ).all()
  ]);
  const rows = (rowsRes && rowsRes.results) || [];
  const defs = (defsRes && defsRes.results) || [];
  const scores = (scoresRes && scoresRes.results) || [];
  const scoreByEvent = new Map(scores.map(s => [s.pickem_event_id, s]));
  const serialRows = (serialRes && serialRes.results) || [];
  const serialByAward = new Map(serialRows.map(r => [r.id, Number(r.serial)]));

  return {
    ok: true,
    awards: rows.map(r => {
      const s = scoreByEvent.get(r.pickem_event_id);
      const isBeta = r.challenge_type === 'BETA_TEST' || r.tier === 'beta';
      return {
        awardId: r.id,
        serial: serialByAward.has(r.id) ? serialByAward.get(r.id) : null,
        awardKey: r.award_key,
        tier: r.tier,
        tierLabel: isBeta ? 'Beta' : (TIER_LABELS[r.tier] || r.tier),
        name: isBeta ? 'Beta 测试纪念币' : (r.coin_name || '纪念币'),
        description: isBeta ? '2026-12-25 参与羽一把 Beta 测试的限定纪念币（黑红模板，每账号限一枚）' : (r.coin_description || null),
        assetKey: isBeta ? 'coin-beta' : (r.asset_key || ('coin-' + r.tier)),
        design: parseJson(r.design_json, null),
        challengeType: r.challenge_type,
        tournamentId: r.tournament_id,
        tournamentName: isBeta ? '羽一把 Beta 测试 · 2026-12-25' : (r.tournament_name || '未知赛事'),
        eventTitle: isBeta ? 'Beta 测试限定' : (r.event_title || null),
        discipline: r.discipline,
        score: r.score,
        maxScore: r.max_score,
        correctCount: s ? s.correct_count : null,
        wrongCount: s ? s.wrong_count : null,
        voidCount: s ? s.void_count : null,
        rulesetVersion: r.ruleset_version,
        settlementRunId: r.settlement_run_id,
        awardedAt: r.awarded_at
      };
    }),
    definitions: defs.map(d => ({
      id: d.id, tier: d.tier, tierLabel: TIER_LABELS[d.tier] || d.tier, name: d.name,
      description: d.description, challengeType: d.challenge_type, assetKey: d.asset_key
    })),
    tierGuide: CS_TIER_GUIDE.map(t => ({ ...t })),
    tierGuideNote: CS_TIER_GUIDE_NOTE,
    pendingChallenges: [
      { key: 'FULL_EVENT', label: '黑红挑战币 · 全项目挑战', status: 'PENDING_DECISION', note: '规则待项目负责人确认，暂未启用' },
      { key: 'TEAM_CHALLENGE', label: '黑红挑战币 · 团体赛挑战', status: 'PENDING_DECISION', note: '规则待项目负责人确认，暂未启用' }
    ]
  };
}

export async function getAwardDetail(env, userId, awardId) {
  const r = await env.DB.prepare(
    `SELECT ca.*, cd.name AS coin_name, cd.description AS coin_description, cd.asset_key, cd.design_json,
            t.name AS tournament_name, e.title AS event_title, e.ruleset_version AS event_ruleset, e.rules_json
     FROM coin_awards ca
     LEFT JOIN coin_definitions cd ON cd.id = ca.coin_definition_id
     LEFT JOIN tournaments t ON t.id = ca.tournament_id
     LEFT JOIN pickem_events e ON e.id = ca.pickem_event_id
     WHERE ca.id = ? AND ca.user_id = ?`
  ).bind(awardId, userId).first();
  if (!r) return { ok: false, code: 'NOT_FOUND', error: '纪念币不存在' };
  const score = await env.DB.prepare(
    'SELECT * FROM prediction_scores WHERE user_id = ? AND pickem_event_id = ?'
  ).bind(userId, r.pickem_event_id).first();
  const run = await env.DB.prepare('SELECT id, status, input_hash, ruleset_version, finished_at, trigger_reason FROM settlement_runs WHERE id = ?').bind(r.settlement_run_id).first();
  const rules = parseJson(r.rules_json, null);
  const serialRow = await env.DB.prepare(
    `SELECT serial FROM (
       SELECT ca.id AS id, ROW_NUMBER() OVER (
           PARTITION BY ca.pickem_event_id
           ORDER BY COALESCE(pm.first_submit, ca.awarded_at) ASC, ca.id ASC
         ) AS serial
       FROM coin_awards ca
       LEFT JOIN (
         SELECT pickem_event_id, user_id, MIN(created_at) AS first_submit
         FROM predictions GROUP BY pickem_event_id, user_id
       ) pm ON pm.pickem_event_id = ca.pickem_event_id AND pm.user_id = ca.user_id
     ) WHERE id = ?`
  ).bind(awardId).first();
  const isBeta = r.challenge_type === 'BETA_TEST' || r.tier === 'beta';
  return {
    ok: true,
    award: {
      awardId: r.id,
      serial: serialRow ? Number(serialRow.serial) : null,
      awardKey: r.award_key,
      tier: r.tier,
      tierLabel: isBeta ? 'Beta' : (TIER_LABELS[r.tier] || r.tier),
      name: isBeta ? 'Beta 测试纪念币' : (r.coin_name || '纪念币'),
      description: isBeta ? '2026-12-25 参与羽一把 Beta 测试的限定纪念币（黑红模板，每账号限一枚）' : (r.coin_description || null),
      assetKey: isBeta ? 'coin-beta' : (r.asset_key || ('coin-' + r.tier)),
      challengeType: r.challenge_type,
      tournamentId: r.tournament_id,
      tournamentName: isBeta ? '羽一把 Beta 测试 · 2026-12-25' : (r.tournament_name || '未知赛事'),
      eventTitle: isBeta ? 'Beta 测试限定' : (r.event_title || null),
      discipline: r.discipline,
      score: r.score,
      maxScore: r.max_score,
      rulesetVersion: r.ruleset_version,
      settlementRunId: r.settlement_run_id,
      awardedAt: r.awarded_at,
      basis: {
        correctCount: isBeta ? null : (score ? score.correct_count : null),
        wrongCount: isBeta ? null : (score ? score.wrong_count : null),
        voidCount: isBeta ? null : (score ? score.void_count : null),
        maxScore: isBeta ? null : (score ? score.max_score : null),
        thresholds: rules && Array.isArray(rules.thresholds) ? rules.thresholds : SAMPLE_THRESHOLDS,
        coinRule: rules && rules.coinRule ? rules.coinRule : null,
        formula: rules ? rules.formula || null : null,
        settlementRun: isBeta ? null : (run ? {
          id: run.id, status: run.status, inputHash: run.input_hash, rulesetVersion: run.ruleset_version,
          finishedAt: run.finished_at, triggerReason: run.trigger_reason
        } : null)
      }
    }
  };
}

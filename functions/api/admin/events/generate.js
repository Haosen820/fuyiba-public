// 管理员 · 赛事生成器（Beta 测试用一键造赛工具）
// POST /api/admin/events/generate
//   action=create            一键创建赛事 + 签表 + 赛果（可选）+ 羽坛预言活动与阶段
//   action=simulate-results  一键模拟赛果（按种子/随机），回写全部场次并立即锁盘
//   action=lock              立即锁盘（截止预测，不改赛果/不结算）
//   action=settle            提前锁盘并结算（生成器/练习场活动若赛果未完成会先自动按种子模拟赛果）
//   action=update            修改活动标题 / 全部阶段截止时间
//   action=reset             一键清空预测/成绩/纪念币并重新开放活动
//   action=delete            删除赛事生成器创建的测试赛事（连同签表、赛果、预测、成绩与纪念币）
import { requireAdmin, readJsonBody, apiError, logError } from '../../_tc/http.js';
import { json } from '../../_lib.js';
import {
  FORMAT_KNOCKOUT, FORMAT_GROUP_KNOCKOUT, FORMAT_TEAM_LEAGUE_KNOCKOUT,
  GROUP_KNOCKOUT_SPEC, TEAM_LEAGUE_KNOCKOUT_SPEC, normalizeFormat, teamSpecFrom, groupLabel,
  defaultRuleset, stageWeightsFor, validateDrawInput, resolveBracket, canonicalJson, sha256Hex,
  roundsForSize, teamKnockoutTieCount, isBye
} from '../../_tc/rules.js';
import { approveDrawVersion } from '../../_tc/sync.js';
import { executeSettlement } from '../../_tc/settlement.js';

function parseJson(text, fallback = null) {
  try { return text ? JSON.parse(text) : fallback; } catch (e) { return fallback; }
}

// 活动可定制选项（创建与修改共用）：发币开关 / 列表隐藏 / 提交后是否可改 / 提示文案 / 练习场模式
const RULE_OPTION_KEYS = ['coinAwards', 'unlisted', 'allowEdit', 'notice', 'simulationMode'];
function applyEventOptions(rules, body, { defaults = false } = {}) {
  if (body.coinAwards !== undefined) rules.coinAwards = body.coinAwards !== false;
  if (body.unlisted !== undefined) rules.unlisted = body.unlisted === true;
  if (body.allowEdit !== undefined) rules.allowEdit = body.allowEdit !== false;
  if (body.notice !== undefined) {
    const n = String(body.notice == null ? '' : body.notice).trim().slice(0, 200);
    if (n) rules.notice = n; else delete rules.notice;
  }
  if (body.simulationMode !== undefined || defaults) rules.mode = body.simulationMode === false ? 'standard' : 'simulation';
  return rules;
}

function seedSlotOrder(n) {
  let arr = [1];
  let size = 1;
  while (size < n) {
    size *= 2;
    const next = [];
    for (const s of arr) { next.push(s); next.push(size + 1 - s); }
    arr = next;
  }
  return arr;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function quickHash(str) {
  let h = 2166136261 >>> 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(36);
}

function buildTeamLeagueTies(teamIds) {
  const ties = [];
  let pos = 0;
  for (let g = 0; g < 3; g++) {
    const base = g * 8;
    const rounds = [
      [[0, 1], [2, 3], [4, 5], [6, 7]],
      [[0, 2], [1, 3], [4, 6], [5, 7]],
      [[0, 3], [1, 2], [4, 7], [5, 6]]
    ];
    for (let md = 0; md < 3; md++) {
      for (const [a, b] of rounds[md]) {
        ties.push({ position: pos++, group: groupLabel(g), matchday: md + 1, teamA: teamIds[base + a], teamB: teamIds[base + b] });
      }
    }
  }
  return ties;
}

function buildSnapshot({ format, drawSize, slots, seeds, leagueTies }) {
  const base = {
    format, drawSize,
    slots: slots.map((entityId, i) => ({ slot: i, entityId, seed: seeds[i] })),
    seeds, schedule: [], sourceLabel: 'admin-generator'
  };
  if (format === FORMAT_GROUP_KNOCKOUT) {
    Object.assign(base, {
      formatLabel: GROUP_KNOCKOUT_SPEC.formatLabel,
      groupCount: GROUP_KNOCKOUT_SPEC.groupCount,
      groupSize: GROUP_KNOCKOUT_SPEC.groupSize,
      qualifiersPerGroup: GROUP_KNOCKOUT_SPEC.qualifiersPerGroup,
      knockoutSize: GROUP_KNOCKOUT_SPEC.knockoutSize
    });
  }
  if (format === FORMAT_TEAM_LEAGUE_KNOCKOUT) {
    const spec = teamSpecFrom({});
    Object.assign(base, {
      formatLabel: TEAM_LEAGUE_KNOCKOUT_SPEC.formatLabel,
      groupCount: spec.groupCount, groupSize: spec.groupSize, tiesPerTeam: spec.tiesPerTeam,
      leagueDisciplines: spec.leagueDisciplines, leagueTieSize: spec.leagueTieSize,
      qualifiersTotal: spec.qualifiersTotal, knockoutSize: spec.knockoutSize, knockoutByes: spec.knockoutByes,
      knockoutDisciplines: spec.knockoutDisciplines, knockoutTieSize: spec.knockoutTieSize,
      knockoutWinsNeeded: spec.knockoutWinsNeeded, tieWinBonusPoints: spec.tieWinBonusPoints,
      leagueWeight: spec.leagueWeight, knockoutWeights: spec.knockoutWeights,
      leagueTies
    });
  }
  return base;
}

// 一键模拟完整赛果；mode='seed' 优先种子（低种子序号）获胜，mode='random' 随机
function simulateAllResults({ disciplineId, snapshot, mode = 'random' }) {
  const format = normalizeFormat(snapshot.format);
  const slots = snapshot.slots.map(s => s.entityId);
  const seeds = snapshot.seeds || slots.map((_, i) => i + 1);
  const seedMap = new Map(snapshot.slots.map(s => [s.entityId, s.seed != null ? Number(s.seed) : 999]));
  const seedOrder = new Map(slots.map((id, i) => [id, i]));
  const pick = (a, b) => {
    if (!a) return b;
    if (!b) return a;
    if (mode === 'random') return Math.random() < 0.5 ? a : b;
    const sa = seedMap.get(a) != null ? seedMap.get(a) : (seedOrder.get(a) != null ? seedOrder.get(a) + 1 : 999);
    const sb = seedMap.get(b) != null ? seedMap.get(b) : (seedOrder.get(b) != null ? seedOrder.get(b) + 1 : 999);
    return sa <= sb ? a : b;
  };
  const scoreStr = '21-18 21-15';
  const results = [];
  const resolve = (res) => resolveBracket({ disciplineId, slots, seeds, format, teamConfig: snapshot, results: res });
  let resolved = resolve(results);
  if (!resolved.ok) throw Object.assign(new Error(resolved.error || '签表推演失败'), { code: resolved.code || 'RESOLVE_FAILED' });

  if (format === FORMAT_TEAM_LEAGUE_KNOCKOUT) {
    const spec = teamSpecFrom(snapshot);
    for (const m of resolved.matches.filter(x => x.round === 0)) {
      if (!m.sideA || !m.sideB) continue;
      results.push({ round: 0, position: m.position, status: 'FINAL', winnerEntityId: pick(m.sideA, m.sideB), score: scoreStr, resolution: 'normal' });
    }
    resolved = resolve(results);
    if (!resolved.ok) throw new Error(resolved.error);
    for (let round = 1; round <= 4; round++) {
      const tieCount = teamKnockoutTieCount(round, spec);
      for (let ti = 0; ti < tieCount; ti++) {
        const first = resolved.matches.find(m => Number(m.round) === round && Number(m.position) === ti * spec.knockoutTieSize);
        if (!first || !first.sideA || !first.sideB) continue;
        let wa = 0, wb = 0;
        for (let k = 0; k < spec.knockoutTieSize; k++) {
          if (wa >= spec.knockoutWinsNeeded || wb >= spec.knockoutWinsNeeded) break;
          const w = pick(first.sideA, first.sideB);
          results.push({ round, position: ti * spec.knockoutTieSize + k, status: 'FINAL', winnerEntityId: w, score: scoreStr, resolution: 'normal' });
          if (w === first.sideA) wa++; else wb++;
        }
      }
      resolved = resolve(results);
      if (!resolved.ok) throw new Error(resolved.error);
    }
  } else if (format === FORMAT_GROUP_KNOCKOUT) {
    for (const m of resolved.matches.filter(x => x.round === 0)) {
      if (!m.sideA || !m.sideB) continue;
      results.push({ round: 0, position: m.position, status: 'FINAL', winnerEntityId: pick(m.sideA, m.sideB), score: scoreStr, resolution: 'normal' });
    }
    resolved = resolve(results);
    if (!resolved.ok) throw new Error(resolved.error);
    for (let round = 1; round <= 4; round++) {
      for (const m of resolved.matches.filter(x => Number(x.round) === round)) {
        if (!m.sideA || !m.sideB) continue;
        results.push({ round, position: m.position, status: 'FINAL', winnerEntityId: pick(m.sideA, m.sideB), score: scoreStr, resolution: 'normal' });
      }
      resolved = resolve(results);
      if (!resolved.ok) throw new Error(resolved.error);
    }
  } else {
    const R = roundsForSize(slots.length);
    for (let round = 1; round <= R; round++) {
      for (const m of resolved.matches.filter(x => Number(x.round) === round)) {
        if (m.status === 'BYE' || !m.sideA || !m.sideB) continue;
        results.push({ round, position: m.position, status: 'FINAL', winnerEntityId: pick(m.sideA, m.sideB), score: scoreStr, resolution: 'normal' });
      }
      resolved = resolve(results);
      if (!resolved.ok) throw new Error(resolved.error);
    }
  }
  return resolved.matches;
}

async function writeMatchRows(env, disciplineId, drawVersionId, matches, now) {
  const delResults = env.DB.prepare('DELETE FROM match_results WHERE match_id LIKE ?').bind(disciplineId + ':%');
  const delMatches = env.DB.prepare('DELETE FROM matches WHERE discipline_id = ?').bind(disciplineId);
  await env.DB.batch([delResults, delMatches]);
  const ins = env.DB.prepare(
    `INSERT INTO matches (id, discipline_id, round, position, side_a, side_b, status, resolution, winner_id, loser_id, score, scheduled_at, source, source_updated_at, result_version, draw_version_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const stmts = matches.map(m => ins.bind(
    m.id, disciplineId, m.round, m.position, m.sideA || null, m.sideB || null, m.status, m.resolution || null,
    m.winnerId || null, m.loserId || null, m.score || null, m.scheduledAt || null, 'generator', now,
    (m.status === 'FINAL' || m.status === 'REVISED') ? 1 : 0, drawVersionId, now
  ));
  for (let i = 0; i < stmts.length; i += 40) await env.DB.batch(stmts.slice(i, i + 40));
}

async function audit(env, actor, action, targetType, targetId, reason, after, now) {
  try {
    await env.DB.prepare(
      `INSERT INTO admin_audit_logs (actor_user_id, actor_name, action, target_type, target_id, reason, before_json, after_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`
    ).bind(actor.id != null ? actor.id : null, actor.name || 'admin', action, targetType, targetId, reason || null, JSON.stringify(after || {}), now).run();
  } catch (e) { /* 审计失败不阻断生成 */ }
}

async function handleCreate(env, actor, body) {
  const now = new Date().toISOString();
  const nowMs = Date.now();
  const name = String(body.name || '').trim().slice(0, 80);
  if (!name) return { ok: false, code: 'VALIDATION_FAILED', error: '请填写赛事名称' };
  const format = normalizeFormat(body.format);
  const isGroup = format === FORMAT_GROUP_KNOCKOUT;
  const isTeam = format === FORMAT_TEAM_LEAGUE_KNOCKOUT;
  const discipline = isTeam ? 'TEAM' : 'MS';
  const baseSize = isGroup ? 48 : (isTeam ? 24 : Number(body.drawSize) || 32);
  if (!isTeam && !isGroup && ![32, 64].includes(baseSize)) {
    return { ok: false, code: 'VALIDATION_FAILED', error: '单败淘汰签表人数支持 32 / 64（对应 CS 式 3 阶段过关）' };
  }
  const drawSize = isGroup ? 48 : (isTeam ? 24 : baseSize);
  const inputPlayers = Array.isArray(body.players) ? body.players : [];
  if (inputPlayers.length !== drawSize) {
    return { ok: false, code: 'VALIDATION_FAILED', error: `${isGroup ? '小组赛制' : (isTeam ? '团体赛制' : '淘汰赛')}需要选择 ${drawSize} 个${isTeam ? '队伍' : '球员'}（当前 ${inputPlayers.length} 个）` };
  }
  const seedMode = body.seedMode === 'random' ? 'random' : 'order';
  let ordered = inputPlayers.map((p, i) => ({
    id: p && p.id ? String(p.id) : '',
    sid: p && p.sid != null ? p.sid : (p && p._sid != null ? p._sid : null),
    name: String((p && (p.name || p.displayName)) || '').trim(),
    nameEn: p && p.nameEn ? String(p.nameEn) : null,
    country: p && (p.country || p.association) ? String(p.country || p.association) : null,
    key: i
  }));
  if (ordered.some(p => !p.name)) return { ok: false, code: 'VALIDATION_FAILED', error: '存在未填写名称的参赛者' };
  if (new Set(ordered.map(p => p.name)).size !== ordered.length) {
    return { ok: false, code: 'VALIDATION_FAILED', error: '参赛者名称不能重复' };
  }
  if (seedMode === 'random') ordered = shuffle(ordered);

  // 统一生成实体 ID
  const usedIds = new Set();
  const stamp = quickHash(name + '|' + nowMs);
  ordered = ordered.map((p, idx) => {
    let entityId = p.id;
    if (!entityId) {
      if (isTeam) entityId = `gen-team-${stamp}-${idx + 1}`;
      else if (p.sid != null) entityId = `fy-${p.sid}`;
      else entityId = `gen-p-${stamp}-${idx + 1}`;
    }
    if (usedIds.has(entityId)) entityId = `${entityId}-${idx + 1}`;
    usedIds.add(entityId);
    return { ...p, entityId };
  });

  const tournamentId = `tc-gen-${nowMs.toString(36)}${quickHash(name + ordered.map(p => p.entityId).join(',')).slice(0, 3)}`;
  const disciplineId = `${tournamentId}:${discipline.toLowerCase()}`;
  const versionId = `${disciplineId}:v1`;
  const pickemSeed = body.slug ? String(body.slug).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32) : '';
  let pickemId = `pickem-${pickemSeed || ('gen-' + nowMs.toString(36))}`;
  const existsPk = await env.DB.prepare('SELECT id FROM pickem_events WHERE id = ?').bind(pickemId).first();
  if (existsPk) pickemId = `${pickemId}-${quickHash(now + name).slice(0, 4)}`;

  // 1) 实体
  const entStmts = ordered.map(p => env.DB.prepare(
    `INSERT INTO entities (id, kind, display_name, name_en, country, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name, name_en=COALESCE(excluded.name_en, entities.name_en),
       country=COALESCE(excluded.country, entities.country), updated_at=excluded.updated_at`
  ).bind(p.entityId, isTeam ? 'team' : 'player', p.name, p.nameEn, p.country, now, now));

  // 2) 签位：淘汰赛用标准种子位序（1 号与 2 号分居上下半区），小组/团体按顺序落位
  let slotPlayers;
  if (format === FORMAT_KNOCKOUT) {
    const order = seedSlotOrder(drawSize);
    slotPlayers = order.map(seedNo => ({ ...ordered[seedNo - 1], seed: seedNo }));
  } else {
    slotPlayers = ordered.map((p, i) => ({ ...p, seed: i + 1 }));
  }
  const slotsIds = slotPlayers.map(p => p.entityId);
  const seeds = slotPlayers.map(p => p.seed);
  const leagueTies = isTeam ? buildTeamLeagueTies(slotsIds) : null;
  const snapshot = buildSnapshot({ format, drawSize, slots: slotsIds, seeds, leagueTies });
  const validation = validateDrawInput({
    discipline, drawSize, slots: slotsIds, seeds, format,
    teamConfig: isTeam ? snapshot : null
  });
  if (!validation.ok) {
    return { ok: false, code: 'VALIDATION_FAILED', error: validation.errors.join('；') || '签表校验失败' };
  }
  const drawHash = await sha256Hex(canonicalJson({ format, slots: snapshot.slots.map(s => [s.entityId, s.seed]), leagueTies }));

  // 3) 赛事 / 项目
  const startDate = String(body.startDate || now.slice(0, 10)).slice(0, 10);
  const endDate = String(body.endDate || startDate).slice(0, 10);
  const level = String(body.level || '自定义赛事').slice(0, 40);
  const venue = String(body.venue || '').slice(0, 60) || null;
  const city = String(body.city || '').slice(0, 40) || null;
  const country = String(body.country || '中国').slice(0, 40) || null;
  const tStatusFinal = body.resultMode === 'seed' || body.resultMode === 'random';

  const stmts = [
    ...entStmts,
    env.DB.prepare(
      `INSERT INTO tournaments (id, name, name_en, level, venue, city, country, start_date, end_date, status, data_status,
         source_provider, source_event_id, source_updated_at, last_synced_at, created_at, updated_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'verified', 'generator', ?, ?, ?, ?, ?)`
    ).bind(tournamentId, name, level, venue, city, country, startDate, endDate, tStatusFinal ? 'COMPLETED' : 'SCHEDULED', tournamentId, now, now, now, now),
    env.DB.prepare(
      `INSERT INTO tournament_disciplines (id, tournament_id, discipline, draw_size, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(disciplineId, tournamentId, discipline, drawSize, tStatusFinal ? 'COMPLETED' : 'SCHEDULED', now, now),
    env.DB.prepare(
      `INSERT INTO draw_versions (id, discipline_id, version, status, source_hash, snapshot_json, validation_json, import_note, created_by, created_at)
       VALUES (?, ?, 1, 'IMPORTED', ?, ?, ?, 'admin-generator', ?, ?)`
    ).bind(versionId, disciplineId, drawHash, JSON.stringify(snapshot), JSON.stringify(validation), actor.name || 'admin', now)
  ];
  await env.DB.batch(stmts);

  // 4) 审核发布签表（生成 matches 骨架）
  const approved = await approveDrawVersion(env, {
    versionId, actor, reason: body.reason || '赛事生成器：一键创建并发布', now
  });
  if (!approved.ok) return { ok: false, code: approved.code || 'APPROVE_FAILED', error: approved.error || '签表发布失败' };

  // 5) 可选：一键模拟赛果
  let finalMatches = null;
  if (tStatusFinal) {
    const mode = body.resultMode === 'seed' ? 'seed' : 'random';
    finalMatches = simulateAllResults({ disciplineId, snapshot, mode });
    await writeMatchRows(env, disciplineId, versionId, finalMatches, now);
    await env.DB.batch([
      env.DB.prepare("UPDATE tournaments SET status='COMPLETED', updated_at=? WHERE id=?").bind(now, tournamentId),
      env.DB.prepare("UPDATE tournament_disciplines SET status='COMPLETED', updated_at=? WHERE id=?").bind(now, disciplineId)
    ]);
  }

  // 6) 羽坛预言活动 + 阶段（三阶段照搬 CS：每阶段一半过关）
  const rules = defaultRuleset(drawSize, format);
  applyEventOptions(rules, body, { defaults: true });
  rules.generator = true;
  const title = String(body.pickemTitle || (name + ' · 羽坛预言')).slice(0, 100);
  const stagesDef = stageWeightsFor(format, drawSize) || [];
  const opensAt = new Date(nowMs - 60 * 1000).toISOString();
  let locksAt = body.lockAt ? new Date(body.lockAt).toISOString() : new Date(nowMs + 7 * 24 * 3600 * 1000).toISOString();
  if (Number.isNaN(new Date(locksAt).getTime())) locksAt = new Date(nowMs + 7 * 24 * 3600 * 1000).toISOString();

  const pkStmts = [
    env.DB.prepare(
      `INSERT INTO pickem_events (id, tournament_id, discipline_id, title, ruleset_version, rules_json, status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'PUBLISHED', ?, ?, ?)`
    ).bind(pickemId, tournamentId, disciplineId, title, rules.rulesetVersion, JSON.stringify(rules), actor.name || 'admin', now, now)
  ];
  for (const st of stagesDef) {
    pkStmts.push(env.DB.prepare(
      `INSERT INTO pickem_stages (id, pickem_event_id, round, name, weight, opens_at, locks_at, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(`${pickemId}:r${st.round}`, pickemId, st.round, st.name, st.weight, opensAt, locksAt, st.round));
  }
  await env.DB.batch(pkStmts);
  await audit(env, actor, 'generator.create', 'pickem_event', pickemId, body.reason || '赛事生成器：一键创建并发布', {
    tournamentId, disciplineId, format, drawSize, blocks: title, resultMode: body.resultMode || 'none', lockAt: locksAt
  }, now);

  const count = finalMatches ? finalMatches.length : (approved.matches || 0);
  return {
    ok: true,
    tournamentId, disciplineId, drawVersionId: versionId, pickemEventId: pickemId,
    title, format, drawSize, matchCount: count, lockAt: locksAt,
    pickemUrl: `#/pickem/${encodeURIComponent(pickemId)}`,
    eventUrl: `#/event/${encodeURIComponent(tournamentId)}`
  };
}

async function loadGenerated(env, pickemEventId) {
  const e = await env.DB.prepare('SELECT * FROM pickem_events WHERE id = ?').bind(pickemEventId).first();
  if (!e) return { ok: false, code: 'NOT_FOUND', error: '活动不存在' };
  const disc = await env.DB.prepare('SELECT * FROM tournament_disciplines WHERE id = ?').bind(e.discipline_id).first();
  if (!disc || !disc.current_draw_version_id) return { ok: false, code: 'DRAW_NOT_PUBLISHED', error: '签表尚未发布' };
  const dv = await env.DB.prepare('SELECT * FROM draw_versions WHERE id = ?').bind(disc.current_draw_version_id).first();
  const snapshot = JSON.parse(dv.snapshot_json || '{}');
  return { ok: true, event: e, disc, dv, snapshot };
}

async function handleSimulateResults(env, actor, body) {
  const loaded = await loadGenerated(env, String(body.pickemEventId || ''));
  if (!loaded.ok) return loaded;
  const { event, disc, dv, snapshot } = loaded;
  if (event.status === 'SETTLED') return { ok: false, code: 'EVENT_SETTLED', error: '活动已结算，不能再改赛果；请先一键重置' };
  const now = new Date().toISOString();
  const mode = body.resultMode === 'seed' ? 'seed' : 'random';
  let matches;
  try {
    matches = simulateAllResults({ disciplineId: disc.id, snapshot, mode });
  } catch (e) {
    return { ok: false, code: 'SIMULATE_FAILED', error: e.message || '模拟赛果失败' };
  }
  // 一键模拟赛果会立即锁定全部阶段（防止赛果写入后仍可修改预测）
  await env.DB.prepare('UPDATE pickem_stages SET locks_at = ? WHERE pickem_event_id = ? AND locks_at > ?').bind(now, event.id, now).run();
  await writeMatchRows(env, disc.id, dv.id, matches, now);
  await env.DB.batch([
    env.DB.prepare("UPDATE tournaments SET status='COMPLETED', updated_at=? WHERE id=?").bind(now, disc.tournament_id),
    env.DB.prepare("UPDATE tournament_disciplines SET status='COMPLETED', updated_at=? WHERE id=?").bind(now, disc.id)
  ]);
  await audit(env, actor, 'generator.simulate_results', 'pickem_event', event.id, body.reason || '赛事生成器：一键模拟赛果', { mode, matches: matches.length }, now);
  return { ok: true, matchCount: matches.length, mode };
}

async function handleSettle(env, actor, body) {
  const pickemEventId = String(body.pickemEventId || '');
  const e = await env.DB.prepare('SELECT * FROM pickem_events WHERE id = ?').bind(pickemEventId).first();
  if (!e) return { ok: false, code: 'NOT_FOUND', error: '活动不存在' };
  const now = new Date().toISOString();
  if (e.status === 'SETTLED') {
    const res = await executeSettlement(env, pickemEventId, { actor, reason: body.reason || '赛事生成器：结算', now });
    return res;
  }
  const loaded = await loadGenerated(env, pickemEventId);
  if (!loaded.ok) return loaded;
  const { disc, dv, snapshot } = loaded;
  // 提前结算第一步：立即锁定全部阶段（不等原定截止时间）
  await env.DB.prepare('UPDATE pickem_stages SET locks_at = ? WHERE pickem_event_id = ? AND locks_at > ?').bind(now, pickemEventId, now).run();
  // 提前结算第二步：生成器/练习场活动若赛果还没完成（或没生成），先按种子自动模拟完整赛果
  const rules = parseJson(e.rules_json, {}) || {};
  const matches = (await env.DB.prepare('SELECT * FROM matches WHERE discipline_id = ? ORDER BY round, position').bind(disc.id).all()).results || [];
  const pending = matches.filter(m => !isBye(m) && m.status !== 'FINAL' && m.status !== 'REVISED' && m.status !== 'VOID');
  let autoSimulated = false;
  if (!matches.length || pending.length) {
    if (!(rules.generator || rules.mode === 'simulation')) {
      return { ok: false, code: 'RESULT_PENDING', error: '存在未确认赛果的场次，暂缓结算' };
    }
    let finalMatches;
    try {
      // 默认随机模拟：避免「高种子必胜」时所有人点快捷填充都能拿满分；需要按种子可在结算前先点「模拟赛果（按种子）」
      finalMatches = simulateAllResults({ disciplineId: disc.id, snapshot, mode: body.resultMode === 'seed' ? 'seed' : 'random' });
    } catch (err) {
      return { ok: false, code: 'SIMULATE_FAILED', error: err.message || '模拟赛果失败' };
    }
    await writeMatchRows(env, disc.id, dv.id, finalMatches, now);
    await env.DB.batch([
      env.DB.prepare("UPDATE tournaments SET status='COMPLETED', updated_at=? WHERE id=?").bind(now, disc.tournament_id),
      env.DB.prepare("UPDATE tournament_disciplines SET status='COMPLETED', updated_at=? WHERE id=?").bind(now, disc.id)
    ]);
    autoSimulated = true;
  }
  await env.DB.prepare('UPDATE pickem_events SET updated_at = ? WHERE id = ?').bind(now, pickemEventId).run();
  const res = await executeSettlement(env, pickemEventId, { actor, reason: body.reason || '赛事生成器：一键锁盘结算', now });
  if (res.ok) {
    await audit(env, actor, 'generator.settle', 'pickem_event', pickemEventId, body.reason || '赛事生成器：一键锁盘结算', { runId: res.runId, idempotent: !!res.idempotent, autoSimulated }, now);
  } else if (res.code === 'NO_PREDICTIONS') {
    return { ...res, error: '还没有任何玩家提交预测，无法结算；请先用玩家账号提交预测，或删除/重置该测试活动' };
  }
  return res;
}

async function handleLock(env, actor, body) {
  const pickemEventId = String(body.pickemEventId || '');
  const e = await env.DB.prepare('SELECT * FROM pickem_events WHERE id = ?').bind(pickemEventId).first();
  if (!e) return { ok: false, code: 'NOT_FOUND', error: '活动不存在' };
  if (e.status === 'SETTLED') return { ok: false, code: 'EVENT_SETTLED', error: '活动已结算，无需再锁盘' };
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('UPDATE pickem_stages SET locks_at = ? WHERE pickem_event_id = ? AND locks_at > ?').bind(now, pickemEventId, now),
    env.DB.prepare('UPDATE pickem_events SET updated_at = ? WHERE id = ?').bind(now, pickemEventId)
  ]);
  await audit(env, actor, 'generator.lock', 'pickem_event', pickemEventId, body.reason || '赛事生成器：立即锁盘', { lockedAt: now }, now);
  return { ok: true, lockedAt: now };
}

async function handleUpdate(env, actor, body) {
  const pickemEventId = String(body.pickemEventId || '');
  const e = await env.DB.prepare('SELECT * FROM pickem_events WHERE id = ?').bind(pickemEventId).first();
  if (!e) return { ok: false, code: 'NOT_FOUND', error: '活动不存在' };
  const now = new Date().toISOString();
  let title = null, lockAt = null, tournamentName = null;
  if (body.title != null) {
    title = String(body.title).trim().slice(0, 100);
    if (!title) return { ok: false, code: 'VALIDATION_FAILED', error: '活动标题不能为空' };
  }
  if (body.tournamentName != null) {
    tournamentName = String(body.tournamentName).trim().slice(0, 80);
    if (!tournamentName) return { ok: false, code: 'VALIDATION_FAILED', error: '赛事名称不能为空' };
  }
  if (body.lockAt != null && body.lockAt !== '') {
    const d = new Date(body.lockAt);
    if (Number.isNaN(d.getTime())) return { ok: false, code: 'VALIDATION_FAILED', error: '截止时间格式不正确' };
    lockAt = d.toISOString();
  }
  const optionTouched = RULE_OPTION_KEYS.some(k => body[k] !== undefined);
  const ruleLockTouched = ['coinAwards', 'allowEdit', 'simulationMode'].some(k => body[k] !== undefined);
  if (e.status === 'SETTLED' && (lockAt || ruleLockTouched)) {
    return { ok: false, code: 'EVENT_SETTLED', error: '活动已结算，请先重置或删除后再修改截止时间/发币/预测规则' };
  }
  if (!title && !tournamentName && !lockAt && !optionTouched) return { ok: false, code: 'VALIDATION_FAILED', error: '没有需要修改的内容' };
  const rules = parseJson(e.rules_json, {}) || {};
  if (optionTouched) applyEventOptions(rules, body);
  const stmts = [];
  stmts.push(env.DB.prepare('UPDATE pickem_events SET title = ?, rules_json = ?, updated_at = ? WHERE id = ?')
    .bind(title || e.title, optionTouched ? JSON.stringify(rules) : e.rules_json, now, pickemEventId));
  if (lockAt) stmts.push(env.DB.prepare('UPDATE pickem_stages SET locks_at = ? WHERE pickem_event_id = ?').bind(lockAt, pickemEventId));
  if (tournamentName) stmts.push(env.DB.prepare('UPDATE tournaments SET name = ?, updated_at = ? WHERE id = ?').bind(tournamentName, now, e.tournament_id));
  await env.DB.batch(stmts);
  await audit(env, actor, 'generator.update', 'pickem_event', pickemEventId, body.reason || '赛事生成器：修改活动', {
    title: title || undefined, tournamentName: tournamentName || undefined, lockAt: lockAt || undefined,
    coinAwards: body.coinAwards, unlisted: body.unlisted, allowEdit: body.allowEdit,
    simulationMode: body.simulationMode, notice: body.notice
  }, now);
  const row = await env.DB.prepare('SELECT title FROM pickem_events WHERE id = ?').bind(pickemEventId).first();
  return {
    ok: true, title: row ? row.title : (title || e.title), tournamentName: tournamentName || undefined, lockAt: lockAt || undefined,
    options: {
      coinAwards: rules.coinAwards !== false, unlisted: rules.unlisted === true,
      allowEdit: rules.allowEdit !== false, notice: rules.notice || '', simulationMode: rules.mode === 'simulation'
    }
  };
}

async function handleDelete(env, actor, body) {
  const pickemEventId = String(body.pickemEventId || '');
  const e = await env.DB.prepare('SELECT * FROM pickem_events WHERE id = ?').bind(pickemEventId).first();
  if (!e) return { ok: false, code: 'NOT_FOUND', error: '活动不存在' };
  const tour = await env.DB.prepare('SELECT * FROM tournaments WHERE id = ?').bind(e.tournament_id).first();
  const rules = parseJson(e.rules_json, {}) || {};
  const generated = rules.generator === true || (tour && tour.source_provider === 'generator');
  if (!generated) return { ok: false, code: 'FORBIDDEN', error: '仅支持删除由赛事生成器创建的测试赛事；正式赛事不可删除', status: 403 };
  const now = new Date().toISOString();
  const evRows = (await env.DB.prepare('SELECT id FROM pickem_events WHERE tournament_id = ?').bind(e.tournament_id).all()).results || [];
  const evIds = evRows.length ? evRows.map(r => r.id) : [pickemEventId];
  const dRows = (await env.DB.prepare('SELECT id FROM tournament_disciplines WHERE tournament_id = ?').bind(e.tournament_id).all()).results || [];
  const dIds = dRows.length ? dRows.map(r => r.id) : [e.discipline_id];
  const stmts = [];
  for (const evId of evIds) {
    for (const sql of [
      'DELETE FROM prediction_revisions WHERE pickem_event_id = ?',
      'DELETE FROM prediction_requests WHERE pickem_event_id = ?',
      'DELETE FROM predictions WHERE pickem_event_id = ?',
      'DELETE FROM prediction_scores WHERE pickem_event_id = ?',
      'DELETE FROM settlement_items WHERE pickem_event_id = ?',
      'DELETE FROM settlement_runs WHERE pickem_event_id = ?',
      'DELETE FROM coin_awards WHERE pickem_event_id = ?'
    ]) stmts.push(env.DB.prepare(sql).bind(evId));
    stmts.push(env.DB.prepare('DELETE FROM pickem_stages WHERE pickem_event_id = ?').bind(evId));
    stmts.push(env.DB.prepare('DELETE FROM pickem_events WHERE id = ?').bind(evId));
  }
  for (const dId of dIds) {
    stmts.push(env.DB.prepare('DELETE FROM match_results WHERE match_id LIKE ?').bind(dId + ':%'));
    stmts.push(env.DB.prepare('DELETE FROM matches WHERE discipline_id = ?').bind(dId));
    stmts.push(env.DB.prepare('DELETE FROM draw_versions WHERE discipline_id = ?').bind(dId));
    stmts.push(env.DB.prepare('DELETE FROM tournament_disciplines WHERE id = ?').bind(dId));
  }
  stmts.push(env.DB.prepare('DELETE FROM data_conflicts WHERE tournament_id = ?').bind(e.tournament_id));
  stmts.push(env.DB.prepare('DELETE FROM tournaments WHERE id = ?').bind(e.tournament_id));
  await env.DB.batch(stmts);
  await audit(env, actor, 'generator.delete', 'pickem_event', pickemEventId, body.reason || '赛事生成器：删除测试赛事', { tournamentId: e.tournament_id, title: e.title, eventIds: evIds, disciplineIds: dIds }, now);
  return { ok: true, deleted: true, pickemEventId, tournamentId: e.tournament_id, eventIds: evIds, disciplineIds: dIds };
}

async function handleReset(env, actor, body) {
  const pickemEventId = String(body.pickemEventId || '');
  const e = await env.DB.prepare('SELECT * FROM pickem_events WHERE id = ?').bind(pickemEventId).first();
  if (!e) return { ok: false, code: 'NOT_FOUND', error: '活动不存在' };
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const opensAt = new Date(nowMs - 60 * 1000).toISOString();
  let locksAt = body.lockAt ? new Date(body.lockAt).toISOString() : new Date(nowMs + 7 * 24 * 3600 * 1000).toISOString();
  if (Number.isNaN(new Date(locksAt).getTime())) locksAt = new Date(nowMs + 7 * 24 * 3600 * 1000).toISOString();
  const stmts = [];
  for (const sql of [
    'DELETE FROM prediction_revisions WHERE pickem_event_id = ?',
    'DELETE FROM prediction_requests WHERE pickem_event_id = ?',
    'DELETE FROM predictions WHERE pickem_event_id = ?',
    'DELETE FROM prediction_scores WHERE pickem_event_id = ?',
    'DELETE FROM settlement_items WHERE pickem_event_id = ?',
    'DELETE FROM settlement_runs WHERE pickem_event_id = ?',
    'DELETE FROM coin_awards WHERE pickem_event_id = ?'
  ]) stmts.push(env.DB.prepare(sql).bind(pickemEventId));
  stmts.push(env.DB.prepare('UPDATE pickem_stages SET opens_at = ?, locks_at = ? WHERE pickem_event_id = ?').bind(opensAt, locksAt, pickemEventId));
  stmts.push(env.DB.prepare("UPDATE pickem_events SET status = 'PUBLISHED', settled_at = NULL, updated_at = ? WHERE id = ?").bind(nowIso, pickemEventId));
  await env.DB.batch(stmts);
  await audit(env, actor, 'generator.reset', 'pickem_event', pickemEventId, body.reason || '赛事生成器：一键重置预测数据', { locksAt }, nowIso);
  return { ok: true, pickemEventId, lockAt: locksAt };
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await requireAdmin(env, request);
    if (auth.error) return auth.error;
    const bodyRes = await readJsonBody(request, { maxBytes: 256 * 1024 });
    if (!bodyRes.ok) return apiError(bodyRes.code, bodyRes.error, bodyRes.status || 400);
    const body = bodyRes.body || {};
    const action = String(body.action || 'create');
    let res;
    if (action === 'create') res = await handleCreate(env, auth.actor, body);
    else if (action === 'simulate-results') res = await handleSimulateResults(env, auth.actor, body);
    else if (action === 'settle' || action === 'simulate-settle') res = await handleSettle(env, auth.actor, body);
    else if (action === 'lock') res = await handleLock(env, auth.actor, body);
    else if (action === 'update') res = await handleUpdate(env, auth.actor, body);
    else if (action === 'reset') res = await handleReset(env, auth.actor, body);
    else if (action === 'delete') res = await handleDelete(env, auth.actor, body);
    else return apiError('VALIDATION_FAILED', '未知 action：' + action, 400);
    if (!res || res.ok === false) {
      const code = (res && res.code) || 'FAILED';
      const status = (res && res.status) || (code === 'NOT_FOUND' ? 404 : code === 'FORBIDDEN' ? 403 : ['STAGE_LOCKED', 'EVENT_SETTLED', 'EVENT_NOT_OPEN', 'DRAW_VERSION_CONFLICT', 'RESULT_PENDING'].includes(code) ? 409 : 400);
      return apiError(code, (res && res.error) || '操作失败', status, res || {});
    }
    const { ok, ...rest } = res;
    return json({ ok: true, ...rest });
  } catch (e) {
    logError('POST /api/admin/events/generate', e);
    return apiError('INTERNAL_ERROR', '生成器执行失败：' + (e && e.message ? e.message : String(e)), 500);
  }
}

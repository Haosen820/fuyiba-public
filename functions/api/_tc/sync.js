// 赛事中心 · Provider 数据同步管线（正常化 / 映射 / 校验 / 版本化 / 幂等入库）
// 设计依据：《技术设计报告 V2.0》§7 / §10.3 / §15
// 原则：外部数据先落 source_snapshots → 正常化 → 校验 → 版本化 → 业务只读内部模型；
//       无变化不建新版本；未映射实体不发布；冲突记录并阻断敏感操作；失败不清空旧数据。
import {
  validateDrawInput, buildSkeleton, resolveBracket, applyMatchResult,
  canonicalJson, sha256Hex, normalizeIso, TRUSTED_RESULT_STATUSES, RESULT_STATUSES,
  normalizeFormat, isGroupKnockoutFormat, GROUP_KNOCKOUT_SPEC,
  isTeamLeagueKnockoutFormat, TEAM_LEAGUE_KNOCKOUT_SPEC, teamSpecFrom
} from './rules.js';
import { getProvider } from './providers/index.js';

const TOURNAMENT_STATUSES = ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
const DATA_STATUSES = ['demo', 'provisional', 'verified'];

export function internalTournamentId(providerKey, providerEventId) {
  const slug = String(providerEventId || '').toLowerCase().replace(/^mock-/, '').replace(/[^a-z0-9-]+/g, '-');
  return 'tc-' + providerKey + '-' + slug;
}

export function internalDisciplineId(tournamentId, discipline) {
  return tournamentId + ':' + String(discipline).toLowerCase();
}

async function writeAudit(env, { actor, action, targetType, targetId, reason, before, after, now }) {
  await env.DB.prepare(
    `INSERT INTO admin_audit_logs (actor_user_id, actor_name, action, target_type, target_id, reason, before_json, after_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    actor && actor.id != null ? actor.id : null,
    actor && actor.name ? String(actor.name) : 'system',
    action, targetType || null, targetId != null ? String(targetId) : null,
    reason || null,
    before != null ? JSON.stringify(before) : null,
    after != null ? JSON.stringify(after) : null,
    now
  ).run();
}

export async function recordConflict(env, { kind, tournamentId, disciplineId, matchId, field, sourceA, valueA, sourceB, valueB, severity = 'BLOCKING', dedupeKey, now }) {
  const key = dedupeKey || [kind, disciplineId || '', matchId || '', field, String(valueA ?? ''), String(valueB ?? '')].join('|');
  await env.DB.prepare(
    `INSERT OR IGNORE INTO data_conflicts
      (kind, tournament_id, discipline_id, match_id, field, source_a, value_a, source_b, value_b, severity, status, dedupe_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)`
  ).bind(
    kind, tournamentId || null, disciplineId || null, matchId || null, field,
    sourceA || null, valueA == null ? null : String(valueA),
    sourceB || null, valueB == null ? null : String(valueB),
    severity, key, now
  ).run();
  return key;
}

async function recordUnresolved(env, { provider, externalId, displayName, context, now }) {
  const existing = await env.DB.prepare(
    'SELECT id, status FROM unresolved_entities WHERE provider = ? AND external_id = ?'
  ).bind(provider, externalId).first();
  if (existing) {
    if (existing.status !== 'OPEN') {
      await env.DB.prepare(
        `UPDATE unresolved_entities SET status='OPEN', display_name=?, context_json=?, resolved_entity_id=NULL, resolved_by=NULL, resolved_at=NULL WHERE id=?`
      ).bind(displayName || null, JSON.stringify(context || {}), existing.id).run();
    } else {
      await env.DB.prepare('UPDATE unresolved_entities SET display_name = ?, context_json = ? WHERE id = ?')
        .bind(displayName || null, JSON.stringify(context || {}), existing.id).run();
    }
    return existing.id;
  }
  const r = await env.DB.prepare(
    `INSERT INTO unresolved_entities (provider, external_id, display_name, context_json, status, created_at)
     VALUES (?, ?, ?, ?, 'OPEN', ?)`
  ).bind(provider, externalId, displayName || null, JSON.stringify(context || {}), now).run();
  return r.meta.last_row_id;
}

export async function lookupEntityId(env, provider, externalId) {
  if (!externalId) return null;
  const row = await env.DB.prepare(
    'SELECT entity_id FROM players_external_ids WHERE provider = ? AND external_id = ?'
  ).bind(provider, String(externalId)).first();
  if (!row) return null;
  const ent = await env.DB.prepare('SELECT id FROM entities WHERE id = ?').bind(row.entity_id).first();
  return ent ? row.entity_id : null;
}

function validIsoOrNull(v) {
  return normalizeIso(v);
}

function normalizeSchedule(rawSchedule) {
  const out = [];
  for (const s of Array.isArray(rawSchedule) ? rawSchedule : []) {
    if (!s) continue;
    const round = Number(s.round), position = Number(s.position);
    const iso = normalizeIso(s.scheduled_at);
    // round 0 为小组赛制的小组赛阶段
    if (Number.isInteger(round) && round >= 0 && Number.isInteger(position) && position >= 0 && iso) {
      out.push({ round, position, scheduled_at: iso });
    }
  }
  return out;
}

function resultTuple(m) {
  return [m.status || null, m.resolution || null, m.winnerId || m.winner_id || null, m.loserId || m.loser_id || null, m.score || null];
}

function sameArr(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

// 把完整推演结果写入 matches（当前投影）与 match_results（版本历史），幂等可比对
async function persistResolvedMatches(env, { disciplineId, drawVersionId, matches, providerKey, now, conflicts }) {
  const existingRows = (await env.DB.prepare('SELECT * FROM matches WHERE discipline_id = ?').bind(disciplineId).all()).results || [];
  const existingById = new Map(existingRows.map(r => [r.id, r]));
  const stmts = [];
  let changed = 0, resultChanges = 0;

  for (const m of matches) {
    const ex = existingById.get(m.id);
    if (!ex) {
      const isResult = m.status === 'FINAL' || m.status === 'REVISED' || m.status === 'VOID';
      const rv = isResult ? 1 : 0;
      stmts.push(env.DB.prepare(
        `INSERT INTO matches (id, discipline_id, round, position, side_a, side_b, status, resolution, winner_id, loser_id, score, scheduled_at, source, source_updated_at, result_version, draw_version_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        m.id, disciplineId, m.round, m.position, m.sideA || null, m.sideB || null, m.status, m.resolution || null,
        m.winnerId || null, m.loserId || null, m.score || null, m.scheduledAt || null,
        providerKey, m.sourceUpdatedAt || null, rv, drawVersionId, now
      ));
      if (isResult) {
        stmts.push(env.DB.prepare(
          `INSERT INTO match_results (match_id, version, status, winner_id, loser_id, score, resolution, source, source_updated_at, created_at)
           VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(m.id, m.status, m.winnerId || null, m.loserId || null, m.score || null, m.resolution || null, providerKey, m.sourceUpdatedAt || null, now));
        resultChanges++;
      }
      changed++;
      continue;
    }

    const oldT = resultTuple({ status: ex.status, resolution: ex.resolution, winnerId: ex.winner_id, loserId: ex.loser_id, score: ex.score });
    const newT = resultTuple(m);
    const resultSame = sameArr(oldT, newT);
    const metaSame = ex.side_a === (m.sideA || null) && ex.side_b === (m.sideB || null) &&
      (ex.scheduled_at || null) === (m.scheduledAt || null) && ex.draw_version_id === drawVersionId &&
      (ex.source || null) === providerKey && (ex.source_updated_at || null) === (m.sourceUpdatedAt || null);
    if (resultSame && metaSame) continue;

    if (!resultSame && (TRUSTED_RESULT_STATUSES.has(ex.status) || ex.status === 'VOID') &&
        m.status !== 'FINAL' && m.status !== 'REVISED' && m.status !== 'VOID') {
      // 来源把已确认赛果回退为未完成状态：不静默降级，记录冲突
      if (conflicts) conflicts.push({ kind: 'result_conflict', matchId: m.id, error: '来源状态从 ' + ex.status + ' 回退为 ' + m.status });
      continue;
    }

    let newRv = Number(ex.result_version || 0);
    let newStatus = m.status;
    if (!resultSame) {
      newRv += 1;
      if (TRUSTED_RESULT_STATUSES.has(ex.status) && m.status === 'FINAL') {
        // 已确认结果的数据发生变化：标记 REVISED（保留修订语义）
        newStatus = 'REVISED';
      }
      stmts.push(env.DB.prepare(
        `INSERT INTO match_results (match_id, version, status, winner_id, loser_id, score, resolution, source, source_updated_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(m.id, newRv, newStatus, m.winnerId || null, m.loserId || null, m.score || null, m.resolution || null, providerKey, m.sourceUpdatedAt || null, now));
      resultChanges++;
    }
    stmts.push(env.DB.prepare(
      `UPDATE matches SET side_a=?, side_b=?, status=?, resolution=?, winner_id=?, loser_id=?, score=?, scheduled_at=?,
        source=?, source_updated_at=?, result_version=?, draw_version_id=?, updated_at=? WHERE id=?`
    ).bind(
      m.sideA || null, m.sideB || null, newStatus, m.resolution || null,
      m.winnerId || null, m.loserId || null, m.score || null, m.scheduledAt || null,
      providerKey, m.sourceUpdatedAt || null, newRv, drawVersionId, now, m.id
    ));
    changed++;
  }

  if (stmts.length) await env.DB.batch(stmts);
  return { changed, resultChanges };
}

// 核心同步入口：接收一份 provider 原始 DTO，完整执行幂等导入
// opts: { kind, triggeredBy, now }
export async function syncEventWithRaw(env, raw, opts = {}) {
  const now = opts.now || new Date().toISOString();
  const providerKey = String(raw && raw.provider || '').toLowerCase();
  const provider = getProvider(providerKey);
  if (!provider) throw Object.assign(new Error('未注册的数据来源：' + providerKey), { code: 'UPSTREAM_UNAVAILABLE' });
  if (!raw.provider_event_id || !raw.name) throw Object.assign(new Error('来源数据缺少必要字段'), { code: 'VALIDATION_FAILED' });

  const startedAt = now;
  const scopeTournamentId = opts.tournamentId || internalTournamentId(providerKey, raw.provider_event_id);
  const runRes = await env.DB.prepare(
    `INSERT INTO sync_runs (provider, kind, status, scope_json, triggered_by, started_at) VALUES (?, ?, 'RUNNING', ?, ?, ?)`
  ).bind(
    providerKey, opts.kind || 'sync',
    JSON.stringify({ provider_event_id: raw.provider_event_id, tournamentId: scopeTournamentId }),
    opts.triggeredBy || 'system', startedAt
  ).run();
  const runId = runRes.meta.last_row_id;

  const summary = { tournamentId: null, disciplines: [], drawVersions: [], results: [], unresolved: [], conflicts: [] };
  let runStatus = 'OK';
  let runError = null;
  const allConflicts = [];

  try {
    const payloadHash = await sha256Hex(canonicalJson(raw));
    await env.DB.prepare(
      `INSERT INTO source_snapshots (sync_run_id, provider, kind, source_ref, fetched_at, source_updated_at, payload_hash, payload_json, parser_version)
       VALUES (?, ?, 'event', ?, ?, ?, ?, ?, ?)`
    ).bind(
      runId, providerKey, String(raw.provider_event_id), now,
      validIsoOrNull(raw.source_updated_at), payloadHash, JSON.stringify(raw), provider.parserVersion || 'v1'
    ).run();

    const tournamentId = scopeTournamentId;
    summary.tournamentId = tournamentId;
    const tStatus = TOURNAMENT_STATUSES.includes(raw.status) ? raw.status : 'SCHEDULED';
    const tDataStatus = DATA_STATUSES.includes(raw.data_status) ? raw.data_status : (provider.dataStatus || 'provisional');

    await env.DB.prepare(
      `INSERT INTO tournaments (id, name, name_en, level, venue, city, country, start_date, end_date, status, data_status,
         source_provider, source_event_id, source_updated_at, last_synced_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name=excluded.name, name_en=excluded.name_en, level=excluded.level, venue=excluded.venue, city=excluded.city,
         country=excluded.country, start_date=excluded.start_date, end_date=excluded.end_date, status=excluded.status,
         data_status=excluded.data_status, source_updated_at=excluded.source_updated_at,
         last_synced_at=excluded.last_synced_at, updated_at=excluded.updated_at`
    ).bind(
      tournamentId, raw.name, raw.name_en || null, raw.level || null, raw.venue || null, raw.city || null, raw.country || null,
      raw.start_date || null, raw.end_date || null, tStatus, tDataStatus,
      providerKey, String(raw.provider_event_id), validIsoOrNull(raw.source_updated_at), now, now, now
    ).run();

    for (const d of Array.isArray(raw.disciplines) ? raw.disciplines : []) {
      const discipline = String(d.discipline || '').toUpperCase();
      const format = normalizeFormat(d.format || (d.draw && d.draw.format));
      const isGroup = isGroupKnockoutFormat(format);
      const isTeamFmt = isTeamLeagueKnockoutFormat(format);
      const size = Number(d.draw_size) || (isGroup ? GROUP_KNOCKOUT_SPEC.drawSize : (isTeamFmt ? TEAM_LEAGUE_KNOCKOUT_SPEC.drawSize : 0));
      const isTeam = isTeamLeagueKnockoutFormat(format);
      const disciplineId = internalDisciplineId(tournamentId, discipline);
      const dSummary = { disciplineId, discipline, drawSize: size, format, drawVersion: null, results: null, validation: null };
      summary.disciplines.push(dSummary);

      await env.DB.prepare(
        `INSERT INTO tournament_disciplines (id, tournament_id, discipline, draw_size, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET draw_size=excluded.draw_size, status=excluded.status, updated_at=excluded.updated_at`
      ).bind(disciplineId, tournamentId, discipline, size, tStatus, now, now).run();

      // ----- 1. 正常化签表与实体映射 -----
      const rawSlots = Array.isArray(d.draw && d.draw.slots) ? d.draw.slots : [];
      const slotEntries = new Array(Number.isInteger(size) && size > 0 ? size : rawSlots.length).fill(null);
      const unresolvedHere = [];
      let slotError = null;
      for (const s of rawSlots) {
        if (!s) continue;
        const idx = Number(s.slot);
        if (!Number.isInteger(idx) || idx < 0 || idx >= slotEntries.length) { slotError = '签位索引越界：' + s.slot; continue; }
        if (slotEntries[idx]) { slotError = '签位索引重复：' + idx; continue; }
        const externalId = s.external_id == null ? '' : String(s.external_id);
        if (!externalId) {
          if (s.bye === true && !isGroup) { slotEntries[idx] = null; continue; }
          slotError = isGroup && s.bye === true ? '小组赛签表不允许轮空' : '签位缺少 external_id';
          continue;
        }
        const entityId = await lookupEntityId(env, providerKey, externalId);
        if (!entityId) {
          await recordUnresolved(env, {
            provider: providerKey, externalId, displayName: s.name || null,
            context: { tournamentId, disciplineId, slot: idx, reason: 'no_mapping' }, now
          });
          unresolvedHere.push({ externalId, name: s.name || null });
          slotEntries[idx] = { entityId: null, externalId, seed: s.seed == null ? null : Number(s.seed), name: s.name || null };
        } else {
          slotEntries[idx] = { entityId, externalId, seed: s.seed == null ? null : Number(s.seed), name: s.name || null };
        }
      }
      if (slotError) {
        allConflicts.push({ kind: 'draw_invalid', disciplineId, error: slotError });
        await recordConflict(env, { kind: 'draw_invalid', tournamentId, disciplineId, field: 'slots', valueA: raw.provider_event_id, valueB: slotError, dedupeKey: 'draw_invalid|' + disciplineId + '|' + slotError, now });
        dSummary.validation = { ok: false, errors: [slotError] };
        runStatus = 'PARTIAL';
        continue;
      }
      if (unresolvedHere.length) {
        runStatus = 'PARTIAL';
        dSummary.validation = { ok: false, errors: unresolvedHere.map(u => '未映射实体：' + (u.name || u.externalId)) };
        summary.unresolved.push(...unresolvedHere.map(u => ({ ...u, disciplineId })));
        await recordConflict(env, { kind: 'unresolved_entity', tournamentId, disciplineId, field: 'entity_mapping', valueA: raw.provider_event_id, valueB: unresolvedHere.map(u => u.externalId).join(','), dedupeKey: 'unresolved|' + disciplineId + '|' + unresolvedHere.map(u => u.externalId).join(','), now });
        continue; // 未映射不创建签表版本、不开放预测
      }

      const slotsEntity = slotEntries.map(e => (e ? e.entityId : null));
      const seeds = slotEntries.map(e => (e && e.seed != null && Number.isFinite(Number(e.seed)) ? Number(e.seed) : null));
      const schedule = normalizeSchedule(d.schedule);
      // 团体赛：联赛对阵（引用签位索引 a/b）映射为队伍实体
      const teamSpecRaw = isTeamFmt ? teamSpecFrom(d.draw || d) : null;
      const leagueTies = [];
      if (isTeamFmt) {
        const rawTies = Array.isArray(d.draw && d.draw.leagueTies) ? d.draw.leagueTies : [];
        let tieError = null;
        for (let i = 0; i < rawTies.length; i++) {
          const t = rawTies[i] || {};
          const aIdx = Number(t.a != null ? t.a : t.teamA);
          const bIdx = Number(t.b != null ? t.b : t.teamB);
          const ea = Number.isInteger(aIdx) ? slotEntries[aIdx] : null;
          const eb = Number.isInteger(bIdx) ? slotEntries[bIdx] : null;
          if (!ea || !eb) { tieError = '联赛对阵引用了无效的签位索引：' + i; break; }
          leagueTies.push({
            position: i,
            group: t.group ? String(t.group).toUpperCase() : undefined,
            matchday: t.matchday != null ? Number(t.matchday) : undefined,
            teamA: ea.entityId,
            teamB: eb.entityId
          });
        }
        if (tieError) {
          allConflicts.push({ kind: 'draw_invalid', disciplineId, error: tieError });
          await recordConflict(env, { kind: 'draw_invalid', tournamentId, disciplineId, field: 'leagueTies', valueA: raw.provider_event_id, valueB: tieError, dedupeKey: 'draw_invalid|' + disciplineId + '|' + tieError, now });
          dSummary.validation = { ok: false, errors: [tieError] };
          runStatus = 'PARTIAL';
          continue;
        }
      }
      const teamConfig = isTeamFmt ? {
        ...teamSpecRaw,
        leagueTies,
        slots: slotEntries.map((e, i) => ({ slot: i, entityId: e.entityId, seed: e.seed })),
        seeds
      } : null;
      const validation = validateDrawInput({ discipline, drawSize: size, slots: slotsEntity, seeds: seeds.some(x => x != null) ? seeds : null, format, teamConfig });
      if (validation.ok) {
        const sk = buildSkeleton({ disciplineId, slots: slotsEntity, seeds: seeds.some(x => x != null) ? seeds : null, schedule, format, teamConfig });
        if (!sk.ok) validation.errors.push(sk.error);
      }
      validation.ok = validation.errors.length === 0;
      dSummary.validation = validation;

      const snapshot = {
        format,
        drawSize: size,
        ...(isGroup ? {
          formatLabel: GROUP_KNOCKOUT_SPEC.formatLabel,
          groupCount: GROUP_KNOCKOUT_SPEC.groupCount,
          groupSize: GROUP_KNOCKOUT_SPEC.groupSize,
          qualifiersPerGroup: GROUP_KNOCKOUT_SPEC.qualifiersPerGroup,
          knockoutSize: GROUP_KNOCKOUT_SPEC.knockoutSize
        } : {}),
        ...(isTeamFmt ? {
          formatLabel: TEAM_LEAGUE_KNOCKOUT_SPEC.formatLabel,
          groupCount: teamConfig.groupCount,
          groupSize: teamConfig.groupSize,
          tiesPerTeam: teamConfig.tiesPerTeam,
          leagueDisciplines: teamConfig.leagueDisciplines,
          leagueTieSize: teamConfig.leagueTieSize,
          qualifiersTotal: teamConfig.qualifiersTotal,
          knockoutSize: teamConfig.knockoutSize,
          knockoutByes: teamConfig.knockoutByes,
          knockoutDisciplines: teamConfig.knockoutDisciplines,
          knockoutTieSize: teamConfig.knockoutTieSize,
          knockoutWinsNeeded: teamConfig.knockoutWinsNeeded,
          tieWinBonusPoints: teamConfig.tieWinBonusPoints,
          leagueWeight: teamConfig.leagueWeight,
          knockoutWeights: teamConfig.knockoutWeights,
          leagueTies
        } : {}),
        slots: slotEntries.map((e, i) => ({ slot: i, entityId: e.entityId, seed: e.seed })),
        seeds,
        schedule,
        sourceLabel: d.draw && d.draw.label ? String(d.draw.label) : null
      };
      const drawHash = await sha256Hex(canonicalJson(isTeamFmt ? {
        drawSize: size,
        format,
        slots: slotEntries.map(e => [e.entityId, e.seed ?? null]),
        leagueTies: leagueTies.map(t => [t.group || '', t.matchday || 0, t.teamA, t.teamB])
      } : {
        drawSize: size,
        slots: slotEntries.map(e => [e.entityId, e.seed ?? null])
      }));

      const latest = await env.DB.prepare(
        'SELECT * FROM draw_versions WHERE discipline_id = ? ORDER BY version DESC LIMIT 1'
      ).bind(disciplineId).first();
      const approved = await env.DB.prepare(
        "SELECT * FROM draw_versions WHERE discipline_id = ? AND status = 'APPROVED' ORDER BY version DESC LIMIT 1"
      ).bind(disciplineId).first();

      // ----- 2. 签表版本：无变化不建版本 -----
      if (!latest || latest.source_hash !== drawHash) {
        const versionNo = latest ? Number(latest.version) + 1 : 1;
        const versionId = disciplineId + ':v' + versionNo;
        const status = validation.ok ? 'IMPORTED' : 'REVIEW_REQUIRED';
        await env.DB.prepare(
          `INSERT INTO draw_versions (id, discipline_id, version, status, source_hash, snapshot_json, validation_json, import_note, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          versionId, disciplineId, versionNo, status, drawHash, JSON.stringify(snapshot), JSON.stringify(validation),
          'sync:' + (opts.kind || 'sync'), providerKey, now
        ).run();
        dSummary.drawVersion = { id: versionId, version: versionNo, status, action: 'created' };
        summary.drawVersions.push(dSummary.drawVersion);
        if (!validation.ok) runStatus = 'PARTIAL';
      } else if (latest.status === 'REVIEW_REQUIRED' && validation.ok) {
        await env.DB.prepare(
          "UPDATE draw_versions SET status='IMPORTED', validation_json=? WHERE id=?"
        ).bind(JSON.stringify(validation), latest.id).run();
        dSummary.drawVersion = { id: latest.id, version: latest.version, status: 'IMPORTED', action: 'revalidated' };
        summary.drawVersions.push(dSummary.drawVersion);
      } else {
        dSummary.drawVersion = { id: latest.id, version: latest.version, status: latest.status, action: 'unchanged' };
        summary.drawVersions.push(dSummary.drawVersion);
      }

      // ----- 3. 赛果同步：只对当前已发布（APPROVED）且 hash 一致的签表版本生效 -----
      if (!approved) {
        dSummary.results = { applied: false, reason: 'no_approved_draw' };
        summary.results.push({ disciplineId, ...dSummary.results });
        continue;
      }
      if (approved.source_hash !== drawHash) {
        dSummary.results = { applied: false, reason: 'pending_draw_approval' };
        summary.results.push({ disciplineId, ...dSummary.results });
        continue;
      }

      const rawMatches = Array.isArray(d.matches) ? d.matches : [];
      const results = [];
      let resultBlocked = null;
      for (const rm of rawMatches) {
        if (!rm) continue;
        const status = String(rm.status || '').toUpperCase();
        if (!RESULT_STATUSES.includes(status)) { resultBlocked = '非法赛果状态：' + rm.status; break; }
        let winnerEntityId = null;
        if (status === 'FINAL' || status === 'REVISED') {
          const ext = rm.winner_external_id == null ? '' : String(rm.winner_external_id);
          if (!ext) { resultBlocked = `第 ${rm.round} 轮第 ${Number(rm.position) + 1} 场缺少胜者`; break; }
          winnerEntityId = await lookupEntityId(env, providerKey, ext);
          if (!winnerEntityId) {
            await recordUnresolved(env, {
              provider: providerKey, externalId: ext, displayName: null,
              context: { tournamentId, disciplineId, round: rm.round, position: rm.position, reason: 'result_winner_unmapped' }, now
            });
            summary.unresolved.push({ externalId: ext, disciplineId });
            resultBlocked = '赛果胜者未映射：' + ext;
            await recordConflict(env, { kind: 'unresolved_entity', tournamentId, disciplineId, matchId: disciplineId + ':r' + rm.round + ':m' + rm.position, field: 'result.winner', valueA: providerKey, valueB: ext, dedupeKey: 'unresolved-result|' + disciplineId + '|' + ext, now });
            break;
          }
        }
        results.push({
          round: Number(rm.round), position: Number(rm.position), status,
          winnerEntityId,
          score: rm.score ?? null,
          resolution: rm.resolution ?? null,
          sourceUpdatedAt: validIsoOrNull(rm.source_updated_at) || validIsoOrNull(raw.source_updated_at),
          source: providerKey
        });
      }
      if (resultBlocked) {
        dSummary.results = { applied: false, reason: resultBlocked };
        summary.results.push({ disciplineId, ...dSummary.results });
        runStatus = 'PARTIAL';
        continue;
      }

      const approvedSnapshot = JSON.parse(approved.snapshot_json);
      const approvedSlots = approvedSnapshot.slots.map(s => s.entityId);
      const approvedSeeds = approvedSnapshot.seeds || null;
      const approvedFormat = normalizeFormat(approvedSnapshot.format);
      const resolved = resolveBracket({
        disciplineId,
        slots: approvedSlots,
        seeds: approvedSeeds && approvedSeeds.some(x => x != null) ? approvedSeeds : null,
        schedule,
        results,
        format: approvedFormat,
        teamConfig: approvedSnapshot
      });
      if (!resolved.ok) {
        const conflict = {
          kind: 'result_conflict', disciplineId, matchId: resolved.round != null ? disciplineId + ':r' + resolved.round + ':m' + resolved.position : null,
          field: 'result', code: resolved.code, error: resolved.error
        };
        allConflicts.push(conflict);
        await recordConflict(env, {
          kind: 'result_conflict', tournamentId, disciplineId, matchId: conflict.matchId, field: 'result',
          valueA: raw.provider_event_id + '@' + (raw.source_updated_at || ''),
          valueB: (resolved.code || 'CONFLICT') + ': ' + resolved.error,
          dedupeKey: 'result_conflict|' + disciplineId + '|' + (resolved.code || '') + '|' + (resolved.round ?? '') + '|' + (resolved.position ?? ''),
          now
        });
        dSummary.results = { applied: false, reason: resolved.error, conflict };
        summary.results.push({ disciplineId, ...dSummary.results });
        summary.conflicts.push(conflict);
        runStatus = 'PARTIAL';
        continue;
      }

      const persistConflicts = [];
      const persisted = await persistResolvedMatches(env, {
        disciplineId, drawVersionId: approved.id, matches: resolved.matches,
        providerKey, now, conflicts: persistConflicts
      });
      for (const c of persistConflicts) {
        allConflicts.push({ ...c, disciplineId });
        await recordConflict(env, {
          kind: 'result_conflict', tournamentId, disciplineId, matchId: c.matchId, field: 'result',
          valueA: raw.provider_event_id, valueB: c.error,
          dedupeKey: 'result_conflict|' + disciplineId + '|' + c.matchId + '|' + c.error, now
        });
        runStatus = 'PARTIAL';
      }
      summary.conflicts.push(...persistConflicts.map(c => ({ ...c, disciplineId })));
      dSummary.results = { applied: true, ...persisted, blockedConflicts: persistConflicts.length };
      summary.results.push({ disciplineId, applied: true, ...persisted });
    }
  } catch (e) {
    runStatus = 'FAILED';
    runError = e && e.message ? e.message : String(e);
  }

  const summaryObj = { ...summary, conflicts: allConflicts.length };
  await env.DB.prepare(
    'UPDATE sync_runs SET status = ?, summary_json = ?, error = ?, finished_at = ? WHERE id = ?'
  ).bind(runStatus, JSON.stringify(summaryObj), runError, new Date().toISOString(), runId).run();

  return { ok: runStatus !== 'FAILED', runId, status: runStatus, error: runError, summary };
}

// 管理员审核并发布签表版本：上一版 SUPERSEDED，本版 APPROVED，重置/生成 matches，检测对已提交预测的影响
export async function approveDrawVersion(env, { versionId, actor, reason, now = new Date().toISOString() }) {
  const dv = await env.DB.prepare('SELECT * FROM draw_versions WHERE id = ?').bind(versionId).first();
  if (!dv) return { ok: false, code: 'NOT_FOUND', error: '签表版本不存在' };
  if (dv.status === 'APPROVED') return { ok: true, alreadyApproved: true, versionId: dv.id };
  if (dv.status === 'SUPERSEDED') return { ok: false, code: 'VALIDATION_FAILED', error: '已归档的签表版本不能重新发布' };
  let validation = null;
  try { validation = dv.validation_json ? JSON.parse(dv.validation_json) : null; } catch (e) {}
  if (dv.status === 'REVIEW_REQUIRED' || (validation && validation.ok === false)) {
    return { ok: false, code: 'VALIDATION_FAILED', error: '签表校验未通过，不能发布', details: validation };
  }
  let snapshot;
  try { snapshot = JSON.parse(dv.snapshot_json); } catch (e) {
    return { ok: false, code: 'VALIDATION_FAILED', error: '签表快照损坏' };
  }
  const disc = await env.DB.prepare('SELECT * FROM tournament_disciplines WHERE id = ?').bind(dv.discipline_id).first();
  if (!disc) return { ok: false, code: 'NOT_FOUND', error: '项目不存在' };
  const slots = snapshot.slots.map(s => s.entityId);
  const seedsArr = Array.isArray(snapshot.seeds) && snapshot.seeds.some(x => x != null) ? snapshot.seeds : null;
  const drawFormat = normalizeFormat(snapshot.format);
  const skeleton = buildSkeleton({ disciplineId: dv.discipline_id, slots, seeds: seedsArr, schedule: snapshot.schedule || [], format: drawFormat, teamConfig: snapshot });
  if (!skeleton.ok) return { ok: false, code: 'VALIDATION_FAILED', error: skeleton.error };

  const prevApproved = await env.DB.prepare(
    "SELECT * FROM draw_versions WHERE discipline_id = ? AND status = 'APPROVED' AND id <> ?"
  ).bind(dv.discipline_id, dv.id).first();

  const existingRows = (await env.DB.prepare('SELECT * FROM matches WHERE discipline_id = ?').bind(dv.discipline_id).all()).results || [];
  const existingById = new Map(existingRows.map(r => [r.id, r]));

  // 受影响检查：新签表对位相对当前 matches 发生变化，且该场已有用户预测
  const predRows = (await env.DB.prepare(
    `SELECT p.match_id, p.pickem_event_id, COUNT(*) AS c FROM predictions p
     JOIN pickem_events e ON e.id = p.pickem_event_id
     WHERE e.discipline_id = ? GROUP BY p.match_id, p.pickem_event_id`
  ).bind(dv.discipline_id).all()).results || [];
  const predByMatch = new Map();
  for (const r of predRows) {
    if (!predByMatch.has(r.match_id)) predByMatch.set(r.match_id, []);
    predByMatch.get(r.match_id).push({ eventId: r.pickem_event_id, count: Number(r.c) });
  }
  const impacts = [];
  const nowMs = now;
  for (const sm of skeleton.matches) {
    const ex = existingById.get(sm.id);
    const oldA = ex ? (ex.side_a || null) : undefined;
    const oldB = ex ? (ex.side_b || null) : undefined;
    const changed = ex ? (oldA !== (sm.sideA || null) || oldB !== (sm.sideB || null)) : false;
    if (changed && predByMatch.has(sm.id)) {
      impacts.push({ matchId: sm.id, old: { sideA: oldA, sideB: oldB }, next: { sideA: sm.sideA || null, sideB: sm.sideB || null }, predictions: predByMatch.get(sm.id) });
    }
  }

  const stmts = [];
  if (prevApproved) {
    stmts.push(env.DB.prepare("UPDATE draw_versions SET status='SUPERSEDED' WHERE id=?").bind(prevApproved.id));
  }
  stmts.push(env.DB.prepare(
    "UPDATE draw_versions SET status='APPROVED', approved_by=?, approved_at=? WHERE id=?"
  ).bind(actor && actor.id != null ? actor.id : null, now, dv.id));
  stmts.push(env.DB.prepare(
    'UPDATE tournament_disciplines SET current_draw_version_id=?, draw_size=?, updated_at=? WHERE id=?'
  ).bind(dv.id, slots.length, now, dv.discipline_id));

  const seen = new Set();
  for (const sm of skeleton.matches) {
    seen.add(sm.id);
    const ex = existingById.get(sm.id);
    if (ex) {
      // 保留历史 result_version 单调递增，重置当前投影为未开始/轮空
      stmts.push(env.DB.prepare(
        `UPDATE matches SET side_a=?, side_b=?, status=?, resolution=?, winner_id=?, loser_id=?, score=?, scheduled_at=?,
          source='system', source_updated_at=NULL, result_version=?, draw_version_id=?, updated_at=? WHERE id=?`
      ).bind(
        sm.sideA || null, sm.sideB || null, sm.status, sm.resolution || null, sm.winnerId || null, null, null, sm.scheduledAt || null,
        Number(ex.result_version || 0), dv.id, now, sm.id
      ));
    } else {
      stmts.push(env.DB.prepare(
        `INSERT INTO matches (id, discipline_id, round, position, side_a, side_b, status, resolution, winner_id, loser_id, score, scheduled_at, source, result_version, draw_version_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, 'system', 0, ?, ?)`
      ).bind(
        sm.id, dv.discipline_id, sm.round, sm.position, sm.sideA || null, sm.sideB || null,
        sm.status, sm.resolution || null, sm.winnerId || null, sm.scheduledAt || null, dv.id, now
      ));
    }
  }
  for (const ex of existingRows) {
    if (!seen.has(ex.id)) stmts.push(env.DB.prepare('DELETE FROM matches WHERE id = ?').bind(ex.id));
  }

  for (const imp of impacts) {
    await recordConflict(env, {
      kind: 'draw_change_impact', tournamentId: disc.tournament_id, disciplineId: dv.discipline_id, matchId: imp.matchId,
      field: 'draw_sides', valueA: JSON.stringify(imp.old), valueB: JSON.stringify(imp.next),
      dedupeKey: 'draw_impact|' + dv.id + '|' + imp.matchId, now
    });
    for (const e of imp.predictions) {
      stmts.push(env.DB.prepare(
        "UPDATE pickem_events SET status='SUSPENDED', updated_at=? WHERE id=? AND status IN ('PUBLISHED','SETTLING')"
      ).bind(nowMs, e.eventId));
    }
  }

  stmts.push(env.DB.prepare(
    `INSERT INTO admin_audit_logs (actor_user_id, actor_name, action, target_type, target_id, reason, before_json, after_json, created_at)
     VALUES (?, ?, 'draw.approve', 'draw_version', ?, ?, ?, ?, ?)`
  ).bind(
    actor && actor.id != null ? actor.id : null, actor && actor.name ? actor.name : 'admin', dv.id, reason || null,
    JSON.stringify({ status: dv.status, previousApprovedId: prevApproved ? prevApproved.id : null }),
    JSON.stringify({ status: 'APPROVED', version: dv.version, matches: seen.size, impacts: impacts.length }), now
  ));

  await env.DB.batch(stmts);
  return { ok: true, versionId: dv.id, version: dv.version, matches: seen.size, impacts, previousApprovedId: prevApproved ? prevApproved.id : null };
}

// 管理员确认 / 修订单场赛果
export async function confirmMatchResult(env, { matchId, status, winnerEntityId, score, resolution, actor, reason, now = new Date().toISOString() }) {
  const target = await env.DB.prepare('SELECT * FROM matches WHERE id = ?').bind(matchId).first();
  if (!target) return { ok: false, code: 'NOT_FOUND', error: '场次不存在' };
  const disc = await env.DB.prepare('SELECT * FROM tournament_disciplines WHERE id = ?').bind(target.discipline_id).first();
  const rows = (await env.DB.prepare('SELECT * FROM matches WHERE discipline_id = ?').bind(target.discipline_id).all()).results || [];
  const matches = rows.map(r => ({
    id: r.id, disciplineId: r.discipline_id, round: r.round, position: r.position,
    sideA: r.side_a, sideB: r.side_b, status: r.status, resolution: r.resolution,
    winnerId: r.winner_id, loserId: r.loser_id, score: r.score, scheduledAt: r.scheduled_at,
    sourceUpdatedAt: r.source_updated_at, source: r.source
  }));
  // 读取当前已发布签表快照，确认赛制（小组赛 / 淘汰赛）与种子序（小组同分判定需要）
  let drawFormat = 'knockout';
  let drawSeeds = null;
  let drawSnapshot = null;
  if (disc && disc.current_draw_version_id) {
    const dvRow = await env.DB.prepare('SELECT snapshot_json FROM draw_versions WHERE id = ?').bind(disc.current_draw_version_id).first();
    if (dvRow && dvRow.snapshot_json) {
      try {
        const snap = JSON.parse(dvRow.snapshot_json);
        drawSnapshot = snap;
        drawFormat = normalizeFormat(snap && snap.format);
        drawSeeds = snap && Array.isArray(snap.seeds) ? snap.seeds : null;
      } catch (e) { /* 快照解析失败按淘汰赛处理 */ }
    }
  }
  const applied = applyMatchResult(matches, {
    round: target.round, position: target.position, status, winnerEntityId, score, resolution,
    source: 'admin', sourceUpdatedAt: now
  }, { format: drawFormat, seeds: drawSeeds, snapshot: drawSnapshot });
  if (!applied.ok) return applied;
  if (!applied.changed) return { ok: true, changed: false, match: applied.match };

  const oldById = new Map(matches.map(m => [m.id, m]));
  const stmts = [];
  const nowIsoStr = now;
  for (const m of applied.matches) {
    const old = oldById.get(m.id);
    const resultChanged = old && (
      old.status !== m.status || old.resolution !== m.resolution || old.winnerId !== m.winnerId ||
      old.loserId !== m.loserId || old.score !== m.score
    );
    const sidesChanged = old && (old.sideA !== m.sideA || old.sideB !== m.sideB);
    if (!resultChanged && !sidesChanged) continue;
    const oldRow = rows.find(r => r.id === m.id);
    let newRv = Number(oldRow.result_version || 0);
    const newStatus = m.status;
    if (resultChanged && (m.status === 'FINAL' || m.status === 'REVISED' || m.status === 'VOID')) {
      newRv += 1;
      // 已确认赛果被修订时，applyMatchResult 已把 target 标为 REVISED
      stmts.push(env.DB.prepare(
        `INSERT INTO match_results (match_id, version, status, winner_id, loser_id, score, resolution, source, source_updated_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'admin', ?, ?)`
      ).bind(m.id, newRv, newStatus, m.winnerId || null, m.loserId || null, m.score || null, m.resolution || null, nowIsoStr, nowIsoStr));
    }
    stmts.push(env.DB.prepare(
      `UPDATE matches SET side_a=?, side_b=?, status=?, resolution=?, winner_id=?, loser_id=?, score=?, source=?, source_updated_at=?, result_version=?, updated_at=? WHERE id=?`
    ).bind(
      m.sideA || null, m.sideB || null, newStatus, m.resolution || null, m.winnerId || null, m.loserId || null,
      m.score || null, m.source || 'admin', nowIsoStr, newRv, nowIsoStr, m.id
    ));
  }
  stmts.push(env.DB.prepare(
    `INSERT INTO admin_audit_logs (actor_user_id, actor_name, action, target_type, target_id, reason, before_json, after_json, created_at)
     VALUES (?, ?, 'result.confirm', 'match', ?, ?, ?, ?, ?)`
  ).bind(
    actor && actor.id != null ? actor.id : null, actor && actor.name ? actor.name : 'admin',
    matchId, reason || null,
    JSON.stringify({ status: target.status, winnerId: target.winner_id, score: target.score, resolution: target.resolution }),
    JSON.stringify({ status: applied.match.status, winnerId: applied.match.winnerId, score: applied.match.score, resolution: applied.match.resolution }),
    nowIsoStr
  ));
  await env.DB.batch(stmts);
  return {
    ok: true, changed: true, matchId,
    match: {
      id: matchId, status: applied.match.status, winnerId: applied.match.winnerId,
      score: applied.match.score, resolution: applied.match.resolution, round: target.round, position: target.position
    },
    tournamentId: disc ? disc.tournament_id : null
  };
}

export async function resolveConflict(env, { conflictId, resolution, actor, reason, now = new Date().toISOString() }) {
  const row = await env.DB.prepare('SELECT * FROM data_conflicts WHERE id = ?').bind(conflictId).first();
  if (!row) return { ok: false, code: 'NOT_FOUND', error: '冲突记录不存在' };
  if (row.status === 'RESOLVED') return { ok: true, alreadyResolved: true };
  await env.DB.batch([
    env.DB.prepare("UPDATE data_conflicts SET status='RESOLVED', resolution=?, resolved_by=?, resolved_at=? WHERE id=?")
      .bind(resolution, actor && actor.name || 'admin', now, conflictId),
    env.DB.prepare(
      `INSERT INTO admin_audit_logs (actor_user_id, actor_name, action, target_type, target_id, reason, before_json, after_json, created_at)
       VALUES (?, ?, 'conflict.resolve', 'data_conflict', ?, ?, ?, ?, ?)`
    ).bind(actor && actor.id != null ? actor.id : null, actor && actor.name || 'admin', conflictId, reason || null,
      JSON.stringify({ status: row.status }), JSON.stringify({ status: 'RESOLVED', resolution }), now)
  ]);
  return { ok: true, conflictId, status: 'RESOLVED' };
}

export async function resolveUnresolvedEntity(env, { unresolvedId, entityId, actor, reason, now = new Date().toISOString() }) {
  const row = await env.DB.prepare('SELECT * FROM unresolved_entities WHERE id = ?').bind(unresolvedId).first();
  if (!row) return { ok: false, code: 'NOT_FOUND', error: '未映射记录不存在' };
  const ent = await env.DB.prepare('SELECT id FROM entities WHERE id = ?').bind(entityId).first();
  if (!ent) return { ok: false, code: 'INVALID_ENTITY', error: '目标实体不存在：' + entityId };
  await env.DB.batch([
    env.DB.prepare('INSERT OR REPLACE INTO players_external_ids (provider, external_id, entity_id, created_at) VALUES (?, ?, ?, ?)')
      .bind(row.provider, row.external_id, entityId, now),
    env.DB.prepare("UPDATE unresolved_entities SET status='RESOLVED', resolved_entity_id=?, resolved_by=?, resolved_at=? WHERE id=?")
      .bind(entityId, actor && actor.name || 'admin', now, unresolvedId),
    env.DB.prepare(
      "UPDATE data_conflicts SET status='RESOLVED', resolution=?, resolved_by=?, resolved_at=? WHERE status='OPEN' AND kind='unresolved_entity' AND value_b LIKE ?"
    ).bind('已建立实体映射：' + entityId, actor && actor.name || 'admin', now, '%' + row.external_id + '%'),
    env.DB.prepare(
      `INSERT INTO admin_audit_logs (actor_user_id, actor_name, action, target_type, target_id, reason, before_json, after_json, created_at)
       VALUES (?, ?, 'entity.resolve', 'unresolved_entity', ?, ?, ?, ?, ?)`
    ).bind(actor && actor.id != null ? actor.id : null, actor && actor.name || 'admin', unresolvedId, reason || null,
      JSON.stringify({ status: row.status, externalId: row.external_id }), JSON.stringify({ status: 'RESOLVED', entityId }), now)
  ]);
  return { ok: true, unresolvedId, entityId };
}

export { writeAudit };

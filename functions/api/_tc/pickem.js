// 赛事中心 · 公开 PICK'EM 读取与预测写入（服务端权威：身份、截止、版本、合法性全部服务端校验）
// 设计依据：《技术设计报告 V2.0》§8.3 / §9
import {
  effectivePickemStatus, stageState, isBye, normalizeIso, canonicalJson, sha256Hex,
  TIER_LABELS, DISCIPLINES, normalizeFormat, isGroupKnockoutFormat, GROUP_KNOCKOUT_SPEC,
  groupInfoForPosition, groupLabel, groupQuestionId, parseGroupQuestionId,
  teamQualifierQuestionId, parseTeamQualifierQuestionId, teamKnockoutTieCount,
  stageQuestionCount, maxScoreForStages, formatLabelOf,
  isTeamLeagueKnockoutFormat, TEAM_LEAGUE_KNOCKOUT_SPEC, TEAM_DISCIPLINE_LABELS, teamSpecFrom, teamMatchMeta
} from './rules.js';

function parseJson(text, fallback = null) {
  try { return text ? JSON.parse(text) : fallback; } catch (e) { return fallback; }
}

async function loadEntities(env, ids) {
  const map = new Map();
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return map;
  const placeholders = list.map(() => '?').join(',');
  const rows = (await env.DB.prepare(`SELECT id, display_name, country FROM entities WHERE id IN (${placeholders})`).bind(...list).all()).results || [];
  for (const r of rows) map.set(r.id, { id: r.id, name: r.display_name, country: r.country || null });
  return map;
}

function entityDto(entities, id, fallbackSeed = null) {
  if (!id) return null;
  const e = entities.get(id);
  return { id, name: e ? e.name : id, country: e ? e.country : null, seed: fallbackSeed };
}

function seedsFromSnapshot(dv) {
  const snap = parseJson(dv && dv.snapshot_json, null);
  if (!snap || !Array.isArray(snap.slots)) return new Map();
  const map = new Map();
  for (const s of snap.slots) {
    if (s && s.entityId && s.seed != null) map.set(s.entityId, Number(s.seed));
  }
  return map;
}

export async function listPickemEvents(env, { now = new Date().toISOString(), userId = null, includeUnlisted = false } = {}) {
  // 6 条查询互不依赖：并行发出，减少 D1 串行往返（列表加载速度）
  const [eventsRes, stagesRes, discsRes, partsRes, myPredsRes, myScoresRes] = await Promise.all([
    env.DB.prepare(
      `SELECT e.*, t.name AS tournament_name, t.start_date, t.end_date, t.data_status, t.status AS tournament_status
       FROM pickem_events e LEFT JOIN tournaments t ON t.id = e.tournament_id
       WHERE e.status <> 'DRAFT'`
    ).all(),
    env.DB.prepare('SELECT * FROM pickem_stages ORDER BY pickem_event_id, sort_order, round').all(),
    env.DB.prepare('SELECT id, draw_size FROM tournament_disciplines').all(),
    env.DB.prepare('SELECT pickem_event_id, COUNT(DISTINCT user_id) AS c FROM predictions GROUP BY pickem_event_id').all(),
    userId != null ? env.DB.prepare(
      'SELECT pickem_event_id, COUNT(*) AS c FROM predictions WHERE user_id = ? GROUP BY pickem_event_id'
    ).bind(userId).all() : Promise.resolve({ results: [] }),
    userId != null ? env.DB.prepare(
      'SELECT pickem_event_id, score, max_score, tier, correct_count FROM prediction_scores WHERE user_id = ?'
    ).bind(userId).all() : Promise.resolve({ results: [] })
  ]);
  const events = eventsRes.results || [];
  const stagesAll = stagesRes.results || [];
  const stagesByEvent = new Map();
  for (const s of stagesAll) {
    if (!stagesByEvent.has(s.pickem_event_id)) stagesByEvent.set(s.pickem_event_id, []);
    stagesByEvent.get(s.pickem_event_id).push(s);
  }
  const discs = discsRes.results || [];
  const drawSizeByDisc = new Map(discs.map(d => [d.id, d.draw_size]));
  const parts = partsRes.results || [];
  const partByEvent = new Map(parts.map(p => [p.pickem_event_id, Number(p.c)]));
  const myPreds = myPredsRes.results || [];
  const myPredByEvent = new Map(myPreds.map(p => [p.pickem_event_id, Number(p.c)]));
  const myScores = myScoresRes.results || [];
  const myScoreByEvent = new Map(myScores.map(s => [s.pickem_event_id, s]));

  const statusOrder = { OPEN: 0, READY: 1, LOCKED: 2, SETTLING: 3, SUSPENDED: 4, SETTLED: 5, CANCELLED: 6 };
  const list = events.map(e => {
    const stages = stagesByEvent.get(e.id) || [];
    const eff = effectivePickemStatus(e, stages, now);
    const rules = parseJson(e.rules_json, {}) || {};
    const coinAwards = rules.coinAwards !== false;
    const format = normalizeFormat(rules.format);
    const isGroup = isGroupKnockoutFormat(format);
    const isTeam = isTeamLeagueKnockoutFormat(format);
    const teamSpec = isTeam ? teamSpecFrom(rules) : null;
    const drawSize = drawSizeByDisc.get(e.discipline_id) || (isGroup ? GROUP_KNOCKOUT_SPEC.drawSize : (isTeam ? teamSpec.drawSize : 32));
    const maxScore = maxScoreForStages(stages, format, drawSize, teamSpec);
    const opens = stages.map(s => s.opens_at).filter(Boolean).sort();
    const locks = stages.map(s => s.locks_at).filter(Boolean).sort();
    const ms = myScoreByEvent.get(e.id);
    return {
      id: e.id,
      tournamentId: e.tournament_id,
      tournamentName: e.tournament_name || '未知赛事',
      startDate: e.start_date || null,
      endDate: e.end_date || null,
      dataStatus: e.data_status || null,
      discipline: DISCIPLINES[String(e.discipline_id).split(':').pop().toUpperCase()] || null,
      disciplineId: e.discipline_id,
      title: e.title,
      status: eff,
      statusLabel: pickemStatusLabel(eff),
      storedStatus: e.status,
      rulesetVersion: e.ruleset_version,
      format,
      formatLabel: formatLabelOf(format),
      ...(isGroup ? {
        groupCount: GROUP_KNOCKOUT_SPEC.groupCount,
        groupSize: GROUP_KNOCKOUT_SPEC.groupSize,
        qualifiersPerGroup: GROUP_KNOCKOUT_SPEC.qualifiersPerGroup,
        knockoutSize: GROUP_KNOCKOUT_SPEC.knockoutSize
      } : {}),
      ...(isTeam ? {
        groupCount: teamSpec.groupCount,
        groupSize: teamSpec.groupSize,
        tiesPerTeam: teamSpec.tiesPerTeam,
        leagueDisciplines: teamSpec.leagueDisciplines,
        leagueTieSize: teamSpec.leagueTieSize,
        qualifiersTotal: teamSpec.qualifiersTotal,
        knockoutDisciplines: teamSpec.knockoutDisciplines,
        knockoutTieSize: teamSpec.knockoutTieSize,
        knockoutWinsNeeded: teamSpec.knockoutWinsNeeded,
        knockoutSize: teamSpec.knockoutSize,
        knockoutByes: teamSpec.knockoutByes
      } : {}),
      simulationMode: rules.mode === 'simulation',
      coinAwards,
      unlisted: rules.unlisted === true,
      allowEdit: rules.allowEdit !== false,
      notice: rules.notice || '',
      sampleThresholds: !!rules.sampleThresholds,
      thresholds: coinAwards && Array.isArray(rules.thresholds) ? rules.thresholds : [],
      coinRule: coinAwards ? (rules.coinRule || null) : null,
      stages: stages.map(s => ({
        id: s.id, round: s.round, name: s.name, weight: s.weight,
        opensAt: s.opens_at || null, locksAt: s.locks_at, state: stageState(s, now)
      })),
      opensAt: opens[0] || null,
      locksAt: locks[locks.length - 1] || null,
      participants: partByEvent.get(e.id) || 0,
      maxScore,
      settledAt: e.settled_at || null,
      my: userId != null ? {
        submitted: myPredByEvent.get(e.id) || 0,
        score: ms ? ms.score : null,
        maxScore: ms ? ms.max_score : null,
        tier: ms ? ms.tier : null,
        tierLabel: ms && ms.tier ? (TIER_LABELS[ms.tier] || ms.tier) : null
      } : null
    };
  });
  list.sort((a, b) => {
    const sa = statusOrder[a.status] ?? 99, sb = statusOrder[b.status] ?? 99;
    if (sa !== sb) return sa - sb;
    return String(b.startDate || '').localeCompare(String(a.startDate || ''));
  });
  const visible = includeUnlisted ? list : list.filter(x => !x.unlisted);
  return { ok: true, now, events: visible };
}

export function pickemStatusLabel(status) {
  return ({
    OPEN: '预测开放中', READY: '即将开放', LOCKED: '已截止 · 待结算', SETTLING: '结算中',
    SETTLED: '已结算', SUSPENDED: '已暂停 · 待审核', CANCELLED: '已取消',
    DRAFT: '草稿'
  })[status] || status;
}

export async function getPickemDetail(env, pickemEventId, { now = new Date().toISOString(), userId = null } = {}) {
  // 读取并行化：活动/阶段/项目/我的预测/我的成绩/参与人数互不依赖，一次并发发出
  const [e, stagesRes, disc, myPicksRes, myScoreRow, partRow] = await Promise.all([
    env.DB.prepare(
      `SELECT e.*, t.name AS tournament_name, t.data_status, t.status AS tournament_status
       FROM pickem_events e LEFT JOIN tournaments t ON t.id = e.tournament_id WHERE e.id = ?`
    ).bind(pickemEventId).first(),
    env.DB.prepare('SELECT * FROM pickem_stages WHERE pickem_event_id = ? ORDER BY sort_order, round').bind(pickemEventId).all(),
    env.DB.prepare('SELECT * FROM tournament_disciplines WHERE id = (SELECT discipline_id FROM pickem_events WHERE id = ?)').bind(pickemEventId).first(),
    userId != null
      ? env.DB.prepare('SELECT stage_id, match_id, winner_entity_id, revision, updated_at FROM predictions WHERE user_id = ? AND pickem_event_id = ?').bind(userId, pickemEventId).all()
      : Promise.resolve({ results: [] }),
    userId != null
      ? env.DB.prepare('SELECT * FROM prediction_scores WHERE user_id = ? AND pickem_event_id = ?').bind(userId, pickemEventId).first()
      : Promise.resolve(null),
    env.DB.prepare('SELECT COUNT(DISTINCT user_id) AS c FROM predictions WHERE pickem_event_id = ?').bind(pickemEventId).first()
  ]);
  if (!e || e.status === 'DRAFT') return { ok: false, code: 'NOT_FOUND', error: '活动不存在或尚未发布' };
  const stages = stagesRes.results || [];
  if (!disc) return { ok: false, code: 'NOT_FOUND', error: '项目不存在' };
  // 第二轮并发：签表版本 / 全部场次 / 我的名次
  const [dv, matchesRes, myRankRow] = await Promise.all([
    disc.current_draw_version_id
      ? env.DB.prepare('SELECT * FROM draw_versions WHERE id = ?').bind(disc.current_draw_version_id).first()
      : Promise.resolve(null),
    env.DB.prepare('SELECT * FROM matches WHERE discipline_id = ? ORDER BY round, position').bind(disc.id).all(),
    myScoreRow
      ? env.DB.prepare(
        `SELECT COUNT(*) AS c FROM prediction_scores WHERE pickem_event_id = ? AND (score > ? OR (score = ? AND correct_count > ?))`
      ).bind(pickemEventId, myScoreRow.score, myScoreRow.score, myScoreRow.correct_count).first()
      : Promise.resolve(null)
  ]);
  const matches = matchesRes.results || [];
  const seedMap = seedsFromSnapshot(dv);
  const allIds = [];
  for (const m of matches) { if (m.side_a) allIds.push(m.side_a); if (m.side_b) allIds.push(m.side_b); if (m.winner_id) allIds.push(m.winner_id); }
  const entities = await loadEntities(env, allIds);
  const rules = parseJson(e.rules_json, {}) || {};
  const dvSnap = parseJson(dv && dv.snapshot_json, {}) || {};
  const format = normalizeFormat(rules.format || dvSnap.format);
  const isGroup = isGroupKnockoutFormat(format);
  const isTeam = isTeamLeagueKnockoutFormat(format);
  const teamSpec = isTeam ? teamSpecFrom(rules.format ? rules : dvSnap) : null;
  const drawSize = Number(disc.draw_size) || (isGroup ? GROUP_KNOCKOUT_SPEC.drawSize : (isTeam ? teamSpec.drawSize : 32));
  const eff = effectivePickemStatus(e, stages, now);

  const myPicksRows = myPicksRes.results || [];
  const myPickByMatch = new Map(myPicksRows.map(p => [p.match_id, p]));
  const pickedStageIds = new Set(myPicksRows.map(p => p.stage_id));
  const allowEdit = rules.allowEdit !== false;

  const myScore = myScoreRow ? {
    score: myScoreRow.score,
    maxScore: myScoreRow.max_score,
    correctCount: myScoreRow.correct_count,
    wrongCount: myScoreRow.wrong_count,
    voidCount: myScoreRow.void_count,
    tier: myScoreRow.tier || null,
    tierLabel: myScoreRow.tier ? (TIER_LABELS[myScoreRow.tier] || myScoreRow.tier) : null,
    settledAt: myScoreRow.settled_at,
    rulesetVersion: myScoreRow.ruleset_version,
    detail: parseJson(myScoreRow.detail_json, [])
  } : null;
  const detailByMatch = new Map((myScore ? myScore.detail : []).map(d => [d.matchId, d]));
  const myRank = myScoreRow ? Number(myRankRow ? myRankRow.c : 0) + 1 : null;
  const participants = partRow ? Number(partRow.c) : 0;

  const snapSlots = Array.isArray(dvSnap.slots) ? dvSnap.slots : [];
  // 小组 3 名选手（按签表快照顺序 A1/A2/A3，兜底从小组赛场次双方还原）
  const groupPlayerIds = (g) => {
    const base = g * GROUP_KNOCKOUT_SPEC.groupSize;
    const fromSnap = snapSlots.slice(base, base + GROUP_KNOCKOUT_SPEC.groupSize)
      .map(s => s && s.entityId).filter(Boolean);
    if (fromSnap.length >= GROUP_KNOCKOUT_SPEC.groupSize) return fromSnap;
    const gm = matches.filter(m => Number(m.round) === 0 && groupInfoForPosition(m.position).groupIndex === g)
      .sort((a, b) => Number(a.position) - Number(b.position));
    const m0 = gm.find(m => Number(m.position) % 3 === 0);
    const m1 = gm.find(m => Number(m.position) % 3 === 1);
    return [m0 && m0.side_a, m0 && m0.side_b, m1 && m1.side_b].filter(Boolean);
  };

  const stageDtos = stages.map(st => {
    const round = Number(st.round);
    const stageOpen = stageState(st, now) === 'OPEN';
    // allowEdit=false 的活动：该阶段一旦提交过预测即只读（服务端保存时同样强制）
    const canEdit = eff === 'OPEN' && stageOpen && (allowEdit || !pickedStageIds.has(st.id));
    // 三套赛制的淘汰赛都是推导式签表：开放填写时即使后续轮次对阵未定也下发题目，
    // 由前端按用户前面填写的胜者逐轮推导（服务端保存时同样按用户顺序校验）。
    const progressiveOpen = canEdit;
    const questions = [];
    let pendingCount = 0;

    if (isTeam && round === 0) {
      // 团体赛联赛阶段：只预测出线国家/地区（24 支队伍各 1 道是否出线题，共选出 12 支）
      const teamOrder = snapSlots.map(s => s && s.entityId).filter(Boolean);
      if (teamOrder.length < teamSpec.drawSize) {
        const seenT = new Set(teamOrder);
        for (const m of matches.filter(x => Number(x.round) === 0).sort((a, b) => Number(a.position) - Number(b.position))) {
          for (const id of [m.side_a, m.side_b]) if (id && !seenT.has(id)) { seenT.add(id); teamOrder.push(id); }
        }
      }
      for (let i = 0; i < teamOrder.length; i++) {
        const teamId = teamOrder[i];
        const qid = teamQualifierQuestionId(disc.id, teamId);
        const pick = myPickByMatch.get(qid) || null;
        const res = detailByMatch.get(qid) || null;
        const teamDto = entityDto(entities, teamId, seedMap.get(teamId) ?? null);
        const gIdx = Math.floor(i / teamSpec.groupSize);
        questions.push({
          matchId: qid,
          round: 0,
          position: i,
          group: groupLabel(gIdx),
          groupIndex: gIdx,
          qualifier: true,
          teamOnly: true,
          team: teamDto,
          candidates: [teamDto],
          sideA: teamDto,
          sideB: null,
          myPick: pick ? pick.winner_entity_id : null,
          myRevision: pick ? pick.revision : null,
          myUpdatedAt: pick ? pick.updated_at : null,
          result: res ? {
            actualWinnerId: res.actual,
            outcome: res.outcome,
            points: res.points,
            maxPoints: res.maxPoints,
            pick: res.pick,
            compensated: !!res.compensated
          } : null
        });
      }
    } else if (isGroup && round === 0) {
      // 小组赛：每组 1 题「谁出线」，共 16 题（3 名候选）
      for (let g = 0; g < GROUP_KNOCKOUT_SPEC.groupCount; g++) {
        const ids = groupPlayerIds(g);
        const qid = groupQuestionId(disc.id, g);
        const pick = myPickByMatch.get(qid) || null;
        const res = detailByMatch.get(qid) || null;
        const candidates = ids.map(id => entityDto(entities, id, seedMap.get(id) ?? null)).filter(Boolean);
        if (!candidates.length) { pendingCount++; continue; }
        questions.push({
          matchId: qid,
          round: 0,
          position: g,
          group: groupLabel(g),
          groupIndex: g,
          qualifier: true,
          candidates,
          sideA: candidates[0] || null,
          sideB: candidates[1] || candidates[0] || null,
          myPick: pick ? pick.winner_entity_id : null,
          myRevision: pick ? pick.revision : null,
          myUpdatedAt: pick ? pick.updated_at : null,
          result: res ? {
            actualWinnerId: res.actual,
            outcome: res.outcome,
            points: res.points,
            maxPoints: res.maxPoints,
            pick: res.pick,
            compensated: !!res.compensated
          } : null
        });
      }
    } else {
      const roundMatches = matches.filter(m => Number(m.round) === round && !isBye(m));
      for (const m of roundMatches) {
        if (!m.side_a || !m.side_b) {
          if (!progressiveOpen) { pendingCount++; continue; }
        }
        const pick = myPickByMatch.get(m.id) || null;
        const res = detailByMatch.get(m.id) || null;
        const gi = isGroup && Number(st.round) === 0 ? groupInfoForPosition(m.position) : null;
        let teamMeta = null;
        if (isTeam) {
          const tm = teamMatchMeta(m.round, m.position, teamSpec);
          const tie = Number(m.round) === 0 && Array.isArray(dvSnap.leagueTies) ? dvSnap.leagueTies[tm.tieIndex] : null;
          teamMeta = {
            tieIndex: tm.tieIndex,
            matchInTie: tm.matchInTie,
            stage: tm.stage,
            discipline: tm.discipline,
            disciplineLabel: TEAM_DISCIPLINE_LABELS[tm.discipline] || tm.discipline || '',
            group: tie ? (tie.group || null) : null,
            matchday: tie && tie.matchday != null ? Number(tie.matchday) : null
          };
        }
        questions.push({
          matchId: m.id,
          round: m.round,
          position: m.position,
          ...(gi ? { group: gi.group, groupMatch: gi.matchInGroup } : {}),
          ...(teamMeta || {}),
          scheduledAt: m.scheduled_at || null,
          sideA: entityDto(entities, m.side_a, seedMap.get(m.side_a) ?? null),
          sideB: entityDto(entities, m.side_b, seedMap.get(m.side_b) ?? null),
          myPick: pick ? pick.winner_entity_id : null,
          myRevision: pick ? pick.revision : null,
          myUpdatedAt: pick ? pick.updated_at : null,
          result: res ? {
            actualWinnerId: res.actual,
            outcome: res.outcome,
            points: res.points,
            maxPoints: res.maxPoints,
            pick: res.pick,
            compensated: !!res.compensated
          } : null
        });
      }
    }
    const picked = questions.filter(q => q.myPick).length;
    return {
      id: st.id, round: st.round, name: st.name, weight: st.weight,
      opensAt: st.opens_at || null, locksAt: st.locks_at,
      state: stageState(st, now),
      questions, pendingCount,
      myPickedCount: picked,
      canEdit,
      pointsEarned: questions.reduce((sum, q) => sum + (q.result ? q.result.points : 0), 0),
      pointsMax: questions.reduce((sum, q) => sum + (q.result ? q.result.maxPoints : Number(st.weight) || 0), 0)
    };
  });

  return {
    ok: true,
    now,
    event: {
      id: e.id,
      tournamentId: e.tournament_id,
      tournamentName: e.tournament_name || '未知赛事',
      dataStatus: e.data_status || null,
      discipline: DISCIPLINES[String(disc.discipline).toUpperCase()] || disc.discipline,
      disciplineId: disc.id,
      title: e.title,
      status: eff,
      statusLabel: pickemStatusLabel(eff),
      storedStatus: e.status,
      rulesetVersion: e.ruleset_version,
      format,
      formatLabel: formatLabelOf(format),
      ...(isGroup ? {
        groupCount: GROUP_KNOCKOUT_SPEC.groupCount,
        groupSize: GROUP_KNOCKOUT_SPEC.groupSize,
        qualifiersPerGroup: GROUP_KNOCKOUT_SPEC.qualifiersPerGroup,
        knockoutSize: GROUP_KNOCKOUT_SPEC.knockoutSize
      } : {}),
      ...(isTeam ? {
        groupCount: teamSpec.groupCount,
        groupSize: teamSpec.groupSize,
        tiesPerTeam: teamSpec.tiesPerTeam,
        leagueDisciplines: teamSpec.leagueDisciplines,
        leagueTieSize: teamSpec.leagueTieSize,
        qualifiersTotal: teamSpec.qualifiersTotal,
        knockoutDisciplines: teamSpec.knockoutDisciplines,
        knockoutTieSize: teamSpec.knockoutTieSize,
        knockoutWinsNeeded: teamSpec.knockoutWinsNeeded,
        knockoutSize: teamSpec.knockoutSize,
        knockoutByes: teamSpec.knockoutByes
      } : {}),
      simulationMode: rules.mode === 'simulation',
      coinAwards: rules.coinAwards !== false,
      unlisted: rules.unlisted === true,
      allowEdit: rules.allowEdit !== false,
      notice: rules.notice || '',
      rules: {
        mode: rules.mode || 'standard',
        coinAwards: rules.coinAwards !== false,
        unlisted: rules.unlisted === true,
        allowEdit: rules.allowEdit !== false,
        notice: rules.notice || '',
        thresholds: rules.coinAwards !== false && Array.isArray(rules.thresholds) ? rules.thresholds : [],
        sampleThresholds: !!rules.sampleThresholds,
        coinRule: rules.coinAwards !== false ? (rules.coinRule || null) : null,
        formula: rules.formula || '',
        policies: rules.policies || {},
        weights: rules.weights || null
      },
      drawVersion: dv ? { id: dv.id, version: dv.version, status: dv.status, approvedAt: dv.approved_at || null } : null,
      drawSize,
      maxScore: maxScoreForStages(stages, format, drawSize, teamSpec),
      settledAt: e.settled_at || null,
      participants
    },
    stages: stageDtos,
    my: userId != null ? {
      picks: myPicksRows.map(p => ({ matchId: p.match_id, winnerEntityId: p.winner_entity_id, revision: p.revision, updatedAt: p.updated_at })),
      submittedCount: myPicksRows.length,
      score: myScore,
      rank: myRank
    } : null
  };
}

// 保存/修改某阶段预测（批量整体替换该阶段当前选择）
// body: { drawVersionId, predictions: [{ matchId, predictedWinnerEntityId }], requestId? }
export async function saveStagePredictions(env, pickemEventId, stageId, user, body, { now = new Date().toISOString() } = {}) {
  if (!user || user.id == null) return { ok: false, code: 'UNAUTHENTICATED', error: '未登录', status: 401 };
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, code: 'VALIDATION_FAILED', error: '请求体格式错误', status: 400 };
  const allowedTop = new Set(['drawVersionId', 'predictions', 'requestId']);
  for (const k of Object.keys(body)) {
    if (!allowedTop.has(k)) return { ok: false, code: 'VALIDATION_FAILED', error: '包含未知字段：' + k, status: 400 };
  }
  if (typeof body.drawVersionId !== 'string' || !body.drawVersionId) return { ok: false, code: 'VALIDATION_FAILED', error: '缺少 drawVersionId', status: 400 };
  if (!Array.isArray(body.predictions)) return { ok: false, code: 'VALIDATION_FAILED', error: 'predictions 必须为数组', status: 400 };
  if (body.predictions.length > 256) return { ok: false, code: 'VALIDATION_FAILED', error: 'predictions 条目过多', status: 400 };
  if (body.requestId != null && (typeof body.requestId !== 'string' || body.requestId.length > 80)) {
    return { ok: false, code: 'VALIDATION_FAILED', error: 'requestId 非法', status: 400 };
  }
  const requestId = body.requestId || null;

  // 读取并行化：活动/阶段/项目/场次/已保存预测/幂等重放记录互不依赖，一次并发发出
  const [event, stage, disc, matchesRes, priorRowsRes, reqRow] = await Promise.all([
    env.DB.prepare('SELECT * FROM pickem_events WHERE id = ?').bind(pickemEventId).first(),
    env.DB.prepare('SELECT * FROM pickem_stages WHERE id = ? AND pickem_event_id = ?').bind(stageId, pickemEventId).first(),
    env.DB.prepare('SELECT * FROM tournament_disciplines WHERE id = (SELECT discipline_id FROM pickem_events WHERE id = ?)').bind(pickemEventId).first(),
    env.DB.prepare('SELECT * FROM matches WHERE discipline_id = (SELECT discipline_id FROM pickem_events WHERE id = ?) ORDER BY round, position').bind(pickemEventId).all(),
    env.DB.prepare('SELECT stage_id, match_id, winner_entity_id FROM predictions WHERE user_id = ? AND pickem_event_id = ?').bind(user.id, pickemEventId).all(),
    requestId
      ? env.DB.prepare('SELECT fingerprint, response_json FROM prediction_requests WHERE user_id = ? AND request_id = ?').bind(user.id, requestId).first()
      : Promise.resolve(null)
  ]);
  if (!event || event.status === 'DRAFT') return { ok: false, code: 'NOT_FOUND', error: '活动不存在', status: 404 };
  if (!stage) return { ok: false, code: 'NOT_FOUND', error: '阶段不存在', status: 404 };

  if (event.status !== 'PUBLISHED') {
    const msg = event.status === 'SETTLED' ? '活动已结算，预测只读' : event.status === 'SUSPENDED' ? '活动已暂停，暂不接受修改' : '活动当前不接受提交';
    return { ok: false, code: 'STAGE_LOCKED', error: msg, status: 409 };
  }
  if (stage.opens_at && now < stage.opens_at) {
    return { ok: false, code: 'EVENT_NOT_OPEN', error: '该阶段尚未开放', status: 409 };
  }
  if (now >= stage.locks_at) {
    return { ok: false, code: 'STAGE_LOCKED', error: '该阶段已截止，预测只读', status: 409 };
  }
  if (!disc) return { ok: false, code: 'DRAW_VERSION_CONFLICT', error: '签表尚未发布', status: 409 };
  const currentDvId = disc.current_draw_version_id || null;
  if (!currentDvId) return { ok: false, code: 'DRAW_VERSION_CONFLICT', error: '签表尚未发布', status: 409 };
  if (body.drawVersionId !== currentDvId) {
    return { ok: false, code: 'DRAW_VERSION_CONFLICT', error: '签表版本已更新，请刷新后重试', status: 409 };
  }
  const dv = await env.DB.prepare('SELECT id, status, snapshot_json FROM draw_versions WHERE id = ?').bind(currentDvId).first();
  if (!dv || dv.status !== 'APPROVED') return { ok: false, code: 'DRAW_VERSION_CONFLICT', error: '当前签表版本不可作答', status: 409 };
  const dvSnap = parseJson(dv.snapshot_json, {}) || {};
  const eventRules = parseJson(event.rules_json, {}) || {};
  const format = normalizeFormat(eventRules.format || dvSnap.format);
  const isGroup = isGroupKnockoutFormat(format);
  const isTeam = isTeamLeagueKnockoutFormat(format);
  const teamSpec = isTeam ? teamSpecFrom(eventRules.format ? eventRules : dvSnap) : null;
  const stageRound = Number(stage.round);

  const allMatches = matchesRes.results || [];
  const matchById = new Map(allMatches.map(m => [m.id, m]));
  // 用户已保存的预测（用于按填写顺序推导淘汰赛对阵：上一轮选出的胜者即下一轮参赛者）
  const priorRows = priorRowsRes.results || [];
  const priorPick = new Map(priorRows.map(r => [r.match_id, r.winner_entity_id]));
  const snapSlots = Array.isArray(dvSnap.slots) ? dvSnap.slots : [];
  const groupCandidates = (g) => {
    const base = g * GROUP_KNOCKOUT_SPEC.groupSize;
    const fromSnap = snapSlots.slice(base, base + GROUP_KNOCKOUT_SPEC.groupSize)
      .map(s => s && s.entityId).filter(Boolean);
    if (fromSnap.length >= GROUP_KNOCKOUT_SPEC.groupSize) return fromSnap;
    const gm = allMatches.filter(m => Number(m.round) === 0 && groupInfoForPosition(m.position).groupIndex === g)
      .sort((a, b) => Number(a.position) - Number(b.position));
    const m0 = gm.find(m => Number(m.position) % 3 === 0);
    const m1 = gm.find(m => Number(m.position) % 3 === 1);
    return [m0 && m0.side_a, m0 && m0.side_b, m1 && m1.side_b].filter(Boolean);
  };
  // 按用户已保存的填写顺序推导某场淘汰赛的双方：
  //   传统签表首轮 = 签表真实对阵；小组赛制 16 强 = 用户选出的相邻两小组出线者；
  //   其余轮次 = 用户在上轮为两场前置比赛选出的胜者（轮空场次取实际晋级者）。
  const derivedSides = (round, position) => {
    const m = allMatches.find(x => Number(x.round) === round && Number(x.position) === position);
    if (!m) return { sideA: null, sideB: null };
    if (round === 1) {
      if (isGroup) {
        const qa = priorPick.get(groupQuestionId(event.discipline_id, 2 * position)) || null;
        const qb = priorPick.get(groupQuestionId(event.discipline_id, 2 * position + 1)) || null;
        return { sideA: qa, sideB: qb };
      }
      return { sideA: m.side_a || null, sideB: m.side_b || null };
    }
    const feederSide = (fp) => {
      const fm = allMatches.find(x => Number(x.round) === round - 1 && Number(x.position) === fp);
      if (!fm) return null;
      if (isBye(fm)) return fm.winner_id || fm.side_a || fm.side_b || null;
      return priorPick.get(fm.id) || null;
    };
    return { sideA: feederSide(position * 2), sideB: feederSide(position * 2 + 1) };
  };

  // ===== 团体赛推导：用户选出的 12 支出线队按队伍种子顺位落位 16 签，逐轮推导团体对抗双方与胜者 =====
  const TEAM_R16_TEMPLATE = [[7, 8], [4, 11], [10, 5], [6, 9]];
  const teamQualifierIds = new Set(snapSlots.map(s => s && s.entityId).filter(Boolean));
  const teamUserQualifierList = () => {
    const picked = new Set();
    for (const [k, v] of priorPick.entries()) {
      const q = parseTeamQualifierQuestionId(k);
      if (q && q.disciplineId === event.discipline_id && v) picked.add(v);
    }
    const order = snapSlots.map((s, i) => ({ teamId: s && s.entityId, seed: s && s.seed != null ? Number(s.seed) : null, slot: i })).filter(x => x.teamId);
    return order.filter(x => picked.has(x.teamId))
      .sort((a, b) => (a.seed != null ? a.seed : 999) - (b.seed != null ? b.seed : 999) || a.slot - b.slot)
      .map(x => x.teamId);
  };
  const computeTeamUserBracket = () => {
    const Q = teamUserQualifierList();
    const readyQ = Q.length >= teamSpec.qualifiersTotal;
    const sidesByRound = new Map();
    const winnersByRound = new Map();
    for (let r = 1; r <= 4; r++) {
      const tieCount = teamKnockoutTieCount(r, teamSpec);
      const sides = [];
      for (let ti = 0; ti < tieCount; ti++) {
        let a = null, b = null;
        if (readyQ) {
          if (r === 1) {
            const pair = TEAM_R16_TEMPLATE[ti] || [0, 1];
            a = Q[pair[0]] || null; b = Q[pair[1]] || null;
          } else if (r === 2) {
            const w1 = winnersByRound.get(1) || [];
            const pairs = [[Q[0], w1[0]], [w1[1], Q[3]], [Q[2], w1[2]], [w1[3], Q[1]]];
            a = pairs[ti] ? (pairs[ti][0] || null) : null;
            b = pairs[ti] ? (pairs[ti][1] || null) : null;
          } else if (r === 3) {
            const w2 = winnersByRound.get(2) || [];
            a = w2[ti * 2] || null; b = w2[ti * 2 + 1] || null;
          } else if (r === 4) {
            const w3 = winnersByRound.get(3) || [];
            a = w3[0] || null; b = w3[1] || null;
          }
        }
        sides.push({ sideA: a, sideB: b });
      }
      sidesByRound.set(r, sides);
      const winners = sides.map((s, ti) => {
        if (!s.sideA || !s.sideB) return null;
        let wa = 0, wb = 0;
        for (let k = 0; k < teamSpec.knockoutTieSize; k++) {
          const m = allMatches.find(x => Number(x.round) === r && Number(x.position) === ti * teamSpec.knockoutTieSize + k);
          const pk = m ? priorPick.get(m.id) : null;
          if (pk === s.sideA) wa++; else if (pk === s.sideB) wb++;
        }
        if (wa >= teamSpec.knockoutWinsNeeded) return s.sideA;
        if (wb >= teamSpec.knockoutWinsNeeded) return s.sideB;
        return null;
      });
      winnersByRound.set(r, winners);
    }
    return { Q, sidesByRound };
  };
  const teamBracket = isTeam && stageRound >= 1 ? computeTeamUserBracket() : null;
  const teamStageItems = [];

  const allowedItemKeys = new Set(['matchId', 'predictedWinnerEntityId']);
  const picks = [];
  const seen = new Set();
  for (const item of body.predictions) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { ok: false, code: 'VALIDATION_FAILED', error: '预测条目格式错误', status: 400 };
    for (const k of Object.keys(item)) {
      if (!allowedItemKeys.has(k)) return { ok: false, code: 'VALIDATION_FAILED', error: '预测条目包含未知字段：' + k, status: 400 };
    }
    if (typeof item.matchId !== 'string' || typeof item.predictedWinnerEntityId !== 'string') {
      return { ok: false, code: 'VALIDATION_FAILED', error: '预测条目字段缺失', status: 400 };
    }
    if (seen.has(item.matchId)) return { ok: false, code: 'VALIDATION_FAILED', error: '同一场次重复提交', status: 400 };
    seen.add(item.matchId);
    // 团体赛制 round 0：只选联赛出线队伍（每支队伍一道题 <disc>:r0:t<teamId>，最多 12 支）
    const teamQ = parseTeamQualifierQuestionId(item.matchId);
    if (isTeam && stageRound === 0) {
      if (!teamQ) return { ok: false, code: 'INVALID_MATCH', error: '场次不属于该阶段或不是有效题目', status: 400 };
      if (teamQ.disciplineId !== event.discipline_id || !teamQualifierIds.has(teamQ.teamId)) {
        return { ok: false, code: 'INVALID_MATCH', error: '队伍题目不存在', status: 400 };
      }
      if (item.predictedWinnerEntityId !== teamQ.teamId) {
        return { ok: false, code: 'INVALID_ENTITY', error: '所选队伍与题目不一致', status: 400 };
      }
      picks.push({ matchId: item.matchId, winnerEntityId: item.predictedWinnerEntityId });
      continue;
    }
    // 小组赛制 round 0：每组 1 道出线者题（groupId 题目 ID，候选为组内 3 名选手）
    const groupQ = parseGroupQuestionId(item.matchId);
    if (isGroup && stageRound === 0 && groupQ) {
      if (groupQ.disciplineId !== event.discipline_id) {
        return { ok: false, code: 'INVALID_MATCH', error: '场次不属于该阶段或不是有效题目', status: 400 };
      }
      const g = groupQ.groupIndex;
      if (!(g >= 0 && g < GROUP_KNOCKOUT_SPEC.groupCount)) {
        return { ok: false, code: 'INVALID_MATCH', error: '小组题目不存在', status: 400 };
      }
      const cands = groupCandidates(g);
      if (cands.length < GROUP_KNOCKOUT_SPEC.groupSize) {
        return { ok: false, code: 'INVALID_MATCH', error: '小组选手信息不完整，无法作答', status: 400 };
      }
      if (!cands.includes(item.predictedWinnerEntityId)) {
        return { ok: false, code: 'INVALID_ENTITY', error: '所选选手不在该小组内', status: 400 };
      }
      picks.push({ matchId: item.matchId, winnerEntityId: item.predictedWinnerEntityId });
      continue;
    }
    const m = matchById.get(item.matchId);
    if (!m || Number(m.round) !== stageRound || isBye(m)) {
      return { ok: false, code: 'INVALID_MATCH', error: '场次不属于该阶段或不是有效题目', status: 400 };
    }
    if (isTeam) {
      if (stageRound === 0) {
        return { ok: false, code: 'INVALID_MATCH', error: '场次不属于该阶段或不是有效题目', status: 400 };
      }
      const tieIndex = Math.floor(Number(m.position) / teamSpec.knockoutTieSize);
      const matchInTie = Number(m.position) % teamSpec.knockoutTieSize;
      const sidesList = teamBracket && teamBracket.sidesByRound.get(stageRound) ? teamBracket.sidesByRound.get(stageRound) : [];
      const sides = sidesList[tieIndex] || null;
      if (!sides || !sides.sideA || !sides.sideB) {
        return { ok: false, code: 'BRACKET_INCOMPLETE', error: '请先完成联赛出线队与前置轮次预测，再填写本场团体对抗', status: 400 };
      }
      if (item.predictedWinnerEntityId !== sides.sideA && item.predictedWinnerEntityId !== sides.sideB) {
        return { ok: false, code: 'INVALID_ENTITY', error: '所选队伍不在你在签表中推导出的本轮对阵双方之中', status: 400 };
      }
      teamStageItems.push({ matchId: item.matchId, tieIndex, matchInTie, entity: item.predictedWinnerEntityId, sideA: sides.sideA, sideB: sides.sideB });
      picks.push({ matchId: item.matchId, winnerEntityId: item.predictedWinnerEntityId });
      continue;
    }
    if (stageRound === 0) {
      return { ok: false, code: 'INVALID_MATCH', error: '场次不属于该阶段或不是有效题目', status: 400 };
    }
    const { sideA, sideB } = derivedSides(stageRound, Number(m.position));
    if (!sideA || !sideB) {
      return { ok: false, code: 'BRACKET_INCOMPLETE', error: '请先完成上一轮（或小组）预测，再填写本轮对阵', status: 400 };
    }
    if (item.predictedWinnerEntityId !== sideA && item.predictedWinnerEntityId !== sideB) {
      return { ok: false, code: 'INVALID_ENTITY', error: '所选实体不在你在签表中推导出的本轮对阵双方之中', status: 400 };
    }
    picks.push({ matchId: item.matchId, winnerEntityId: item.predictedWinnerEntityId });
  }
  if (isTeam && stageRound === 0 && picks.length > teamSpec.qualifiersTotal) {
    return { ok: false, code: 'VALIDATION_FAILED', error: `最多选择 ${teamSpec.qualifiersTotal} 支出线队伍`, status: 400 };
  }
  // 团体赛淘汰赛：每个团体对抗内必须按单项顺序填写；一方先到 3 胜（如 3-0）后剩余单项不得再提交
  if (isTeam && stageRound >= 1 && teamStageItems.length) {
    const byTie = new Map();
    for (const it of teamStageItems) {
      if (!byTie.has(it.tieIndex)) byTie.set(it.tieIndex, new Map());
      byTie.get(it.tieIndex).set(it.matchInTie, it);
    }
    for (const byK of byTie.values()) {
      const first = byK.values().next().value;
      let wa = 0, wb = 0;
      for (let k = 0; k < teamSpec.knockoutTieSize; k++) {
        if (wa >= teamSpec.knockoutWinsNeeded || wb >= teamSpec.knockoutWinsNeeded) {
          if (byK.has(k)) return { ok: false, code: 'TIE_DECIDED', error: '该团体对抗已分出胜负，剩余单项不进行、无需预测', status: 400 };
          continue;
        }
        if (!byK.has(k)) {
          if ([...byK.keys()].some(x => x > k)) {
            return { ok: false, code: 'BRACKET_INCOMPLETE', error: `请按单项顺序逐项填写该团体对抗（第 ${k + 1} 项尚未预测）`, status: 400 };
          }
          break;
        }
        const it = byK.get(k);
        if (it.entity === first.sideA) wa++; else wb++;
      }
    }
  }
  picks.sort((a, b) => a.matchId < b.matchId ? -1 : a.matchId > b.matchId ? 1 : 0);

  // allowEdit=false 的活动：已提交过的阶段不可再改（相同内容重复提交/网络重试仍放行）
  if (eventRules.allowEdit === false) {
    const existingRows = priorRows.filter(r => r.stage_id === stageId);
    if (existingRows.length) {
      const prevMap = new Map(existingRows.map(r => [r.match_id, r.winner_entity_id]));
      const same = existingRows.length === picks.length && picks.every(p => prevMap.get(p.matchId) === p.winnerEntityId);
      if (!same) return { ok: false, code: 'PREDICTION_LOCKED', error: '本活动设置为提交后不可修改预测', status: 409 };
    }
  }

  const fingerprint = await sha256Hex(canonicalJson({ drawVersionId: body.drawVersionId, picks }));
  if (requestId && reqRow) {
    if (reqRow.fingerprint !== fingerprint) {
      return { ok: false, code: 'VALIDATION_FAILED', error: '重复的 requestId 对应不同提交内容', status: 409 };
    }
    const cached = parseJson(reqRow.response_json, null);
    if (cached) return { ...cached, replayed: true };
  }

  const rulesetVersion = event.ruleset_version;
  const stmts = [];
  // 1) 删除本阶段未被本次提交覆盖的旧选择（条件更新：仅截止前生效）
  if (picks.length) {
    const placeholders = picks.map(() => '?').join(',');
    stmts.push(env.DB.prepare(
      `DELETE FROM predictions WHERE user_id = ? AND pickem_event_id = ? AND stage_id = ? AND match_id NOT IN (${placeholders})
       AND EXISTS (SELECT 1 FROM pickem_stages WHERE id = ? AND locks_at > ?)`
    ).bind(user.id, pickemEventId, stageId, ...picks.map(p => p.matchId), stageId, now));
  } else {
    stmts.push(env.DB.prepare(
      `DELETE FROM predictions WHERE user_id = ? AND pickem_event_id = ? AND stage_id = ?
       AND EXISTS (SELECT 1 FROM pickem_stages WHERE id = ? AND locks_at > ?)`
    ).bind(user.id, pickemEventId, stageId, stageId, now));
  }
  for (const p of picks) {
    stmts.push(env.DB.prepare(
      `INSERT INTO predictions (user_id, pickem_event_id, stage_id, match_id, winner_entity_id, draw_version_id, ruleset_version, revision, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, 1, ?, ?
       WHERE EXISTS (SELECT 1 FROM pickem_stages s JOIN pickem_events e ON e.id = s.pickem_event_id
                     WHERE s.id = ? AND s.locks_at > ? AND e.status = 'PUBLISHED')
         AND EXISTS (SELECT 1 FROM tournament_disciplines td JOIN draw_versions dv ON dv.id = td.current_draw_version_id
                     WHERE td.id = ? AND dv.id = ? AND dv.status = 'APPROVED')
       ON CONFLICT(user_id, pickem_event_id, stage_id, match_id) DO UPDATE SET
         winner_entity_id = excluded.winner_entity_id,
         draw_version_id = excluded.draw_version_id,
         ruleset_version = excluded.ruleset_version,
         revision = predictions.revision + 1,
         updated_at = excluded.updated_at
       WHERE predictions.winner_entity_id <> excluded.winner_entity_id
          OR predictions.draw_version_id <> excluded.draw_version_id`
    ).bind(
      user.id, pickemEventId, stageId, p.matchId, p.winnerEntityId, currentDvId, rulesetVersion, now, now,
      stageId, now, event.discipline_id, currentDvId
    ));
    stmts.push(env.DB.prepare(
      `INSERT OR IGNORE INTO prediction_revisions (prediction_id, revision, user_id, pickem_event_id, stage_id, match_id, winner_entity_id, draw_version_id, ruleset_version, request_id, created_at)
       SELECT id, revision, user_id, pickem_event_id, stage_id, match_id, winner_entity_id, draw_version_id, ruleset_version, ?, ?
       FROM predictions WHERE user_id = ? AND pickem_event_id = ? AND stage_id = ? AND match_id = ?`
    ).bind(requestId, now, user.id, pickemEventId, stageId, p.matchId));
  }
  await env.DB.batch(stmts);

  // 数据库条件更新兜底后，再核对一次服务端状态（截止边缘 / 版本竞态）+ 读取回执（并行）
  const [afterStage, afterEvent, afterDisc, savedRowsRes] = await Promise.all([
    env.DB.prepare('SELECT locks_at FROM pickem_stages WHERE id = ?').bind(stageId).first(),
    env.DB.prepare('SELECT status FROM pickem_events WHERE id = ?').bind(pickemEventId).first(),
    env.DB.prepare('SELECT current_draw_version_id FROM tournament_disciplines WHERE id = ?').bind(event.discipline_id).first(),
    env.DB.prepare('SELECT match_id, winner_entity_id, revision, updated_at FROM predictions WHERE user_id = ? AND pickem_event_id = ? AND stage_id = ? ORDER BY match_id')
      .bind(user.id, pickemEventId, stageId).all()
  ]);
  if (now >= afterStage.locks_at || !afterEvent || afterEvent.status !== 'PUBLISHED') {
    return { ok: false, code: 'STAGE_LOCKED', error: '该阶段已截止，预测只读', status: 409 };
  }
  if (!afterDisc || afterDisc.current_draw_version_id !== body.drawVersionId) {
    return { ok: false, code: 'DRAW_VERSION_CONFLICT', error: '签表版本已更新，请刷新后重试', status: 409 };
  }
  const savedRows = savedRowsRes.results || [];
  const response = {
    ok: true,
    pickemEventId,
    stageId,
    drawVersionId: currentDvId,
    rulesetVersion,
    stageState: stageState({ ...stage }, now),
    savedAt: now,
    requestId,
    predictions: savedRows.map(r => ({ matchId: r.match_id, predictedWinnerEntityId: r.winner_entity_id, revision: r.revision, updatedAt: r.updated_at }))
  };
  if (requestId) {
    await env.DB.prepare(
      'INSERT OR IGNORE INTO prediction_requests (user_id, request_id, pickem_event_id, stage_id, fingerprint, response_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(user.id, requestId, pickemEventId, stageId, fingerprint, JSON.stringify(response), now).run();
  }
  return response;
}

// 批量保存多个阶段（「保存全部修改」一次 HTTP 请求完成，服务端按轮次顺序逐阶段校验与保存）
// body: { drawVersionId, stages: [{ stageId, predictions: [{ matchId, predictedWinnerEntityId }] }], requestId? }
export async function saveMultipleStages(env, pickemEventId, user, body, { now = new Date().toISOString() } = {}) {
  if (!user || user.id == null) return { ok: false, code: 'UNAUTHENTICATED', error: '未登录', status: 401 };
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, code: 'VALIDATION_FAILED', error: '请求体格式错误', status: 400 };
  const allowedTop = new Set(['drawVersionId', 'stages', 'requestId']);
  for (const k of Object.keys(body)) {
    if (!allowedTop.has(k)) return { ok: false, code: 'VALIDATION_FAILED', error: '包含未知字段：' + k, status: 400 };
  }
  if (typeof body.drawVersionId !== 'string' || !body.drawVersionId) return { ok: false, code: 'VALIDATION_FAILED', error: '缺少 drawVersionId', status: 400 };
  if (!Array.isArray(body.stages) || !body.stages.length) return { ok: false, code: 'VALIDATION_FAILED', error: 'stages 必须为非空数组', status: 400 };
  if (body.stages.length > 12) return { ok: false, code: 'VALIDATION_FAILED', error: 'stages 条目过多', status: 400 };
  if (body.requestId != null && (typeof body.requestId !== 'string' || body.requestId.length > 80)) {
    return { ok: false, code: 'VALIDATION_FAILED', error: 'requestId 非法', status: 400 };
  }
  const batchReqId = body.requestId || null;
  const stageRows = (await env.DB.prepare(
    'SELECT id, round, name FROM pickem_stages WHERE pickem_event_id = ? ORDER BY sort_order, round'
  ).bind(pickemEventId).all()).results || [];
  const stageById = new Map(stageRows.map(s => [s.id, s]));
  const seen = new Set();
  const items = [];
  for (const it of body.stages) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) return { ok: false, code: 'VALIDATION_FAILED', error: '阶段条目格式错误', status: 400 };
    const keys = Object.keys(it);
    if (keys.some(k => k !== 'stageId' && k !== 'predictions')) return { ok: false, code: 'VALIDATION_FAILED', error: '阶段条目包含未知字段', status: 400 };
    if (typeof it.stageId !== 'string' || !it.stageId) return { ok: false, code: 'VALIDATION_FAILED', error: '缺少 stageId', status: 400 };
    if (!Array.isArray(it.predictions)) return { ok: false, code: 'VALIDATION_FAILED', error: 'predictions 必须为数组', status: 400 };
    if (it.predictions.length > 256) return { ok: false, code: 'VALIDATION_FAILED', error: 'predictions 条目过多', status: 400 };
    if (seen.has(it.stageId)) return { ok: false, code: 'VALIDATION_FAILED', error: '同一阶段重复提交', status: 400 };
    seen.add(it.stageId);
    const st = stageById.get(it.stageId);
    if (!st) return { ok: false, code: 'NOT_FOUND', error: '阶段不存在', status: 404 };
    items.push({ stageId: it.stageId, round: Number(st.round), name: st.name, predictions: it.predictions });
  }
  items.sort((a, b) => a.round - b.round);
  const savedStages = [];
  let totalPredictions = 0;
  for (const it of items) {
    const subRequestId = batchReqId ? `${batchReqId.slice(0, 60)}:s${it.round}` : undefined;
    const res = await saveStagePredictions(env, pickemEventId, it.stageId, user, {
      drawVersionId: body.drawVersionId, predictions: it.predictions, requestId: subRequestId
    }, { now });
    if (!res.ok) return { ...res, partialSaved: savedStages };
    const preds = res.predictions || [];
    totalPredictions += preds.length;
    savedStages.push({
      stageId: it.stageId, round: it.round, name: it.name,
      predictions: preds, replayed: !!res.replayed, stageState: res.stageState
    });
  }
  return {
    ok: true,
    pickemEventId,
    drawVersionId: body.drawVersionId,
    requestId: batchReqId,
    savedCount: savedStages.length,
    totalPredictions,
    savedAt: now,
    stages: savedStages
  };
}

export { loadEntities, entityDto, parseJson, seedsFromSnapshot };

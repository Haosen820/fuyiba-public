// 赛事中心 · 公开只读 DTO 与管理端概览查询
// 原则：公开 DTO 只暴露已发布（APPROVED）签表与内部模型；不返回来源原始 payload / token / 他人预测。
import {
  DISCIPLINES, isBye, isVoid, isTrustedResult, effectivePickemStatus, TIER_LABELS,
  normalizeFormat, isGroupKnockoutFormat, GROUP_KNOCKOUT_SPEC, groupLabel, groupInfoForPosition,
  stageWeightsFor, stageQuestionCount, matchRoundName, resolveGroupStandings, formatLabelOf,
  isTeamLeagueKnockoutFormat, TEAM_LEAGUE_KNOCKOUT_SPEC, TEAM_DISCIPLINE_LABELS, teamSpecFrom,
  teamLeagueStandings, summarizeTeamTie, teamKnockoutStructure, teamMatchMeta,
  resolveBracket, matchId
} from './rules.js';
import { listPickemEvents, pickemStatusLabel } from './pickem.js';

export function matchStatusLabel(status) {
  return ({
    SCHEDULED: '未开始', LIVE: '进行中', RESULT_PENDING: '赛果待确认',
    FINAL: '已确认', REVISED: '已修订', VOID: '取消（不计分）', BYE: '轮空晋级'
  })[status] || status;
}

const DATA_STATUS_LABEL = { demo: '演示数据', provisional: '待核验', verified: '已核验' };
const TOURNAMENT_STATUS_LABEL = { SCHEDULED: '即将开始', IN_PROGRESS: '进行中', COMPLETED: '已结束', CANCELLED: '已取消' };

function parseJson(text, fallback = null) {
  try { return text ? JSON.parse(text) : fallback; } catch (e) { return fallback; }
}

async function loadEntityMap(env, ids) {
  const map = new Map();
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return map;
  const ph = list.map(() => '?').join(',');
  const rows = (await env.DB.prepare(`SELECT id, display_name, country FROM entities WHERE id IN (${ph})`).bind(...list).all()).results || [];
  for (const r of rows) map.set(r.id, { id: r.id, name: r.display_name, country: r.country || null });
  return map;
}

function seedsFromDv(dv) {
  const snap = parseJson(dv && dv.snapshot_json, null);
  const map = new Map();
  if (snap && Array.isArray(snap.slots)) for (const s of snap.slots) if (s && s.entityId && s.seed != null) map.set(s.entityId, Number(s.seed));
  return map;
}

// ---------- 防提前泄露赛果：活动预测尚未截止的轮次，公开接口不返回胜者/比分/晋级推导 ----------
// 背景：赛事生成器可在创建时就写入模拟赛果（或真实赛事提前有赛果）；若该赛事关联的羽坛预言还有阶段可作答，
// 公开签表/赛程接口不能把这些轮次的胜者暴露出去，否则可直接照着网络响应填满分。
function hiddenRoundsForPickem(status, stages, now) {
  const list = Array.isArray(stages) ? stages : [];
  const rounds = list.map(s => Number(s.round)).filter(Number.isFinite);
  if (!rounds.length) return new Set();
  const st = String(status || '');
  if (st === 'SETTLED' || st === 'CANCELLED') return new Set();
  if (st === 'SUSPENDED') return new Set(rounds);
  const nowMs = new Date(now).getTime();
  const hidden = new Set();
  for (const s of list) {
    const r = Number(s.round);
    if (!Number.isFinite(r)) continue;
    const lockRaw = s.locksAt != null ? s.locksAt : s.locks_at;
    if (!lockRaw || new Date(lockRaw).getTime() > nowMs) hidden.add(r);
  }
  return hidden;
}

function pickemHiddenRoundsFromRows(rows, now) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return new Set();
  const status = list[0].e_status != null ? list[0].e_status : list[0].status;
  const stages = list.filter(r => r.round != null).map(r => ({ round: r.round, locks_at: r.locks_at }));
  return hiddenRoundsForPickem(status, stages, now);
}

function redactMatchRow(m) {
  if (isBye(m)) return m;
  return { ...m, status: 'SCHEDULED', resolution: null, winner_id: null, loser_id: null, score: null, result_version: 0 };
}

function sanitizeMatchesByHiddenRounds(disciplineId, dvSnap, formatInput, matches, hiddenRounds) {
  if (!hiddenRounds || !hiddenRounds.size) return matches;
  const snap = dvSnap || {};
  const format = normalizeFormat(formatInput || snap.format);
  const slots = Array.isArray(snap.slots) ? snap.slots.map(s => s && s.entityId) : [];
  if (slots.length && (slots.length & (slots.length - 1)) === 0 && (slots.length >= 4)) {
    try {
      const seeds = Array.isArray(snap.seeds) ? snap.seeds : (Array.isArray(snap.slots) ? snap.slots.map(s => s && s.seed) : []);
      const results = matches
        .filter(m => !hiddenRounds.has(Number(m.round)) && (m.status === 'FINAL' || m.status === 'REVISED' || m.status === 'VOID'))
        .map(m => ({
          round: Number(m.round), position: Number(m.position), status: m.status,
          winnerEntityId: m.winner_id || null, score: m.score || null, resolution: m.resolution || null
        }));
      const resolved = resolveBracket({ disciplineId, slots, seeds, format, teamConfig: snap, results });
      if (resolved && resolved.ok && Array.isArray(resolved.matches) && resolved.matches.length) {
        return resolved.matches.map(m => ({
          id: m.id || matchId(disciplineId, m.round, m.position),
          discipline_id: disciplineId,
          round: m.round,
          position: m.position,
          side_a: m.sideA || null,
          side_b: m.sideB || null,
          status: m.status || 'SCHEDULED',
          resolution: m.resolution || null,
          winner_id: m.winnerId || null,
          loser_id: m.loserId || null,
          score: m.score || null,
          scheduled_at: m.scheduledAt || null,
          source: m.source || null,
          source_updated_at: m.sourceUpdatedAt || null,
          result_version: m.resultVersion || 0,
          draw_version_id: null,
          updated_at: null
        })).sort((a, b) => Number(a.round) - Number(b.round) || Number(a.position) - Number(b.position));
      }
    } catch (e) { /* 推演失败走兜底脱敏 */ }
  }
  // 兜底：快照无法推演时，至少抹掉未截止轮次的胜者/比分/赛果状态
  return matches.map(m => hiddenRounds.has(Number(m.round)) ? redactMatchRow(m) : m);
}

function publicEntity(emap, seedMap, id) {
  if (!id) return null;
  const e = emap.get(id);
  return { id, name: e ? e.name : id, country: e ? e.country : null, seed: seedMap.has(id) ? seedMap.get(id) : null };
}

// ---------- 团体赛（team_league_knockout）公开 DTO 辅助 ----------
function teamRowsCamel(rows) {
  return (rows || []).map(m => ({
    id: m.id != null ? m.id : m.matchId, disciplineId: m.discipline_id,
    round: Number(m.round), position: Number(m.position),
    sideA: m.side_a !== undefined ? m.side_a : (m.sideA != null ? m.sideA : null),
    sideB: m.side_b !== undefined ? m.side_b : (m.sideB != null ? m.sideB : null),
    status: m.status, resolution: m.resolution,
    winnerId: m.winner_id !== undefined ? (m.winner_id || null) : (m.winnerId || null),
    score: m.score || null,
    scheduledAt: m.scheduled_at !== undefined ? m.scheduled_at : (m.scheduledAt || null),
    resultVersion: m.result_version !== undefined ? m.result_version : (m.resultVersion || 0),
    updatedAt: m.updated_at !== undefined ? m.updated_at : (m.updatedAt || null),
    source: m.source || null
  }));
}

function teamChampionOf(snapshot, dbMatches, emap, seedMap) {
  const spec = teamSpecFrom(snapshot || {});
  const camel = teamRowsCamel(dbMatches);
  const finalRows = camel.filter(m => m.round === 4);
  const sum = summarizeTeamTie({ round: 4, tieIndex: 0, matches: finalRows, disciplineCount: spec.knockoutTieSize, winsNeeded: spec.knockoutWinsNeeded });
  if (!sum.winnerTeamId) return null;
  return publicEntity(emap, seedMap, sum.winnerTeamId);
}

function teamLeagueTiesDto(snapshot, camelRows, emap, seedMap) {
  const spec = teamSpecFrom(snapshot || {});
  const ties = (Array.isArray(snapshot && snapshot.leagueTies) ? snapshot.leagueTies : [])
    .slice().sort((a, b) => Number(a.position) - Number(b.position));
  return ties.map(t => {
    const sum = summarizeTeamTie({
      round: 0, tieIndex: Number(t.position), matches: camelRows,
      disciplineCount: spec.leagueTieSize, winsNeeded: Math.floor(spec.leagueTieSize / 2) + 1,
      teamA: t.teamA, teamB: t.teamB
    });
    return {
      position: Number(t.position),
      group: t.group || null,
      matchday: t.matchday != null ? Number(t.matchday) : null,
      teamA: publicEntity(emap, seedMap, t.teamA),
      teamB: publicEntity(emap, seedMap, t.teamB),
      scoreA: sum.scoreA, scoreB: sum.scoreB,
      winnerTeamId: sum.winnerTeamId, complete: sum.complete,
      pending: sum.pending, voidCount: sum.voidCount
    };
  });
}

function teamGroupsDto(snapshot, camelRows, emap, seedMap) {
  const spec = teamSpecFrom(snapshot || {});
  const standings = teamLeagueStandings(snapshot, camelRows, spec);
  const groups = Object.keys(standings.groups).sort().map(gid => ({
    id: gid,
    label: `${gid}组`,
    standings: standings.groups[gid].map(r => {
      const e = emap.get(r.teamId) || {};
      return {
        entityId: r.teamId, teamId: r.teamId, name: e.name || r.teamId, country: e.country || null,
        seed: r.seed, group: gid, groupRank: r.groupRank, rank: r.rank, qualified: r.qualified,
        points: r.points, tieWins: r.tieWins, tieLosses: r.tieLosses, tiesPlayed: r.tiesPlayed,
        matchWins: r.matchWins, matchLosses: r.matchLosses, matchDiff: r.matchDiff
      };
    })
  }));
  return { groups, standings };
}

function teamKnockoutDto(snapshot, camelRows, emap, seedMap) {
  const structure = teamKnockoutStructure(snapshot, camelRows);
  const p = (id) => (id ? publicEntity(emap, seedMap, id) : null);
  return {
    qualified: structure.qualified.map(r => p(r.teamId)),
    byes: structure.byes.map(b => ({ slot: b.slot, seed: b.seed, team: p(b.teamId) })),
    rounds: structure.rounds.map(r => ({
      round: r.round, name: r.name, tieCount: r.tieCount,
      ties: r.ties.map(t => ({
        tieIndex: t.tieIndex, teamA: p(t.teamA), teamB: p(t.teamB),
        scoreA: t.scoreA, scoreB: t.scoreB, winnerTeamId: t.winnerTeamId, complete: t.complete, pending: t.pending, voidCount: t.voidCount
      }))
    }))
  };
}

function teamMatchDto(m, snapshot, spec, emap, seedMap, size) {
  const meta = teamMatchMeta(m.round, m.position, spec);
  const tie = Number(m.round) === 0 ? (snapshot.leagueTies || [])[meta.tieIndex] : null;
  return {
    matchId: m.id,
    round: m.round,
    position: m.position,
    roundName: matchRoundName(m.round, FORMAT_TEAM_FOR_REPO, size),
    group: tie ? (tie.group || null) : null,
    matchday: tie && tie.matchday != null ? Number(tie.matchday) : null,
    tieIndex: meta.tieIndex,
    matchInTie: meta.matchInTie,
    discipline: meta.discipline,
    disciplineLabel: TEAM_DISCIPLINE_LABELS[meta.discipline] || meta.discipline || '',
    sideA: publicEntity(emap, seedMap, m.side_a),
    sideB: publicEntity(emap, seedMap, m.side_b),
    status: m.status,
    statusLabel: matchStatusLabel(m.status),
    winnerId: m.winner_id || null,
    score: m.score || null,
    resolution: m.resolution || null,
    scheduledAt: m.scheduled_at || null,
    resultVersion: m.result_version || 0,
    updatedAt: m.updated_at || null
  };
}
const FORMAT_TEAM_FOR_REPO = 'team_league_knockout';

// 赛事大厅列表
export async function listPublicEvents(env, { status = null, discipline = null, now = new Date().toISOString(), userId = null } = {}) {
  const [tournamentsRes, discsRes, pickemRes, matchesAllRes, dvRowsRes] = await Promise.all([
    env.DB.prepare('SELECT * FROM tournaments ORDER BY start_date DESC, id ASC').all(),
    env.DB.prepare(
      `SELECT d.*, dv.status AS dv_status, dv.approved_at AS dv_approved_at, dv.version AS dv_version
       FROM tournament_disciplines d
       LEFT JOIN draw_versions dv ON dv.id = d.current_draw_version_id`
    ).all(),
    listPickemEvents(env, { now, userId, includeUnlisted: true }),
    env.DB.prepare(
      `SELECT m.* FROM matches m JOIN tournament_disciplines d ON d.id = m.discipline_id
       WHERE d.current_draw_version_id = m.draw_version_id`
    ).all(),
    env.DB.prepare("SELECT id, snapshot_json FROM draw_versions WHERE status = 'APPROVED'").all()
  ]);
  const tournaments = tournamentsRes.results || [];
  const discs = discsRes.results || [];
  const pickemList = pickemRes.events || [];
  const pickemByTour = new Map();
  for (const p of pickemList) {
    if (!pickemByTour.has(p.tournamentId)) pickemByTour.set(p.tournamentId, []);
    pickemByTour.get(p.tournamentId).push(p);
  }
  // 已发布签表的项目才能进入公开列表
  const publicDiscs = discs.filter(d => d.current_draw_version_id && d.dv_status === 'APPROVED');
  const discByTour = new Map();
  for (const d of publicDiscs) {
    if (discipline && String(d.discipline).toUpperCase() !== String(discipline).toUpperCase()) continue;
    if (!discByTour.has(d.tournament_id)) discByTour.set(d.tournament_id, []);
    discByTour.get(d.tournament_id).push(d);
  }
  const allIds = [];
  const matchRowsByDisc = new Map();
  const matchesAll = matchesAllRes.results || [];
  for (const m of matchesAll) {
    if (!matchRowsByDisc.has(m.discipline_id)) matchRowsByDisc.set(m.discipline_id, []);
    matchRowsByDisc.get(m.discipline_id).push(m);
    if (m.winner_id) allIds.push(m.winner_id);
  }
  const emap = await loadEntityMap(env, allIds);
  const dvMap = new Map();
  const dvRows = dvRowsRes.results || [];
  for (const dv of dvRows) dvMap.set(dv.id, dv);

  const events = [];
  for (const t of tournaments) {
    const tDiscs = discByTour.get(t.id) || [];
    if (!tDiscs.length) continue;
    if (status && String(t.status).toUpperCase() !== String(status).toUpperCase()) continue;
    const pByDisc = new Map((pickemByTour.get(t.id) || []).map(p => [p.disciplineId, p]));
    const disciplines = tDiscs.map(d => {
      const rawMs = matchRowsByDisc.get(d.id) || [];
      const dvRow = dvMap.get(d.current_draw_version_id);
      const dvSnap = parseJson(dvRow && dvRow.snapshot_json, {}) || {};
      const format = normalizeFormat(dvSnap.format);
      const pk = pByDisc.get(d.id) || null;
      const hiddenRounds = pk ? hiddenRoundsForPickem(pk.status, pk.stages, now) : new Set();
      const ms = hiddenRounds.size ? sanitizeMatchesByHiddenRounds(d.id, dvSnap, format, rawMs, hiddenRounds) : rawMs;
      let champion = null;
      if (isTeamLeagueKnockoutFormat(format)) {
        champion = teamChampionOf(dvSnap, ms, emap, new Map());
      } else {
        const maxRound = ms.length ? Math.max(...ms.map(m => m.round)) : 0;
        const final = ms.find(m => m.round === maxRound && m.position === 0);
        champion = final && final.winner_id && (final.status === 'FINAL' || final.status === 'REVISED')
          ? publicEntity(emap, new Map(), final.winner_id) : null;
      }
      return {
        id: d.id,
        discipline: d.discipline,
        label: DISCIPLINES[d.discipline] || d.discipline,
        drawSize: d.draw_size,
        format,
        formatLabel: formatLabelOf(format),
        status: d.status,
        statusLabel: TOURNAMENT_STATUS_LABEL[d.status] || d.status,
        drawVersion: d.dv_version ? { version: d.dv_version, approvedAt: d.dv_approved_at || null } : null,
        champion,
        matchesCount: ms.length,
        resultsCount: ms.filter(m => isTrustedResult(m) || isVoid(m)).length,
        pickem: pk ? {
          id: pk.id, title: pk.title, status: pk.status, statusLabel: pk.statusLabel,
          participants: pk.participants, maxScore: pk.maxScore, locksAt: pk.locksAt, settledAt: pk.settledAt, my: pk.my
        } : null
      };
    });
    events.push({
      id: t.id,
      name: t.name,
      nameEn: t.name_en,
      level: t.level,
      venue: t.venue,
      city: t.city,
      country: t.country,
      startDate: t.start_date,
      endDate: t.end_date,
      status: t.status,
      statusLabel: TOURNAMENT_STATUS_LABEL[t.status] || t.status,
      dataStatus: t.data_status,
      dataStatusLabel: DATA_STATUS_LABEL[t.data_status] || t.data_status,
      sourceProvider: t.source_provider,
      sourceUpdatedAt: t.source_updated_at,
      lastSyncedAt: t.last_synced_at,
      disciplines
    });
  }
  const statusOrder = { IN_PROGRESS: 0, SCHEDULED: 1, COMPLETED: 2, CANCELLED: 3 };
  events.sort((a, b) => (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9) || String(b.startDate || '').localeCompare(String(a.startDate || '')));
  const providerKeys = [...new Set(events.map(e => e.sourceProvider).filter(Boolean))];
  const hasReal = events.some(e => e.dataStatus !== 'demo');
  const hasDemo = events.some(e => e.dataStatus === 'demo');
  const providerLabel = (p) => ({ mock: '模拟数据源（演示）', badmintoncn: '中羽在线（badmintoncn）' }[p] || p);
  const source = hasReal
    ? {
        provider: providerKeys.filter(p => p !== 'mock').join(',') || providerKeys.join(','),
        label: providerKeys.filter(p => p !== 'mock').map(providerLabel).join(' + ') || '中羽在线（badmintoncn）',
        productionSynced: true,
        note: hasDemo
          ? '包含中羽在线公开页面抓取的真实赛事数据（标记「待核验」）与本地演示数据（标记「演示数据」）；正式授权与人工核验仍在进行。'
          : '赛事数据来自中羽在线公开页面抓取（标记「待核验」），低频抓取并由服务端校验；正式展示/商用授权待确认。'
      }
    : {
        provider: 'mock',
        label: '模拟数据源（演示）',
        productionSynced: false,
        note: 'BWF / 中羽在线尚未获得正式接口与授权，当前赛事、签表与赛果均为演示数据，不代表真实赛事结果。'
      };
  return { ok: true, now, source, events };
}

export async function getPublicEvent(env, eventId, { now = new Date().toISOString(), userId = null } = {}) {
  const [t, discRowsRes, pickemRes, matchesRes] = await Promise.all([
    env.DB.prepare('SELECT * FROM tournaments WHERE id = ?').bind(eventId).first(),
    env.DB.prepare(
      `SELECT d.*, dv.status AS dv_status, dv.approved_at AS dv_approved_at, dv.version AS dv_version, dv.created_at AS dv_created_at, dv.snapshot_json AS dv_snapshot
       FROM tournament_disciplines d
       LEFT JOIN draw_versions dv ON dv.id = d.current_draw_version_id
       WHERE d.tournament_id = ? ORDER BY d.discipline`
    ).bind(eventId).all(),
    listPickemEvents(env, { now, userId, includeUnlisted: true }),
    env.DB.prepare(
      `SELECT m.* FROM matches m JOIN tournament_disciplines d ON d.id = m.discipline_id
       WHERE d.tournament_id = ? AND d.current_draw_version_id = m.draw_version_id`
    ).bind(eventId).all()
  ]);
  if (!t) return { ok: false, code: 'NOT_FOUND', error: '赛事不存在' };
  const discRows = discRowsRes.results || [];
  const pickemList = (pickemRes.events || []).filter(p => p.tournamentId === eventId);
  const pByDisc = new Map(pickemList.map(p => [p.disciplineId, p]));
  const matches = matchesRes.results || [];
  const msByDisc = new Map();
  for (const m of matches) {
    if (!msByDisc.has(m.discipline_id)) msByDisc.set(m.discipline_id, []);
    msByDisc.get(m.discipline_id).push(m);
  }
  const emap = await loadEntityMap(env, matches.map(m => m.winner_id));
  const publicDiscs = discRows.filter(d => d.current_draw_version_id && d.dv_status === 'APPROVED');
  if (!publicDiscs.length) return { ok: false, code: 'NOT_FOUND', error: '该赛事尚未发布签表' };
  const disciplines = publicDiscs.map(d => {
    const rawMs = msByDisc.get(d.id) || [];
    const dvSnap = parseJson(d.dv_snapshot, {}) || {};
    const format = normalizeFormat(dvSnap.format);
    const pk = pByDisc.get(d.id) || null;
    const hiddenRounds = pk ? hiddenRoundsForPickem(pk.status, pk.stages, now) : new Set();
    const ms = hiddenRounds.size ? sanitizeMatchesByHiddenRounds(d.id, dvSnap, format, rawMs, hiddenRounds) : rawMs;
    let champion = null;
    if (isTeamLeagueKnockoutFormat(format)) {
      champion = teamChampionOf(dvSnap, ms, emap, new Map());
    } else {
      const maxRound = ms.length ? Math.max(...ms.map(m => m.round)) : 0;
      const final = ms.find(m => m.round === maxRound && m.position === 0);
      champion = final && final.winner_id && (final.status === 'FINAL' || final.status === 'REVISED')
        ? { id: final.winner_id, name: (emap.get(final.winner_id) || {}).name || final.winner_id }
        : null;
    }
    return {
      id: d.id,
      discipline: d.discipline,
      label: DISCIPLINES[d.discipline] || d.discipline,
      drawSize: d.draw_size,
      format,
      formatLabel: formatLabelOf(format),
      status: d.status,
      statusLabel: TOURNAMENT_STATUS_LABEL[d.status] || d.status,
      drawVersion: { id: d.current_draw_version_id, version: d.dv_version, approvedAt: d.dv_approved_at || null },
      champion,
      matchesCount: ms.length,
      resultsCount: ms.filter(m => isTrustedResult(m) || isVoid(m)).length,
      pendingCount: ms.filter(m => !isBye(m) && !isVoid(m) && !isTrustedResult(m)).length,
      pickem: pk
    };
  });
  return {
    ok: true,
    now,
    event: {
      id: t.id,
      name: t.name,
      nameEn: t.name_en,
      level: t.level,
      venue: t.venue,
      city: t.city,
      country: t.country,
      startDate: t.start_date,
      endDate: t.end_date,
      status: t.status,
      statusLabel: TOURNAMENT_STATUS_LABEL[t.status] || t.status,
      dataStatus: t.data_status,
      dataStatusLabel: DATA_STATUS_LABEL[t.data_status] || t.data_status,
      sourceProvider: t.source_provider,
      sourceEventId: t.source_event_id,
      sourceUpdatedAt: t.source_updated_at,
      lastSyncedAt: t.last_synced_at,
      disciplines
    }
  };
}

async function resolveDiscipline(env, eventId, disciplineParam) {
  const want = disciplineParam ? String(disciplineParam).toUpperCase() : null;
  const rows = (await env.DB.prepare(
    `SELECT d.*, dv.id AS dv_id, dv.version AS dv_version, dv.status AS dv_status, dv.approved_at AS dv_approved_at,
            dv.snapshot_json AS dv_snapshot, dv.created_at AS dv_created_at
     FROM tournament_disciplines d
     LEFT JOIN draw_versions dv ON dv.id = d.current_draw_version_id
     WHERE d.tournament_id = ? ORDER BY d.discipline`
  ).bind(eventId).all()).results || [];
  const usable = rows.filter(r => r.current_draw_version_id && r.dv_status === 'APPROVED');
  if (!usable.length) return null;
  if (want) return usable.find(r => String(r.discipline).toUpperCase() === want) || null;
  return usable[0];
}

export async function getPublicDraw(env, eventId, disciplineParam, now = new Date().toISOString()) {
  const [t, d] = await Promise.all([
    env.DB.prepare('SELECT * FROM tournaments WHERE id = ?').bind(eventId).first(),
    resolveDiscipline(env, eventId, disciplineParam)
  ]);
  if (!t) return { ok: false, code: 'NOT_FOUND', error: '赛事不存在' };
  if (!d) return { ok: false, code: 'DRAW_NOT_PUBLISHED', error: '该项目的签表尚未发布', status: 404 };
  const [matchesRes, pickemRowsRes] = await Promise.all([
    env.DB.prepare('SELECT * FROM matches WHERE discipline_id = ? AND draw_version_id = ? ORDER BY round, position').bind(d.id, d.dv_id).all(),
    env.DB.prepare(
      `SELECT e.status AS e_status, s.round, s.locks_at
       FROM pickem_events e LEFT JOIN pickem_stages s ON s.pickem_event_id = e.id
       WHERE e.discipline_id = ? AND e.status <> 'DRAFT' ORDER BY s.sort_order, s.round`
    ).bind(d.id).all()
  ]);
  const rawMatches = matchesRes.results || [];
  const snap = parseJson(d.dv_snapshot, {}) || {};
  const format = normalizeFormat(snap.format);
  const isGroup = isGroupKnockoutFormat(format);
  const hiddenRounds = pickemHiddenRoundsFromRows(pickemRowsRes.results || [], now);
  const matches = hiddenRounds.size ? sanitizeMatchesByHiddenRounds(d.id, snap, format, rawMatches, hiddenRounds) : rawMatches;
  const dv = { snapshot_json: d.dv_snapshot };
  const seedMap = seedsFromDv(dv);
  const emap = await loadEntityMap(env, matches.flatMap(m => [m.side_a, m.side_b, m.winner_id]));
  if (isTeamLeagueKnockoutFormat(format)) {
    const spec = teamSpecFrom(snap);
    const size = Number(snap.drawSize) || Number(d.draw_size) || spec.drawSize;
    const stages = stageWeightsFor(format, size, spec) || [];
    const rounds = stages.map(st => ({
      ...st,
      name: matchRoundName(st.round, format, size),
      matchCount: matches.filter(m => Number(m.round) === Number(st.round)).length
    }));
    const camel = teamRowsCamel(matches);
    const { groups } = teamGroupsDto(snap, camel, emap, seedMap);
    const leagueTies = teamLeagueTiesDto(snap, camel, emap, seedMap);
    const knockout = teamKnockoutDto(snap, camel, emap, seedMap);
    const champion = teamChampionOf(snap, matches, emap, seedMap);
    return {
      ok: true,
      draw: {
        eventId,
        disciplineId: d.id,
        discipline: d.discipline,
        label: DISCIPLINES[d.discipline] || d.discipline,
        format,
        formatLabel: formatLabelOf(format),
        drawSize: size,
        groupCount: spec.groupCount,
        groupSize: spec.groupSize,
        tiesPerTeam: spec.tiesPerTeam,
        leagueDisciplines: spec.leagueDisciplines,
        leagueTieSize: spec.leagueTieSize,
        qualifiersTotal: spec.qualifiersTotal,
        knockoutSize: spec.knockoutSize,
        knockoutByes: spec.knockoutByes,
        knockoutDisciplines: spec.knockoutDisciplines,
        knockoutTieSize: spec.knockoutTieSize,
        knockoutWinsNeeded: spec.knockoutWinsNeeded,
        version: { id: d.dv_id, number: d.dv_version, status: d.dv_status, approvedAt: d.dv_approved_at || null },
        sourceUpdatedAt: t.source_updated_at,
        stages: rounds,
        groups,
        leagueTies,
        knockout,
        champion,
        matches: matches.map(m => teamMatchDto(m, snap, spec, emap, seedMap, size))
      }
    };
  }
  const size = Number(snap.drawSize) || Number(d.draw_size) || 32;
  const stages = stageWeightsFor(format, size) || [];
  const rounds = stages.map(st => ({
    ...st,
    name: matchRoundName(st.round, format, size),
    matchCount: matches.filter(m => Number(m.round) === Number(st.round)).length
  }));
  const maxRound = stages.length ? stages[stages.length - 1].round : 0;
  const final = matches.find(m => m.round === maxRound && m.position === 0);
  const champion = final && final.winner_id && (final.status === 'FINAL' || final.status === 'REVISED')
    ? publicEntity(emap, seedMap, final.winner_id) : null;

  // 小组赛制：按小组输出积分榜（胜场/局分差/是否出线），供签表页展示
  let groupsDto = null;
  if (isGroup) {
    const snapSlots = Array.isArray(snap.slots) ? snap.slots : [];
    const groupMatches = matches.filter(m => Number(m.round) === 0);
    groupsDto = [];
    for (let g = 0; g < GROUP_KNOCKOUT_SPEC.groupCount; g++) {
      const base = g * GROUP_KNOCKOUT_SPEC.groupSize;
      const adv = snapSlots.slice(base, base + GROUP_KNOCKOUT_SPEC.groupSize);
      const gMatches = groupMatches
        .filter(m => groupInfoForPosition(m.position).groupIndex === g)
        .sort((a, b) => Number(a.position) - Number(b.position));
      const st = resolveGroupStandings({
        slots: adv.map(s => (s && s.entityId) || null),
        seeds: adv.map(s => (s && s.seed != null ? Number(s.seed) : null)),
        matches: gMatches.map(m => ({
          sideA: m.side_a, sideB: m.side_b, status: m.status, resolution: m.resolution,
          winnerId: m.winner_id, score: m.score
        })),
        qualifiersPerGroup: GROUP_KNOCKOUT_SPEC.qualifiersPerGroup
      });
      const letter = groupLabel(g);
      groupsDto.push({
        id: letter,
        label: `${letter}组`,
        complete: st.complete,
        standings: st.standings.map(r => {
          const e = emap.get(r.entityId) || {};
          return {
            entityId: r.entityId, name: e.name || r.entityId, country: e.country || null,
            seed: r.seed, wins: r.wins, losses: r.losses, played: r.played,
            gamesWon: r.gamesWon, gamesLost: r.gamesLost, gamesDiff: r.gamesDiff, pointsDiff: r.pointsDiff,
            rank: r.rank, qualified: r.qualified
          };
        }),
        qualifiers: st.qualifiers
      });
    }
  }

  return {
    ok: true,
    draw: {
      eventId,
      disciplineId: d.id,
      discipline: d.discipline,
      label: DISCIPLINES[d.discipline] || d.discipline,
      format,
      formatLabel: formatLabelOf(format),
      drawSize: size,
      ...(isGroup ? {
        groupCount: GROUP_KNOCKOUT_SPEC.groupCount,
        groupSize: GROUP_KNOCKOUT_SPEC.groupSize,
        qualifiersPerGroup: GROUP_KNOCKOUT_SPEC.qualifiersPerGroup,
        knockoutSize: GROUP_KNOCKOUT_SPEC.knockoutSize
      } : {}),
      version: { id: d.dv_id, number: d.dv_version, status: d.dv_status, approvedAt: d.dv_approved_at || null },
      sourceUpdatedAt: t.source_updated_at,
      stages: rounds,
      ...(isGroup ? { groups: groupsDto } : {}),
      champion,
      matches: matches.map(m => {
        const gi = isGroup && Number(m.round) === 0 ? groupInfoForPosition(m.position) : null;
        return {
          matchId: m.id,
          round: m.round,
          position: m.position,
          roundName: matchRoundName(m.round, format, size),
          group: gi ? gi.group : null,
          groupMatch: gi ? gi.matchInGroup : null,
          sideA: publicEntity(emap, seedMap, m.side_a),
          sideB: publicEntity(emap, seedMap, m.side_b),
          status: m.status,
          statusLabel: matchStatusLabel(m.status),
          winnerId: m.winner_id || null,
          score: m.score || null,
          resolution: m.resolution || null,
          scheduledAt: m.scheduled_at || null,
          resultVersion: m.result_version || 0,
          updatedAt: m.updated_at || null
        };
      })
    }
  };
}

export async function getPublicMatches(env, eventId, disciplineParam, now = new Date().toISOString()) {
  const [t, d] = await Promise.all([
    env.DB.prepare('SELECT * FROM tournaments WHERE id = ?').bind(eventId).first(),
    resolveDiscipline(env, eventId, disciplineParam)
  ]);
  if (!t) return { ok: false, code: 'NOT_FOUND', error: '赛事不存在' };
  if (!d) return { ok: false, code: 'DRAW_NOT_PUBLISHED', error: '该项目的签表尚未发布', status: 404 };
  const [matchesRes, pickemRowsRes, lastSync] = await Promise.all([
    env.DB.prepare('SELECT * FROM matches WHERE discipline_id = ? AND draw_version_id = ? ORDER BY round, position').bind(d.id, d.dv_id).all(),
    env.DB.prepare(
      `SELECT e.status AS e_status, s.round, s.locks_at
       FROM pickem_events e LEFT JOIN pickem_stages s ON s.pickem_event_id = e.id
       WHERE e.discipline_id = ? AND e.status <> 'DRAFT' ORDER BY s.sort_order, s.round`
    ).bind(d.id).all(),
    env.DB.prepare(
      "SELECT id, status, finished_at, kind FROM sync_runs WHERE status IN ('OK','PARTIAL') ORDER BY finished_at DESC LIMIT 1"
    ).first()
  ]);
  const rawMatches = matchesRes.results || [];
  const snap = parseJson(d.dv_snapshot, {}) || {};
  const format = normalizeFormat(snap.format);
  const isGroup = isGroupKnockoutFormat(format);
  const isTeam = isTeamLeagueKnockoutFormat(format);
  const teamSpec = isTeam ? teamSpecFrom(snap) : null;
  const drawSize = Number(snap.drawSize) || Number(d.draw_size) || 32;
  const hiddenRounds = pickemHiddenRoundsFromRows(pickemRowsRes.results || [], now);
  const matches = hiddenRounds.size ? sanitizeMatchesByHiddenRounds(d.id, snap, format, rawMatches, hiddenRounds) : rawMatches;
  const seedMap = seedsFromDv({ snapshot_json: d.dv_snapshot });
  const emap = await loadEntityMap(env, matches.flatMap(m => [m.side_a, m.side_b, m.winner_id]));
  return {
    ok: true,
    disciplineId: d.id,
    discipline: d.discipline,
    label: DISCIPLINES[d.discipline] || d.discipline,
    format,
    formatLabel: formatLabelOf(format),
    drawSize,
    ...(isTeam ? {
      groupCount: teamSpec.groupCount, groupSize: teamSpec.groupSize, tiesPerTeam: teamSpec.tiesPerTeam,
      leagueDisciplines: teamSpec.leagueDisciplines, knockoutDisciplines: teamSpec.knockoutDisciplines,
      knockoutTieSize: teamSpec.knockoutTieSize, knockoutWinsNeeded: teamSpec.knockoutWinsNeeded,
      qualifiersTotal: teamSpec.qualifiersTotal
    } : {}),
    drawVersionId: d.dv_id,
    dataStatus: t.data_status,
    dataStatusLabel: DATA_STATUS_LABEL[t.data_status] || t.data_status,
    sourceProvider: t.source_provider,
    sourceUpdatedAt: t.source_updated_at,
    lastSyncedAt: t.last_synced_at,
    lastSyncRun: lastSync ? { id: lastSync.id, status: lastSync.status, finishedAt: lastSync.finished_at, kind: lastSync.kind } : null,
    matches: matches.map(m => {
      const gi = isGroup && Number(m.round) === 0 ? groupInfoForPosition(m.position) : null;
      if (isTeam) {
        const base = teamMatchDto(m, snap, teamSpec, emap, seedMap, drawSize);
        return {
          ...base,
          trusted: isTrustedResult(m),
          winner: m.winner_id ? publicEntity(emap, seedMap, m.winner_id) : null,
          source: m.source || null,
          sourceUpdatedAt: m.source_updated_at || null
        };
      }
      return {
        matchId: m.id,
        round: m.round,
        position: m.position,
        roundName: matchRoundName(m.round, format, drawSize),
        group: gi ? gi.group : null,
        groupMatch: gi ? gi.matchInGroup : null,
        sideA: publicEntity(emap, seedMap, m.side_a),
        sideB: publicEntity(emap, seedMap, m.side_b),
        status: m.status,
        statusLabel: matchStatusLabel(m.status),
        trusted: isTrustedResult(m),
        winnerId: m.winner_id || null,
        winner: m.winner_id ? publicEntity(emap, seedMap, m.winner_id) : null,
        score: m.score || null,
        resolution: m.resolution || null,
        scheduledAt: m.scheduled_at || null,
        source: m.source || null,
        sourceUpdatedAt: m.source_updated_at || null,
        resultVersion: m.result_version || 0,
        updatedAt: m.updated_at || null
      };
    })
  };
}

// 管理端概览：同步状态、签表审批、待确认赛果、冲突、未映射实体、结算与审计
export async function getAdminOverview(env, { now = new Date().toISOString() } = {}) {
  // 管理台概览 12 条查询互不依赖：并行发出，显著减少加载耗时（原为逐个串行）
  const [tournamentsRes, discsRes, versionsRes, matchesRes, pickemEventsRes, stagesRes, syncRunsRes, settlementRunsRes, conflictsRes, unresolvedRes, auditLogsRes, participantsRes] = await Promise.all([
    env.DB.prepare('SELECT * FROM tournaments ORDER BY start_date DESC, id ASC').all(),
    env.DB.prepare('SELECT * FROM tournament_disciplines ORDER BY tournament_id, discipline').all(),
    env.DB.prepare('SELECT id, discipline_id, version, status, source_hash, validation_json, created_at, approved_at, import_note, snapshot_json FROM draw_versions ORDER BY discipline_id, version DESC').all(),
    env.DB.prepare('SELECT * FROM matches ORDER BY discipline_id, round, position').all(),
    env.DB.prepare('SELECT * FROM pickem_events ORDER BY tournament_id, discipline_id').all(),
    env.DB.prepare('SELECT * FROM pickem_stages ORDER BY pickem_event_id, sort_order, round').all(),
    env.DB.prepare('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 20').all(),
    env.DB.prepare('SELECT * FROM settlement_runs ORDER BY id DESC LIMIT 20').all(),
    env.DB.prepare("SELECT * FROM data_conflicts WHERE status='OPEN' ORDER BY id DESC LIMIT 50").all(),
    env.DB.prepare("SELECT * FROM unresolved_entities WHERE status='OPEN' ORDER BY id DESC LIMIT 50").all(),
    env.DB.prepare('SELECT * FROM admin_audit_logs ORDER BY id DESC LIMIT 30').all(),
    env.DB.prepare('SELECT pickem_event_id, COUNT(DISTINCT user_id) AS c FROM predictions GROUP BY pickem_event_id').all()
  ]);
  const tournaments = tournamentsRes.results || [];
  const discs = discsRes.results || [];
  const versions = versionsRes.results || [];
  const matches = matchesRes.results || [];
  const pickemEvents = pickemEventsRes.results || [];
  const stages = stagesRes.results || [];
  const syncRuns = syncRunsRes.results || [];
  const settlementRuns = settlementRunsRes.results || [];
  const conflicts = conflictsRes.results || [];
  const unresolved = unresolvedRes.results || [];
  const auditLogs = auditLogsRes.results || [];
  const participants = participantsRes.results || [];
  const partByEvent = new Map(participants.map(p => [p.pickem_event_id, Number(p.c)]));

  const emap = await loadEntityMap(env, matches.flatMap(m => [m.side_a, m.side_b]));
  const dvFormatById = new Map();
  for (const v of versions) dvFormatById.set(v.id, normalizeFormat((parseJson(v.snapshot_json, {}) || {}).format));
  const versionsByDisc = new Map();
  for (const v of versions) {
    if (!versionsByDisc.has(v.discipline_id)) versionsByDisc.set(v.discipline_id, []);
    versionsByDisc.get(v.discipline_id).push({
      id: v.id, version: v.version, status: v.status, createdAt: v.created_at, approvedAt: v.approved_at,
      importNote: v.import_note, validation: parseJson(v.validation_json, null),
      canApprove: v.status === 'IMPORTED'
    });
  }
  const matchesByDisc = new Map();
  for (const m of matches) {
    if (!matchesByDisc.has(m.discipline_id)) matchesByDisc.set(m.discipline_id, []);
    matchesByDisc.get(m.discipline_id).push(m);
  }
  const stagesByEvent = new Map();
  for (const s of stages) {
    if (!stagesByEvent.has(s.pickem_event_id)) stagesByEvent.set(s.pickem_event_id, []);
    stagesByEvent.get(s.pickem_event_id).push({ id: s.id, round: s.round, name: s.name, weight: s.weight, opensAt: s.opens_at, locksAt: s.locks_at });
  }
  const pickemByDisc = new Map(pickemEvents.map(p => [p.discipline_id, p]));
  const lastSyncByTour = new Map();
  for (const r of syncRuns) {
    const scope = parseJson(r.scope_json, {}) || {};
    const key = scope.tournamentId;
    if (key && !lastSyncByTour.has(key)) lastSyncByTour.set(key, r);
  }

  let pendingResults = 0, lockedAwaitingSettlement = 0;
  const tourDtos = tournaments.map(t => {
    const tDiscs = discs.filter(d => d.tournament_id === t.id).map(d => {
      const ms = matchesByDisc.get(d.id) || [];
      const format = normalizeFormat(dvFormatById.get(d.current_draw_version_id));
      const pending = ms.filter(m => m.status === 'RESULT_PENDING' || m.status === 'LIVE');
      pendingResults += pending.length;
      const pe = pickemByDisc.get(d.id) || null;
      let pkDto = null;
      if (pe) {
        const st = stagesByEvent.get(pe.id) || [];
        const eff = effectivePickemStatus(pe, st, now);
        if (eff === 'LOCKED') lockedAwaitingSettlement++;
        const runs = settlementRuns.filter(r => r.pickem_event_id === pe.id);
        const pkRules = parseJson(pe.rules_json, {}) || {};
        pkDto = {
          id: pe.id, title: pe.title, status: eff, storedStatus: pe.status, statusLabel: pickemStatusLabel(eff),
          rulesetVersion: pe.ruleset_version, settledAt: pe.settled_at, participants: partByEvent.get(pe.id) || 0,
          simulationMode: pkRules.mode === 'simulation',
          generated: pkRules.generator === true || t.source_provider === 'generator',
          coinAwards: pkRules.coinAwards !== false,
          unlisted: pkRules.unlisted === true,
          allowEdit: pkRules.allowEdit !== false,
          notice: pkRules.notice || '',
          stages: st,
          lastRun: runs.length ? { id: runs[0].id, status: runs[0].status, inputHash: runs[0].input_hash, finishedAt: runs[0].finished_at, summary: parseJson(runs[0].summary_json, null) } : null
        };
      }
      const sums = { total: ms.length, final: 0, revised: 0, pending: 0, live: 0, scheduled: 0, void: 0, bye: 0 };
      for (const m of ms) {
        const k = m.status === 'RESULT_PENDING' ? 'pending' : m.status === 'FINAL' ? 'final' : m.status === 'REVISED' ? 'revised' : m.status === 'LIVE' ? 'live' : m.status === 'SCHEDULED' ? 'scheduled' : m.status === 'VOID' ? 'void' : m.status === 'BYE' ? 'bye' : 'scheduled';
        sums[k]++;
      }
      return {
        id: d.id, discipline: d.discipline, label: DISCIPLINES[d.discipline] || d.discipline,
        drawSize: d.draw_size, format, formatLabel: formatLabelOf(format),
        status: d.status, currentDrawVersionId: d.current_draw_version_id,
        versions: versionsByDisc.get(d.id) || [],
        matchesSummary: sums,
        pendingMatches: pending.slice(0, 40).map(m => ({
          matchId: m.id, round: m.round, position: m.position, roundName: matchRoundName(m.round, format, d.draw_size),
          status: m.status, statusLabel: matchStatusLabel(m.status),
          sideA: publicEntity(emap, new Map(), m.side_a), sideB: publicEntity(emap, new Map(), m.side_b),
          score: m.score || null, scheduledAt: m.scheduled_at || null
        })),
        pickem: pkDto
      };
    });
    const lastSync = lastSyncByTour.get(t.id) || null;
    return {
      id: t.id, name: t.name, nameEn: t.name_en, level: t.level,
      startDate: t.start_date, endDate: t.end_date,
      status: t.status, statusLabel: TOURNAMENT_STATUS_LABEL[t.status] || t.status,
      dataStatus: t.data_status, dataStatusLabel: DATA_STATUS_LABEL[t.data_status] || t.data_status,
      sourceProvider: t.source_provider, sourceEventId: t.source_event_id,
      sourceUpdatedAt: t.source_updated_at, lastSyncedAt: t.last_synced_at,
      lastSync: lastSync ? { id: lastSync.id, kind: lastSync.kind, status: lastSync.status, error: lastSync.error, finishedAt: lastSync.finished_at, summary: parseJson(lastSync.summary_json, null) } : null,
      disciplines: tDiscs
    };
  });

  return {
    ok: true,
    now,
    summary: {
      tournaments: tournaments.length,
      openConflicts: conflicts.length,
      unresolvedEntities: unresolved.length,
      pendingResults,
      lockedAwaitingSettlement,
      recentSyncFailures: syncRuns.filter(r => r.status === 'FAILED').length
    },
    tournaments: tourDtos,
    conflicts: conflicts.map(c => ({
      id: c.id, kind: c.kind, tournamentId: c.tournament_id, disciplineId: c.discipline_id, matchId: c.match_id,
      field: c.field, sourceA: c.source_a, valueA: c.value_a, sourceB: c.source_b, valueB: c.value_b,
      severity: c.severity, status: c.status, createdAt: c.created_at
    })),
    unresolved: unresolved.map(u => ({
      id: u.id, provider: u.provider, externalId: u.external_id, displayName: u.display_name,
      context: parseJson(u.context_json, null), status: u.status, createdAt: u.created_at
    })),
    syncRuns: syncRuns.map(r => ({
      id: r.id, provider: r.provider, kind: r.kind, status: r.status, scope: parseJson(r.scope_json, null),
      summary: parseJson(r.summary_json, null), error: r.error, triggeredBy: r.triggered_by,
      startedAt: r.started_at, finishedAt: r.finished_at
    })),
    settlementRuns: settlementRuns.map(r => ({
      id: r.id, pickemEventId: r.pickem_event_id, status: r.status, inputHash: r.input_hash,
      rulesetVersion: r.ruleset_version, ranBy: r.ran_by, triggerReason: r.trigger_reason,
      summary: parseJson(r.summary_json, null), createdAt: r.created_at, finishedAt: r.finished_at
    })),
    auditLogs: auditLogs.map(a => ({
      id: a.id, actorUserId: a.actor_user_id, actorName: a.actor_name, action: a.action,
      targetType: a.target_type, targetId: a.target_id, reason: a.reason,
      before: parseJson(a.before_json, null), after: parseJson(a.after_json, null), createdAt: a.created_at
    }))
  };
}

export { TIER_LABELS };

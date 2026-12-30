// GET /api/schedule — 赛程日历（公开，只读；来源：中羽在线年度赛历抓取）
// 支持筛选：year / month / phase / category / level / q / imported / sort
import { json } from '../_lib.js';
import { apiError, logError } from '../_tc/http.js';
import { listPickemEvents } from '../_tc/pickem.js';

const CATEGORY_LABELS = {
  WORLD_TOUR: '世界巡回赛', INTERNATIONAL: '国际系列赛', CHAMPIONSHIP: '锦标赛',
  TEAM: '团体赛', LEAGUE: '羽超联赛', OTHER: '其他赛事'
};
const PHASE_LABELS = { UPCOMING: '即将开始', IN_PROGRESS: '进行中', COMPLETED: '已结束' };
const PHASES = ['UPCOMING', 'IN_PROGRESS', 'COMPLETED'];
const SORTS = ['upcoming', 'date', 'date_desc'];
const CATEGORY_ORDER = Object.keys(CATEGORY_LABELS);

// 赛事级别归一（用于赛程列表的级别徽章与配色；所有赛事都必须带有级别标签）
function levelTierOf(level, category) {
  const s = String(level || '');
  if (/超级\s*1000|super\s*1000/i.test(s)) return '1000';
  if (/超级\s*750|super\s*750/i.test(s)) return '750';
  if (/超级\s*500|super\s*500/i.test(s)) return '500';
  if (/超级\s*300|super\s*300/i.test(s)) return '300';
  if (/超级\s*100|super\s*100/i.test(s)) return '100';
  if (/总决赛/.test(s)) return 'finals';
  if (/世界锦标赛|世锦赛/.test(s)) return 'worlds';
  if (/挑战赛|国际系列赛|未来系列赛|国际赛/.test(s)) return 'challenger';
  if (category === 'TEAM') return 'team';
  if (category === 'LEAGUE') return 'league';
  if (category === 'CHAMPIONSHIP') return 'championship';
  if (category === 'WORLD_TOUR') return 'worldtour';
  return 'other';
}

function shanghaiToday(nowIso) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
  });
  return fmt.format(new Date(nowIso));
}

function dayMs(dateStr) {
  return Date.parse(dateStr + 'T00:00:00+08:00');
}

function daysBetween(a, b) {
  return Math.round((dayMs(b) - dayMs(a)) / 86400000);
}

export async function onRequestGet({ request, env }) {
  try {
    const url = new URL(request.url);
    const now = new Date().toISOString();
    const today = shanghaiToday(now);
    const qp = url.searchParams;

    // 参数校验
    const yearRaw = qp.get('year');
    let year = null;
    if (yearRaw && yearRaw !== 'ALL') {
      if (!/^\d{4}$/.test(yearRaw)) return apiError('VALIDATION_FAILED', '年份筛选参数非法', 400);
      year = Number(yearRaw);
    }
    const phaseRaw = qp.get('phase') ? qp.get('phase').toUpperCase() : null;
    if (phaseRaw && phaseRaw !== 'ALL' && !PHASES.includes(phaseRaw)) return apiError('VALIDATION_FAILED', '状态筛选参数非法', 400);
    const phase = phaseRaw && phaseRaw !== 'ALL' ? phaseRaw : null;
    const categoryRaw = qp.get('category') ? qp.get('category').toUpperCase() : null;
    const category = categoryRaw && categoryRaw !== 'ALL' ? categoryRaw : null;
    if (category && !CATEGORY_LABELS[category]) return apiError('VALIDATION_FAILED', '类别筛选参数非法', 400);
    const level = qp.get('level') ? qp.get('level').trim().slice(0, 40) : null;
    const monthRaw = qp.get('month');
    let month = null;
    if (monthRaw && monthRaw !== 'ALL') {
      const m = Number(monthRaw);
      if (!Number.isInteger(m) || m < 1 || m > 12) return apiError('VALIDATION_FAILED', '月份筛选参数非法', 400);
      month = m;
    }
    const q = (qp.get('q') || '').trim().slice(0, 50);
    const importedOnly = ['1', 'true', 'yes'].includes(String(qp.get('imported') || '').toLowerCase());
    const sort = qp.get('sort') || 'upcoming';
    if (!SORTS.includes(sort)) return apiError('VALIDATION_FAILED', '排序参数非法', 400);

    const rows = (await env.DB.prepare('SELECT * FROM calendar_events ORDER BY start_date ASC, name ASC').all()).results || [];
    // 只把「已有已发布签表」的赛事标记为已接入（REVIEW_REQUIRED / 未发布签表不算）
    const tourRows = (await env.DB.prepare(
      `SELECT t.id, t.source_provider, t.source_event_id, t.name, t.status, t.data_status
       FROM tournaments t
       WHERE EXISTS (
         SELECT 1 FROM tournament_disciplines d JOIN draw_versions dv ON dv.id = d.current_draw_version_id
         WHERE d.tournament_id = t.id AND dv.status = 'APPROVED'
       )`
    ).all()).results || [];
    const pickemRes = await listPickemEvents(env, { now });
    const pickemList = pickemRes.events || [];
    const tourByKey = new Map();
    for (const t of tourRows) tourByKey.set(`${t.source_provider}:${t.source_event_id}`, t);
    const pickemByTour = new Map();
    for (const p of pickemList) {
      const prev = pickemByTour.get(p.tournamentId);
      if (!prev || (p.simulationMode && !prev.simulationMode)) pickemByTour.set(p.tournamentId, p);
    }

    const all = rows.map(r => {
      const phaseKey = today < r.start_date ? 'UPCOMING' : (today > r.end_date ? 'COMPLETED' : 'IN_PROGRESS');
      const t = tourByKey.get(`${r.provider}:${r.provider_event_id}`) || null;
      const pk = t ? pickemByTour.get(t.id) || null : null;
      const durationDays = Math.max(1, daysBetween(r.start_date, r.end_date) + 1);
      const daysToStart = phaseKey === 'UPCOMING' ? daysBetween(today, r.start_date) : 0;
      const dayIndex = phaseKey === 'IN_PROGRESS' ? daysBetween(r.start_date, today) + 1 : null;
      const categoryLabel = CATEGORY_LABELS[r.category] || r.category || '其他赛事';
      return {
        id: r.id,
        name: r.name,
        level: r.level || null,
        levelLabel: r.level || categoryLabel,
        levelTier: levelTierOf(r.level, r.category || 'OTHER'),
        category: r.category || 'OTHER',
        categoryLabel,
        prize: r.prize || null,
        location: r.location || null,
        startDate: r.start_date,
        endDate: r.end_date,
        year: Number(r.year),
        month: Number(String(r.start_date).slice(5, 7)),
        durationDays,
        phase: phaseKey,
        phaseLabel: PHASE_LABELS[phaseKey],
        daysToStart,
        dayIndex,
        providerStatus: r.provider_status || null,
        detailUrl: r.detail_url || null,
        imported: !!t,
        tournamentId: t ? t.id : null,
        tournamentStatus: t ? t.status : null,
        dataStatus: t ? t.data_status : null,
        hasPickem: !!pk,
        pickemId: pk ? pk.id : null,
        pickemStatus: pk ? pk.status : null,
        pickemStatusLabel: pk ? pk.statusLabel : null,
        pickemMode: pk ? (pk.simulationMode ? 'simulation' : 'standard') : null,
        pickemLocksAt: pk ? pk.locksAt : null,
        sourceUpdatedAt: r.source_updated_at || null
      };
    });

    // 统计与筛选项（基于全量，不随筛选变化）
    const yearSet = new Set(all.map(e => e.year));
    const catCount = new Map();
    const levelCount = new Map();
    for (const e of all) {
      catCount.set(e.category, (catCount.get(e.category) || 0) + 1);
      if (e.level) levelCount.set(e.level, (levelCount.get(e.level) || 0) + 1);
    }
    const categories = [...catCount.entries()]
      .map(([key, count]) => ({ key, label: CATEGORY_LABELS[key] || key, count }))
      .sort((a, b) => CATEGORY_ORDER.indexOf(a.key) - CATEGORY_ORDER.indexOf(b.key));
    const levels = [...levelCount.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, 'zh'));
    const stats = {
      total: all.length,
      inProgress: all.filter(e => e.phase === 'IN_PROGRESS').length,
      upcoming: all.filter(e => e.phase === 'UPCOMING').length,
      completed: all.filter(e => e.phase === 'COMPLETED').length,
      imported: all.filter(e => e.imported).length
    };

    let events = all.slice();
    if (year) events = events.filter(e => e.year === year);
    if (phase) events = events.filter(e => e.phase === phase);
    if (category) events = events.filter(e => e.category === category);
    if (level) events = events.filter(e => (e.level || '') === level);
    if (month) events = events.filter(e => e.month === month);
    if (importedOnly) events = events.filter(e => e.imported);
    if (q) {
      const ql = q.toLowerCase();
      events = events.filter(e => [e.name, e.level, e.location, e.prize].some(x => x && String(x).toLowerCase().includes(ql)));
    }

    const phaseRank = { IN_PROGRESS: 0, UPCOMING: 1, COMPLETED: 2 };
    if (sort === 'upcoming') {
      events.sort((a, b) => {
        const pr = phaseRank[a.phase] - phaseRank[b.phase];
        if (pr) return pr;
        if (a.phase === 'COMPLETED') return b.endDate.localeCompare(a.endDate) || a.name.localeCompare(b.name, 'zh');
        return a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name, 'zh');
      });
    } else if (sort === 'date_desc') {
      events.sort((a, b) => b.startDate.localeCompare(a.startDate) || a.name.localeCompare(b.name, 'zh'));
    } else {
      events.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name, 'zh'));
    }

    const live = all.filter(e => e.phase === 'IN_PROGRESS').sort((a, b) => a.startDate.localeCompare(b.startDate))[0] || null;
    const next = all.filter(e => e.phase === 'UPCOMING').sort((a, b) => a.startDate.localeCompare(b.startDate))[0] || null;
    const lastUpdated = all.reduce((m, e) => (e.sourceUpdatedAt && e.sourceUpdatedAt > m ? e.sourceUpdatedAt : m), '');

    return json({
      ok: true,
      now,
      today,
      source: { provider: 'badmintoncn', label: '中羽在线（badmintoncn）', lastUpdated: lastUpdated || null },
      stats,
      facets: { years: [...yearSet].sort((a, b) => a - b), categories, levels },
      highlight: { live, next },
      pickems: pickemList,
      total: events.length,
      events
    });
  } catch (e) {
    logError('GET /api/schedule', e);
    return apiError('INTERNAL_ERROR', '服务暂时不可用，请稍后再试', 500);
  }
}

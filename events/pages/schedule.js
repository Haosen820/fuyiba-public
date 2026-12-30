// 赛程日历：中羽在线年度赛历（状态 / 年份 / 类别 / 月份 / 关键词 / 只看已接入签表 筛选）
import { api } from '../services/api.js';
import { esc, fmtDateTime, timeAgo, errorBox, emptyBox, pickemBadge } from '../services/ui.js';
import { icon } from '../components/icons.js';

const PHASES = [
  { key: 'ALL', label: '全部' },
  { key: 'IN_PROGRESS', label: '进行中' },
  { key: 'UPCOMING', label: '即将开始' },
  { key: 'COMPLETED', label: '已结束' }
];
const SORTS = [
  { key: 'upcoming', label: '即将开始优先' },
  { key: 'date', label: '日期升序' },
  { key: 'date_desc', label: '日期倒序' }
];
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const DONE_PREVIEW = 8;

function dateParts(s) {
  const [y, m, d] = String(s || '').split('-').map(Number);
  return { y: y || 0, m: m || 0, d: d || 0 };
}

function shortRange(e) {
  const a = dateParts(e.startDate), b = dateParts(e.endDate);
  if (a.m === b.m && a.y === b.y) return a.d === b.d ? `${a.d}` : `${a.d}–${b.d}`;
  return `${a.m}.${a.d}–${b.m}.${b.d}`;
}

function fullRange(e) {
  const a = dateParts(e.startDate), b = dateParts(e.endDate);
  if (a.y === b.y && a.m === b.m) return a.d === b.d ? `${a.y}-${String(a.m).padStart(2, '0')}-${String(a.d).padStart(2, '0')}` : `${a.y}-${String(a.m).padStart(2, '0')}-${String(a.d).padStart(2, '0')} ~ ${String(b.d).padStart(2, '0')}`;
  return `${e.startDate} ~ ${e.endDate}`;
}

function phaseLine(e) {
  if (e.phase === 'IN_PROGRESS') return `<span class="tc-sched-status is-live"><i class="tc-live-dot"></i>进行中 · 第 ${e.dayIndex}/${e.durationDays} 天</span>`;
  if (e.phase === 'UPCOMING') {
    const t = e.daysToStart === 0 ? '今天开赛' : (e.daysToStart === 1 ? '明天开赛' : `还有 ${e.daysToStart} 天开赛`);
    return `<span class="tc-sched-status is-upcoming">${icon('clock')}${esc(t)}</span>`;
  }
  return `<span class="tc-sched-status is-done">${icon('check')}已结束</span>`;
}

function phaseBadge(e) {
  if (e.phase === 'IN_PROGRESS') return `<span class="tc-badge tone-brand"><i class="tc-live-dot"></i>进行中</span>`;
  if (e.phase === 'UPCOMING') return `<span class="tc-badge tone-info">即将开始</span>`;
  return `<span class="tc-badge tone-muted">已结束</span>`;
}

function eventRow(e, nextId) {
  const p = dateParts(e.startDate);
  const imported = !!(e.imported && e.tournamentId);
  const detailHref = imported ? `#/event/${encodeURIComponent(e.tournamentId)}` : null;
  const isNext = e.phase === 'UPCOMING' && nextId && e.id === nextId;
  return `<article class="tc-card tc-sched-item is-${esc(e.phase.toLowerCase())}${isNext ? ' is-next' : ''}" data-testid="sched-item" data-id="${esc(e.id)}" data-phase="${esc(e.phase)}" data-category="${esc(e.category)}" data-year="${e.year}">
    <div class="tc-sched-date" aria-hidden="true">
      <span class="tc-sched-mon">${p.m}月</span>
      <b class="tc-sched-days">${esc(shortRange(e))}</b>
      <span class="tc-sched-yr">${p.y}</span>
    </div>
    <div class="tc-sched-main">
      <div class="tc-sched-title-row">
        <span class="tc-level-badge is-${esc(e.levelTier || 'other')}" data-testid="sched-level">${esc(e.levelLabel || e.level || e.categoryLabel)}</span>
        <h3 class="tc-sched-name">${esc(e.name)}</h3>
        ${isNext ? '<span class="tc-badge tone-gold">下一站</span>' : ''}
        ${phaseBadge(e)}
        ${imported ? '<span class="tc-badge tone-ok">已接入签表</span>' : ''}
        ${e.hasPickem ? `<span class="tc-badge tone-info">羽坛预言${e.pickemMode === 'simulation' ? ' · 新手练习场' : ''}</span>` : ''}
      </div>
      <div class="tc-sched-tags">
        <span class="tc-sched-cat" data-cat="${esc(e.category)}">${esc(e.categoryLabel)}</span>
        <span>${icon('calendar')}${esc(fullRange(e))}${e.durationDays > 1 ? ` · 共 ${e.durationDays} 天` : ''}</span>
        ${e.location ? `<span>${icon('pin')}${esc(e.location)}</span>` : ''}
        ${e.prize ? `<span>${icon('trophy')}${esc(e.prize)}</span>` : ''}
      </div>
      <div class="tc-sched-meta">
        ${phaseLine(e)}
        ${e.providerStatus ? `<span class="tc-dim tc-small">中羽状态：${esc(e.providerStatus)}</span>` : ''}
        ${e.imported ? `<span class="tc-dim tc-small">已接入赛事中心 · 可看签表/赛果</span>` : `<span class="tc-dim tc-small">仅赛历收录，签表尚未接入</span>`}
      </div>
    </div>
    <div class="tc-sched-actions">
      ${e.hasPickem && e.pickemId ? `<a class="tc-btn tc-btn-primary tc-btn-sm" href="#/pickem/${encodeURIComponent(e.pickemId)}" data-testid="sched-pickem-btn">${icon('pickem')}${e.pickemStatus === 'SETTLED' ? '查看成绩' : (e.pickemMode === 'simulation' ? '进入新手练习场' : '进入羽坛预言')}</a>` : ''}
      ${imported ? `${e.hasPickem ? '' : `<a class="tc-btn tc-btn-primary tc-btn-sm" href="${detailHref}">${icon('trophy')}进入赛事</a>`}
        <a class="tc-btn tc-btn-ghost tc-btn-sm" href="${detailHref}?tab=draw">${icon('calendar')}查看签表</a>` : `<span class="tc-sched-nodraw">${icon('info')}签表暂未接入</span>`}
      ${imported && e.hasPickem ? `<a class="tc-btn tc-btn-ghost tc-btn-sm" href="${detailHref}">${icon('trophy')}赛事详情</a>` : ''}
      ${e.detailUrl ? `<a class="tc-btn tc-btn-ghost tc-btn-sm" href="${esc(e.detailUrl)}" target="_blank" rel="noopener">${icon('external')}中羽原页</a>` : ''}
    </div>
  </article>`;
}

function highlightCard(h) {
  if (!h) return '';
  const live = h.phase === 'IN_PROGRESS';
  const p = dateParts(h.startDate);
  const countText = live
    ? `进行中 · 第 ${h.dayIndex}/${h.durationDays} 天`
    : (h.daysToStart === 0 ? '今天开赛' : (h.daysToStart === 1 ? '明天开赛' : `还有 ${h.daysToStart} 天开赛`));
  const detailHref = h.imported && h.tournamentId ? `#/event/${encodeURIComponent(h.tournamentId)}` : null;
  return `<div class="tc-sched-spotlight ${live ? 'is-live' : ''}" data-testid="sched-spotlight">
    <div class="tc-sched-spot-eyebrow">${live ? '<i class="tc-live-dot"></i>正在进行' : `${icon('spark')}下一站`}</div>
    <div class="tc-sched-spot-main">
      <div class="tc-sched-spot-date"><span>${p.m}月</span><b>${esc(shortRange(h))}</b></div>
      <div class="tc-sched-spot-info">
        <div class="tc-sched-spot-name">${esc(h.name)}</div>
        <div class="tc-sched-spot-tags">
          <span class="tc-level-badge is-${esc(h.levelTier || 'other')}" data-testid="sched-level">${esc(h.levelLabel || h.level || h.categoryLabel)}</span>
          <span class="tc-sched-cat" data-cat="${esc(h.category)}">${esc(h.categoryLabel)}</span>
          <span class="tc-sched-spot-count">${esc(countText)}</span>
        </div>
        <div class="tc-sched-spot-meta">${h.location ? `<span>${icon('pin')}${esc(h.location)}</span>` : ''}${h.prize ? `<span>${icon('trophy')}${esc(h.prize)}</span>` : ''}<span>${icon('calendar')}${esc(fullRange(h))}</span></div>
      </div>
    </div>
    <div class="tc-sched-spot-actions">
      ${h.hasPickem && h.pickemId ? `<a class="tc-btn tc-btn-primary tc-btn-sm" href="#/pickem/${encodeURIComponent(h.pickemId)}">${icon('pickem')}${h.pickemMode === 'simulation' ? '进入新手练习场' : '进入羽坛预言'}</a>` : ''}
      ${detailHref ? `<a class="tc-btn tc-btn-ghost tc-btn-sm" href="${detailHref}">${icon('trophy')}进入赛事</a>` : ''}
      ${h.detailUrl ? `<a class="tc-btn tc-btn-ghost tc-btn-sm" href="${esc(h.detailUrl)}" target="_blank" rel="noopener">${icon('external')}中羽原页</a>` : ''}
    </div>
  </div>`;
}

export async function renderSchedule(root, ctx) {
  root.innerHTML = `<div class="tc-page-loading"><span class="tc-spinner"></span>正在加载赛程日历…</div>`;
  let data;
  try {
    data = await api('/api/schedule', { auth: false });
  } catch (e) {
    root.innerHTML = errorBox(e.message);
    root.querySelector('#tcRetry')?.addEventListener('click', () => renderSchedule(root, ctx));
    return;
  }
  const all = Array.isArray(data.events) ? data.events : [];
  const stats = data.stats || { total: 0, inProgress: 0, upcoming: 0, completed: 0, imported: 0 };
  const facets = data.facets || { years: [], categories: [], levels: [] };
  const q = (ctx.route && ctx.route.query) || new URLSearchParams();
  const allowedPhases = ['ALL', 'IN_PROGRESS', 'UPCOMING', 'COMPLETED'];
  const state = {
    phase: allowedPhases.includes(q.get('phase')) ? q.get('phase') : 'ALL',
    year: q.get('year') && (q.get('year') === 'ALL' || /^\d{4}$/.test(q.get('year'))) ? q.get('year') : 'ALL',
    category: q.get('category') ? q.get('category').toUpperCase() : 'ALL',
    month: q.get('month') && /^\d{1,2}$/.test(q.get('month')) ? String(Number(q.get('month'))) : 'ALL',
    q: q.get('q') || '',
    imported: q.get('imported') === '1',
    sort: SORTS.some(s => s.key === q.get('sort')) ? q.get('sort') : 'upcoming',
    showAllDone: false
  };
  if (state.category !== 'ALL' && !facets.categories.some(c => c.key === state.category)) state.category = 'ALL';

  function hasActive() {
    return state.phase !== 'ALL' || state.year !== 'ALL' || state.category !== 'ALL' || state.month !== 'ALL' || state.imported || state.sort !== 'upcoming' || !!state.q.trim();
  }

  function syncUrl() {
    const qs = new URLSearchParams();
    if (state.phase !== 'ALL') qs.set('phase', state.phase);
    if (state.year !== 'ALL') qs.set('year', state.year);
    if (state.category !== 'ALL') qs.set('category', state.category);
    if (state.month !== 'ALL') qs.set('month', state.month);
    if (state.q.trim()) qs.set('q', state.q.trim());
    if (state.imported) qs.set('imported', '1');
    if (state.sort !== 'upcoming') qs.set('sort', state.sort);
    const query = qs.toString();
    try { history.replaceState(null, '', '#/schedule' + (query ? '?' + query : '')); } catch (e) {}
  }

  function filtered() {
    let events = all.slice();
    if (state.phase !== 'ALL') events = events.filter(e => e.phase === state.phase);
    if (state.year !== 'ALL') events = events.filter(e => String(e.year) === state.year);
    if (state.category !== 'ALL') events = events.filter(e => e.category === state.category);
    if (state.month !== 'ALL') events = events.filter(e => String(e.month) === state.month);
    if (state.imported) events = events.filter(e => e.imported);
    const kw = state.q.trim().toLowerCase();
    if (kw) {
      events = events.filter(e => [e.name, e.level, e.location, e.prize, e.categoryLabel].some(x => x && String(x).toLowerCase().includes(kw)));
    }
    if (state.sort === 'upcoming') {
      const rank = { IN_PROGRESS: 0, UPCOMING: 1, COMPLETED: 2 };
      events.sort((a, b) => {
        const pr = rank[a.phase] - rank[b.phase];
        if (pr) return pr;
        if (a.phase === 'COMPLETED') return b.endDate.localeCompare(a.endDate) || a.name.localeCompare(b.name, 'zh');
        return a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name, 'zh');
      });
    } else if (state.sort === 'date_desc') {
      events.sort((a, b) => b.startDate.localeCompare(a.startDate) || a.name.localeCompare(b.name, 'zh'));
    } else {
      events.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name, 'zh'));
    }
    return events;
  }

  function countPhase(key) {
    if (key === 'ALL') return stats.total || all.length;
    if (key === 'IN_PROGRESS') return stats.inProgress || 0;
    if (key === 'UPCOMING') return stats.upcoming || 0;
    if (key === 'COMPLETED') return stats.completed || 0;
    return 0;
  }

  // 在其它筛选（不含月份/关键词）下统计某类别/年份数量，用于筛选按钮上的小计数
  function countBy(pred) {
    return all.filter(e => {
      if (state.phase !== 'ALL' && e.phase !== state.phase) return false;
      if (state.year !== 'ALL' && String(e.year) !== state.year) return false;
      if (state.category !== 'ALL' && e.category !== state.category) return false;
      if (state.imported && !e.imported) return false;
      return pred(e);
    }).length;
  }

  function groupEvents(events) {
    if (state.sort === 'upcoming') {
      const live = events.filter(e => e.phase === 'IN_PROGRESS');
      const up = events.filter(e => e.phase === 'UPCOMING');
      const done = events.filter(e => e.phase === 'COMPLETED');
      const secs = [];
      if (live.length) secs.push({ key: 'live', title: '正在进行', sub: '正在进行中的赛事', tone: 'live', items: live });
      if (up.length) secs.push({ key: 'upcoming', title: '即将开始', sub: '按开赛日期由近到远', tone: 'upcoming', items: up });
      if (done.length) secs.push({ key: 'done', title: '已结束', sub: '按结束日期由近期到较早', tone: 'done', items: done, collapsible: true });
      return secs;
    }
    const map = new Map();
    for (const e of events) {
      const key = String(e.startDate).slice(0, 7);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(e);
    }
    return [...map.entries()].map(([key, items]) => {
      const [y, m] = key.split('-');
      return { key, title: `${y} 年 ${Number(m)} 月`, sub: `${items.length} 站赛事`, tone: 'month', items };
    });
  }

  const nextId = data.highlight && data.highlight.next ? data.highlight.next.id : null;
  const spot = (data.highlight && (data.highlight.live || data.highlight.next)) || null;
  const pickems = Array.isArray(data.pickems) ? data.pickems : [];

  const pickemsHtml = pickems.length ? `<section class="tc-sched-pickems" data-testid="sched-pickems">
    <div class="tc-sched-pickem-head">
      <h2>${icon('pickem')}羽坛预言 <small>已内嵌到赛程 · 边看赛程边预测</small></h2>
      <span class="tc-small tc-muted">${pickems.length} 个活动</span>
    </div>
    <div class="tc-sched-pickem-grid">
      ${pickems.map(p => `<a class="tc-card tc-card-hover tc-sched-pickem-card ${p.simulationMode ? 'is-sim' : ''}" href="#/pickem/${encodeURIComponent(p.id)}" data-testid="sched-pickem-card">
        <div class="tc-sched-pickem-top">
          ${pickemBadge(p.status, p.statusLabel)}
          ${p.simulationMode ? '<span class="tc-badge tone-gold">新手练习场</span>' : ''}
          <span class="tc-tag">${esc(p.discipline || '男单')}</span>
        </div>
        <div class="tc-sched-pickem-title">${esc(p.title)}</div>
        <div class="tc-sched-pickem-meta">
          <span>${icon('trophy')}${esc(p.tournamentName)}</span>
          <span>${icon('pickem')}参与 ${esc(p.participants || 0)} 人</span>
          <span>满分 ${esc(p.maxScore || '—')} 分</span>
        </div>
        <div class="tc-sched-pickem-foot">
          <span>${p.simulationMode ? '真实签表 + 真实赛果，立即体验完整流程' : (p.status === 'OPEN' ? '分阶段预测 · 截止前可修改' : p.statusLabel)}</span>
          <span class="tc-arrow">${p.status === 'SETTLED' ? '查看成绩' : '进入预测'} ${icon('arrowRight')}</span>
        </div>
      </a>`).join('')}
    </div>
  </section>` : '';

  root.innerHTML = `
    <section class="tc-hall-hero tc-sched-hero">
      <div class="tc-eyebrow">WORLD TOUR CALENDAR · 中羽在线赛历</div>
      <h1 class="tc-hall-title">赛程日历</h1>
      <p class="tc-hall-sub">中羽在线全年赛历：按状态、年份、类别、月份和关键词筛选；已接入签表的赛事可直接查看签表与赛果。</p>
      <div class="tc-source-strip">
        <span class="tc-badge tone-info">真实来源 · 待核验</span>
        <span>数据来源：${esc(data.source && data.source.label ? data.source.label : '中羽在线（badmintoncn）')}</span>
        <span>赛历最近同步：${esc(data.source && data.source.lastUpdated ? timeAgo(data.source.lastUpdated) : '—')}</span>
        <span>页面时间：${esc(fmtDateTime(data.now))}</span>
        <button type="button" class="tc-btn tc-btn-sm tc-btn-ghost" id="schedRefresh">${icon('refresh')}刷新</button>
      </div>
      <div class="tc-sched-hero-main">
        ${highlightCard(spot)}
        <div class="tc-sched-stats" role="group" aria-label="赛程概览">
          <button type="button" class="tc-stat ${state.phase === 'ALL' && !state.imported ? 'is-active' : ''}" data-phase="ALL"><span class="tc-stat-label">全部赛事</span><b>${stats.total || all.length}</b><span class="tc-stat-sub">站赛历收录</span></button>
          <button type="button" class="tc-stat tone-live ${state.phase === 'IN_PROGRESS' ? 'is-active' : ''}" data-phase="IN_PROGRESS"><span class="tc-stat-label">进行中</span><b>${stats.inProgress || 0}</b><span class="tc-stat-sub">正在比赛</span></button>
          <button type="button" class="tc-stat tone-upcoming ${state.phase === 'UPCOMING' ? 'is-active' : ''}" data-phase="UPCOMING"><span class="tc-stat-label">即将开始</span><b>${stats.upcoming || 0}</b><span class="tc-stat-sub">等待开赛</span></button>
          <button type="button" class="tc-stat tone-imported ${state.imported ? 'is-active' : ''}" data-imported-only><span class="tc-stat-label">已接入签表</span><b>${stats.imported || 0}</b><span class="tc-stat-sub">可看签表赛果</span></button>
        </div>
      </div>
    </section>
    ${pickemsHtml}

    <div class="tc-card tc-sched-panel" data-testid="sched-filters">
      <div class="tc-sched-frow">
        <div class="tc-filter-group" role="group" aria-label="按状态筛选">
          ${PHASES.map(p => `<button type="button" class="tc-filter-pill ${state.phase === p.key ? 'is-active' : ''}" data-phase="${p.key}" aria-pressed="${state.phase === p.key}">${esc(p.label)}<small>${countPhase(p.key)}</small></button>`).join('')}
        </div>
        <div class="tc-sched-tools">
          <label class="tc-sched-check"><input type="checkbox" id="schedImported" ${state.imported ? 'checked' : ''}><span>只看已接入签表</span></label>
          <select class="tc-select tc-sched-sort" id="schedSort" aria-label="排序方式">
            ${SORTS.map(s => `<option value="${s.key}" ${state.sort === s.key ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="tc-sched-frow">
        <div class="tc-sched-fgroup">
          <span class="tc-sched-flabel">年份</span>
          <div class="tc-filter-group">
            <button type="button" class="tc-filter-pill ${state.year === 'ALL' ? 'is-active' : ''}" data-year="ALL">全部<small>${countBy(() => true)}</small></button>
            ${facets.years.map(y => `<button type="button" class="tc-filter-pill ${state.year === String(y) ? 'is-active' : ''}" data-year="${y}">${y} 年<small>${countBy(e => e.year === y)}</small></button>`).join('')}
          </div>
        </div>
        <div class="tc-sched-fgroup">
          <span class="tc-sched-flabel">类别</span>
          <div class="tc-filter-group">
            <button type="button" class="tc-filter-pill ${state.category === 'ALL' ? 'is-active' : ''}" data-category="ALL">全部<small>${countBy(() => true)}</small></button>
            ${facets.categories.map(c => `<button type="button" class="tc-filter-pill ${state.category === c.key ? 'is-active' : ''}" data-category="${esc(c.key)}"><i class="tc-cat-dot" data-cat="${esc(c.key)}"></i>${esc(c.label)}<small>${countBy(e => e.category === c.key)}</small></button>`).join('')}
          </div>
        </div>
      </div>
      <div class="tc-sched-frow">
        <div class="tc-sched-fgroup tc-sched-fgroup-months">
          <span class="tc-sched-flabel">月份</span>
          <div class="tc-sched-months" role="group" aria-label="按月份筛选">
            <button type="button" class="tc-month-pill ${state.month === 'ALL' ? 'is-active' : ''}" data-month="ALL">全部</button>
            ${MONTHS.map(m => `<button type="button" class="tc-month-pill ${state.month === String(m) ? 'is-active' : ''}" data-month="${m}">${m}月</button>`).join('')}
          </div>
        </div>
      </div>
      <div class="tc-sched-searchrow">
        <div class="tc-sched-search">
          ${icon('search')}
          <input class="tc-input" id="schedSearch" type="search" maxlength="50" placeholder="搜索赛事名称 / 级别 / 地点 / 奖金，例如：全英、超级1000、青岛" value="${esc(state.q)}" autocomplete="off">
        </div>
        <span class="tc-sched-count" id="schedCount"></span>
        <button type="button" class="tc-btn tc-btn-ghost tc-btn-sm" id="schedReset">${icon('refresh')}重置筛选</button>
      </div>
    </div>
    <div class="tc-sched-list-wrap" id="schedList"></div>
  `;

  function renderList() {
    const events = filtered();
    const secs = groupEvents(events);
    let html = '';
    if (!events.length) {
      html = emptyBox('没有符合条件的赛事', '试试切换或重置筛选条件，或刷新查看最新赛历同步。');
    } else {
      for (const sec of secs) {
        let items = sec.items;
        let hidden = 0;
        if (sec.collapsible && !state.showAllDone && state.phase !== 'COMPLETED' && sec.items.length > DONE_PREVIEW) {
          hidden = sec.items.length - DONE_PREVIEW;
          items = sec.items.slice(0, DONE_PREVIEW);
        }
        html += `<section class="tc-sched-section" data-section="${esc(sec.key)}">
          <div class="tc-sched-sechead">
            <h2 class="tc-sched-sectitle"><span class="tc-sched-secdot is-${esc(sec.tone)}"></span>${esc(sec.title)}<small>${esc(sec.sub)}</small></h2>
            <span class="tc-sched-seccount">${sec.items.length} 站</span>
          </div>
          <div class="tc-sched-list">${items.map(e => eventRow(e, nextId)).join('')}</div>
          ${hidden ? `<div class="tc-sched-more"><button type="button" class="tc-btn tc-btn-ghost tc-btn-sm" data-show-all-done>${icon('arrowRight')}展开全部已结束赛事（还有 ${hidden} 站）</button></div>` : ''}
        </section>`;
      }
    }
    const listEl = root.querySelector('#schedList');
    if (listEl) listEl.innerHTML = html;
    const countEl = root.querySelector('#schedCount');
    if (countEl) countEl.textContent = `显示 ${events.length} / ${all.length} 站赛事`;
    const resetBtn = root.querySelector('#schedReset');
    if (resetBtn) resetBtn.disabled = !hasActive();
    // 同步筛选按钮选中态
    root.querySelectorAll('button[data-phase]').forEach(b => {
      const on = b.dataset.phase === state.phase;
      if (b.classList.contains('tc-stat')) b.classList.toggle('is-active', (b.dataset.phase === 'ALL' ? state.phase === 'ALL' && !state.imported : on));
      else { b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on)); }
    });
    root.querySelectorAll('button[data-year]').forEach(b => b.classList.toggle('is-active', b.dataset.year === state.year));
    root.querySelectorAll('button[data-category]').forEach(b => b.classList.toggle('is-active', b.dataset.category === state.category));
    root.querySelectorAll('button[data-month]').forEach(b => b.classList.toggle('is-active', b.dataset.month === state.month));
    const imp = root.querySelector('#schedImported');
    if (imp) imp.checked = state.imported;
    const sortEl = root.querySelector('#schedSort');
    if (sortEl) sortEl.value = state.sort;
    const statImp = root.querySelector('[data-imported-only]');
    if (statImp) statImp.classList.toggle('is-active', state.imported);
  }

  function applyState() {
    syncUrl();
    renderList();
  }

  root.onclick = (ev) => {
    const btn = ev.target.closest('button, [data-imported-only]');
    if (!btn || !root.contains(btn)) return;
    if (btn.id === 'schedRefresh') { renderSchedule(root, ctx); return; }
    if (btn.id === 'schedReset') {
      Object.assign(state, { phase: 'ALL', year: 'ALL', category: 'ALL', month: 'ALL', q: '', imported: false, sort: 'upcoming', showAllDone: false });
      const inp = root.querySelector('#schedSearch');
      if (inp) inp.value = '';
      applyState();
      return;
    }
    if (btn.hasAttribute('data-imported-only')) {
      state.imported = !state.imported; state.showAllDone = false; applyState(); return;
    }
    if (btn.dataset.phase) { state.phase = btn.dataset.phase; state.showAllDone = false; applyState(); return; }
    if (btn.dataset.year) { state.year = btn.dataset.year; state.showAllDone = false; applyState(); return; }
    if (btn.dataset.category) { state.category = btn.dataset.category; state.showAllDone = false; applyState(); return; }
    if (btn.dataset.month) { state.month = btn.dataset.month; state.showAllDone = false; applyState(); return; }
    if (btn.hasAttribute('data-show-all-done')) { state.showAllDone = true; renderList(); return; }
  };
  root.onchange = (ev) => {
    const t = ev.target;
    if (t.id === 'schedSort') { state.sort = t.value; state.showAllDone = false; applyState(); }
    else if (t.id === 'schedImported') { state.imported = t.checked; state.showAllDone = false; applyState(); }
  };
  root.oninput = (ev) => {
    const t = ev.target;
    if (t.id === 'schedSearch') { state.q = t.value; state.showAllDone = false; syncUrl(); renderList(); }
  };

  renderList();
}

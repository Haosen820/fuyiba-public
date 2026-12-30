// 赛事详情：概览 / 签表 / 赛程与赛果 / 羽坛预言入口
import { api } from '../services/api.js';
import {
  esc, fmtDateRange, fmtDateTime, timeAgo, tournamentBadge, dataBadge, pickemBadge,
  matchBadge, tierBadge, tierLabel, errorBox, emptyBox, countdown, shortHash, sourceLabel
} from '../services/ui.js';
import { icon } from '../components/icons.js';
import { renderDrawBoard } from '../components/draw-board.js';
import { bindTreeConnectors } from '../components/bracket-tree.js';

const TABS = [
  { key: 'overview', label: '概览' },
  { key: 'draw', label: '签表' },
  { key: 'matches', label: '赛程与赛果' },
  { key: 'pickem', label: '羽坛预言' }
];

const ROUND_WEIGHTS_FALLBACK = { 32: 1, 16: 2, 8: 3, 4: 5, 2: 8 };

export async function renderEventPage(root, ctx) {
  const eventId = ctx.route.eventId;
  const tabParam = ctx.route.query.get('tab');
  const tab = TABS.some(t => t.key === tabParam) ? tabParam : 'overview';
  root.innerHTML = `<div class="tc-page-loading"><span class="tc-spinner"></span>正在加载赛事详情…</div>`;
  const enc = encodeURIComponent(eventId);
  // 赛事详情、签表、赛果三个接口互不依赖，并行请求减少首屏等待
  const [detailRes, drawRes, matchesRes] = await Promise.allSettled([
    api(`/api/events/${enc}`),
    api(`/api/events/${enc}/draw`, { auth: false }),
    api(`/api/events/${enc}/matches`, { auth: false })
  ]);
  if (detailRes.status !== 'fulfilled') {
    const e = detailRes.reason || {};
    root.innerHTML = `<a class="tc-back" href="#/schedule">${icon('arrowLeft')}返回赛程</a>${errorBox(e.message || '加载赛事详情失败')}`;
    root.querySelector('#tcRetry')?.addEventListener('click', () => renderEventPage(root, ctx));
    return;
  }
  const detail = detailRes.value;
  const draw = drawRes.status === 'fulfilled' ? drawRes.value : null;
  const matches = matchesRes.status === 'fulfilled' ? matchesRes.value : null;
  const ev = detail.event;
  const disc = (ev.disciplines && ev.disciplines[0]) || null;
  const pk = disc ? disc.pickem : null;

  root.innerHTML = `
    <a class="tc-back" href="#/schedule">${icon('arrowLeft')}赛程</a>
    <section class="tc-card tc-ev-head">
      <div class="tc-ev-title-row">
        <div>
          <div class="tc-eyebrow">${esc(ev.level || '赛事')} · ${esc(ev.country || '')}</div>
          <h1 class="tc-ev-title">${esc(ev.name)}</h1>
          <div class="tc-ev-badges">
            ${tournamentBadge(ev.status, ev.statusLabel)}
            ${dataBadge(ev.dataStatus, ev.dataStatusLabel)}
            ${disc ? `<span class="tc-tag">${esc(disc.label)} · ${disc.format === 'group_knockout' ? `${esc(disc.drawSize)} 人 · 小组赛 + 淘汰赛` : (disc.format === 'team_league_knockout' ? `${esc(disc.drawSize)} 队 · 联赛 + 淘汰赛` : `${esc(disc.drawSize)} 签`)}</span>` : ''}
            ${disc && disc.drawVersion ? `<span class="tc-tag">签表 v${esc(disc.drawVersion.version)} · 已发布</span>` : ''}
          </div>
        </div>
        <div class="tc-row">
          ${pk ? `<a class="tc-btn tc-btn-primary" href="#/pickem/${encodeURIComponent(pk.id)}">${icon('pickem')}进入羽坛预言</a>` : ''}
        </div>
      </div>
      <div class="tc-meta-grid">
        <div class="tc-meta-item"><span class="tc-meta-label">比赛日期</span><span class="tc-meta-value">${esc(fmtDateRange(ev.startDate, ev.endDate))}</span></div>
        <div class="tc-meta-item"><span class="tc-meta-label">举办地点</span><span class="tc-meta-value">${esc([ev.venue, ev.city].filter(Boolean).join(' · ') || '待定')}</span></div>
        <div class="tc-meta-item"><span class="tc-meta-label">比赛项目</span><span class="tc-meta-value">${disc ? esc(disc.label) + (disc.format === 'group_knockout' ? ' · ' + esc(disc.drawSize) + ' 人（16 组 × 3，小组第一进 16 强）' : (disc.format === 'team_league_knockout' ? ' · ' + esc(disc.drawSize) + ' 队（3 组 × 8，联赛前 12 晋级淘汰赛）' : '（' + esc(disc.drawSize) + ' 签）')) : '—'}</span></div>
        <div class="tc-meta-item"><span class="tc-meta-label">数据来源</span><span class="tc-meta-value">${esc(sourceLabel(ev.sourceProvider))}</span></div>
        <div class="tc-meta-item"><span class="tc-meta-label">来源更新时间</span><span class="tc-meta-value">${esc(fmtDateTime(ev.sourceUpdatedAt))}</span></div>
        <div class="tc-meta-item"><span class="tc-meta-label">最近同步</span><span class="tc-meta-value">${esc(timeAgo(ev.lastSyncedAt))}</span></div>
      </div>
    </section>
    <nav class="tc-tabs" aria-label="赛事详情导航">
      ${TABS.map(t => `<a class="tc-tab ${t.key === tab ? 'is-active' : ''}" href="#/event/${enc}?tab=${t.key}" ${t.key === tab ? 'aria-current="page"' : ''}>${t.label}${t.key === 'matches' && matches ? `<span class="tc-tab-count">${matches.matches.length}</span>` : ''}${t.key === 'draw' && draw ? `<span class="tc-tab-count">${draw.draw.matches.length}</span>` : ''}</a>`).join('')}
    </nav>
    <div id="evPanel">${renderPanel({ tab, ev, disc, pk, draw, matches, drawErr: drawRes.status === 'rejected' ? drawRes.reason : null, matchesErr: matchesRes.status === 'rejected' ? matchesRes.reason : null, ctx })}</div>
  `;
  if (tab === 'draw') bindTreeConnectors(root);
}

function renderPanel({ tab, ev, disc, pk, draw, matches, drawErr, matchesErr, ctx }) {
  if (tab === 'draw') return renderDrawPanel(draw, drawErr);
  if (tab === 'matches') return renderMatchesPanel(ev, disc, draw, matches, matchesErr);
  if (tab === 'pickem') return renderPickemPanel(ev, disc, pk);
  return renderOverview(ev, disc, pk, draw, ctx);
}

// ---------- 概览 ----------
function renderOverview(ev, disc, pk, draw, ctx) {
  const champion = (draw && draw.draw.champion) || (disc && disc.champion) || null;
  const pendingCount = disc ? disc.pendingCount : 0;
  const total = disc ? disc.matchesCount : 0;
  const loggedIn = !!(ctx && ctx.state && ctx.state.user);
  const pkCard = pk ? (() => {
    let lockLine = '';
    if (pk.status === 'OPEN' && pk.locksAt) lockLine = `最近阶段截止：${fmtDateTime(pk.locksAt)}（${countdown(pk.locksAt)}）`;
    else if (pk.status === 'LOCKED') lockLine = '所有阶段已截止，等待赛果确认后结算';
    else if (pk.status === 'SETTLED') lockLine = `已结算${pk.settledAt ? ' · ' + fmtDateTime(pk.settledAt) : ''}`;
    else if (pk.status === 'SUSPENDED') lockLine = '活动已暂停，等待管理员处理数据审核';
    else lockLine = '即将开放';
    const my = pk.my;
    const myLine = !loggedIn ? '' : (my && my.score != null ? `我的成绩：${my.score} / ${my.maxScore} · ${tierLabel(my.tier)}` : (my && my.submitted ? `我已提交 ${my.submitted} 题` : '我尚未提交预测'));
    return `
      <section class="tc-card tc-pickem-cta">
        <div class="tc-row-between"><div class="tc-pickem-cta-title">羽坛预言 · 阶段预测</div>${pickemBadge(pk.status, pk.statusLabel)}</div>
        <div class="tc-small tc-muted">${esc(lockLine)}</div>
        <div class="tc-row">
          <span class="tc-chip">参与 <b>${pk.participants || 0}</b> 人</span>
          <span class="tc-chip">满分 <b>${pk.maxScore || '—'}</b> 分</span>
          ${pk.sampleThresholds ? '<span class="tc-chip">示例门槛 · 待回测</span>' : ''}
        </div>
        ${myLine ? `<div class="tc-banner">${icon('user')}<div>${esc(myLine)}</div></div>` : ''}
        <div><a class="tc-btn ${pk.status === 'SETTLED' ? 'tc-btn-ghost' : 'tc-btn-primary'}" href="#/pickem/${encodeURIComponent(pk.id)}">${pk.status === 'SETTLED' ? '查看成绩与榜单' : '进入预测'} ${icon('arrowRight')}</a></div>
      </section>`;
  })() : `<section class="tc-card tc-pickem-cta"><div class="tc-pickem-cta-title">羽坛预言 · 阶段预测</div><div class="tc-small tc-muted">该赛事尚未发布预测活动。只有签表校验通过、规则版本冻结后才会开放提交。</div></section>`;

  return `
    <div class="tc-overview-grid">
      <div style="display:flex;flex-direction:column;gap:16px">
        <section class="tc-card tc-info-card">
          <h3>${icon('calendar')}赛事信息</h3>
          <dl class="tc-kv">
            <div class="tc-kv-row"><dt>赛事名称</dt><dd>${esc(ev.name)}</dd></div>
            ${ev.nameEn ? `<div class="tc-kv-row"><dt>英文名称</dt><dd>${esc(ev.nameEn)}</dd></div>` : ''}
            <div class="tc-kv-row"><dt>赛事级别</dt><dd>${esc(ev.level || '—')}</dd></div>
            <div class="tc-kv-row"><dt>日期</dt><dd>${esc(fmtDateRange(ev.startDate, ev.endDate))}（北京时间）</dd></div>
            <div class="tc-kv-row"><dt>地点</dt><dd>${esc([ev.venue, ev.city, ev.country].filter(Boolean).join(' · ') || '待定')}</dd></div>
            <div class="tc-kv-row"><dt>赛事状态</dt><dd>${esc(ev.statusLabel)}</dd></div>
            <div class="tc-kv-row"><dt>项目 / 签位</dt><dd>${disc ? esc(disc.label) + (disc.format === 'group_knockout' ? ' · ' + esc(disc.drawSize) + ' 人（小组赛 + 淘汰赛）' : (disc.format === 'team_league_knockout' ? ' · ' + esc(disc.drawSize) + ' 队（团体联赛 + 淘汰赛）' : ' · ' + esc(disc.drawSize) + ' 签')) : '—'}</dd></div>
            <div class="tc-kv-row"><dt>已确认赛果</dt><dd>${ev.status === 'SCHEDULED' ? '尚未开赛' : `${Math.max(total - pendingCount, 0)} / ${total} 场${pendingCount ? `（${pendingCount} 场未确认）` : ''}`}</dd></div>
          </dl>
        </section>
        <section class="tc-card tc-info-card">
          <h3>${icon('databox')}数据来源与更新时间</h3>
          <dl class="tc-kv">
            <div class="tc-kv-row"><dt>来源</dt><dd>${esc(sourceLabel(ev.sourceProvider))} · <span class="tc-code">${esc(ev.sourceProvider)}</span></dd></div>
            <div class="tc-kv-row"><dt>来源赛事 ID</dt><dd><span class="tc-code">${esc(ev.sourceEventId)}</span></dd></div>
            <div class="tc-kv-row"><dt>来源更新时间</dt><dd>${esc(fmtDateTime(ev.sourceUpdatedAt))}</dd></div>
            <div class="tc-kv-row"><dt>最近同步时间</dt><dd>${esc(fmtDateTime(ev.lastSyncedAt))}</dd></div>
            <div class="tc-kv-row"><dt>数据性质</dt><dd>${dataBadge(ev.dataStatus, ev.dataStatusLabel)}</dd></div>
            ${disc && disc.drawVersion ? `<div class="tc-kv-row"><dt>当前签表版本</dt><dd>v${esc(disc.drawVersion.version)} · 发布于 ${esc(fmtDateTime(disc.drawVersion.approvedAt))}</dd></div>` : ''}
          </dl>
          ${ev.dataStatus === 'demo'
            ? `<div class="tc-banner is-warn" style="margin-top:12px">${icon('info')}<div>当前赛事数据来自演示用模拟数据源。BWF / 中羽在线尚未获得正式接口与授权，页面不会伪装成生产级自动同步；所有赛程、签表与赛果均为演示内容。</div></div>`
            : `<div class="tc-banner" style="margin-top:12px">${icon('info')}<div>该赛事数据来自中羽在线公开页面抓取（badmintoncn），当前标记为「待核验」：签表与赛果已由服务端按对阵树校验通过；正式展示/商用前请确认来源授权与人工核验。</div></div>`}
        </section>
      </div>
      <div style="display:flex;flex-direction:column;gap:16px">
        <section class="tc-card tc-info-card">
          <h3>${icon('trophy')}冠军</h3>
          ${champion ? `<div class="tc-champion">
            <div class="tc-champion-crest">${icon('trophy')}</div>
            <div><small>CHAMPION${champion.seed != null ? ' · 种子 #' + esc(champion.seed) : ''}</small><strong>${esc(champion.name)}</strong><div class="tc-small tc-muted">${esc(champion.country || '')}</div></div>
          </div>` : `<div class="tc-champion-pending">${icon('clock')}<div>${ev.status === 'COMPLETED' ? '赛事已结束，冠军结果待管理员确认。' : '赛事尚未结束，冠军尚未产生。'}</div></div>`}
        </section>
        ${pkCard}
      </div>
    </div>`;
}

// ---------- 签表面板 ----------
function renderDrawPanel(draw, err) {
  if (!draw) {
    return `<div class="tc-card tc-empty">
      <div class="tc-empty-title">签表尚未发布</div>
      <div class="tc-empty-sub">${esc(err && err.code !== 'DRAW_NOT_PUBLISHED' ? err.message : '该项目的签表版本尚未通过校验与审批，暂不对外公开。')}</div>
    </div>`;
  }
  const d = draw.draw;
  const isGroup = d.format === 'group_knockout';
  const isTeam = d.format === 'team_league_knockout';
  return `<section class="tc-card tc-draw-card">
    <div class="tc-draw-head">
      <div>
        <div class="tc-section-title">${esc(d.label)} · ${isGroup ? `${esc(d.drawSize)} 人 · 小组赛 + 淘汰赛` : (isTeam ? `${esc(d.drawSize)} 队 · 联赛 + 淘汰赛` : `${esc(d.drawSize)} 签`)}</div>
        <div class="tc-small tc-muted" style="margin-top:4px">签表版本 v${esc(d.version.number)} · 发布于 ${esc(fmtDateTime(d.version.approvedAt))} · 来源更新 ${esc(fmtDateTime(d.sourceUpdatedAt))}</div>
      </div>
      <div class="tc-draw-legend">
        <span><i class="tc-legend-dot"></i>胜者高亮</span>
        <span>左侧数字为种子序号</span>
        <span>比分仅在赛果确认后显示</span>
        ${isGroup ? '<span>小组第一晋级 16 强</span>' : ''}
        ${isTeam ? '<span>单项胜负推导团体比分</span>' : ''}
      </div>
    </div>
    ${renderDrawBoard(d)}
    <div class="tc-draw-note">${isGroup
      ? '小组赛：48 人分 16 组、每组 3 人单循环，小组第一晋级 16 强淘汰赛（相邻两小组第一交手）；小组同分按胜场 → 相互战绩 → 局分差 → 总分差 → 种子序号判定。已确认胜者红色高亮，比分仅在赛果确认后显示。'
      : (isTeam
        ? '团体赛：24 队分 3 组 × 8，每队联赛 3 场团体对抗（五场三胜，5 个单项全部进行）；每赢 1 个单项 1 分 + 赢下对抗额外 2 分（5-0=7 / 4-1=6 / 3-2=5 / 2-3=2 / 1-4=1），总排名前 12 晋级。淘汰赛 16 签 + 4 轮空，三场两胜（男单 / 女单 / 混双），2-0 后第 3 场不进行（标「不进行」）。'
        : '姓名左侧为种子序号；已确认的胜者红色高亮，并以连线指向下一轮；比分仅在赛果确认后显示，待确认结果不会伪装成已确认。')}</div>
  </section>`;
}

// ---------- 赛程与赛果面板 ----------
function renderMatchesPanel(ev, disc, draw, data, err) {
  if (!data) {
    return `<div class="tc-card tc-empty"><div class="tc-empty-title">赛程尚未发布</div><div class="tc-empty-sub">${esc(err ? err.message : '签表发布后才会生成赛程与场次。')}</div></div>`;
  }
  if (draw && draw.draw && draw.draw.format === 'team_league_knockout') {
    return `<div class="tc-banner" style="margin-bottom:14px">${icon('info')}<div>
      团体赛赛程与赛果：联赛阶段每场团体对抗 5 个单项（五场三胜）；淘汰赛三场两胜，2-0 后第 3 场不进行（标「不进行」不计分）。
      来源：${esc(sourceLabel(data.sourceProvider))}（${esc(data.dataStatusLabel)}）· 最近同步 ${esc(fmtDateTime(data.lastSyncedAt))}。
    </div></div>
    ${renderDrawBoard(draw.draw)}`;
  }
  const stages = draw ? draw.draw.stages : null;
  const byRound = new Map();
  for (const m of data.matches) {
    if (!byRound.has(m.round)) byRound.set(m.round, []);
    byRound.get(m.round).push(m);
  }
  const rounds = [...byRound.keys()].sort((a, b) => a - b);
  const blocks = rounds.map(round => {
    const list = byRound.get(round).slice().sort((a, b) => a.position - b.position);
    const stage = stages ? stages.find(s => s.round === round) : null;
    const remaining = disc && round >= 1 ? disc.drawSize / Math.pow(2, round - 1) : null;
    const weight = stage ? stage.weight : (round === 0 ? 1 : (ROUND_WEIGHTS_FALLBACK[remaining] || 1));
    const roundName = list[0].roundName;
    const resolved = list.filter(m => m.trusted || m.status === 'VOID' || m.status === 'BYE').length;
    return `<section class="tc-round-block">
      <div class="tc-round-head">
        <h3>${esc(roundName)}</h3>
        <span class="tc-round-sub">单题 ${weight} 分 · ${list.length} 场 · 已确认/无需确认 ${resolved} 场</span>
      </div>
      <div class="tc-match-list">${list.map(m => matchRow(m)).join('')}</div>
    </section>`;
  }).join('');

  return `
    <div class="tc-banner" style="margin-bottom:14px">${icon('info')}<div>
      赛程与赛果来源：${esc(sourceLabel(data.sourceProvider))}（${esc(data.dataStatusLabel)}）· 最近同步 ${esc(fmtDateTime(data.lastSyncedAt))} · 来源更新 ${esc(fmtDateTime(data.sourceUpdatedAt))}。
      只有「已确认 / 已修订」的赛果会计入结算；「赛果待确认」不会显示为已确认。
    </div></div>
    ${blocks || emptyBox('暂无可展示的场次')}
  `;
}

function matchRow(m) {
  const decided = m.status === 'FINAL' || m.status === 'REVISED';
  const isByeRow = m.status === 'BYE';
  const isPending = m.status === 'RESULT_PENDING' || m.status === 'LIVE';
  const side = (s) => {
    if (!s) return `<span class="tc-pair-side" style="color:var(--muted)">${isByeRow ? '轮空' : '待定'}</span>`;
    const win = (decided || (isByeRow && m.winnerId)) && m.winnerId === s.id;
    const lose = decided && m.winnerId && m.winnerId !== s.id;
    return `<span class="tc-pair-side ${win ? 'is-winner' : ''} ${lose ? 'is-loser' : ''}">${esc(s.name)}${s.seed != null ? `<em>#${esc(s.seed)}</em>` : ''}</span>`;
  };
  let sub = '';
  if (decided) sub = `赛果版本 v${esc(m.resultVersion)} · 更新 ${esc(fmtDateTime(m.updatedAt))}`;
  else if (m.status === 'RESULT_PENDING') sub = '赛果待确认 · 暂不计入结算';
  else if (isByeRow) sub = '轮空自动晋级 · 不形成题目';
  else if (m.status === 'VOID') sub = '取消 · 不计入满分分母';
  else if (m.status === 'LIVE') sub = '比赛进行中 · 尚未确认';
  else sub = m.scheduledAt ? `计划 ${esc(fmtDateTime(m.scheduledAt))}（北京时间）` : '开赛时间待定';
  const resolutionNote = m.resolution === 'walkover' ? ' · 对手退赛/弃权' : m.resolution === 'retired' ? ' · 中途退赛' : '';
  const label = m.group
    ? `${esc(m.group)}组 · 第 ${Number(m.groupMatch != null ? m.groupMatch : m.position % 3) + 1} 场`
    : `${esc(m.roundName)} · 第 ${m.position + 1} 场`;
  return `<div class="tc-match-row ${isPending ? 'is-pending' : ''}">
    <div class="tc-match-row-main">
      <div class="tc-match-row-label">${label}${resolutionNote}</div>
      <div class="tc-match-pair">${side(m.sideA)}<span class="tc-vs">VS</span>${side(m.sideB)}</div>
    </div>
    <div class="tc-match-row-side">
      ${matchBadge(m.status, m.statusLabel)}
      ${m.score ? `<div class="tc-match-score">${esc(m.score)}</div>` : ''}
      <div class="tc-match-sub">${esc(sub)}</div>
    </div>
  </div>`;
}

// ---------- 羽坛预言面板 ----------
function renderPickemPanel(ev, disc, pk) {
  if (!pk) return `<div class="tc-card tc-empty"><div class="tc-empty-title">羽坛预言尚未发布</div><div class="tc-empty-sub">签表校验通过并冻结规则版本后，活动才会开放提交。</div></div>`;
  const stageRows = (pk.stages || []).map(st => {
    const tone = st.state === 'OPEN' ? 'tone-ok' : st.state === 'UPCOMING' ? 'tone-info' : 'tone-muted';
    const label = st.state === 'OPEN' ? '开放中' : st.state === 'UPCOMING' ? '未开放' : '已截止';
    return `<div class="tc-kv-row"><dt>${esc(st.name)} <span class="tc-dim">· 单题 ${st.weight} 分</span></dt><dd><span class="tc-badge ${tone}" style="height:22px">${label}</span> <span class="tc-small tc-muted">截止 ${esc(fmtDateTime(st.locksAt))}</span></dd></div>`;
  }).join('');
  const rules = pk.thresholds || [];
  const coinRule = pk.coinRule && pk.coinRule.mode === 'cs_stage_pass' ? pk.coinRule : null;
  return `<section class="tc-card tc-info-card">
    <div class="tc-row-between" style="margin-bottom:12px">
      <h3 style="margin:0">${icon('pickem')}${esc(pk.title)}</h3>
      ${pickemBadge(pk.status, pk.statusLabel)}
    </div>
    <div class="tc-row" style="margin-bottom:14px">
      <span class="tc-chip">规则版本 <b>${esc(pk.rulesetVersion)}</b></span>
      <span class="tc-chip">参与 <b>${pk.participants || 0}</b> 人</span>
      <span class="tc-chip">满分 <b>${pk.maxScore || '—'}</b> 分</span>
      ${coinRule ? '<span class="tc-chip">CS 式阶段过关</span>' : (pk.sampleThresholds ? '<span class="tc-chip">示例门槛 · 待历史回测确认</span>' : '')}
    </div>
    <dl class="tc-kv">${stageRows}</dl>
    ${coinRule
      ? `<div class="tc-rule-row" style="margin-top:14px">${coinRule.stages.map(s => `<span class="tc-rule-chip">${esc(s.name)} <b>过半过关</b></span>`).join('')}<span class="tc-rule-chip">过 <b>1/2/3</b> 阶段 → 银/金/钻</span></div>`
      : (rules.length ? `<div class="tc-rule-row" style="margin-top:14px">${rules.map(t => `<span class="tc-rule-chip">${esc(t.label)}牌 <b>≥ ${t.min} 分</b></span>`).join('')}</div>` : '')}
    <div class="tc-row" style="margin-top:16px">
      <a class="tc-btn tc-btn-primary" href="#/pickem/${encodeURIComponent(pk.id)}">进入羽坛预言 ${icon('arrowRight')}</a>
      <span class="tc-small tc-muted">预测保存在服务端并绑定提交时的签表版本与规则版本；截止后只读。</span>
    </div>
  </section>`;
}

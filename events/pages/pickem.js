// 羽坛预言（原 PICK'EM）活动列表与详情：阶段预测、服务端锁定提示、成绩、排行榜、规则说明
import { api, newRequestId } from '../services/api.js';
import {
  esc, fmtDateTime, countdown, pickemBadge, dataBadge, tierBadge, tierLabel,
  errorBox, emptyBox, toast
} from '../services/ui.js';
import { icon } from '../components/icons.js';
import { renderTreeBoard, bindTreeConnectors } from '../components/bracket-tree.js';
import { groupLetter } from '../components/group-board.js';
import {
  renderTeamKnockoutBoard, disciplineLabel as teamDisciplineLabel
} from '../components/team-board.js';
import { openPickemTutorial, PICKEM_GUIDE_STEPS } from '../components/tutorial.js';
import { seasonEditions2027, seasonStatusOf, getLocalReminders } from '../components/season.js';

// 练习场活动的展示标题（库内名称含「模拟竞猜体验」，界面统一叫「新手练习场」）
function displayTitle(ev) {
  if (!ev.simulationMode) return ev.title;
  return String(ev.title || '').replace(/\s*·\s*模拟竞猜体验\s*$/, '') + ' · 新手练习场';
}

function shortDay(iso) {
  const [, m, d] = String(iso || '').split('-').map(Number);
  return m && d ? `${m}.${d}` : '';
}

// ---------- 活动列表（默认首页：核心玩法优先） ----------
export async function renderPickemList(root, ctx) {
  root.innerHTML = `<div class="tc-page-loading"><span class="tc-spinner"></span>正在加载羽坛预言…</div>`;
  let data, reminderData = null;
  try {
    const reqs = [api('/api/pickem/events', { auth: !!ctx.state.user })];
    if (ctx.state.user) reqs.push(api('/api/pickem/reminders', { auth: true }).catch(() => null));
    const res = await Promise.all(reqs);
    data = res[0]; reminderData = res[1] || null;
  } catch (e) {
    root.innerHTML = errorBox(e.message);
    root.querySelector('#tcRetry')?.addEventListener('click', () => renderPickemList(root, ctx));
    return;
  }
  const events = data.events || [];
  const practice = events.filter(e => e.simulationMode);
  const formal = events.filter(e => !e.simulationMode);
  const active = formal.filter(e => e.status === 'OPEN' || e.status === 'READY');
  const finished = formal.filter(e => !active.includes(e));
  const openFormal = active.find(e => e.status === 'OPEN');
  const seasonList = seasonEditions2027();
  // 不再请求整份 /api/schedule（140+ 赛事）：直接使用与预热页/纪念币共用的 2027 赛季重点大赛配置
  const upcomingBig = seasonList.map(ed => {
    const st = seasonStatusOf(ed);
    return {
      id: ed.id, name: ed.nameCn || ed.top, levelLabel: ed.tournamentLevel, levelTier: ed.levelTier,
      format: ed.format || 'knockout',
      year: ed.year, startDate: ed.startDate,
      daysToStart: st.key === 'UPCOMING' ? st.daysUntil : null,
      phase: st.key === 'DONE' ? 'COMPLETED' : st.key === 'LIVE' ? 'IN_PROGRESS' : 'UPCOMING'
    };
  }).filter(e => e.phase !== 'COMPLETED').slice(0, 3);

  // 已预约提醒条：账号同步可用时用服务端数据，否则回退本机提醒
  let remindedIds = [];
  if (ctx.state.user) {
    if (reminderData && reminderData.available) remindedIds = reminderData.mine || [];
    else remindedIds = getLocalReminders();
  }
  let reminderBar = '';
  if (remindedIds.length) {
    const activeRem = seasonList.map(ed => ({ ed, st: seasonStatusOf(ed) }))
      .find(x => remindedIds.includes(x.ed.id) && x.st.key !== 'DONE');
    if (activeRem) {
      reminderBar = `<div class="tc-reminder-bar" data-testid="pickem-reminder-bar">
        ${icon('bell')}
        <div><b>已预约：${esc(activeRem.ed.nameCn || activeRem.ed.top)}</b><span>${esc(activeRem.ed.startDate)} 开赛 · ${esc(activeRem.st.text)} · 开赛前记得来预测</span></div>
        <a class="tc-btn tc-btn-sm tc-btn-ghost" href="#/season">查看预热页</a>
      </div>`;
    }
  }

  const primaryHref = openFormal ? `#/pickem/${encodeURIComponent(openFormal.id)}`
    : (practice[0] ? `#/pickem/${encodeURIComponent(practice[0].id)}` : '#/schedule');
  const primaryLabel = openFormal ? '开始预测'
    : (practice[0] ? (practice[0].status === 'OPEN' ? '进入新手练习场' : '查看新手练习场') : '查看赛程');
  const primaryIcon = openFormal || practice.length ? icon('pickem') : icon('calendar');

  const nextBig = upcomingBig[0] || null;
  const activeSection = active.length
    ? `<section class="tc-pk-section" data-testid="pickem-active">
        <div class="tc-pk-section-head">
          <h2>${icon('pickem')}开放中的活动</h2>
          <span class="tc-small tc-muted">截止前可修改，逐阶段保存</span>
        </div>
        <div class="tc-pickem-grid">${active.map(ev => pickemCard(ev, ctx)).join('')}</div>
      </section>`
    : `<div class="tc-card tc-pk-idle" data-testid="pickem-idle">
        <div class="tc-pk-idle-main">
          <div class="tc-eyebrow">NEXT UP</div>
          <h2>新赛季活动尚未开放</h2>
          <p>${nextBig ? `${esc(nextBig.name)} · ${esc(nextBig.startDate)} 开赛，签表公布后这里会开放预测。` : '赛事签表公布后，活动会出现在这里。'}</p>
        </div>
        <div class="tc-pk-idle-actions">
          <a class="tc-btn tc-btn-primary tc-btn-sm" href="#/season" data-testid="pickem-idle-season">${icon('bell')}预约开赛提醒</a>
          ${nextBig ? `<a class="tc-btn tc-btn-ghost tc-btn-sm" href="#/schedule?year=${nextBig.year}">${icon('calendar')}查看赛程</a>` : ''}
        </div>
      </div>`;

  const practiceHtml = practice.length
    ? `<section class="tc-pk-section" data-testid="pickem-practice">
        <div class="tc-pk-section-head">
          <h2>${icon('spark')}新手练习场</h2>
          <span class="tc-small tc-muted">第一次玩？先用真实签表与赛果走一遍完整流程</span>
        </div>
        <div class="tc-pickem-grid">${practice.map(ev => pickemCard(ev, ctx)).join('')}</div>
      </section>` : '';

  const finishedHtml = finished.length
    ? `<section class="tc-pk-section" data-testid="pickem-finished">
        <div class="tc-pk-section-head">
          <h2>${icon('trophy')}已结束</h2>
          <span class="tc-small tc-muted">可查看成绩、榜单与纪念币</span>
        </div>
        <div class="tc-pickem-grid">${finished.map(ev => pickemCard(ev, ctx)).join('')}</div>
      </section>` : '';

  const upcomingHtml = upcomingBig.length
    ? `<section class="tc-pk-section" data-testid="pickem-upcoming">
        <div class="tc-pk-section-head">
          <h2>${icon('calendar')}2027 赛季预热</h2>
          <a class="tc-small tc-pk-more" href="#/season">进入预热页 ${icon('arrowRight')}</a>
        </div>
        <div class="tc-pk-next-grid">
          ${upcomingBig.map(e => `<a class="tc-pk-next-card" href="#/season">
            <span class="tc-pk-next-date">${esc(shortDay(e.startDate))}</span>
            <span class="tc-level-badge is-${esc(e.levelTier || 'other')}">${esc(e.levelLabel || e.level || '')}</span>
            ${e.format === 'group_knockout' ? '<span class="tc-tag">小组赛制</span>' : ''}
            <b>${esc(e.name)}</b>
            <small>${e.daysToStart === 0 ? '今天开赛' : (e.daysToStart > 0 ? `还有 ${e.daysToStart} 天` : '即将开赛')}</small>
          </a>`).join('')}
        </div>
      </section>` : '';

  root.innerHTML = `
    <section class="tc-pickem-hero">
      <div class="tc-pickem-hero-main">
        <div class="tc-eyebrow">CORE GAMEPLAY · 阶段预测</div>
        <h1 class="tc-hall-title">羽坛预言</h1>
        <p class="tc-pickem-hero-sub">每一轮，选出你相信的赢家。完成竞猜得铜羽，阶段过半过关越多，银 / 金 / 钻石羽等级越高。</p>
        <div class="tc-pickem-hero-actions">
          <a class="tc-btn tc-btn-primary tc-btn-lg" href="${primaryHref}" data-testid="pickem-primary-cta">${primaryIcon}${primaryLabel}</a>
          <button type="button" class="tc-btn tc-btn-ghost" id="pkGuideBtn" data-testid="pickem-guide-btn">${icon('info')}3 步上手</button>
          <a class="tc-btn tc-btn-ghost" href="#/season" data-testid="pickem-season-link">${icon('calendar')}2027 预热</a>
        </div>
        <div class="tc-pickem-hero-note">${ctx.state.user ? `已登录 ${esc(ctx.state.user.username)} · 与羽一把共用账号` : '与羽一把共用账号，登录后即可保存预测'}${ctx.state.user ? '' : ` <button type="button" class="tc-link-btn" id="pkLogin">登录 / 注册</button>`}</div>
      </div>
      <div class="tc-pickem-hero-steps" aria-label="玩法简介">
        ${PICKEM_GUIDE_STEPS.map(s => `<div><span>${s.no}</span><b>${esc(s.title)}</b><small>${esc(s.short)}</small></div>`).join('')}
      </div>
    </section>
    ${reminderBar}
    ${activeSection}
    ${practiceHtml}
    ${finishedHtml}
    ${upcomingHtml}
    <div class="tc-small tc-dim tc-pk-footnote">数据来自中羽在线真实男单签表与赛果（待核验）；纪念币按 CS 式阶段过关发放（完成竞猜→铜，过 1/2/3 个阶段→银/金/钻），以活动发布时冻结的规则版本为准。2027 起超级 1000 与世锦赛男单改为「48 人 · 16 组 × 3 人单循环 → 小组第一进 16 强淘汰赛」；2027 苏迪曼杯起团体赛改为「24 队 · 3 组 × 8 · 联赛积分 + 前 12 进淘汰赛」。</div>
  `;
  root.querySelector('#pkLogin')?.addEventListener('click', () => ctx.openAuth());
  root.querySelector('#pkGuideBtn')?.addEventListener('click', () => openPickemTutorial());
}

function pickemCard(ev, ctx) {
  let timeLine = '';
  if (ev.status === 'OPEN') {
    if (ev.simulationMode) {
      timeLine = '练习场开放中 · 全部阶段可填，截止后由管理员统一模拟开奖并结算';
    } else {
      const openStage = (ev.stages || []).find(s => s.state === 'OPEN');
      if (openStage) timeLine = `${esc(openStage.name)}开放中 · 截止 ${esc(fmtDateTime(openStage.locksAt))}（${esc(countdown(openStage.locksAt))}）`;
      else timeLine = `截止 ${esc(fmtDateTime(ev.locksAt))}`;
    }
  } else if (ev.status === 'READY') {
    timeLine = ev.opensAt ? `将于 ${esc(fmtDateTime(ev.opensAt))} 开放` : '即将开放';
  } else if (ev.status === 'LOCKED') {
    timeLine = '全部阶段已截止 · 等待赛果确认与结算';
  } else if (ev.status === 'SETTLED') {
    timeLine = `已结算${ev.settledAt ? ' · ' + esc(fmtDateTime(ev.settledAt)) : ''}`;
  } else if (ev.status === 'SUSPENDED') {
    timeLine = '活动已暂停 · 等待管理员处理数据审核';
  } else timeLine = ev.statusLabel || '';
  const lockedStages = (ev.stages || []).filter(s => s.state === 'LOCKED').length;
  const totalStages = (ev.stages || []).length;
  let mine = '';
  if (ctx.state.user) {
    if (ev.my && ev.my.score != null) {
      mine = `<div class="tc-pc-mine">${tierBadge(ev.my.tier, ev.my.tierLabel)}<span>我的成绩 <b>${esc(ev.my.score)} / ${esc(ev.my.maxScore)}</b></span></div>`;
    } else if (ev.my && ev.my.submitted > 0) {
      mine = `<div class="tc-pc-mine">${icon('check')}<span>我已提交 <b>${esc(ev.my.submitted)}</b> 题</span></div>`;
    } else if (ev.status === 'OPEN') {
      mine = `<div class="tc-pc-mine">${icon('pickem')}<span>我尚未提交预测</span></div>`;
    }
  }
  return `<a class="tc-card tc-card-hover tc-pickem-card" href="#/pickem/${encodeURIComponent(ev.id)}">
    <div class="tc-row-between">
      <div class="tc-row">${pickemBadge(ev.status, ev.statusLabel)}${ev.format === 'group_knockout' ? '<span class="tc-badge tone-info">小组赛制</span>' : ''}${ev.format === 'team_league_knockout' ? '<span class="tc-badge tone-info">团体赛制</span>' : ''}${ev.simulationMode ? '<span class="tc-badge tone-gold">新手练习场</span>' : ''}${ev.coinAwards === false ? '<span class="tc-badge tone-warn">不发纪念币</span>' : ''}${ev.dataStatus ? dataBadge(ev.dataStatus, ev.dataStatus === 'demo' ? '演示数据' : null) : ''}</div>
      <span class="tc-tag">${esc(ev.discipline || '男单')}${ev.format === 'team_league_knockout' ? ' · 24 队' : ''}</span>
    </div>
    <div>
      <div class="tc-pc-title">${esc(displayTitle(ev))}</div>
      <div class="tc-pc-sub">${esc(ev.tournamentName)} · 规则版本 ${esc(ev.rulesetVersion)}</div>
    </div>
    <div class="tc-pc-progress">
      <span class="tc-chip">阶段 <b>${lockedStages}/${totalStages}</b> 已截止</span>
      <span class="tc-chip">参与 <b>${ev.participants || 0}</b> 人</span>
      <span class="tc-chip">满分 <b>${ev.maxScore || '—'}</b> 分</span>
    </div>
    <div class="tc-small tc-muted">${icon('clock')} ${timeLine}</div>
    ${mine}
    <div class="tc-event-foot">
      <span class="tc-dim tc-small">${esc(ev.startDate || '')}${ev.endDate ? ' – ' + esc(ev.endDate.slice(5)) : ''}</span>
      <span class="tc-arrow">${ev.status === 'SETTLED' ? '查看成绩与榜单' : ev.status === 'OPEN' ? '进入预测' : '查看活动'} ${icon('arrowRight')}</span>
    </div>
  </a>`;
}

// ---------- 活动详情 ----------
export async function renderPickemDetail(root, ctx) {
  const eventId = ctx.route.pickemEventId;
  const enc = encodeURIComponent(eventId);
  root.innerHTML = `<div class="tc-page-loading"><span class="tc-spinner"></span>正在加载羽坛预言活动…</div>`;
  // 活动详情与排行榜互不依赖，并行请求；榜单失败不阻断主内容
  const [detailRes, boardRes] = await Promise.allSettled([
    api(`/api/pickem/${enc}`),
    api(`/api/pickem/${enc}/leaderboard`, { auth: !!ctx.state.user })
  ]);
  if (detailRes.status !== 'fulfilled') {
    const e = detailRes.reason || {};
    root.innerHTML = `<a class="tc-back" href="#/">${icon('arrowLeft')}返回羽坛预言</a>${errorBox(e.message || '加载活动失败')}`;
    root.querySelector('#tcRetry')?.addEventListener('click', () => renderPickemDetail(root, ctx));
    return;
  }
  const detail = detailRes.value;
  const board = boardRes.status === 'fulfilled' ? boardRes.value : { entries: [], settled: false };

  const ev = detail.event;
  const stages = detail.stages || [];
  const loggedIn = !!ctx.state.user;
  const my = detail.my || null;
  const simulationMode = !!ev.simulationMode;
  const isGroupFormat = ev.format === 'group_knockout';
  const isTeamFormat = ev.format === 'team_league_knockout';
  const groupSize = Number(ev.groupSize) || (isTeamFormat ? 8 : 3);
  const knockoutSize = Number(ev.knockoutSize) || 16;
  const teamTiesPerTeam = Number(ev.tiesPerTeam) || 3;
  const teamLeagueTieSize = Number(ev.leagueTieSize) || 5;
  const teamKnockoutTieSize = Number(ev.knockoutTieSize) || 5;
  const teamQualifiersTotal = Number(ev.qualifiersTotal) || 12;
  const maxScore = computeMaxScore(ev, stages);
  const rules = ev.rules || {};
  const thresholds = rules.thresholds || [];
  const coinRule = rules.coinRule && rules.coinRule.mode === 'cs_stage_pass' ? rules.coinRule : null;

  // 每位用户的本地草稿 / 已保存快照（按阶段）
  const drafts = new Map();
  const saved = new Map();
  for (const st of stages) {
    const m = new Map();
    for (const q of st.questions) if (q.myPick) m.set(q.matchId, q.myPick);
    saved.set(st.id, new Map(m));
    drafts.set(st.id, new Map(m));
  }
  let saving = false;
  let batchSaving = false;   // 批量保存中：等全部阶段保存完再整体刷新（allowEdit=false 活动提交后需切只读）
  let batchSavedAny = false;
  let activeStageId = (stages.find(st => st.canEdit && loggedIn) || {}).id || null;
  // 每阶段填写历史（撤销/重做，最多 60 步）
  const histories = new Map();
  function histOf(stageId) {
    if (!histories.has(stageId)) histories.set(stageId, { past: [], future: [] });
    return histories.get(stageId);
  }
  function cloneMap(m) { return new Map(m || []); }
  function activeEditableStage() {
    return stages.find(st => st.id === activeStageId && st.canEdit && loggedIn)
      || stages.find(st => st.canEdit && loggedIn) || null;
  }

  // 获取该赛事的已发布签表（含未定对阵/轮空），用于绘制完整树状图；失败时由题目数据兜底合成
  let drawData = null;
  const discCode = String(ev.disciplineId || 'MS').split(':').pop().toUpperCase() || 'MS';
  try {
    drawData = await api(`/api/events/${encodeURIComponent(ev.tournamentId)}/draw?discipline=${encodeURIComponent(discCode)}`, { auth: false });
  } catch (e) { drawData = null; }
  const treeMatches = buildTreeMatches(stages, ev, drawData);

  // ===== 一次性填完整张签表：小组赛猜出线者 + 淘汰赛按用户填写顺序逐轮推导 =====
  const eventSettled = ev.status === 'SETTLED';
  const isProgressive = true;
  const stageByRound = new Map(stages.map(st => [Number(st.round), st]));
  const drawObj = drawData && drawData.draw ? drawData.draw : null;
  const teamKoByes = Number(ev.knockoutByes) || 4;
  const teamKoTieSize = Number(ev.knockoutTieSize) || 5;
  const teamKoWinsNeeded = Number(ev.knockoutWinsNeeded) || 3;
  const teamKoDisciplines = Array.isArray(ev.knockoutDisciplines) && ev.knockoutDisciplines.length
    ? ev.knockoutDisciplines : ['MS', 'WS', 'MD', 'WD', 'XD'];
  function stageTotalCount(st) {
    if (!st) return 0;
    if (isTeamFormat && Number(st.round) === 0) return teamQualifiersTotal;
    return (st.questions || []).length;
  }

  // 实体索引（把用户推导出的选手 ID 还原成 name/seed 用于渲染）
  const entityMap = new Map();
  const putEntity = (e) => {
    if (e && typeof e === 'object' && e.id && !entityMap.has(e.id)) entityMap.set(e.id, e);
  };
  for (const st of stages) {
    for (const q of st.questions || []) {
      for (const c of q.candidates || []) putEntity(c);
      putEntity(q.team); putEntity(q.sideA); putEntity(q.sideB);
    }
  }
  for (const m of (drawObj && Array.isArray(drawObj.matches) ? drawObj.matches : [])) { putEntity(m.sideA); putEntity(m.sideB); }
  for (const g of (drawObj && Array.isArray(drawObj.groups) ? drawObj.groups : [])) {
    for (const r of g.standings || []) putEntity({ id: r.entityId, name: r.name, seed: r.seed, country: r.country || null });
  }
  const entityOf = (id) => {
    if (!id) return null;
    const e = entityMap.get(id);
    return e ? { id: e.id, name: e.name, seed: e.seed != null ? e.seed : null, country: e.country || null } : { id, name: id, seed: null, country: null };
  };
  const groupStageRef = () => stageByRound.get(0) || null;
  const groupQuestionAt = (g) => {
    const st = groupStageRef();
    if (!st) return null;
    return (st.questions || []).find(q => Number(q.groupIndex != null ? q.groupIndex : q.position) === Number(g)) || null;
  };
  const groupPickId = (g) => {
    const st = groupStageRef();
    const q = groupQuestionAt(g);
    if (!st || !q) return null;
    const map = drafts.get(st.id);
    return map ? (map.get(q.matchId) || null) : null;
  };
  const actualGroupQualifier = (gIdx) => {
    const gs = drawObj && Array.isArray(drawObj.groups) ? drawObj.groups : [];
    const g = gs.find((x, i) => x.id === groupLetter(gIdx) || i === Number(gIdx));
    if (!g) return null;
    if (Array.isArray(g.qualifiers) && g.qualifiers.length) return g.qualifiers[0];
    const row = (g.standings || []).find(r => r.qualified);
    return row ? row.entityId : null;
  };
  function baseMatch(round, position) {
    return treeMatches.find(m => Number(m.round) === Number(round) && Number(m.position) === Number(position)) || null;
  }
  // 按当前填写顺序推导某场淘汰赛对阵双方（未填写则返回 null）
  function derivedSides(round, position) {
    const r = Number(round), p = Number(position);
    if (r === 1) {
      if (isGroupFormat) {
        return { sideA: entityOf(groupPickId(2 * p)), sideB: entityOf(groupPickId(2 * p + 1)) };
      }
      const bm = baseMatch(1, p);
      return { sideA: bm ? (bm.sideA || null) : null, sideB: bm ? (bm.sideB || null) : null };
    }
    const feederWin = (fp) => {
      const fm = baseMatch(r - 1, fp);
      if (!fm) return null;
      if (fm.status === 'BYE' || fm.resolution === 'bye') {
        const side = fm.sideA || fm.sideB || null;
        if (!side) return null;
        return side.id ? side : entityOf(side);
      }
      const st = stageByRound.get(r - 1);
      const mid = fm.question && fm.question.matchId ? fm.question.matchId : fm.matchId;
      if (!st || !mid) return null;
      const map = drafts.get(st.id);
      return entityOf(map ? map.get(mid) : null);
    };
    return { sideA: feederWin(p * 2), sideB: feederWin(p * 2 + 1) };
  }
  function buildProgressiveKoMatches(koStages) {
    const out = [];
    for (const st of koStages) {
      const round = Number(st.round);
      const count = Math.max(1, stageQuestionCountClient(round, ev));
      const qByPos = new Map((st.questions || []).map(q => [Number(q.position), q]));
      for (let pos = 0; pos < count; pos++) {
        const bm = baseMatch(round, pos) || {};
        const q = qByPos.get(pos) || bm.question || null;
        const isBye = bm.status === 'BYE' || bm.resolution === 'bye';
        const sides = derivedSides(round, pos);
        const rawWin = bm.winnerId && typeof bm.winnerId === 'object' ? bm.winnerId.id : bm.winnerId;
        out.push({
          matchId: q && q.matchId ? q.matchId : (bm.matchId || null),
          round, position: pos,
          sideA: sides.sideA, sideB: sides.sideB,
          status: isBye ? 'BYE' : 'SCHEDULED',
          resolution: isBye ? 'bye' : null,
          winnerId: isBye ? (rawWin || (sides.sideA && !sides.sideB ? sides.sideA.id : (sides.sideB && !sides.sideA ? sides.sideB.id : null))) : null,
          score: null,
          question: q
        });
      }
    }
    return out;
  }
  // 上游选择变化后，清掉与当前推导对阵不一致的下游选择（逐轮校验，保证整张签表自洽）
  function sanitizeDownstream() {
    if (!isProgressive || eventSettled) return;
    if (isTeamFormat) {
      const stage0 = teamStage0Ref();
      if (stage0 && stage0.canEdit && loggedIn) {
        const map0 = drafts.get(stage0.id);
        if (map0) {
          const qByMatch = new Map((stage0.questions || []).map(q => [q.matchId, q]));
          let before = null;
          for (const [mid, entity] of [...map0.entries()]) {
            const q = qByMatch.get(mid);
            if (!q || !q.team || q.team.id !== entity) {
              if (!before) before = cloneMap(map0);
              map0.delete(mid);
            }
          }
          if (map0.size > teamQualifiersTotal) {
            if (!before) before = cloneMap(map0);
            const allowed = new Set(teamStageOrder().filter(q => q.team && map0.get(q.matchId) === q.team.id).slice(0, teamQualifiersTotal).map(q => q.matchId));
            for (const mid of [...map0.keys()]) if (!allowed.has(mid)) map0.delete(mid);
          }
          if (before) {
            const h = histOf(stage0.id);
            h.past.push(before);
            if (h.past.length > 60) h.past.shift();
            h.future.length = 0;
          }
        }
      }
      const koStages = stages.filter(st => Number(st.round) >= 1).sort((a, b) => Number(a.round) - Number(b.round));
      for (const st of koStages) {
        if (!st.canEdit || !loggedIn) continue;
        const draft = drafts.get(st.id);
        if (!draft || !draft.size) continue;
        const bracket = computeTeamBracket();
        const roundInfo = bracket.rounds.find(r => Number(r.round) === Number(st.round));
        if (!roundInfo) continue;
        let before = null;
        for (const tie of roundInfo.ties) {
          for (const m of tie.matches) {
            if (!m.matchId) continue;
            if (draft.has(m.matchId) && m.mode !== 'done') {
              if (!before) before = cloneMap(draft);
              draft.delete(m.matchId);
            }
          }
        }
        if (before) {
          const h = histOf(st.id);
          h.past.push(before);
          if (h.past.length > 60) h.past.shift();
          h.future.length = 0;
        }
      }
      return;
    }
    const maxRound = Math.max(0, ...stages.map(st => Number(st.round)));
    for (let r = 1; r <= maxRound; r++) {
      const st = stageByRound.get(r);
      if (!st || !st.canEdit || !loggedIn) continue;
      const map = drafts.get(st.id);
      if (!map || !map.size) continue;
      const qByMatch = new Map((st.questions || []).map(q => [q.matchId, q]));
      let before = null;
      for (const [mid, entity] of [...map.entries()]) {
        const q = qByMatch.get(mid);
        if (!q) {
          if (!before) before = cloneMap(map);
          map.delete(mid);
          continue;
        }
        const { sideA, sideB } = derivedSides(r, Number(q.position));
        const ok = (sideA && sideA.id === entity) || (sideB && sideB.id === entity);
        if (!ok) {
          if (!before) before = cloneMap(map);
          map.delete(mid);
        }
      }
      if (before) {
        const h = histOf(st.id);
        h.past.push(before);
        if (h.past.length > 60) h.past.shift();
        h.future.length = 0;
      }
    }
  }
  // 一次性按顺序填满所有可编辑阶段（优先高种子或随机）
  function fillProgressive({ random = false, onlyMissing = false } = {}) {
    let filled = 0;
    const ordered = stages.filter(st => st.canEdit && loggedIn).sort((a, b) => Number(a.round) - Number(b.round));
    for (const st of ordered) {
      const round = Number(st.round);
      const draft = drafts.get(st.id);
      if (!draft) continue;
      const before = cloneMap(draft);
      let changed = false;
      if (isTeamFormat) {
        if (round === 0) {
          const qs = teamStageOrder();
          const selectedSet = new Set();
          if (onlyMissing) {
            for (const q of qs) if (q.team && draft.get(q.matchId) === q.team.id) selectedSet.add(q.team.id);
          }
          const pool = qs.filter(q => q.team && !selectedSet.has(q.team.id));
          if (random) {
            for (let i = pool.length - 1; i > 0; i--) {
              const j = Math.floor(Math.random() * (i + 1));
              const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
            }
          } else {
            pool.sort((a, b) => ((a.team.seed != null ? a.team.seed : 999) - (b.team.seed != null ? b.team.seed : 999)));
          }
          const need = Math.max(0, teamQualifiersTotal - selectedSet.size);
          for (const q of pool.slice(0, need)) selectedSet.add(q.team.id);
          const next = new Map();
          for (const q of qs) if (q.team && selectedSet.has(q.team.id)) next.set(q.matchId, q.team.id);
          for (const [k, v] of next.entries()) if (draft.get(k) !== v) { draft.set(k, v); changed = true; }
          for (const k of [...draft.keys()]) if (!next.has(k)) { draft.delete(k); changed = true; }
          filled += next.size;
        } else {
          const bracket = computeTeamBracket();
          const roundInfo = bracket.rounds.find(r => Number(r.round) === round);
          if (roundInfo) {
            for (const tie of roundInfo.ties) {
              if (!tie.teamA || !tie.teamB) continue;
              let wa = 0, wb = 0;
              for (let k = 0; k < teamKoTieSize; k++) {
                if (wa >= teamKoWinsNeeded || wb >= teamKoWinsNeeded) break;
                const m = tie.matches[k];
                if (!m || !m.matchId) break;
                const sides = [m.sideA, m.sideB];
                if (!sides[0] || !sides[1]) break;
                const curPick = draft.get(m.matchId) || null;
                let chosen = null;
                if (onlyMissing && curPick && (curPick === sides[0].id || curPick === sides[1].id)) chosen = curPick;
                else if (random) chosen = (Math.random() < 0.5 ? sides[0] : sides[1]).id;
                else {
                  const sa = sides[0], sb = sides[1];
                  chosen = (sa.seed != null && sb.seed != null) ? (sa.seed <= sb.seed ? sa.id : sb.id)
                    : (sa.seed != null ? sa.id : (sb.seed != null ? sb.id : sa.id));
                }
                if (!chosen) break;
                if (draft.get(m.matchId) !== chosen) { draft.set(m.matchId, chosen); changed = true; }
                filled++;
                if (chosen === sides[0].id) wa++; else wb++;
              }
              // 清掉 3 胜已定后多出来的旧选择
              let wa2 = 0, wb2 = 0;
              for (let k = 0; k < teamKoTieSize; k++) {
                const m = tie.matches[k];
                if (!m || !m.matchId) continue;
                if (wa2 >= teamKoWinsNeeded || wb2 >= teamKoWinsNeeded) {
                  if (draft.has(m.matchId)) { draft.delete(m.matchId); changed = true; }
                  continue;
                }
                const pk = draft.get(m.matchId);
                if (pk === tie.teamA.id) wa2++;
                else if (pk === tie.teamB.id) wb2++;
              }
            }
          }
        }
      } else if (isGroupFormat && round === 0) {
        for (const q of st.questions || []) {
          if (onlyMissing && draft.has(q.matchId)) continue;
          const cands = q.candidates || [];
          if (!cands.length) continue;
          const chosen = random ? cands[Math.floor(Math.random() * cands.length)]
            : cands.slice().sort((a, b) => (a.seed != null ? a.seed : 999) - (b.seed != null ? b.seed : 999))[0];
          if (draft.get(q.matchId) !== chosen.id) { draft.set(q.matchId, chosen.id); changed = true; }
          filled++;
        }
      } else if (isProgressive) {
        const qs = (st.questions || []).slice().sort((a, b) => Number(a.position) - Number(b.position));
        for (const q of qs) {
          if (!q.matchId) continue;
          if (onlyMissing && draft.has(q.matchId)) continue;
          const { sideA, sideB } = derivedSides(round, Number(q.position));
          if (!sideA || !sideB) continue;
          let chosen;
          if (random) chosen = Math.random() < 0.5 ? sideA : sideB;
          else if (sideA.seed != null && sideB.seed != null) chosen = sideA.seed <= sideB.seed ? sideA : sideB;
          else if (sideA.seed != null) chosen = sideA;
          else if (sideB.seed != null) chosen = sideB;
          else chosen = sideA;
          if (draft.get(q.matchId) !== chosen.id) { draft.set(q.matchId, chosen.id); changed = true; }
          filled++;
        }
      } else {
        for (const q of st.questions || []) {
          if (!q.sideA || !q.sideB) continue;
          if (onlyMissing && draft.has(q.matchId)) continue;
          const a = q.sideA, b = q.sideB;
          let chosen = a;
          if (random) chosen = Math.random() < 0.5 ? a : b;
          else if (a.seed != null && b.seed != null) chosen = a.seed <= b.seed ? a : b;
          else if (a.seed != null) chosen = a;
          else if (b.seed != null) chosen = b;
          if (draft.get(q.matchId) !== chosen.id) { draft.set(q.matchId, chosen.id); changed = true; }
          filled++;
        }
      }
      if (changed) {
        const h = histOf(st.id);
        h.past.push(before);
        if (h.past.length > 60) h.past.shift();
        h.future.length = 0;
      }
    }
    return filled;
  }

  function shortTime(iso) { return iso ? fmtDateTime(iso, { year: false }) : '—'; }
  function shortCountdown(iso) {
    const full = countdown(iso);
    if (!full) return '';
    const d = /^还有 (\d+) 天/.exec(full);
    if (d) return `还有 ${d[1]} 天`;
    const h = /^还有 (\d+) 小时/.exec(full);
    if (h) return `还有 ${h[1]} 小时`;
    return full;
  }

  function renderPickemHead(st) {
    const state = st.state;
    const tone = state === 'OPEN' ? 'tone-ok' : state === 'UPCOMING' ? 'tone-info' : 'tone-muted';
    const label = state === 'OPEN' ? '开放中' : state === 'UPCOMING' ? '未开放' : '已截止';
    let sub = '';
    if (state === 'OPEN') sub = shortCountdown(st.locksAt);
    else if (state === 'UPCOMING') sub = st.opensAt ? `${shortTime(st.opensAt)} 开放` : '即将开放';
    else sub = ev.status === 'SETTLED' ? '已结算' : '等待结算';
    const questions = st.questions || [];
    const totalCount = stageTotalCount(st);
    const timeLine = (isGroupFormat && Number(st.round) === 0)
      ? `${esc(ev.groupCount || 16)} 组 × ${groupSize} 人 · 每组选 1 名出线者（共 ${totalCount} 题）· 截止 ${shortTime(st.locksAt)}`
      : (isTeamFormat && Number(st.round) === 0)
        ? `${esc(ev.groupCount || 3)} 组 × ${groupSize} 队 · 选出 ${teamQualifiersTotal} 支出线队伍 · 截止 ${shortTime(st.locksAt)}`
        : (isTeamFormat && Number(st.round) >= 1)
          ? `五场三胜，先到 ${teamKoWinsNeeded} 胜即结束 · 按你的填写顺序逐轮推导 · 截止 ${shortTime(st.locksAt)}`
          : (isProgressive ? `按你的填写顺序逐轮推导 · 截止 ${shortTime(st.locksAt)}` : `截止 ${shortTime(st.locksAt)}`);
    const editable = !!st.canEdit && loggedIn;
    let action = '';
    if (editable) {
      const picked = isTeamFormat && Number(st.round) === 0
        ? (drafts.get(st.id)?.size || 0)
        : questions.filter(q => q.myPick).length;
      action = `<button type="button" class="tc-btn tc-btn-primary tc-btn-sm" id="save-btn-${st.round}" data-save-stage="${st.round}" disabled>${icon('check')}保存本阶段</button>
        <div class="tc-head-status ${picked ? 'is-saved' : ''}" id="save-status-${st.round}">已选 ${picked}/${totalCount} 题${picked ? ' · 已保存' : ''}</div>`;
    } else if (st.canEdit && !loggedIn) {
      action = `<button type="button" class="tc-btn tc-btn-primary tc-btn-sm" data-open-auth="1">${icon('user')}登录后提交</button>
        <div class="tc-head-status">共 ${totalCount} 题</div>`;
    } else if (state === 'OPEN' && loggedIn && rules && rules.allowEdit === false) {
      action = `<div class="tc-head-status is-saved">已提交 · 本活动不可修改</div>`;
    } else if (state === 'LOCKED') {
      const settled = ev.status === 'SETTLED';
      const hasMyResult = loggedIn && my && my.score;
      if (settled && questions.length) {
        action = hasMyResult
          ? `<div class="tc-thead-points">本阶段 <b>${esc(st.pointsEarned)}</b> / ${esc(st.pointsMax)} 分</div><div class="tc-head-status">已计入总成绩</div>`
          : `<div class="tc-thead-points">本阶段满分 <b>${esc(st.pointsMax)}</b> 分</div><div class="tc-head-status">${loggedIn ? '已结算 · 你未提交预测' : '已结算 · 登录后查看我的成绩'}</div>`;
      } else {
        action = `<div class="tc-head-status">等待赛果确认与结算</div>`;
      }
    } else if (state === 'UPCOMING') {
      action = `<div class="tc-head-status">开放后显示可作答题目</div>`;
    }
    return `<div class="tc-thead-top"><span class="tc-round-name">${esc(st.name)}</span><span class="tc-thead-weight">单题 ${st.weight} 分</span></div>
      <div class="tc-thead-state"><span class="tc-badge ${tone}">${label}</span><span class="tc-thead-sub">${esc(sub)}</span></div>
      <div class="tc-thead-time">${esc(timeLine)}</div>
      <div class="tc-thead-action">${action}</div>`;
  }

  function renderPickemNode(m, st) {
    const q = m.question;
    const bye = m.status === 'BYE' || m.resolution === 'bye';
    const tbd = !bye && (!m.sideA || !m.sideB);
    const editable = !!st.canEdit && loggedIn;
    // 可填写阶段绝不显示真实赛果（避免模拟练习场/未锁定阶段提前泄露答案与赢家高亮）
    const hideResult = ev.status !== 'SETTLED' && (!!st.canEdit || rules.allowEdit === false);
    const res = (!hideResult && q && q.result) ? q.result : null;
    const decided = !hideResult && (m.status === 'FINAL' || m.status === 'REVISED');
    const publicWinner = decided && m.winnerId ? m.winnerId : null;
    const cls = ['tc-tnode', 'is-pickem'];
    if (editable) cls.push('is-editable');
    if (bye) cls.push('is-bye');
    else if (tbd) cls.push('is-tbd');
    if (!hideResult && (m.status === 'RESULT_PENDING' || m.status === 'LIVE')) cls.push('is-pending');
    if (!hideResult && m.status === 'LIVE') cls.push('is-live');
    if (decided) cls.push('is-final');
    let chip = '';
    if (res) {
      if (res.compensated) chip = `<span class="tc-tchip is-correct">退赛补偿 +${esc(res.points)} 分</span>`;
      else if (res.outcome === 'correct') chip = `<span class="tc-tchip is-correct">+${esc(res.points)} 分</span>`;
      else if (res.outcome === 'wrong') chip = '<span class="tc-tchip is-wrong">✗ 0 分</span>';
      else if (res.outcome === 'missing') chip = '<span class="tc-tchip is-missing">未答</span>';
      else if (res.outcome === 'void') chip = '<span class="tc-tchip is-void">取消</span>';
    } else if (bye) chip = '<span class="tc-tchip is-bye">轮空</span>';
    else if (!hideResult && m.status === 'RESULT_PENDING') chip = '<span class="tc-tchip is-pending">待确认</span>';
    else if (!hideResult && m.status === 'LIVE') chip = '<span class="tc-tchip is-pending">进行中</span>';
    else if (!hideResult && m.status === 'VOID') chip = '<span class="tc-tchip is-void">取消</span>';
    else if (decided && m.score) chip = `<span class="tc-tchip is-score">${esc(m.score)}</span>`;
    else if (!tbd && st.state === 'LOCKED' && ev.status !== 'SETTLED') chip = '<span class="tc-tchip is-missing">待结算</span>';
    const draftMap = drafts.get(st.id);
    const draftPick = (q && q.matchId) ? (draftMap ? (draftMap.get(q.matchId) || null) : (q.myPick || null)) : null;
    // 推导式签表：只有双方都已确定（且不是轮空）才允许点选胜者
    const pickable = editable && !!q && !!q.matchId && !!(m.sideA && m.sideB) && !bye;

    const sideHtml = (side) => {
      if (!side) {
        return `<div class="tc-tside is-empty"><span class="tc-tseed">·</span><span class="tc-tname">${bye ? '轮空' : '待定'}</span></div>`;
      }
      const seed = `<span class="tc-tseed">${side.seed != null ? esc(side.seed) : '·'}</span>`;
      const name = `<span class="tc-tname" title="${esc(side.name)}">${esc(side.name)}</span>`;
      const picked = draftPick === side.id;
      let classes = '';
      let mark = '';
      if (bye && m.winnerId === side.id) {
        classes = 'is-adv';
      } else if (res && res.outcome !== 'void') {
        if (res.actualWinnerId === side.id) { classes = 'is-winner'; mark = '<span class="tc-tmark">✓</span>'; }
        else if (picked) { classes = 'is-wrong-pick'; mark = '<span class="tc-tmark">✗</span>'; }
      } else if (publicWinner) {
        if (publicWinner === side.id) { classes = 'is-winner'; mark = '<span class="tc-tmark">✓</span>'; }
        else if (picked) { classes = 'is-selected'; }
      } else if (picked) {
        classes = 'is-selected';
      }
      if (pickable) {
        return `<button type="button" class="tc-tside ${classes}" data-pick="${esc(q.matchId)}" data-entity="${esc(side.id)}" data-round="${st.round}" aria-pressed="${picked ? 'true' : 'false'}">${seed}${name}${mark}</button>`;
      }
      return `<div class="tc-tside ${classes}">${seed}${name}${mark}</div>`;
    };

    const nodeLabel = m.disciplineLabel
      ? m.disciplineLabel
      : (m.groupMatch != null ? `第 ${Number(m.groupMatch) + 1} 场` : `#${Number(m.position) + 1}`);
    return `<div class="${cls.join(' ')}" data-match-id="${q && q.matchId ? esc(q.matchId) : ''}">
      <div class="tc-tnode-top"><span class="tc-tnode-no">${esc(nodeLabel)}</span>${chip}</div>
      ${sideHtml(m.sideA)}
      ${sideHtml(m.sideB)}
    </div>`;
  }

  // 填写工具条：阶段切换 + 撤销/重做/清空/恢复已保存/保存全部
  function renderFillToolbar() {
    const editable = stages.filter(st => st.canEdit && loggedIn);
    if (!editable.length) return '';
    const active = activeEditableStage() || editable[0];
    const tabs = editable.map(st => {
      const picked = drafts.get(st.id) ? drafts.get(st.id).size : 0;
      const total = stageTotalCount(st);
      return `<button type="button" class="tc-fill-tab${st.id === active.id ? ' is-active' : ''}${isDirty(st) ? ' is-dirty' : ''}" data-focus-stage="${st.round}" role="tab" aria-selected="${st.id === active.id ? 'true' : 'false'}"><b>${esc(st.name)}</b><small>${picked}/${total}</small></button>`;
    }).join('');
    return `<section class="tc-fill-toolbar" data-testid="fill-toolbar">
      <div class="tc-fill-toolbar-top">
        <div class="tc-fill-stage-tabs" role="tablist" aria-label="选择要填写的阶段">${tabs}</div>
        <div class="tc-fill-summary" id="fillSummary"></div>
      </div>
      <div class="tc-fill-actions-row">
        <div class="tc-fill-tools" role="group" aria-label="填表工具">
          <button type="button" class="tc-btn tc-btn-ghost tc-btn-sm" id="fillUndo" title="撤销当前阶段上一步">${icon('undo')}撤销</button>
          <button type="button" class="tc-btn tc-btn-ghost tc-btn-sm" id="fillRedo" title="重做当前阶段">${icon('redo')}重做</button>
          <button type="button" class="tc-btn tc-btn-ghost tc-btn-sm" id="fillClearStage" title="清空当前阶段已选">${icon('eraser')}清空本阶段</button>
          <button type="button" class="tc-btn tc-btn-ghost tc-btn-sm" id="fillRestore" title="丢弃本阶段未保存修改，恢复到上次保存">${icon('rotate')}恢复已保存</button>
          <button type="button" class="tc-btn tc-btn-ghost tc-btn-sm" id="fillClearAll" title="清空全部阶段草稿">${icon('x')}全部清空</button>
          <button type="button" class="tc-btn tc-btn-soft tc-btn-sm" id="fillRandom" title="随机补全所有阶段未选题目（保留已选）">${icon('shuffle')}随机填写</button>
        </div>
        <button type="button" class="tc-btn tc-btn-primary tc-btn-sm" id="fillSaveAll" title="保存全部有修改的阶段">${icon('check')}保存全部修改</button>
      </div>
      <div class="tc-fill-hint">红色高亮为你的预测；小组赛只填出线者（小组赛制每组 1 人，团体赛选出 12 支队伍），淘汰赛按你点选的胜者逐轮推导（改上一轮会清掉受影响的下游选择；团体赛五场三胜，3-0 后剩余单项自动无需填写）；绿色 ✓ 与真实比分只在结算后显示。</div>
    </section>`;
  }

  function renderSimulationBanner() {
    const settled = ev.status === 'SETTLED';
    const noCoin = rules.coinAwards === false;
    const anyEditable = stages.some(st => st.canEdit && loggedIn);
    const flowText = noCoin
      ? '预测 → 保存 → 管理员统一模拟开奖并结算（本活动不发纪念币）'
      : '预测 → 保存 → 管理员统一模拟开奖并结算 → 领纪念币';
    return `<section class="tc-card tc-sim-banner" data-testid="sim-banner">
      <div class="tc-sim-banner-main">
        <div class="tc-sim-eyebrow">${icon('spark')}新手练习场 · 先走一遍完整流程</div>
        <div class="tc-sim-text">用真实赛事「${esc(ev.tournamentName)}」的签表与赛果，体验 ${flowText}。正式活动的操作完全一样。</div>
      </div>
      <div class="tc-sim-actions">
        ${!loggedIn ? `<button type="button" class="tc-btn tc-btn-primary tc-btn-sm" id="simLoginBtn">${icon('user')}登录后参与</button>` : ''}
        ${loggedIn && !settled && anyEditable ? `<button type="button" class="tc-btn tc-btn-soft tc-btn-sm" id="simFillBtn" data-testid="sim-fill">${icon('spark')}快捷填充示例（优先高种子）</button>` : ''}
        ${settled && !noCoin ? `<a class="tc-btn tc-btn-primary tc-btn-sm" href="#/collection">${icon('coins')}去收藏室看纪念币</a>` : ''}
      </div>
      <div class="tc-sim-hint">${settled ? (noCoin ? '练习流程已完成：预测只读，成绩与排名已生成，可在下方查看榜单。' : '练习流程已完成：预测只读，成绩、等级与纪念币已生成，可在下方查看榜单。') : (loggedIn ? '修改预测后，请先点对应阶段的「保存本阶段」；全部提交后由管理员在后台统一模拟开奖并结算。' : '登录后即可预测：当前全部阶段均开放，可一次走完完整流程。')}</div>
    </section>`;
  }

  // ===== 团体赛（苏迪曼杯）：联赛只选出线国家，淘汰赛按用户选择逐轮推导，五场三胜 3-0 提前结束 =====
  const TEAM_KO_TEMPLATE = [[7, 8], [4, 11], [10, 5], [6, 9]];
  const teamStage0Ref = () => stageByRound.get(0) || null;
  function teamStageOrder() {
    const st = teamStage0Ref();
    return st ? (st.questions || []).slice().sort((a, b) => Number(a.position) - Number(b.position)) : [];
  }
  function teamUserQualifiers() {
    const st = teamStage0Ref();
    if (!st) return [];
    const map = drafts.get(st.id) || new Map();
    return teamStageOrder()
      .filter(q => q.team && map.get(q.matchId) === q.team.id)
      .map(q => q.team)
      .sort((a, b) => (a.seed != null ? a.seed : 999) - (b.seed != null ? b.seed : 999))
      .slice(0, teamQualifiersTotal);
  }
  function teamKnockoutTieCountClient(round) {
    const r = Number(round);
    if (r <= 0) return 0;
    const slots = (Number(ev.knockoutSize) || 16) / Math.pow(2, r);
    if (r === 1) return Math.max(0, slots - teamKoByes);
    return slots;
  }
  function computeTeamBracket() {
    const Q = teamUserQualifiers();
    const ready = Q.length >= teamQualifiersTotal;
    const koStages = stages.filter(st => Number(st.round) >= 1).sort((a, b) => Number(a.round) - Number(b.round));
    const winnersByRound = new Map();
    const rounds = [];
    for (const st of koStages) {
      const round = Number(st.round);
      const tieCount = teamKnockoutTieCountClient(round);
      const qByPos = new Map((st.questions || []).map(q => [Number(q.position), q]));
      const draft = drafts.get(st.id) || new Map();
      const ties = [];
      const winners = [];
      for (let ti = 0; ti < tieCount; ti++) {
        let teamA = null, teamB = null;
        if (ready) {
          if (round === 1) {
            const pair = TEAM_KO_TEMPLATE[ti] || [0, 1];
            teamA = Q[pair[0]] || null; teamB = Q[pair[1]] || null;
          } else if (round === 2) {
            const w1 = winnersByRound.get(1) || [];
            const pairs = [[Q[0], w1[0]], [w1[1], Q[3]], [Q[2], w1[2]], [w1[3], Q[1]]];
            teamA = pairs[ti] ? (pairs[ti][0] || null) : null;
            teamB = pairs[ti] ? (pairs[ti][1] || null) : null;
          } else if (round === 3) {
            const w2 = winnersByRound.get(2) || [];
            teamA = w2[ti * 2] || null; teamB = w2[ti * 2 + 1] || null;
          } else if (round === 4) {
            const w3 = winnersByRound.get(3) || [];
            teamA = w3[0] || null; teamB = w3[1] || null;
          }
        }
        let wa = 0, wb = 0, prevAllPicked = true;
        const matches = [];
        for (let k = 0; k < teamKoTieSize; k++) {
          const pos = ti * teamKoTieSize + k;
          const q = qByPos.get(pos) || null;
          const matchId = q && q.matchId ? q.matchId : null;
          const discipline = (q && q.discipline) || teamKoDisciplines[k] || '';
          const label = teamDisciplineLabel(discipline);
          const pick = matchId ? (draft.get(matchId) || null) : null;
          const sidesReady = !!(teamA && teamB);
          let mode;
          if (wa >= teamKoWinsNeeded || wb >= teamKoWinsNeeded) mode = 'skipped';
          else if (!sidesReady) { mode = 'tbd'; prevAllPicked = false; }
          else if (!prevAllPicked) mode = 'locked';
          else if (pick && (pick === teamA.id || pick === teamB.id)) {
            mode = 'done';
            if (pick === teamA.id) wa++; else wb++;
          } else { mode = 'pickable'; prevAllPicked = false; }
          matches.push({ matchId, round, position: pos, k, discipline, label, sideA: teamA, sideB: teamB, pick, mode, question: q });
        }
        if (wa >= teamKoWinsNeeded || wb >= teamKoWinsNeeded) {
          for (let k = 0; k < matches.length; k++) {
            const m = matches[k];
            if (m.mode !== 'done') { m.pick = null; m.mode = 'skipped'; }
          }
        }
        const winnerTeam = teamA && wa >= teamKoWinsNeeded ? teamA : (teamB && wb >= teamKoWinsNeeded ? teamB : null);
        const winnerTeamId = winnerTeam ? winnerTeam.id : null;
        winners.push(winnerTeam);
        const anyPick = matches.some(m => m.mode === 'done');
        const scoreText = winnerTeamId ? `${wa} : ${wb}` : (anyPick ? `预测 ${wa} : ${wb}` : '未预测');
        ties.push({
          key: `K${round}-${ti}`, tieIndex: ti, stageRound: round,
          teamA, teamB, matches, scoreText, hasPrediction: anyPick,
          winnerTeamId, showResult: !!winnerTeamId, meta: `第 ${ti + 1} 场`
        });
      }
      winnersByRound.set(round, winners);
      const byes = round === 1 && ready ? [
        { slot: 0, seed: 1, team: Q[0] || null },
        { slot: 3, seed: 4, team: Q[3] || null },
        { slot: 4, seed: 3, team: Q[2] || null },
        { slot: 7, seed: 2, team: Q[1] || null }
      ].filter(b => b.team) : [];
      rounds.push({ round, name: st.name, stage: st, weight: st.weight, tieCount, ties, byes });
    }
    return { ready, qualifiers: Q, rounds };
  }

  function renderTeamQualifierBoard(teamStage) {
    const editable = !!teamStage.canEdit && loggedIn;
    const qs = teamStageOrder();
    const draft = drafts.get(teamStage.id) || new Map();
    const chosenCount = qs.filter(q => q.team && draft.get(q.matchId) === q.team.id).length;
    const actualQualified = new Set();
    if (eventSettled) {
      for (const g of (drawObj && Array.isArray(drawObj.groups) ? drawObj.groups : [])) {
        for (const r of g.standings || []) if (r.qualified) actualQualified.add(r.entityId);
      }
    }
    const byGroup = new Map();
    for (const q of qs) {
      const gi = Number(q.groupIndex != null ? q.groupIndex : 0);
      if (!byGroup.has(gi)) byGroup.set(gi, { id: q.group || groupLetter(gi), label: `${q.group || groupLetter(gi)}组`, questions: [] });
      byGroup.get(gi).questions.push(q);
    }
    const cards = [...byGroup.entries()].sort((a, b) => a[0] - b[0]).map(([gi, grp]) => {
      const options = grp.questions.map(q => {
        const team = q.team || {};
        const isPick = draft.get(q.matchId) === team.id;
        const res = (!editable && q.result) ? q.result : null;
        const isActual = res ? res.actualWinnerId === team.id : (eventSettled && actualQualified.has(team.id));
        const cls = ['tc-tside', 'tc-qual-opt'];
        let mark = '';
        if (isActual) { cls.push('is-winner'); mark = '<span class="tc-tmark">✓</span>'; }
        else if (isPick) { cls.push(eventSettled ? 'is-wrong-pick' : 'is-selected'); if (eventSettled) mark = '<span class="tc-tmark">✗</span>'; }
        const inner = `<span class="tc-tseed">${team.seed != null ? esc(team.seed) : '·'}</span><span class="tc-tname" title="${esc(team.name || team.id)}">${esc(team.name || team.id)}</span>${mark}`;
        return editable
          ? `<button type="button" class="${cls.join(' ')}" data-pick="${esc(q.matchId)}" data-entity="${esc(team.id)}" data-round="${teamStage.round}" data-team-qual="1" aria-pressed="${isPick ? 'true' : 'false'}">${inner}</button>`
          : `<div class="${cls.join(' ')}">${inner}</div>`;
      }).join('');
      const pickedInGroup = grp.questions.filter(q => q.team && draft.get(q.matchId) === q.team.id).length;
      return `<section class="tc-group-card tc-qual-card" data-group="${esc(grp.id)}" data-testid="group-card">
        <div class="tc-group-card-head">
          <span class="tc-group-name">${esc(grp.label)}</span>
          <span class="tc-group-tag">已选 ${pickedInGroup}/${grp.questions.length} · 选出线国家</span>
        </div>
        <div class="tc-qual-list" role="${editable ? 'group' : 'list'}" aria-label="${esc(grp.label)}出线国家">${options}</div>
      </section>`;
    }).join('');
    const needHalf = Math.ceil(teamQualifiersTotal * 0.5);
    return `<div class="tc-team-league" data-testid="team-league-pickem">
      <div class="tc-team-group">
        <div class="tc-group-stage-head">${renderPickemHead(teamStage)}</div>
        <div class="tc-team-group-head">
          <h3>小组赛 · 选出 ${teamQualifiersTotal} 支出线队伍</h3>
          <span class="tc-small tc-muted">24 队分 ${Number(ev.groupCount) || 3} 组 · 已选 ${chosenCount}/${teamQualifiersTotal} · 每支出线队 1 题，猜对一半（${needHalf} 支）即过关</span>
        </div>
        <div class="tc-group-grid" data-testid="team-group-grid" role="list" aria-label="羽坛预言 · 团体赛出线国家预测">${cards}</div>
      </div>
    </div>`;
  }

  function renderTeamMatchNode(item, tie, st) {
    const editable = !!st && !!st.canEdit && loggedIn;
    const sidesReady = !!(item.sideA && item.sideB);
    const pickable = editable && sidesReady && item.mode === 'pickable' && !!item.matchId && !!item.question;
    const picked = item.pick || null;
    const cls = ['tc-tnode', 'is-pickem', 'is-team'];
    if (pickable) cls.push('is-editable');
    if (!sidesReady) cls.push('is-tbd');
    if (item.mode === 'done') cls.push('is-final');
    if (item.mode === 'skipped') cls.push('is-bye');
    let chip = '';
    const qres = item.question && item.question.result ? item.question.result : null;
    if (qres) {
      if (qres.compensated) chip = `<span class="tc-tchip is-correct">退赛补偿 +${esc(qres.points)} 分</span>`;
      else if (qres.outcome === 'correct') chip = `<span class="tc-tchip is-correct">+${esc(qres.points)} 分</span>`;
      else if (qres.outcome === 'wrong') chip = '<span class="tc-tchip is-wrong">✗ 0 分</span>';
      else if (qres.outcome === 'void') chip = '<span class="tc-tchip is-void">不进行</span>';
      else if (qres.outcome === 'missing') chip = '<span class="tc-tchip is-missing">未答</span>';
    } else if (item.mode === 'skipped') chip = '<span class="tc-tchip is-void">3 胜已定 · 不用填</span>';
    else if (item.mode === 'done') chip = '<span class="tc-tchip is-correct">已选</span>';
    else if (item.mode === 'locked') chip = '<span class="tc-tchip is-missing">先填上一项</span>';
    const sideHtml = (team) => {
      if (!team) return '<div class="tc-tside is-empty"><span class="tc-tseed">·</span><span class="tc-tname">待定</span></div>';
      const isPick = picked === team.id;
      const cls2 = ['tc-tside'];
      if (isPick) cls2.push('is-selected');
      if (item.mode === 'skipped' || item.mode === 'locked') cls2.push('is-loser');
      const inner = `<span class="tc-tseed">${team.seed != null ? esc(team.seed) : '·'}</span><span class="tc-tname" title="${esc(team.name || team.id)}">${esc(team.name || team.id)}</span>`;
      if (pickable) {
        return `<button type="button" class="${cls2.join(' ')}" data-pick="${esc(item.matchId)}" data-entity="${esc(team.id)}" data-round="${st.round}" aria-pressed="${isPick ? 'true' : 'false'}">${inner}</button>`;
      }
      return `<div class="${cls2.join(' ')}">${inner}</div>`;
    };
    return `<div class="${cls.join(' ')}" data-match-id="${esc(item.matchId || '')}">
      <div class="tc-tnode-top"><span class="tc-tnode-no">${esc(item.label || '')}</span>${chip}</div>
      ${sideHtml(item.sideA)}
      ${sideHtml(item.sideB)}
    </div>`;
  }

  function renderTeamProgressiveHtml() {
    const teamStage = teamStage0Ref();
    const bracket = computeTeamBracket();
    const parts = [];
    if (teamStage) parts.push(renderTeamQualifierBoard(teamStage));
    const koHtml = bracket.rounds.length ? renderTeamKnockoutBoard({
      rounds: bracket.rounds, mode: 'pickem',
      renderHead: (r) => renderPickemHead(r.stage),
      renderNode: (m, tie) => renderTeamMatchNode(m, tie, stageByRound.get(Number(tie.stageRound || m.round))),
      ariaLabel: '羽坛预言 · 团体赛淘汰赛预测'
    }) : '';
    const note = bracket.ready
      ? `五场三胜（${teamKoDisciplines.map(teamDisciplineLabel).join('/')}），先到 ${teamKoWinsNeeded} 胜即结束；如 3-0 后剩余单项自动不用填写`
      : `先在上方选出 ${teamQualifiersTotal} 支出线队伍，12 强淘汰赛对阵会按队伍种子顺位自动填入`;
    return `<div class="tc-format-stack">
      ${parts.join('')}
      ${bracket.rounds.length ? `<div class="tc-format-title"><span>第二阶段 · 淘汰赛</span><small>${esc(note)}</small></div>${koHtml}` : ''}
    </div>`;
  }

  function renderTeamSettledHtml() {
    const teamStage = teamStage0Ref();
    const parts = [];
    if (teamStage) parts.push(renderTeamQualifierBoard(teamStage));
    const ko = drawObj && drawObj.knockout ? drawObj.knockout : null;
    const allDrawMatches = drawObj && Array.isArray(drawObj.matches) ? drawObj.matches : [];
    const qByMatch = new Map();
    for (const st of stages) for (const q of st.questions || []) qByMatch.set(q.matchId, q);
    let rounds = [];
    if (ko && Array.isArray(ko.rounds) && ko.rounds.length) {
      rounds = ko.rounds.map(r => {
        const stage = stageByRound.get(Number(r.round));
        const ties = (r.ties || []).map(t => {
          const ms = allDrawMatches
            .filter(m => Number(m.round) === Number(r.round) && Math.floor(Number(m.position) / teamKoTieSize) === Number(t.tieIndex))
            .sort((a, b) => Number(a.position) - Number(b.position));
          return {
            key: `K${r.round}-${t.tieIndex}`, tieIndex: t.tieIndex, stageRound: Number(r.round),
            teamA: t.teamA || null, teamB: t.teamB || null,
            scoreText: (t.complete || (Number(t.scoreA) + Number(t.scoreB)) > 0) ? `${Number(t.scoreA) || 0} : ${Number(t.scoreB) || 0}` : '未赛',
            hasPrediction: false, winnerTeamId: t.winnerTeamId || null, showResult: true, meta: '',
            matches: ms.map(m => ({ ...m, id: m.matchId, question: qByMatch.get(m.matchId) || null }))
          };
        });
        return { round: Number(r.round), name: (stage && stage.name) || `第 ${r.round} 轮`, weight: stage ? stage.weight : 1, tieCount: ties.length, byes: ko.byes || [], ties, stage };
      });
    } else if (allDrawMatches.length) {
      const byRound = new Map();
      for (const m of allDrawMatches) {
        if (Number(m.round) < 1) continue;
        if (!byRound.has(Number(m.round))) byRound.set(Number(m.round), []);
        byRound.get(Number(m.round)).push(m);
      }
      rounds = [...byRound.entries()].sort((a, b) => a[0] - b[0]).map(([round, ms]) => {
        const stage = stageByRound.get(round);
        const tieCount = teamKnockoutTieCountClient(round);
        const ties = [];
        for (let ti = 0; ti < tieCount; ti++) {
          const tms = ms.filter(m => Math.floor(Number(m.position) / teamKoTieSize) === ti).sort((a, b) => Number(a.position) - Number(b.position));
          const first = tms[0] || null;
          const teamA = first ? first.sideA : null;
          const teamB = first ? first.sideB : null;
          const wins = { a: 0, b: 0 };
          for (const m of tms) {
            if (m.winnerId && teamA && m.winnerId === teamA.id) wins.a++;
            else if (m.winnerId && teamB && m.winnerId === teamB.id) wins.b++;
          }
          const winnerTeamId = teamA && wins.a >= teamKoWinsNeeded ? teamA.id : (teamB && wins.b >= teamKoWinsNeeded ? teamB.id : null);
          ties.push({
            key: `K${round}-${ti}`, tieIndex: ti, stageRound: round, teamA, teamB,
            scoreText: `${wins.a} : ${wins.b}`, hasPrediction: false, winnerTeamId, showResult: true, meta: '',
            matches: tms.map(m => ({ ...m, id: m.matchId, question: qByMatch.get(m.matchId) || null }))
          });
        }
        return { round, name: (stage && stage.name) || `第 ${round} 轮`, weight: stage ? stage.weight : 1, tieCount, byes: round === 1 && ko ? (ko.byes || []) : [], ties, stage };
      });
    }
    const koHtml = rounds.length ? renderTeamKnockoutBoard({
      rounds, mode: 'pickem',
      renderHead: (r) => renderPickemHead(r.stage),
      renderNode: (m, tie) => renderPickemNode(m, stages.find(s => Number(s.round) === Number(m.round)) || tie.stage),
      ariaLabel: '羽坛预言 · 团体赛淘汰赛结果'
    }) : '';
    return `<div class="tc-format-stack">${parts.join('')}${rounds.length ? `<div class="tc-format-title"><span>第二阶段 · 淘汰赛（实际结果）</span><small>绿色 ✓ 为实际胜者，红色为你猜错的选择</small></div>${koHtml}` : ''}</div>`;
  }

  // 小组赛制：每组只选 1 名出线者（16 组 × 1 题）
  function renderQualifierBoard(groupStage) {
    const editable = !!groupStage.canEdit && loggedIn;
    const qs = (groupStage.questions || []).slice().sort((a, b) =>
      Number(a.groupIndex != null ? a.groupIndex : a.position) - Number(b.groupIndex != null ? b.groupIndex : b.position));
    const draft = drafts.get(groupStage.id) || new Map();
    const cards = qs.map(q => {
      const pick = draft.get(q.matchId) || null;
      const res = (!editable && q.result) ? q.result : null;
      const actualFallback = (!res && eventSettled) ? actualGroupQualifier(q.groupIndex) : null;
      const cands = q.candidates || [];
      const chip = res
        ? (res.compensated ? `<span class="tc-tchip is-correct">退赛补偿 +${esc(res.points)} 分</span>`
          : res.outcome === 'correct' ? `<span class="tc-tchip is-correct">+${esc(res.points)} 分</span>`
          : res.outcome === 'wrong' ? '<span class="tc-tchip is-wrong">✗ 0 分</span>'
            : res.outcome === 'missing' ? '<span class="tc-tchip is-missing">未答</span>'
              : res.outcome === 'void' ? '<span class="tc-tchip is-void">取消</span>' : '')
        : '';
      const options = cands.map(c => {
        const isPick = pick === c.id;
        const isActual = res ? res.actualWinnerId === c.id : (actualFallback === c.id);
        const cls = ['tc-tside', 'tc-qual-opt'];
        let mark = '';
        if (isActual) {
          cls.push('is-winner');
          mark = '<span class="tc-tmark">✓</span>';
        } else if (isPick) {
          cls.push(eventSettled ? 'is-wrong-pick' : 'is-selected');
          if (eventSettled) mark = '<span class="tc-tmark">✗</span>';
        }
        const inner = `<span class="tc-tseed">${c.seed != null ? esc(c.seed) : '·'}</span><span class="tc-tname" title="${esc(c.name)}">${esc(c.name)}</span>${mark}`;
        return editable
          ? `<button type="button" class="${cls.join(' ')}" data-pick="${esc(q.matchId)}" data-entity="${esc(c.id)}" data-round="${groupStage.round}" aria-pressed="${isPick ? 'true' : 'false'}">${inner}</button>`
          : `<div class="${cls.join(' ')}">${inner}</div>`;
      }).join('');
      return `<section class="tc-group-card tc-qual-card" data-group="${esc(q.group || '')}" data-testid="group-card">
        <div class="tc-group-card-head">
          <span class="tc-group-name">${esc(q.group || '')}组</span>
          <span class="tc-group-tag">3 选 1 · 猜出线者</span>
          ${chip}
        </div>
        <div class="tc-qual-list" role="${editable ? 'group' : 'list'}" aria-label="${esc(q.group || '')}组出线者">${options}</div>
      </section>`;
    }).join('');
    return `<div class="tc-group-shell is-pickem">
      <div class="tc-group-stage-head">${renderPickemHead(groupStage)}</div>
      <div class="tc-group-grid" data-testid="group-grid" role="list" aria-label="羽坛预言 · 小组出线者预测">${cards}</div>
    </div>`;
  }

  // 预测页签表区：三套赛制都按「小组选预测出线者 → 淘汰赛按填写顺序逐轮推导」呈现
  function computeStagesHtml() {
    if (isTeamFormat) return eventSettled ? renderTeamSettledHtml() : renderTeamProgressiveHtml();
    if (isGroupFormat) {
      const groupStage = stages.find(st => Number(st.round) === 0);
      const koStages = stages.filter(st => Number(st.round) >= 1);
      const parts = [];
      if (groupStage) parts.push(renderQualifierBoard(groupStage));
      if (koStages.length) {
        const koMatches = eventSettled ? treeMatches.filter(m => Number(m.round) >= 1) : buildProgressiveKoMatches(koStages);
        parts.push(`<div class="tc-format-title"><span>第二阶段 · 淘汰赛</span><small>${eventSettled ? '小组第一晋级 16 强，单场淘汰' : '按你选出的小组出线者逐轮推导：先填小组，再点每场胜者晋级下一轮'}</small></div>
          ${renderTreeBoard({
            drawSize: knockoutSize,
            stages: koStages,
            matches: koMatches,
            mode: 'pickem',
            renderHead: (st) => renderPickemHead(st),
            renderNode: (m, st) => renderPickemNode(m, st),
            ariaLabel: '羽坛预言 · 淘汰赛预测'
          })}`);
      }
      return `<div class="tc-format-stack">${parts.join('')}</div>`;
    }
    const matches = eventSettled ? treeMatches : buildProgressiveKoMatches(stages);
    return renderTreeBoard({
      drawSize: ev.drawSize || 32,
      stages,
      matches,
      mode: 'pickem',
      renderHead: (st) => renderPickemHead(st),
      renderNode: (m, st) => renderPickemNode(m, st),
      ariaLabel: '羽坛预言 · 预测签表'
    });
  }

  // 重新渲染签表区（上游选择变化后，下游对阵需同步推导显示）
  function renderStages() {
    const el = root.querySelector('#pkStages');
    if (!el) return;
    const prevScroll = el.querySelector('.tc-tree-scroll');
    const scrollLeft = prevScroll ? prevScroll.scrollLeft : 0;
    el.innerHTML = computeStagesHtml() || emptyBox('暂无可用阶段', '活动尚未配置阶段或签表尚未发布。');
    if (el.querySelector('.tc-tree-board')) bindTreeConnectors(root);
    const nextScroll = el.querySelector('.tc-tree-scroll');
    if (nextScroll && scrollLeft) nextScroll.scrollLeft = scrollLeft;
  }

  let stagesHtml = stages.length ? computeStagesHtml() : '';

  root.innerHTML = `
    <a class="tc-back" href="#/">${icon('arrowLeft')}羽坛预言</a>
    <section class="tc-card tc-pickem-detail-head">
      <div class="tc-row-between">
        <div>
          <div class="tc-eyebrow">羽坛预言 · ${esc(ev.discipline)}</div>
          <h1 class="tc-ev-title">${esc(displayTitle(ev))}</h1>
          <div class="tc-ev-badges">
            ${pickemBadge(ev.status, ev.statusLabel)}
            ${isGroupFormat ? `<span class="tc-tag">小组赛制 · ${esc(ev.drawSize)} 人 · ${esc(ev.groupCount || 16)} 组 × ${groupSize}</span>` : ''}
            ${isTeamFormat ? `<span class="tc-tag">团体赛制 · ${esc(ev.drawSize)} 队 · ${esc(ev.groupCount || 3)} 组 × ${groupSize} · 联赛 + 淘汰赛</span>` : ''}
            ${simulationMode ? '<span class="tc-badge tone-gold">新手练习场</span>' : ''}
            ${rules.coinAwards === false ? '<span class="tc-badge tone-warn no-dot">本活动不发纪念币</span>' : ''}
            ${rules.allowEdit === false ? '<span class="tc-badge tone-muted no-dot">提交后不可修改</span>' : ''}
            ${ev.dataStatus ? dataBadge(ev.dataStatus, ev.dataStatus === 'demo' ? '演示数据' : null) : ''}
            <span class="tc-tag">规则版本 ${esc(ev.rulesetVersion)}</span>
            ${ev.rules && ev.rules.sampleThresholds ? `<span class="tc-tag">${coinRule ? 'CS 式阶段过关' : '示例门槛 · 待回测'}</span>` : ''}
          </div>
        </div>
        <div class="tc-row">
          <button type="button" class="tc-btn tc-btn-ghost" id="pkDetailGuide">${icon('info')}3 步上手</button>
          <a class="tc-btn tc-btn-ghost" href="#/event/${encodeURIComponent(ev.tournamentId)}">${icon('hall')}查看赛事与签表</a>
        </div>
      </div>
      <div class="tc-meta-grid">
        <div class="tc-meta-item"><span class="tc-meta-label">签表版本</span><span class="tc-meta-value">${ev.drawVersion ? 'v' + esc(ev.drawVersion.version) + ' · 已发布' : '尚未发布'}</span></div>
        <div class="tc-meta-item"><span class="tc-meta-label">参与人数</span><span class="tc-meta-value">${esc(ev.participants || 0)} 人</span></div>
        <div class="tc-meta-item"><span class="tc-meta-label">理论满分</span><span class="tc-meta-value">${esc(maxScore)} 分（${isTeamFormat ? esc(ev.drawSize) + ' 队团体赛制' : (isGroupFormat ? esc(ev.drawSize) + ' 人小组赛制' : esc(ev.drawSize) + ' 签')}）</span></div>
        <div class="tc-meta-item"><span class="tc-meta-label">活动状态</span><span class="tc-meta-value">${esc(ev.statusLabel)}</span></div>
        <div class="tc-meta-item"><span class="tc-meta-label">结算时间</span><span class="tc-meta-value">${ev.settledAt ? esc(fmtDateTime(ev.settledAt)) : '尚未结算'}</span></div>
      </div>
    </section>
    ${rules.notice ? `<div class="tc-banner is-brand" style="margin-bottom:14px" data-testid="pickem-notice">${icon('info')}<div>${esc(rules.notice)}</div></div>` : ''}
    ${renderMySummary({ loggedIn, my, ev, board, stages, rules })}
    ${simulationMode ? renderSimulationBanner() : ''}
    ${coinRule ? renderCoinRuleCallout(ev, rules) : renderRulesCard(ev, stages, rules, thresholds)}
    ${loggedIn && stages.some(st => st.canEdit) ? renderFillToolbar() : ''}
    <div id="pkStages" class="tc-card tc-draw-card">${stagesHtml || emptyBox('暂无可用阶段', '活动尚未配置阶段或签表尚未发布。')}</div>
    ${coinRule ? renderRulesCard(ev, stages, rules, thresholds) : ''}
    ${renderBoard(board, ev)}
  `;
  if (stagesHtml) bindTreeConnectors(root);

  // 事件绑定：只在本次渲染生成的 #pkStages 上绑定，避免跨页累积
  const stagesEl = root.querySelector('#pkStages');
  if (stagesEl) {
    stagesEl.addEventListener('click', (evt) => {
      if (evt.target.closest('[data-open-auth]')) { ctx.openAuth(); return; }
      const saveBtn = evt.target.closest('[data-save-stage]');
      if (saveBtn) {
        if (saveBtn.disabled) return;
        const round = saveBtn.dataset.saveStage;
        const stage = stages.find(s => String(s.round) === String(round));
        if (stage) saveUpTo(stage);
        return;
      }
      const opt = evt.target.closest('.tc-tside[data-pick]');
      if (!opt || opt.disabled) return;
      const bodyEl = opt.closest('.tc-tree-body');
      const round = opt.dataset.round || (bodyEl ? bodyEl.dataset.round : '') || (opt.closest('.tc-group-card') ? '0' : '');
      const stage = stages.find(s => String(s.round) === String(round));
      if (!stage || !stage.canEdit) return;
      const matchId = opt.dataset.pick;
      const entityId = opt.dataset.entity;
      const draft = drafts.get(stage.id);
      if (!draft) return;
      if (isTeamFormat && Number(round) === 0 && draft.get(matchId) !== entityId && draft.size >= teamQualifiersTotal) {
        toast(`最多选择 ${teamQualifiersTotal} 支出线队伍，请先取消一支已选队伍`, 'error');
        return;
      }
      pushHistory(stage);
      if (draft.get(matchId) === entityId) draft.delete(matchId); // 再点一次取消选择
      else draft.set(matchId, entityId);
      activeStageId = stage.id;
      sanitizeDownstream();
      refreshAfterChange(stage);
    });
  }

  const toolbarEl = root.querySelector('[data-testid="fill-toolbar"]');
  if (toolbarEl) {
    toolbarEl.addEventListener('click', (evt) => {
      const tab = evt.target.closest('[data-focus-stage]');
      if (tab) { focusStageByRound(tab.dataset.focusStage); return; }
      if (evt.target.closest('#fillUndo')) { undoStage(activeEditableStage()); return; }
      if (evt.target.closest('#fillRedo')) { redoStage(activeEditableStage()); return; }
      if (evt.target.closest('#fillClearStage')) { clearStageDraft(activeEditableStage()); return; }
      if (evt.target.closest('#fillRestore')) { restoreStageSaved(activeEditableStage()); return; }
      if (evt.target.closest('#fillClearAll')) { clearAllDrafts(); return; }
      if (evt.target.closest('#fillRandom')) { randomFillMissing(); return; }
      if (evt.target.closest('#fillSaveAll')) { saveAllDirty(); return; }
    });
    updateFillToolbar();
  }
  root.querySelector('#pkLogin')?.addEventListener('click', () => ctx.openAuth());
  root.querySelector('#pkDetailGuide')?.addEventListener('click', () => openPickemTutorial());
  root.querySelector('#simLoginBtn')?.addEventListener('click', () => ctx.openAuth());
  root.querySelector('#simFillBtn')?.addEventListener('click', () => {
    const filled = fillProgressive({ random: false, onlyMissing: false });
    if (!filled) { toast('没有可填写的阶段', 'info'); return; }
    refreshAfterChange(null);
    toast(`已填入 ${filled} 题示例预测（优先高种子，按轮次推导填完整张签表），请点击「保存全部修改」`, 'ok');
  });
  function isDirty(stage) {
    const a = drafts.get(stage.id), b = saved.get(stage.id);
    if (!a || !b || a.size !== b.size) return true;
    for (const [k, v] of a.entries()) if (b.get(k) !== v) return true;
    return false;
  }

  function pushHistory(stage) {
    if (!stage) return;
    const h = histOf(stage.id);
    h.past.push(cloneMap(drafts.get(stage.id)));
    if (h.past.length > 60) h.past.shift();
    h.future.length = 0;
  }

  function syncStageDom(stage) {
    const draft = drafts.get(stage.id);
    if (!draft) return;
    root.querySelectorAll('.tc-tside[data-pick]').forEach(btn => {
      if (String(btn.dataset.round) !== String(stage.round)) return;
      const on = draft.get(btn.dataset.pick) === btn.dataset.entity;
      btn.classList.toggle('is-selected', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (isTeamFormat) {
      root.querySelectorAll(`.tc-tie-card[data-stage-round="${stage.round}"]`).forEach(card => refreshTeamTieCard(card));
    }
  }

  function refreshAfterChange(stage) {
    renderStages();
    for (const st of stages) updateFooter(st);
  }

  function applyStageDraft(stage, map) {
    drafts.set(stage.id, cloneMap(map));
    sanitizeDownstream();
    refreshAfterChange(stage);
  }

  function undoStage(stage) {
    if (!stage) return;
    const h = histOf(stage.id);
    if (!h.past.length) return;
    h.future.push(cloneMap(drafts.get(stage.id)));
    if (h.future.length > 60) h.future.shift();
    applyStageDraft(stage, h.past.pop());
    toast(`已撤销「${stage.name}」上一步`, 'ok');
  }

  function redoStage(stage) {
    if (!stage) return;
    const h = histOf(stage.id);
    if (!h.future.length) return;
    h.past.push(cloneMap(drafts.get(stage.id)));
    if (h.past.length > 60) h.past.shift();
    applyStageDraft(stage, h.future.pop());
    toast(`已重做「${stage.name}」`, 'ok');
  }

  function clearStageDraft(stage) {
    if (!stage) return;
    const draft = drafts.get(stage.id);
    if (!draft || !draft.size) return;
    const count = draft.size;
    pushHistory(stage);
    drafts.set(stage.id, new Map());
    sanitizeDownstream();
    refreshAfterChange(stage);
    toast(`已清空「${stage.name}」${count} 题，可点撤销恢复`, 'ok');
  }

  function restoreStageSaved(stage) {
    if (!stage || !isDirty(stage)) return;
    pushHistory(stage);
    applyStageDraft(stage, saved.get(stage.id) || new Map());
    toast(`已把「${stage.name}」恢复到上次保存`, 'ok');
  }

  function randomFillMissing() {
    const editable = stages.filter(st => st.canEdit && loggedIn);
    if (!editable.length) return;
    const filled = fillProgressive({ random: true, onlyMissing: true });
    if (!filled) { toast('所有题目都已填写；如需重填可先「清空本阶段 / 全部清空」', 'info'); return; }
    sanitizeDownstream();
    refreshAfterChange(activeEditableStage());
    toast(`已随机补全 ${filled} 题（保留已选），可逐阶段点撤销`, 'ok');
  }

  function clearAllDrafts() {
    const editable = stages.filter(st => st.canEdit && (drafts.get(st.id)?.size || 0) > 0);
    if (!editable.length) { toast('当前没有已选预测', 'info'); return; }
    const total = editable.reduce((n, st) => n + drafts.get(st.id).size, 0);
    if (!window.confirm(`确定清空全部阶段已选的 ${total} 题吗？（不会自动删除已保存记录，需重新保存才会生效；可逐阶段点撤销恢复）`)) return;
    for (const st of editable) {
      pushHistory(st);
      drafts.set(st.id, new Map());
    }
    refreshAfterChange(activeEditableStage());
    updateFillToolbar();
    toast('已清空全部阶段草稿，可逐阶段点撤销恢复', 'ok');
  }

  async function saveDirtyChain(list) {
    if (!list.length) return;
    // 只改了一个阶段：沿用单阶段接口；多个阶段合并为一次批量请求，避免串行多次往返
    if (list.length === 1) {
      batchSaving = true;
      batchSavedAny = false;
      try { await doSave(list[0]); } finally { batchSaving = false; }
      updateFillToolbar();
      if (batchSavedAny) setTimeout(() => renderPickemDetail(root, ctx), 250);
      return;
    }
    if (saving) return;
    if (!ev.drawVersion || !ev.drawVersion.id) { toast('签表版本信息缺失，无法保存', 'error'); return; }
    saving = true;
    updateFillToolbar();
    try {
      const stagesPayload = list.map(st => ({
        stageId: st.id,
        predictions: [...(drafts.get(st.id) || new Map()).entries()]
          .map(([matchId, predictedWinnerEntityId]) => ({ matchId, predictedWinnerEntityId }))
          .sort((a, b) => (a.matchId < b.matchId ? -1 : a.matchId > b.matchId ? 1 : 0))
      }));
      const res = await api(`/api/pickem/${enc}/predictions`, {
        method: 'PUT',
        body: { drawVersionId: ev.drawVersion.id, stages: stagesPayload, requestId: newRequestId('predall') }
      });
      const items = res.stages || [];
      for (const item of items) {
        const st = stages.find(s => s.id === item.stageId);
        if (!st) continue;
        saved.set(st.id, new Map((item.predictions || []).map(p => [p.matchId, p.predictedWinnerEntityId])));
      }
      saving = false;
      const total = items.reduce((n, it) => n + (it.predictions ? it.predictions.length : 0), 0);
      toast(`已保存 ${items.length} 个阶段 · ${total} 题`, 'ok');
      if (ev.rules && ev.rules.allowEdit === false) {
        setTimeout(() => renderPickemDetail(root, ctx), 300);
      } else {
        refreshAfterChange(activeEditableStage());
      }
    } catch (e) {
      saving = false;
      toast(e.message || '保存失败', 'error');
      const partial = e.data && Array.isArray(e.data.partialSaved) ? e.data.partialSaved : [];
      if (e.status === 409 || partial.length) {
        setTimeout(() => renderPickemDetail(root, ctx), 800);
      } else {
        updateFillToolbar();
      }
    }
  }

  async function saveAllDirty() {
    const dirty = stages.filter(st => st.canEdit && isDirty(st)).sort((a, b) => Number(a.round) - Number(b.round));
    if (!dirty.length) { toast('没有未保存的修改', 'info'); return; }
    await saveDirtyChain(dirty);
  }

  // 保存某阶段前，先按轮次保存它前面所有未保存的阶段（淘汰赛推导依赖前置轮次）
  async function saveUpTo(stage) {
    if (!stage) return;
    const chain = stages.filter(st => st.canEdit && loggedIn && Number(st.round) <= Number(stage.round) && isDirty(st))
      .sort((a, b) => Number(a.round) - Number(b.round));
    if (!chain.length) { toast('没有未保存的修改', 'info'); return; }
    await saveDirtyChain(chain);
  }

  function focusStageByRound(round) {
    const st = stages.find(s => String(s.round) === String(round) && s.canEdit && loggedIn);
    if (!st) return;
    activeStageId = st.id;
    updateFillToolbar();
    const el = root.querySelector(`.tc-tree-head[data-round="${st.round}"]`)
      || (String(st.round) === '0' ? root.querySelector('.tc-group-stage-head') : null)
      || root.querySelector(`[data-stage-round="${st.round}"]`);
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function updateFillToolbar() {
    const bar = root.querySelector('[data-testid="fill-toolbar"]');
    if (!bar) return;
    const editable = stages.filter(st => st.canEdit && loggedIn);
    if (!editable.length) return;
    let active = editable.find(st => st.id === activeStageId);
    if (!active) { active = editable[0]; activeStageId = active.id; }
    const totalQ = editable.reduce((n, st) => n + stageTotalCount(st), 0);
    const totalPicked = editable.reduce((n, st) => n + (drafts.get(st.id)?.size || 0), 0);
    const dirtyCount = editable.filter(st => isDirty(st)).length;
    bar.querySelectorAll('[data-focus-stage]').forEach(btn => {
      const st = editable.find(s => String(s.round) === String(btn.dataset.focusStage));
      if (!st) return;
      const on = st.id === active.id;
      btn.classList.toggle('is-active', on);
      btn.classList.toggle('is-dirty', isDirty(st));
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      const small = btn.querySelector('small');
      if (small) small.textContent = `${drafts.get(st.id)?.size || 0}/${stageTotalCount(st)}`;
    });
    const sum = bar.querySelector('#fillSummary');
    if (sum) sum.innerHTML = `<b>当前：${esc(active.name)} ${drafts.get(active.id)?.size || 0}/${stageTotalCount(active)}</b><span>总进度 ${totalPicked}/${totalQ} 题 · ${dirtyCount ? dirtyCount + ' 个阶段未保存' : '全部已保存'}</span>`;
    const h = histOf(active.id);
    const draft = drafts.get(active.id);
    const setDis = (id, dis) => { const b = bar.querySelector('#' + id); if (b) b.disabled = dis; };
    setDis('fillUndo', saving || !h.past.length);
    setDis('fillRedo', saving || !h.future.length);
    setDis('fillClearStage', saving || !draft || draft.size === 0);
    setDis('fillRestore', saving || !isDirty(active));
    setDis('fillClearAll', saving || totalPicked === 0);
    setDis('fillRandom', saving || totalPicked >= totalQ);
    setDis('fillSaveAll', saving || dirtyCount === 0);
  }

  function updateFooter(stage) {
    const draft = drafts.get(stage.id);
    const dirty = isDirty(stage);
    const statusEl = root.querySelector(`#save-status-${stage.round}`);
    const btn = root.querySelector(`#save-btn-${stage.round}`);
    if (statusEl) {
      const picked = draft ? draft.size : 0;
      const total = stageTotalCount(stage);
      statusEl.textContent = dirty
        ? `已选 ${picked}/${total} 题 · 未保存`
        : `已选 ${picked}/${total} 题${picked ? ' · 已保存' : ''}`;
      statusEl.className = 'tc-head-status ' + (dirty ? 'is-dirty' : picked ? 'is-saved' : '');
    }
    if (btn) btn.disabled = saving || !dirty;
    updateFillToolbar();
  }

  async function doSave(stage) {
    if (saving) return false;
    if (!ev.drawVersion || !ev.drawVersion.id) { toast('签表版本信息缺失，无法保存', 'error'); return false; }
    if (!loggedIn) { ctx.openAuth(); return false; }
    const draft = drafts.get(stage.id) || new Map();
    const predictions = [...draft.entries()]
      .map(([matchId, predictedWinnerEntityId]) => ({ matchId, predictedWinnerEntityId }))
      .sort((a, b) => (a.matchId < b.matchId ? -1 : a.matchId > b.matchId ? 1 : 0));
    const btn = root.querySelector(`#save-btn-${stage.round}`);
    saving = true;
    updateFillToolbar();
    if (btn) { btn.disabled = true; btn.innerHTML = `<span class="tc-spinner" style="width:14px;height:14px"></span>保存中…`; }
    try {
      const res = await api(`/api/pickem/${enc}/stages/${encodeURIComponent(stage.id)}/predictions`, {
        method: 'PUT',
        body: { drawVersionId: ev.drawVersion.id, predictions, requestId: newRequestId('pred') }
      });
      const newSaved = new Map((res.predictions || []).map(p => [p.matchId, p.predictedWinnerEntityId]));
      saved.set(stage.id, newSaved);
      const maxRev = Math.max(0, ...(res.predictions || []).map(p => p.revision || 0));
      toast(`已保存「${stage.name}」${res.predictions.length} 题${maxRev ? '（最高修订 r' + maxRev + '）' : ''}`, 'ok');
      saving = false;
      if (btn) btn.innerHTML = `${icon('check')}保存本阶段`;
      updateFooter(stage);
      if (ev.rules && ev.rules.allowEdit === false) {
        if (batchSaving) batchSavedAny = true;
        else setTimeout(() => renderPickemDetail(root, ctx), 250); // 提交后锁定：刷新为只读视图
      }
      return true;
    } catch (e) {
      saving = false;
      if (btn) btn.innerHTML = `${icon('check')}保存本阶段`;
      toast(e.message, 'error');
      if (e.status === 409 || e.code === 'STAGE_LOCKED' || e.code === 'DRAW_VERSION_CONFLICT') {
        setTimeout(() => renderPickemDetail(root, ctx), 1000);
      } else {
        updateFooter(stage);
      }
      return false;
    }
  }
}

function stageQuestionCountClient(round, ev) {
  const r = Number(round);
  if (ev && ev.format === 'group_knockout') {
    if (r === 0) return (Number(ev.groupCount) || 16) * (Number(ev.qualifiersPerGroup) || 1);
    return (Number(ev.knockoutSize) || 16) / Math.pow(2, r);
  }
  if (ev && ev.format === 'team_league_knockout') {
    if (r === 0) return Number(ev.qualifiersTotal) || 12;
    const koTies = Math.max(0, Math.round((Number(ev.knockoutSize) || 16) / Math.pow(2, r)) - (r === 1 ? (Number(ev.knockoutByes) || 4) : 0));
    return koTies * (Number(ev.knockoutTieSize) || 5);
  }
  return Math.max(1, Math.round((Number(ev && ev.drawSize) || 32) / Math.pow(2, r)));
}

function computeMaxScore(ev, stages) {
  const weights = ev.rules && ev.rules.weights ? ev.rules.weights : null;
  return stages.reduce((sum, st) => {
    const w = weights ? Number(weights[String(st.round)] || 0) : (Number(st.weight) || 0);
    return sum + w * stageQuestionCountClient(st.round, ev);
  }, 0);
}

function coinStagesWithTotals(ev, rules) {
  const cr = rules && rules.coinRule;
  if (!cr || cr.mode !== 'cs_stage_pass') return [];
  const ratio = Number(cr.passRatio) > 0 ? Number(cr.passRatio) : 0.5;
  return (cr.stages || []).map(sd => {
    const rounds = (sd.rounds || []).map(Number);
    const total = rounds.reduce((sum, r) => sum + stageQuestionCountClient(r, ev), 0);
    const need = total > 0 ? Math.ceil(total * ratio - 1e-9) : 0;
    return { id: sd.id, name: sd.name, rounds, total, need };
  });
}

function coinStageResultsFromQuestions(stages, rules) {
  const cr = rules && rules.coinRule;
  if (!cr || cr.mode !== 'cs_stage_pass') return [];
  const ratio = Number(cr.passRatio) > 0 ? Number(cr.passRatio) : 0.5;
  const byRound = new Map((stages || []).map(st => [Number(st.round), st]));
  return (cr.stages || []).map(sd => {
    let total = 0, correct = 0;
    for (const r of (sd.rounds || []).map(Number)) {
      const st = byRound.get(r);
      for (const q of (st ? st.questions : [])) {
        const res = q.result;
        if (!res || res.outcome === 'void') continue;
        total++;
        if (res.outcome === 'correct') correct++;
      }
    }
    const need = total > 0 ? Math.ceil(total * ratio - 1e-9) : 0;
    return { id: sd.id, name: sd.name, rounds: sd.rounds || [], total, correct, need, passed: total > 0 && correct >= need };
  });
}

function renderMySummary({ loggedIn, my, ev, board, stages = [], rules = {} }) {
  if (!loggedIn) {
    return `<div class="tc-banner is-brand" style="margin-bottom:16px">${icon('user')}<div style="flex:1">登录后即可提交与修改预测；预测会保存到你的账号，截止后自动锁定。赛事中心与主站共享同一账号。</div><button type="button" class="tc-btn tc-btn-sm tc-btn-primary" id="pkLogin">登录 / 注册</button></div>`;
  }
  if (my && my.score) {
    const s = my.score;
    const coinRule = rules.coinRule && rules.coinRule.mode === 'cs_stage_pass' ? rules.coinRule : null;
    const coinStages = coinRule && coinStagesWithTotals(ev, rules).length
      ? coinStageResultsFromQuestions(stages, rules) : [];
    const passedCount = coinStages.filter(x => x.passed).length;
    const noCoin = rules && rules.coinAwards === false;
    const tierText = noCoin
      ? '本活动不发放纪念币（仅计分与排名）'
      : (s.tier
        ? (coinStages.length
          ? `${tierLabel(s.tier)}羽纪念币已发放 · 通过 ${passedCount}/${coinStages.length} 个阶段`
          : `${tierLabel(s.tier)}羽纪念币已发放`)
        : (coinStages.length ? '未完成纪念币条件' : '未达到纪念币门槛'));
    return `<section class="tc-card tc-score-card">
      <div>
        <div class="tc-eyebrow">我的成绩${my.rank ? ' · 第 ' + my.rank + ' 名' : ''}</div>
        <div class="tc-score-big">${esc(s.score)}<small> / ${esc(s.maxScore)}</small></div>
      </div>
      <div>${noCoin ? '' : tierBadge(s.tier, s.tierLabel)}<div class="tc-small tc-muted" style="margin-top:6px">${esc(tierText)}</div></div>
      <div class="tc-score-stats">
        <div class="tc-score-stat">命中<b>${esc(s.correctCount)}</b></div>
        <div class="tc-score-stat">未命中（含未答）<b>${esc(s.wrongCount)}</b></div>
        <div class="tc-score-stat">取消（不计分）<b>${esc(s.voidCount)}</b></div>
      </div>
      ${coinStages.length ? `<div class="tc-coin-stage-row">${coinStages.map(st => `<span class="tc-coin-stage-pill ${st.passed ? 'is-pass' : ''}"><b>${esc(st.name)}</b> ${st.correct}/${st.total} ${st.passed ? '过关' : `需 ${st.need}`}</span>`).join('')}</div>` : ''}
      <div class="tc-row">
        ${noCoin ? '' : `<a class="tc-btn tc-btn-ghost tc-btn-sm" href="#/collection">${icon('coins')}查看收藏室</a>`}
        <span class="tc-small tc-muted">结算于 ${esc(fmtDateTime(s.settledAt))}</span>
      </div>
    </section>`;
  }
  if (ev.status === 'SETTLED') {
    return `<div class="tc-banner" style="margin-bottom:16px">${icon('info')}<div>本活动已结算，你未提交过预测，因此没有成绩与纪念币。可以在其他开放中的活动中参与。</div></div>`;
  }
  if (ev.status === 'SUSPENDED') {
    return `<div class="tc-banner is-warn" style="margin-bottom:16px">${icon('alert')}<div>活动已暂停：签表或数据存在需要审核的冲突，管理员处理完成后才会恢复。已提交的预测会保留当前版本记录。</div></div>`;
  }
  if (ev.status === 'OPEN') {
    const editTip = rules && rules.allowEdit === false
      ? '本活动设置为<b>提交后不可修改</b>：每个阶段首次保存后即锁定该阶段，请确认后再提交。'
      : '每个阶段截止前可随时修改，保存后服务端记录修订版本；截止后题目只读。';
    return `<div class="tc-banner" style="margin-bottom:16px">${icon('info')}<div>当前已提交 <b style="color:var(--text)">${esc(my ? my.submittedCount : 0)}</b> 题。${editTip}</div></div>`;
  }
  return '';
}

// 直接展示在签表上方的固定规则卡（负责人定的 CS 式阶段过关规则，不折叠隐藏）
function renderCoinRuleCallout(ev, rules) {
  const coinRule = rules && rules.coinRule && rules.coinRule.mode === 'cs_stage_pass' ? rules.coinRule : null;
  if (!coinRule) return '';
  const stages = coinStagesWithTotals(ev, rules);
  const ratio = Number(coinRule.passRatio) > 0 ? Number(coinRule.passRatio) : 0.5;
  const ratioText = Math.abs(ratio - 0.5) < 1e-6 ? '答对一半及以上' : `答对 ${Math.round(ratio * 100)}% 及以上`;
  const formatNote = ev.format === 'group_knockout'
    ? '小组赛 48 人 · 16 组 × 3 人单循环，每组只猜 1 名出线者（共 16 题）；16 强起按你填写的顺序逐轮推导，整张签表一次填完。'
    : ev.format === 'team_league_knockout'
      ? '小组赛 24 队 · 3 组 × 8，只预测出线的 12 支队伍（共 12 题）；淘汰赛五场三胜（男单/女单/男双/女双/混双），先到 3 胜即结束，3-0 后剩余单项不进行、按你的填写顺序逐轮推导。'
      : `${esc(ev.drawSize || 32)} 签单败淘汰，每轮输一场即出局。`;
  return `<section class="tc-coin-rule-card" data-testid="coin-rule-card">
    <div class="tc-coin-rule-head">
      <div class="tc-eyebrow">纪念币规则 · ${esc(coinRule.label || 'CS 式阶段过关')}</div>
      <div class="tc-coin-rule-title">完成竞猜即得铜羽 · 每个阶段${ratioText}算过关</div>
    </div>
    <div class="tc-coin-stage-grid">
      ${stages.map((s, i) => `<div class="tc-coin-rule-stage">
        <span class="tc-coin-rule-no">${i + 1}</span>
        <div><b>${esc(s.name)}</b><small>${esc(s.total)} 题 · 答对 ${esc(s.need)} 题过关</small></div>
      </div>`).join('')}
    </div>
    <div class="tc-coin-tier-row" aria-label="纪念币等级条件">
      <span class="tc-tier-pill is-bronze">铜羽 <small>完成 / 保存任意竞猜</small></span>
      <span class="tc-tier-pill">银羽 <small>通过 1 个阶段</small></span>
      <span class="tc-tier-pill">金羽 <small>通过 2 个阶段</small></span>
      <span class="tc-tier-pill is-diamond">钻石羽 <small>3 个阶段全过</small></span>
    </div>
    <div class="tc-coin-rule-note">
      未作答或答错都计入阶段总题数；轮空、取消以及团体赛提前分出胜负（3 胜已定）后不进行的场次不计入。${formatNote}
      排行榜按加权分排名，纪念币不看加权分。
    </div>
  </section>`;
}

function renderRulesCard(ev, stages, rules, thresholds) {
  const coinAwards = rules.coinAwards !== false;
  const coinRule = coinAwards && rules.coinRule && rules.coinRule.mode === 'cs_stage_pass' ? rules.coinRule : null;
  const coinStages = coinRule ? coinStagesWithTotals(ev, rules) : [];
  const weightChips = stages.map(st => `<span class="tc-threshold">${esc(st.name)} <b>${esc(st.weight)} 分/题</b></span>`).join('');
  const thresholdChips = thresholds.map(t => `<span class="tc-threshold">${esc(t.label)}羽 <b>≥ ${esc(t.min)} 分</b></span>`).join('');
  const coinRuleBlock = coinRule ? `<div class="tc-rules-block">
        <h4>纪念币等级（CS 式阶段过关）</h4>
        <ul>
          ${coinStages.map(s => `<li><b>${esc(s.name)}</b>：${esc(s.total)} 题，答对 <b>${esc(s.need)}</b> 题及以上算过关</li>`).join('')}
          <li>通关规则：完成/保存任意竞猜 → <b>铜羽</b>；过 1 个阶段 → <b>银羽</b>；过 2 个阶段 → <b>金羽</b>；3 个阶段全过 → <b>钻石羽</b>。</li>
        </ul>
      </div>` : '';
  return `<details class="tc-card tc-rules-card">
    <summary>${icon('info')}规则与计分说明 <span class="tc-small tc-muted" style="font-weight:500;margin-left:6px">规则版本 ${esc(ev.rulesetVersion)} · 发布后冻结</span></summary>
    <div class="tc-rules-grid">
      ${coinRuleBlock}
      <div class="tc-rules-block">
        <h4>${coinRule ? '排行榜积分权重（仅用于排名）' : (coinAwards ? '计分权重' : '计分权重（仅用于排名）')}</h4>
        <div class="tc-threshold-row">${weightChips}</div>
        <p style="margin-top:8px">${esc(rules.formula || '总分为各阶段命中题数 × 该阶段权重之和。')}${coinRule ? ' 纪念币等级不看加权分，按上面的阶段过关发放。' : ''}</p>
      </div>
      ${ev.format === 'group_knockout' ? `<div class="tc-rules-block">
        <h4>小组赛制（2027 新赛制）</h4>
        <ul>
          <li>男单 48 人分 16 组、每组 3 人单循环；羽坛预言里每组只猜 <b>1 名出线者</b>（3 选 1，共 16 题），不用逐场猜小组赛；小组赛阶段同样是 <b>猜对一半即过关</b>（16 题对 8 题）。</li>
          <li>16 强起按你填写的顺序逐轮推导：你选出的出线者进入 16 强，点选胜者晋级下一轮，直到决赛冠军；整张签表一次性填完提交。</li>
          <li>小组同分按 胜场 → 相互战绩 → 局分差 → 总分差 → 种子序号 判定；结算只比较你每组选出的出线者与真实小组第一。</li>
        </ul>
      </div>` : ''}
      ${ev.format === 'team_league_knockout' ? `<div class="tc-rules-block">
        <h4>团体赛制（2027 苏迪曼杯）</h4>
        <ul>
          <li>24 队分 3 组 × 8；羽坛预言的小组赛只预测 <b>出线的 12 支队伍</b>（从 24 支中选出 12 支，共 12 题），不用逐场猜 36 场团体对抗；猜对一半（6 支）即过关。</li>
          <li>淘汰赛才开始细分比赛类型：你选出的 12 支出线队按队伍种子顺位落位 16 签（前 4 种子轮空），之后按你填写的顺序逐轮推导，点选每场胜者（国家/地区）晋级下一轮。</li>
          <li>每场团体对抗为五场三胜（${esc((ev.knockoutDisciplines || ['MS', 'WS', 'MD', 'WD', 'XD']).map(teamDisciplineLabel).join(' / '))}），必须按单项顺序逐项填；一方先到 3 胜即结束——如 3-0 后第 4、5 项自动不用填写，3-1 后第 5 项不用填写，结算时这些场次不计分。</li>
          <li>真实赛果里联赛仍按 5 个单项积分（每赢 1 个单项 1 分 + 赢下对抗额外 2 分）排出前 12 名；预测结算只比较你选出的出线队与真实出线队、以及淘汰赛每场单项胜负。</li>
        </ul>
      </div>` : ''}
      ${!coinAwards ? `<div class="tc-rules-block">
        <h4>纪念币</h4>
        <p>本活动设置为<b>不发放纪念币</b>：结算只计算分数、命中数与排名，不计算等级、不生成或发放任何纪念币。</p>
      </div>` : (!coinRule ? `<div class="tc-rules-block">
        <h4>纪念币等级门槛${rules.sampleThresholds ? '（示例值）' : ''}</h4>
        <div class="tc-threshold-row" style="margin-bottom:6px">${thresholdChips}</div>
        <p>${rules.sampleThresholds ? `以上为 ${ev.format === 'team_league_knockout' ? '团体赛制（24 队）' : (ev.format === 'group_knockout' ? '48 人小组赛制' : '32 签')}示例门槛，须先经历史签表与赛果回测确认发放率；旧活动按发布时冻结的规则版本计算，不会被静默改写。` : '以本活动发布时冻结的规则版本为准。'}</p>
      </div>` : '')}
      <div class="tc-rules-block">
        <h4>特殊场次处理</h4>
        <ul>
          <li>轮空（BYE）不形成题目，不得分也不计入满分。</li>
          <li>取消（VOID）默认从有效题目分母中排除。</li>
          <li>退赛 / 弃权按官方最终确认的晋级者计分。</li>
          <li>未作答题目按未命中计：既不得分，也计入阶段总题数（阶段过关需在该阶段全部有效题中答对一半）。</li>
          <li>选手退赛 / 弃权（Walkover / Retired）：该场只要提交了预测，即使填错也按命中给分（退赛补偿），并计入阶段命中；未作答仍按未命中计。</li>
        </ul>
      </div>
      <div class="tc-rules-block">
        <h4>锁定、版本与修订</h4>
        <ul>
          <li>每阶段独立开放与截止，最终以服务端时间为准，前端时间不可绕过；页面显示时间均为北京时间。</li>
          <li>预测绑定提交时的签表版本与规则版本；签表对阵变化会暂停活动并进入审核。</li>
          <li>赛果修订会生成新的结算记录，但已发放的纪念币不会重复发放。</li>
        </ul>
      </div>
    </div>
  </details>`;
}

// 由签表（含待定/轮空/小组分组）组装完整场次数据；若签表接口不可用则用题目数据兜底合成
function buildTreeMatches(stages, ev, drawData) {
  const out = [];
  const dmList = (drawData && drawData.draw && drawData.draw.matches) || [];
  const byKey = new Map(dmList.map(m => [Number(m.round) + ':' + Number(m.position), m]));
  const isGroup = ev.format === 'group_knockout';
  const isTeam = ev.format === 'team_league_knockout';
  const groupSize = Number(ev.groupSize) || (isTeam ? 8 : 3);
  const teamLeagueDisciplines = ev.leagueDisciplines || ['MS', 'WS', 'MD', 'WD', 'XD'];
  const teamKnockoutDisciplines = ev.knockoutDisciplines || ['MS', 'WS', 'XD'];
  for (const st of stages) {
    const round = Number(st.round);
    if (isGroup && round === 0) continue; // 小组赛以「出线者题」呈现，不再按单场排列
    const count = Math.max(1, stageQuestionCountClient(round, ev));
    const qByPos = new Map((st.questions || []).map(q => [Number(q.position), q]));
    for (let pos = 0; pos < count; pos++) {
      const dm = byKey.get(round + ':' + pos);
      const q = qByPos.get(pos) || null;
      let item;
      if (dm) {
        item = { ...dm, question: q };
      } else if (q) {
        item = {
          matchId: q.matchId, round, position: pos,
          sideA: q.sideA, sideB: q.sideB, status: 'SCHEDULED', statusLabel: '未开始',
          winnerId: null, score: null, question: q
        };
      } else {
        item = {
          matchId: null, round, position: pos,
          sideA: null, sideB: null, status: 'SCHEDULED', statusLabel: '未开始',
          winnerId: null, score: null, question: null
        };
      }
      // 可填写阶段隐藏真实赛果（保留对阵双方/轮空信息，供练习场与未锁定阶段正常填写）
      const hideActual = ev.status !== 'SETTLED' && (!!st.canEdit || (ev.rules && ev.rules.allowEdit === false));
      if (hideActual && item.status !== 'BYE' && item.resolution !== 'bye') {
        item.status = 'SCHEDULED';
        item.statusLabel = '未开始';
        item.winnerId = null;
        item.score = null;
        item.resolution = null;
        item.source = null;
      }
      if (isGroup && round === 0) {
        if (!item.group) item.group = (q && q.group) || groupLetter(Math.floor(pos / groupSize));
        if (item.groupMatch == null) item.groupMatch = (q && q.groupMatch != null) ? q.groupMatch : (pos % groupSize);
      }
      if (isTeam) {
        const perTie = round === 0 ? (Number(ev.leagueTieSize) || 5) : (Number(ev.knockoutTieSize) || 3);
        const disciplines = round === 0 ? teamLeagueDisciplines : teamKnockoutDisciplines;
        const tieIndex = Math.floor(pos / perTie);
        const matchInTie = pos % perTie;
        if (item.tieIndex == null) item.tieIndex = (q && q.tieIndex != null) ? q.tieIndex : tieIndex;
        if (item.matchInTie == null) item.matchInTie = (q && q.matchInTie != null) ? q.matchInTie : matchInTie;
        if (!item.discipline) item.discipline = (q && q.discipline) || disciplines[matchInTie] || '';
        if (!item.disciplineLabel) item.disciplineLabel = (q && q.disciplineLabel) || teamDisciplineLabel(item.discipline);
        if (round === 0) {
          if (!item.group) item.group = (q && q.group) || null;
          if (item.matchday == null) item.matchday = (q && q.matchday != null) ? q.matchday : null;
        }
      }
      out.push(item);
    }
  }
  return out;
}

function renderBoard(board, ev) {
  const entries = board.entries || [];
  return `<section class="tc-card tc-board-card" id="leaderboard">
    <div class="tc-board-head">
      <h3>${icon('trophy')} 排行榜</h3>
      <span class="tc-small tc-muted">${board.settled ? '按总分 → 命中题数 → 结算时间排序' : '赛果确认并结算后公布'}</span>
    </div>
    ${entries.length ? `<div class="tc-table-wrap"><table class="tc-table">
      <thead><tr><th>排名</th><th>玩家</th><th>得分</th><th>命中</th><th>等级</th></tr></thead>
      <tbody>${entries.map(e => `<tr class="${e.isMe ? 'is-me' : ''}">
        <td><span class="tc-rank ${e.rank <= 3 ? 'is-top' : ''}">${e.rank}</span></td>
        <td>${esc(e.username)}${e.isMe ? ' <span class="tc-tag" style="margin-left:4px">我</span>' : ''}</td>
        <td><b class="tc-mono">${esc(e.score)}</b><span class="tc-dim tc-mono"> / ${esc(e.maxScore)}</span></td>
        <td class="tc-mono">${esc(e.correctCount)}</td>
        <td>${tierBadge(e.tier, e.tierLabel)}</td>
      </tr>`).join('')}</tbody>
    </table></div>` : `<div class="tc-empty"><div class="tc-empty-title">暂无榜单</div><div class="tc-empty-sub">${ev.status === 'SETTLED' ? '本活动暂无有效成绩。' : '活动结算后，将在这里公布每位玩家的得分与纪念币等级。'}</div></div>`}
  </section>`;
}

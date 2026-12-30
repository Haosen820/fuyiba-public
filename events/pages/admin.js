// 赛事运营台：同步、签表审批、赛果确认、结算预览/执行、冲突/未映射处理与审计
// 设计原则：只做异常处理与复核，不提供逐场手填赛果的复杂表单；所有敏感操作必须填写原因并写入审计日志。
import { api } from '../services/api.js';
import {
  esc, fmtDateTime, shortHash, toast, openModal, closeModal, reasonDialog,
  tournamentBadge, dataBadge, pickemBadge, matchBadge, tierBadge, tierLabel, errorBox
} from '../services/ui.js';
import { icon } from '../components/icons.js';

export async function renderAdmin(root, ctx) {
  root.innerHTML = `<div class="tc-page-loading"><span class="tc-spinner"></span>正在加载运营概览…</div>`;
  let data;
  try {
    data = await api('/api/admin/events/overview');
  } catch (e) {
    if (e.status === 401) {
      root.innerHTML = `<div class="tc-card tc-empty" style="padding:46px 20px">
        <div class="tc-empty-title">请先登录管理员账号</div>
        <div class="tc-empty-sub">运营台需要登录，并且账号必须已在 D1 的 admin_users 表中授权 ADMIN 角色。</div>
        <button type="button" class="tc-btn tc-btn-primary" id="adminLogin">${icon('user')}登录</button>
      </div>`;
      root.querySelector('#adminLogin')?.addEventListener('click', () => ctx.openAuth());
      return;
    }
    if (e.status === 403) {
      root.innerHTML = `<div class="tc-card tc-empty" style="padding:46px 20px">
        <div class="tc-empty-title">需要管理员权限（403）</div>
        <div class="tc-empty-sub">当前账号未在 admin_users 表中授权。URL 不公开不是鉴权，请由维护者在 D1 控制台手工授权后再访问。</div>
        <div class="tc-code" style="display:inline-block;margin-top:4px">INSERT OR REPLACE INTO admin_users (user_id, role, granted_by) VALUES (&lt;用户ID&gt;, 'ADMIN', 'manual');</div>
      </div>`;
      return;
    }
    root.innerHTML = errorBox(e.message);
    root.querySelector('#tcRetry')?.addEventListener('click', () => renderAdmin(root, ctx));
    return;
  }

  const s = data.summary || {};
  const conflicts = data.conflicts || [];
  const unresolved = data.unresolved || [];
  const tournaments = data.tournaments || [];

  root.innerHTML = `
    <div class="tc-page-head">
      <div>
        <div class="tc-eyebrow">ADMIN · 运营与异常处理</div>
        <h1 class="tc-page-title">赛事运营台</h1>
        <p class="tc-page-sub">用于异常恢复与复核：同步来源快照、审核并发布签表版本、确认/修订待确认赛果、结算预览与幂等执行。所有敏感操作必须填写原因并写入审计日志；常规赛果由数据源自动同步，不需要逐场手填。</p>
      </div>
      <button type="button" class="tc-btn tc-btn-ghost" id="adminRefresh">${icon('refresh')}刷新概览</button>
    </div>
    ${renderGeneratorSection()}
    ${renderManagerSection(data)}
    <div class="tc-admin-stats">
      <div class="tc-stat-card"><div class="tc-stat-label">赛事</div><div class="tc-stat-num">${esc(s.tournaments || 0)}</div></div>
      <div class="tc-stat-card ${s.pendingResults ? 'is-warn' : ''}"><div class="tc-stat-label">待确认赛果</div><div class="tc-stat-num">${esc(s.pendingResults || 0)}</div></div>
      <div class="tc-stat-card ${s.openConflicts ? 'is-brand' : ''}"><div class="tc-stat-label">未处理冲突</div><div class="tc-stat-num">${esc(s.openConflicts || 0)}</div></div>
      <div class="tc-stat-card ${s.unresolvedEntities ? 'is-warn' : ''}"><div class="tc-stat-label">未映射实体</div><div class="tc-stat-num">${esc(s.unresolvedEntities || 0)}</div></div>
      <div class="tc-stat-card"><div class="tc-stat-label">已截止待结算</div><div class="tc-stat-num">${esc(s.lockedAwaitingSettlement || 0)}</div></div>
    </div>
    ${conflicts.length ? `<section class="tc-admin-section">
      <div class="tc-admin-section-head"><h2>${icon('alert')}数据冲突（${conflicts.length}）</h2><span class="tc-small tc-muted">阻断性冲突会阻止相关活动结算</span></div>
      ${conflicts.map(c => `<div class="tc-conflict-card">
        <div style="flex:1;min-width:240px">
          <div class="tc-conflict-title"><span class="tc-badge tone-brand no-dot">${esc(c.kind)}</span>${c.matchId ? `<span class="tc-code">${esc(c.matchId)}</span>` : ''}<span class="tc-badge tone-muted no-dot">${esc(c.severity)}</span></div>
          <div class="tc-conflict-body">字段 <b>${esc(c.field)}</b>：来源 A = <span class="tc-code">${esc(c.valueA || '—')}</span> ↔ 来源 B = <span class="tc-code">${esc(c.valueB || '—')}</span><br>记录时间 ${esc(fmtDateTime(c.createdAt))} · 冲突 #${esc(c.id)}</div>
        </div>
        <button type="button" class="tc-btn tc-btn-sm tc-btn-soft" data-resolve-conflict="${esc(c.id)}">${icon('check')}处理冲突</button>
      </div>`).join('')}
    </section>` : ''}
    ${unresolved.length ? `<section class="tc-admin-section">
      <div class="tc-admin-section-head"><h2>${icon('user')}未映射实体（${unresolved.length}）</h2><span class="tc-small tc-muted">关键实体未映射时不会发布签表或开放预测</span></div>
      ${unresolved.map(u => `<div class="tc-conflict-card">
        <div style="flex:1;min-width:240px">
          <div class="tc-conflict-title"><span class="tc-badge tone-warn no-dot">${esc(u.provider)}</span><span class="tc-code">${esc(u.externalId)}</span>${u.displayName ? `<span>${esc(u.displayName)}</span>` : ''}</div>
          <div class="tc-conflict-body">${u.context ? esc(JSON.stringify(u.context)) : ''}<br>记录时间 ${esc(fmtDateTime(u.createdAt))} · 记录 #${esc(u.id)}</div>
        </div>
        <button type="button" class="tc-btn tc-btn-sm tc-btn-soft" data-resolve-unresolved="${esc(u.id)}">${icon('plus')}建立映射</button>
      </div>`).join('')}
    </section>` : ''}
    <section class="tc-admin-section">
      <div class="tc-admin-section-head"><h2>${icon('hall')}赛事与作业</h2><span class="tc-small tc-muted">数据源：模拟数据源（演示）· 页面时间 ${esc(fmtDateTime(data.now))}</span></div>
      ${tournaments.length ? tournaments.map(t => renderTournamentCard(t)).join('') : '<div class="tc-card tc-empty"><div class="tc-empty-title">暂无赛事</div><div class="tc-empty-sub">尚无已同步的来源赛事。正式环境请通过来源适配器或种子数据创建。</div></div>'}
    </section>
    <section class="tc-admin-section">
      <div class="tc-admin-section-head"><h2>${icon('shield')}最近审计日志</h2><span class="tc-small tc-muted">最近 ${(data.auditLogs || []).length} 条 · 含操作人、原因与变更前后值</span></div>
      ${renderAudit(data.auditLogs || [])}
    </section>
    <details class="tc-card tc-info-card" style="margin-top:8px">
      <summary style="cursor:pointer;font-weight:750;font-size:14px;display:flex;align-items:center;gap:8px">${icon('databox')}最近同步与结算记录</summary>
      <div style="margin-top:14px">
        <div class="tc-eyebrow" style="margin-bottom:8px">同步记录（最近 20 条）</div>
        ${renderSyncRuns(data.syncRuns || [])}
        <div class="tc-eyebrow" style="margin:16px 0 8px">结算记录（最近 20 条）</div>
        ${renderSettlementRuns(data.settlementRuns || [])}
      </div>
    </details>
  `;

  root.querySelector('#adminRefresh')?.addEventListener('click', () => renderAdmin(root, ctx));
  const manageEl = root.querySelector('#manageCard');
  if (manageEl) {
    manageEl.addEventListener('click', async (evt) => {
      const btn = evt.target.closest('[data-mg-op]');
      if (!btn || btn.disabled) return;
      const op = btn.dataset.mgOp;
      const pkId = btn.dataset.mgId;
      if (!pkId) return;
      if (op === 'edit') { openEditEventModal(root, ctx, btn); return; }
      const isRandom = btn.dataset.mgMode === 'random';
      const labels = {
        lock: '立即锁盘',
        'simulate-results': isRandom ? '模拟赛果（随机）' : '模拟赛果（按种子）',
        settle: '提前锁盘并结算',
        reset: '重置预测并重开',
        delete: '删除赛事'
      };
      let confirmMsg;
      if (op === 'delete') confirmMsg = '删除赛事不可恢复：会同时删除这场赛事的签表、赛果、全部玩家预测、成绩与已发放的纪念币。确定删除吗？';
      else if (op === 'reset') confirmMsg = '重置会清空该活动的全部预测、成绩与已发纪念币，并重新开放预测。确定继续吗？';
      else if (op === 'settle') confirmMsg = '将立即截止预测（不等原定截止时间）；若赛果未完成会按随机自动模拟赛果（避免高种子必胜导致人人满分），然后结算并发放纪念币。确定继续吗？';
      else if (op === 'lock') confirmMsg = '将立即截止预测，玩家不能再修改预测。确定锁盘吗？';
      else confirmMsg = '将立即锁定全部阶段并按' + (isRandom ? '随机' : '种子') + '写入完整赛果。确定继续吗？';
      if (!window.confirm(confirmMsg)) return;
      btn.disabled = true;
      try {
        const body = { action: op, pickemEventId: pkId, reason: '管理台：' + (labels[op] || op) };
        if (op === 'simulate-results') body.resultMode = isRandom ? 'random' : 'seed';
        if (op === 'settle') body.resultMode = 'random';
        const res = await api('/api/admin/events/generate', { method: 'POST', body });
        if (op === 'lock') toast('已立即锁盘，预测截止', 'ok');
        else if (op === 'simulate-results') toast(`已模拟 ${res.matchCount || 0} 场赛果（已锁盘）`, 'ok');
        else if (op === 'settle') toast(res.idempotent ? '已完成过相同结算（幂等）' : `结算完成（run #${res.runId}）`, 'ok');
        else if (op === 'reset') toast('已重置预测数据并重新开放活动', 'ok');
        else toast('赛事已删除', 'ok');
        await renderAdmin(root, ctx);
      } catch (e) {
        toast(e.message || '操作失败', 'error');
        btn.disabled = false;
      }
    });
  }
  root.querySelectorAll('[data-admin-pk-op]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const btnOp = btn.dataset.adminPkOp;
      const pkId = btn.dataset.adminPkId;
      if (!pkId) return;
      const labels = { 'simulate-results': '一键模拟赛果（按种子）', settle: '一键锁盘结算', reset: '一键重置预测并重新开放' };
      const confirmMsg = btnOp === 'reset'
        ? '重置会清空该活动的全部预测、成绩与已发纪念币，并重新开放预测。确定继续吗？'
        : (btnOp === 'simulate-results' ? '将立即锁定全部阶段并按种子写入完整赛果。确定继续吗？' : '将立即锁盘并结算，按 CS 式阶段过关发放纪念币。确定继续吗？');
      if (!window.confirm(confirmMsg)) return;
      btn.disabled = true;
      try {
        const res = await api('/api/admin/events/generate', { method: 'POST', body: { action: btnOp, pickemEventId: pkId, resultMode: btnOp === 'settle' ? 'random' : 'seed', reason: '管理台快速操作：' + (labels[btnOp] || btnOp) } });
        if (btnOp === 'simulate-results') toast(`已模拟 ${res.matchCount || 0} 场赛果（已锁盘）`, 'ok');
        else if (btnOp === 'settle') toast(res.idempotent ? '已完成过相同结算（幂等）' : `结算完成（run #${res.runId}）`, 'ok');
        else toast('已重置预测数据并重新开放活动', 'ok');
        await renderAdmin(root, ctx);
      } catch (e) {
        toast(e.message || '操作失败', 'error');
        btn.disabled = false;
      }
    });
  });
  setupGenerator(root, ctx);

  root.querySelectorAll('[data-sync-event]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const eventId = btn.dataset.syncEvent;
      const reason = await reasonDialog({
        title: '重新同步来源快照',
        sub: '将重新拉取该赛事的来源快照并执行幂等同步；无变化时不会创建新的签表版本或重复比赛。',
        confirmText: '开始同步'
      });
      if (!reason) return;
      btn.disabled = true; btn.innerHTML = '<span class="tc-spinner" style="width:14px;height:14px"></span>同步中…';
      try {
        const res = await api(`/api/admin/events/${encodeURIComponent(eventId)}/sync-retry`, { method: 'POST', body: { reason } });
        toast(`同步完成（run #${res.runId}，${res.status}）`, 'ok');
        await renderAdmin(root, ctx);
      } catch (e) { toast(e.message, 'error'); btn.disabled = false; btn.innerHTML = `${icon('refresh')}同步源数据`; }
    });
  });

  root.querySelectorAll('[data-simulate-event]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const eventId = btn.dataset.simulateEvent;
      const reason = await reasonDialog({
        title: '模拟完赛并同步（仅演示数据）',
        sub: '仅对 data_status=demo 且进行中的演示赛事生效：由确定性模拟器生成完整赛果，再走真实同步管线写入。真实赛事永远不可调用。',
        confirmText: '模拟完赛并同步'
      });
      if (!reason) return;
      btn.disabled = true; btn.innerHTML = '<span class="tc-spinner" style="width:14px;height:14px"></span>模拟同步中…';
      try {
        const res = await api(`/api/admin/events/${encodeURIComponent(eventId)}/demo-simulate`, { method: 'POST', body: { reason } });
        toast(`模拟完赛完成（run #${res.runId}，${res.status}）`, 'ok');
        await renderAdmin(root, ctx);
      } catch (e) { toast(e.message, 'error'); btn.disabled = false; btn.innerHTML = `${icon('play')}模拟完赛并同步`; }
    });
  });

  root.querySelectorAll('[data-approve-version]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const eventId = btn.dataset.eventId;
      const versionId = btn.dataset.approveVersion;
      const reason = await reasonDialog({
        title: `审核并发布签表 ${versionId}`,
        sub: '发布后该版本成为当前公开签表；旧版本标记为已归档。若对阵变化影响已有预测，活动将自动暂停并生成冲突记录待审核。发布后请再同步一次赛果。',
        confirmText: '审核通过并发布'
      });
      if (!reason) return;
      try {
        const res = await api(`/api/admin/events/${encodeURIComponent(eventId)}/draw/${encodeURIComponent(versionId)}/approve`, { method: 'POST', body: { reason } });
        toast(res.alreadyApproved ? '该版本已是发布状态' : `签表 v${res.version} 已发布，生成 ${res.matches} 场比赛${res.impacts && res.impacts.length ? '，并暂停了受影响的活动' : ''}`, res.impacts && res.impacts.length ? 'error' : 'ok');
        await renderAdmin(root, ctx);
      } catch (e) { toast(e.message, 'error'); }
    });
  });

  root.querySelectorAll('[data-confirm-match]').forEach(btn => {
    btn.addEventListener('click', () => openConfirmResultModal(root, ctx, btn.dataset));
  });

  root.querySelectorAll('[data-preview-pickem]').forEach(btn => {
    btn.addEventListener('click', () => openSettlementPreviewModal(root, ctx, btn.dataset.previewPickem));
  });

  root.querySelectorAll('[data-resolve-conflict]').forEach(btn => {
    btn.addEventListener('click', () => openResolveConflictModal(root, ctx, Number(btn.dataset.resolveConflict)));
  });

  root.querySelectorAll('[data-resolve-unresolved]').forEach(btn => {
    btn.addEventListener('click', () => openResolveUnresolvedModal(root, ctx, Number(btn.dataset.resolveUnresolved)));
  });
}

// ---------- 赛事管理列表（全部已发布活动：锁盘/模拟/提前结算/修改/重置/删除） ----------
function collectManagedEvents(tournaments) {
  const items = [];
  for (const t of tournaments || []) {
    for (const d of t.disciplines || []) {
      if (d.pickem) items.push({ t, d, pk: d.pickem });
    }
  }
  const order = { OPEN: 0, READY: 1, LOCKED: 2, SUSPENDED: 3, SETTLED: 4 };
  items.sort((a, b) => (order[a.pk.status] ?? 9) - (order[b.pk.status] ?? 9) || String(b.pk.id).localeCompare(String(a.pk.id)));
  return items;
}

function renderManagerSection(data) {
  const items = collectManagedEvents(data.tournaments || []);
  const list = items.length ? items.map(({ t, d, pk }) => {
    const stages = pk.stages || [];
    const opens = stages.map(s => s.opensAt).filter(Boolean).sort()[0] || null;
    const lock = stages.map(s => s.locksAt).filter(Boolean).sort().pop() || null;
    const settled = pk.status === 'SETTLED';
    const coinAwards = pk.coinAwards !== false;
    const unlisted = pk.unlisted === true;
    const allowEdit = pk.allowEdit !== false;
    const notice = pk.notice || '';
    return `<div class="tc-manage-item" data-manage-pk="${esc(pk.id)}" data-mg-title="${esc(pk.title)}" data-mg-tour="${esc(t.name || '')}" data-mg-lock="${esc(lock || '')}" data-mg-settled="${settled ? '1' : '0'}" data-mg-coin="${coinAwards ? '1' : '0'}" data-mg-unlisted="${unlisted ? '1' : '0'}" data-mg-allow-edit="${allowEdit ? '1' : '0'}" data-mg-sim="${pk.simulationMode ? '1' : '0'}" data-mg-notice="${esc(notice)}">
      <div class="tc-manage-head">
        <div class="tc-manage-main">
          <div class="tc-manage-title">${esc(pk.title)} ${pickemBadge(pk.status, pk.statusLabel)}${pk.generated ? '<span class="tc-badge tone-brand no-dot">生成器赛事</span>' : ''}${pk.simulationMode ? '<span class="tc-badge tone-gold no-dot">练习场</span>' : ''}${coinAwards ? '' : '<span class="tc-badge tone-warn no-dot">不发纪念币</span>'}${unlisted ? '<span class="tc-badge tone-muted no-dot">列表隐藏</span>' : ''}${allowEdit ? '' : '<span class="tc-badge tone-muted no-dot">提交后不可改</span>'}</div>
          <div class="tc-manage-meta">赛事 ${esc(t.name || '')} · ${esc(d.formatLabel || d.format || '')} ${esc(d.drawSize || '')} · 活动 <span class="tc-code">${esc(pk.id)}</span> · 参与 <b>${esc(pk.participants || 0)}</b> 人</div>
          <div class="tc-manage-meta">开放 ${opens ? esc(fmtDateTime(opens)) : '—'} · 截止 ${lock ? esc(fmtDateTime(lock)) : '—'}${pk.settledAt ? ' · 结算于 ' + esc(fmtDateTime(pk.settledAt)) : ''}${pk.lastRun ? ' · 最近 run #' + esc(pk.lastRun.id) + ' ' + esc(pk.lastRun.status) : ''} · ${esc(stages.length)} 个阶段${coinAwards ? '' : ' · 本活动不发纪念币'}${unlisted ? ' · 仅链接可见' : ''}${allowEdit ? '' : ' · 提交后不可修改预测'}</div>
          ${notice ? `<div class="tc-manage-meta">提示文案：${esc(notice)}</div>` : ''}
        </div>
        <div class="tc-row" style="gap:6px;flex-wrap:wrap">
          <a class="tc-btn tc-btn-ghost tc-btn-sm" href="#/pickem/${encodeURIComponent(pk.id)}">${icon('pickem')}打开预测页</a>
          <a class="tc-btn tc-btn-ghost tc-btn-sm" href="#/event/${encodeURIComponent(t.id)}">${icon('hall')}打开签表</a>
        </div>
      </div>
      <div class="tc-admin-actions">
        ${settled ? '' : `
          <button type="button" class="tc-btn tc-btn-sm tc-btn-ghost" data-mg-op="lock" data-mg-id="${esc(pk.id)}">${icon('lock')}立即锁盘</button>
          <button type="button" class="tc-btn tc-btn-sm tc-btn-soft" data-mg-op="simulate-results" data-mg-mode="seed" data-mg-id="${esc(pk.id)}">${icon('play')}模拟赛果（按种子）</button>
          <button type="button" class="tc-btn tc-btn-sm tc-btn-soft" data-mg-op="simulate-results" data-mg-mode="random" data-mg-id="${esc(pk.id)}">${icon('shuffle')}模拟赛果（随机）</button>
          <button type="button" class="tc-btn tc-btn-sm tc-btn-primary" data-mg-op="settle" data-mg-id="${esc(pk.id)}">${icon('trophy')}提前锁盘并结算</button>
        `}
        <button type="button" class="tc-btn tc-btn-sm tc-btn-ghost" data-mg-op="edit" data-mg-id="${esc(pk.id)}">${icon('edit')}修改设置/选项</button>
        <button type="button" class="tc-btn tc-btn-sm tc-btn-ghost" data-mg-op="reset" data-mg-id="${esc(pk.id)}">${icon('rotate')}重置预测并重开</button>
        ${pk.generated ? `<button type="button" class="tc-btn tc-btn-sm tc-btn-danger" data-mg-op="delete" data-mg-id="${esc(pk.id)}">${icon('trash')}删除赛事</button>` : ''}
      </div>
    </div>`;
  }).join('') : '<div class="tc-small tc-muted">还没有任何羽坛预言活动。用上方赛事生成器一键造一场测试赛，创建后会出现在这里。</div>';

  return `<section class="tc-card tc-manage-card" id="manageCard" data-testid="event-manager">
    <div class="tc-row-between" style="align-items:flex-start;gap:12px;flex-wrap:wrap">
      <div>
        <div class="tc-eyebrow">EVENT MANAGER · 赛事管理</div>
        <h2 class="tc-section-title" style="margin:4px 0 4px">${icon('admin')}全部赛事管理（${items.length}）</h2>
        <p class="tc-small tc-muted" style="margin:0">这里列出全部羽坛预言活动：可随时立即锁盘、模拟赛果、<b>提前锁盘并结算</b>、修改名称/截止时间/<b>是否发放纪念币</b>等选项、重置预测重开；赛事生成器创建的测试赛事还可以<b>删除赛事</b>。</p>
      </div>
      <span class="tc-badge tone-brand">管理员专用</span>
    </div>
    <div class="tc-manage-list">${list}</div>
  </section>`;
}

function openEditEventModal(root, ctx, btn) {
  const item = btn.closest('.tc-manage-item');
  const pkId = item?.dataset.managePk || '';
  const title = item?.dataset.mgTitle || '';
  const tourName = item?.dataset.mgTour || '';
  const lockIso = item?.dataset.mgLock || '';
  const settled = item?.dataset.mgSettled === '1';
  const coinAwards = item?.dataset.mgCoin !== '0';
  const unlisted = item?.dataset.mgUnlisted === '1';
  const allowEdit = item?.dataset.mgAllowEdit !== '0';
  const simMode = item?.dataset.mgSim === '1';
  const notice = item?.dataset.mgNotice || '';
  const toLocal = (iso) => {
    const d = new Date(iso);
    if (!iso || Number.isNaN(d.getTime())) return '';
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  openModal({
    html: `<div class="tc-modal-head">
        <div><div class="tc-modal-title">修改活动设置与选项</div><div class="tc-modal-sub">活动 <span class="tc-code">${esc(pkId)}</span>${settled ? ' · 已结算' : ''}</div></div>
        <button type="button" class="tc-modal-x" data-modal-close aria-label="关闭">${icon('x')}</button>
      </div>
      <form id="mgEditForm" autocomplete="off">
        <div class="tc-field"><label for="mgEditTour">赛事名称</label><input class="tc-input" id="mgEditTour" maxlength="80" value="${esc(tourName)}" required></div>
        <div class="tc-field"><label for="mgEditTitle">活动标题</label><input class="tc-input" id="mgEditTitle" maxlength="100" value="${esc(title)}" required></div>
        <div class="tc-field"><label for="mgEditLock">全部阶段预测截止时间（本地时间）</label><input class="tc-input" type="datetime-local" id="mgEditLock" value="${esc(toLocal(lockIso))}" ${settled ? 'disabled' : ''}></div>
        <div class="tc-field"><label for="mgEditNotice">活动提示文案（显示在预测页顶部，可留空）</label><textarea class="tc-textarea" id="mgEditNotice" maxlength="200" rows="2" placeholder="例如：Beta 测试赛，仅测试流程，不发放纪念币">${esc(notice)}</textarea></div>
        <div class="tc-gen-checks" style="margin:4px 0 10px">
          <label class="tc-gen-check"><input type="checkbox" id="mgEditCoins" ${coinAwards ? 'checked' : ''} ${settled ? 'disabled' : ''}><span>发放纪念币<small>关闭 = 只计分与排名，结算不写纪念币、不显示等级</small></span></label>
          <label class="tc-gen-check"><input type="checkbox" id="mgEditUnlisted" ${unlisted ? 'checked' : ''}><span>在羽坛预言列表隐藏<small>仅凭链接进入，管理台仍可见</small></span></label>
          <label class="tc-gen-check"><input type="checkbox" id="mgEditAllowEdit" ${allowEdit ? 'checked' : ''} ${settled ? 'disabled' : ''}><span>允许提交后修改预测<small>关闭 = 每阶段首次提交后锁定</small></span></label>
          <label class="tc-gen-check"><input type="checkbox" id="mgEditSim" ${simMode ? 'checked' : ''} ${settled ? 'disabled' : ''}><span>练习场模式<small>预测页显示练习场提示与快捷填充</small></span></label>
        </div>
        ${settled ? '<div class="tc-small tc-muted" style="margin:-4px 0 8px">活动已结算：仅可修改名称、提示文案与列表隐藏；截止时间、发币与预测规则请先「重置预测并重开」后再改。</div>' : ''}
        <div class="tc-form-err" id="mgEditErr"></div>
        <div class="tc-modal-actions">
          <button type="button" class="tc-btn tc-btn-ghost" data-modal-close>取消</button>
          <button type="submit" class="tc-btn tc-btn-primary">${icon('check')}保存修改</button>
        </div>
      </form>`,
    onMount(el) {
      el.querySelector('#mgEditForm').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const err = el.querySelector('#mgEditErr');
        const submit = el.querySelector('button[type="submit"]');
        const newTitle = el.querySelector('#mgEditTitle').value.trim();
        const newTour = el.querySelector('#mgEditTour').value.trim();
        if (!newTour) { err.textContent = '请填写赛事名称'; return; }
        if (!newTitle) { err.textContent = '请填写活动标题'; return; }
        const body = {
          action: 'update', pickemEventId: pkId, title: newTitle, tournamentName: newTour,
          notice: el.querySelector('#mgEditNotice').value.trim(),
          unlisted: el.querySelector('#mgEditUnlisted').checked,
          reason: '管理台：修改活动设置与选项'
        };
        if (!settled) {
          body.coinAwards = el.querySelector('#mgEditCoins').checked;
          body.allowEdit = el.querySelector('#mgEditAllowEdit').checked;
          body.simulationMode = el.querySelector('#mgEditSim').checked;
          const lockVal = el.querySelector('#mgEditLock').value;
          if (lockVal) {
            const d = new Date(lockVal);
            if (Number.isNaN(d.getTime())) { err.textContent = '截止时间格式不正确'; return; }
            body.lockAt = d.toISOString();
          }
        }
        submit.disabled = true;
        try {
          await api('/api/admin/events/generate', { method: 'POST', body });
          closeModal();
          toast('活动设置已更新', 'ok');
          await renderAdmin(root, ctx);
        } catch (e) {
          err.textContent = e.message || '保存失败';
          submit.disabled = false;
        }
      });
    }
  });
}

// ---------- 赛事卡片 ----------
function renderTournamentCard(t) {
  const discs = (t.disciplines || []).map(d => renderDisciplineBlock(t, d)).join('');
  return `<section class="tc-card tc-admin-card">
    <div class="tc-admin-card-head">
      <div>
        <div class="tc-admin-card-title">${esc(t.name)}</div>
        <div class="tc-admin-card-sub">${esc(t.level || '')} · ${esc([t.startDate, t.endDate].filter(Boolean).join(' ~ '))} · 来源 <span class="tc-code">${esc(t.sourceProvider)}</span> / <span class="tc-code">${esc(t.sourceEventId)}</span></div>
      </div>
      <div class="tc-row">${tournamentBadge(t.status, t.statusLabel)}${dataBadge(t.dataStatus, t.dataStatusLabel)}</div>
    </div>
    <div class="tc-admin-line">
      ${icon('clock')}最近同步：${t.lastSyncedAt ? esc(fmtDateTime(t.lastSyncedAt)) : '—'}
      · 来源更新：${t.sourceUpdatedAt ? esc(fmtDateTime(t.sourceUpdatedAt)) : '—'}
      ${t.lastSync ? `· 最近 run #${esc(t.lastSync.id)} ${esc(t.lastSync.status)}（${esc(t.lastSync.kind)}，${esc(fmtDateTime(t.lastSync.finishedAt))}）` : '· 暂无同步记录'}
    </div>
    ${t.lastSync && t.lastSync.error ? `<div class="tc-banner is-warn" style="margin-bottom:8px">${icon('alert')}<div>最近同步错误：${esc(t.lastSync.error)}</div></div>` : ''}
    <div class="tc-admin-actions">
      <button type="button" class="tc-btn tc-btn-sm tc-btn-ghost" data-sync-event="${esc(t.id)}">${icon('refresh')}同步源数据</button>
      ${t.dataStatus === 'demo' && t.status === 'IN_PROGRESS' ? `<button type="button" class="tc-btn tc-btn-sm tc-btn-soft" data-simulate-event="${esc(t.id)}">${icon('play')}模拟完赛并同步（演示）</button>` : ''}
    </div>
    ${discs}
  </section>`;
}

function renderDisciplineBlock(t, d) {
  const sum = d.matchesSummary || {};
  const chips = [
    sum.final ? `<span class="tc-chip">已确认 <b>${sum.final}</b></span>` : '',
    sum.revised ? `<span class="tc-chip">已修订 <b>${sum.revised}</b></span>` : '',
    sum.pending ? `<span class="tc-chip">待确认 <b>${sum.pending}</b></span>` : '',
    sum.live ? `<span class="tc-chip">进行中 <b>${sum.live}</b></span>` : '',
    sum.scheduled ? `<span class="tc-chip">未开始 <b>${sum.scheduled}</b></span>` : '',
    sum.void ? `<span class="tc-chip">取消 <b>${sum.void}</b></span>` : '',
    sum.bye ? `<span class="tc-chip">轮空 <b>${sum.bye}</b></span>` : ''
  ].filter(Boolean).join('');
  const versions = (d.versions || []).map(v => {
    const validationErrors = v.validation && Array.isArray(v.validation.errors) ? v.validation.errors : [];
    const statusTone = v.status === 'APPROVED' ? 'tone-ok' : v.status === 'IMPORTED' ? 'tone-info' : v.status === 'REVIEW_REQUIRED' ? 'tone-warn' : 'tone-muted';
    const statusLabel = v.status === 'APPROVED' ? '已发布' : v.status === 'IMPORTED' ? '待审核发布' : v.status === 'REVIEW_REQUIRED' ? '校验未通过' : v.status === 'SUPERSEDED' ? '已归档' : v.status;
    return `<div class="tc-version-row">
      <span class="tc-code">${esc(v.id)}</span>
      <span class="tc-badge ${statusTone} no-dot">${esc(statusLabel)}</span>
      <span>创建 ${esc(fmtDateTime(v.createdAt))}${v.approvedAt ? ' · 发布 ' + esc(fmtDateTime(v.approvedAt)) : ''}</span>
      ${validationErrors.length ? `<span style="color:#ffc76b">校验：${esc(validationErrors.join('；'))}</span>` : ''}
      ${v.canApprove ? `<button type="button" class="tc-btn tc-btn-sm tc-btn-primary" data-approve-version="${esc(v.id)}" data-event-id="${esc(t.id)}">${icon('check')}审核发布</button>` : ''}
    </div>`;
  }).join('') || '<div class="tc-small tc-muted">尚无签表版本</div>';

  const pending = (d.pendingMatches || []);
  const pendingHtml = pending.length ? `<div class="tc-pending-box">
    <div class="tc-pending-box-title">待确认赛果（${pending.length}）· 确认前不会进入结算</div>
    ${pending.map(m => {
      const a = m.sideA ? m.sideA.name : '待定';
      const b = m.sideB ? m.sideB.name : '待定';
      return `<div class="tc-pending-row">
        <div>${esc(m.roundName)} · 第 ${m.position + 1} 场：${esc(a)} <span class="tc-dim">vs</span> ${esc(b)} ${matchBadge(m.status, m.statusLabel)}</div>
        ${m.sideA && m.sideB ? `<button type="button" class="tc-btn tc-btn-sm tc-btn-ghost" data-confirm-match="1"
          data-event-id="${esc(t.id)}" data-match-id="${esc(m.matchId)}"
          data-match-label="${esc(m.roundName + ' · 第 ' + (m.position + 1) + ' 场')}"
          data-side-a-id="${esc(m.sideA.id)}" data-side-a-name="${esc(m.sideA.name)}"
          data-side-b-id="${esc(m.sideB.id)}" data-side-b-name="${esc(m.sideB.name)}"
          data-score="${esc(m.score || '')}">${icon('check')}确认赛果</button>` : '<span class="tc-small tc-muted">对阵未定，暂不可确认</span>'}
      </div>`;
    }).join('')}
  </div>` : '';

  let pkHtml = '';
  if (d.pickem) {
    const pk = d.pickem;
    const lastRun = pk.lastRun;
    pkHtml = `<div class="tc-admin-line" style="margin-top:12px">
      <span class="tc-tag">羽坛预言</span>
      <b>${esc(pk.title)}</b>
      ${pickemBadge(pk.status, pk.statusLabel)}
      <span>参与 <b>${esc(pk.participants || 0)}</b> 人</span>
      <span>规则版本 ${esc(pk.rulesetVersion)}</span>
      ${pk.settledAt ? `<span>结算于 ${esc(fmtDateTime(pk.settledAt))}</span>` : ''}
      ${lastRun ? `<span>最近 run #${esc(lastRun.id)} ${esc(lastRun.status)}${lastRun.summary && lastRun.summary.awarded != null ? ' · 新发 ' + esc(lastRun.summary.awarded) + ' 枚' : ''}</span>` : ''}
    </div>
    <div class="tc-admin-actions">
      <button type="button" class="tc-btn tc-btn-sm tc-btn-ghost" data-preview-pickem="${esc(pk.id)}" data-pickem-title="${esc(pk.title)}">${icon('databox')}结算预览</button>
      ${pk.status !== 'SETTLED' ? `<button type="button" class="tc-btn tc-btn-sm tc-btn-soft" data-admin-pk-op="simulate-results" data-admin-pk-id="${esc(pk.id)}">${icon('play')}一键模拟赛果（按种子）</button>
      <button type="button" class="tc-btn tc-btn-sm tc-btn-primary" data-admin-pk-op="settle" data-admin-pk-id="${esc(pk.id)}">${icon('trophy')}一键锁盘结算</button>` : ''}
      <button type="button" class="tc-btn tc-btn-sm tc-btn-ghost" data-admin-pk-op="reset" data-admin-pk-id="${esc(pk.id)}">${icon('rotate')}一键重置预测并重新开放</button>
      <span class="tc-small tc-muted">管理员操作：模拟赛果会自动锁盘；重置会清空预测/成绩/纪念币</span>
    </div>`;
  } else {
    pkHtml = `<div class="tc-admin-line" style="margin-top:12px"><span class="tc-tag">羽坛预言</span><span class="tc-muted">尚未发布预测活动</span></div>`;
  }

  return `<div class="tc-admin-disc">
    <div class="tc-admin-disc-title">
      ${esc(d.label)} · ${esc(d.drawSize)} ${d.format === 'group_knockout' ? '人 · 小组赛 + 淘汰赛' : (d.format === 'team_league_knockout' ? '队 · 联赛 + 淘汰赛' : '签')}
      ${d.currentDrawVersionId ? `<span class="tc-badge tone-ok no-dot">当前签表 ${esc(d.currentDrawVersionId)}</span>` : '<span class="tc-badge tone-warn no-dot">尚未发布签表</span>'}
      ${chips}
    </div>
    <div class="tc-version-list">${versions}</div>
    ${pendingHtml}
    ${pkHtml}
  </div>`;
}

function renderAudit(logs) {
  if (!logs.length) return `<div class="tc-card tc-empty"><div class="tc-empty-title">暂无审计记录</div></div>`;
  return `<div class="tc-audit-list">${logs.map(a => `<div class="tc-audit-row">
    <span class="tc-audit-time">${esc(fmtDateTime(a.createdAt))}</span>
    <span class="tc-audit-actor">${esc(a.actorName || 'system')}</span>
    <span class="tc-audit-action">${esc(a.action)} <span class="tc-dim">${esc(a.targetType || '')} ${esc(a.targetId || '')}</span></span>
    <span class="tc-audit-reason">${esc(a.reason || '—')}</span>
  </div>`).join('')}</div>`;
}

function renderSyncRuns(runs) {
  if (!runs.length) return `<div class="tc-small tc-muted">暂无同步记录</div>`;
  return `<div class="tc-table-wrap"><table class="tc-table">
    <thead><tr><th>#</th><th>来源</th><th>类型</th><th>状态</th><th>触发人</th><th>完成时间</th><th>摘要</th></tr></thead>
    <tbody>${runs.map(r => `<tr>
      <td class="tc-mono">${esc(r.id)}</td><td>${esc(r.provider)}</td><td>${esc(r.kind)}</td>
      <td>${esc(r.status)}</td><td>${esc(r.triggeredBy || '—')}</td><td class="tc-mono">${esc(fmtDateTime(r.finishedAt))}</td>
      <td class="tc-dim">${esc(r.error || summarizeSync(r.summary))}</td>
    </tr>`).join('')}</tbody>
  </table></div>`;
}

function summarizeSync(sum) {
  if (!sum) return '—';
  const parts = [];
  if (Array.isArray(sum.drawVersions) && sum.drawVersions.length) parts.push(sum.drawVersions.map(v => v.action + ':' + (v.status || '')).join(','));
  if (Array.isArray(sum.results) && sum.results.length) parts.push(sum.results.map(r => r.applied ? `赛果+${r.changed || 0}` : '赛果未应用:' + (r.reason || '')).join(','));
  if (sum.conflicts) parts.push('冲突 ' + sum.conflicts);
  return parts.join(' · ') || '无变化';
}

function renderSettlementRuns(runs) {
  if (!runs.length) return `<div class="tc-small tc-muted">暂无结算记录</div>`;
  return `<div class="tc-table-wrap"><table class="tc-table">
    <thead><tr><th>#</th><th>活动</th><th>状态</th><th>操作人</th><th>输入 hash</th><th>完成时间</th><th>摘要</th></tr></thead>
    <tbody>${runs.map(r => `<tr>
      <td class="tc-mono">${esc(r.id)}</td><td>${esc(r.pickemEventId)}</td><td>${esc(r.status)}</td>
      <td>${esc(r.ranBy)}</td><td class="tc-code">${esc(shortHash(r.inputHash))}</td>
      <td class="tc-mono">${esc(fmtDateTime(r.finishedAt))}</td>
      <td class="tc-dim">${esc(r.summary ? `用户 ${r.summary.users || 0} · 新发 ${r.summary.awarded || 0} 枚${r.summary.correction ? ' · 更正' : ''}` : (r.triggerReason || '—'))}</td>
    </tr>`).join('')}</tbody>
  </table></div>`;
}

// ---------- 确认赛果弹窗 ----------
function openConfirmResultModal(root, ctx, ds) {
  const { eventId, matchId, matchLabel, sideAId, sideAName, sideBId, sideBName } = ds;
  openModal({
    html: `
      <div class="tc-modal-head">
        <div><div class="tc-modal-title">确认 / 修订赛果</div><div class="tc-modal-sub">${esc(matchLabel || '')} · 仅对来源未确认或需要修订的场次操作</div></div>
        <button type="button" class="tc-modal-x" data-modal-close aria-label="关闭">${icon('x')}</button>
      </div>
      <form id="confirmForm" autocomplete="off">
        <div class="tc-sub-confirm">
          <div>
            <div class="tc-field-label" style="margin-bottom:6px">最终胜者</div>
            <div class="tc-radio-row" id="winnerRow">
              <label class="tc-radio-pill"><input type="radio" name="winner" value="${esc(sideAId)}" checked><span>${esc(sideAName)}</span></label>
              <label class="tc-radio-pill"><input type="radio" name="winner" value="${esc(sideBId)}"><span>${esc(sideBName)}</span></label>
            </div>
          </div>
          <div class="tc-row" style="gap:10px">
            <div class="tc-field" style="flex:1;min-width:150px;margin:0">
              <label for="confirmStatus">赛果状态</label>
              <select class="tc-select" id="confirmStatus">
                <option value="FINAL|normal">正常完赛（FINAL）</option>
                <option value="FINAL|walkover">对手退赛 / 弃权（FINAL · walkover）</option>
                <option value="FINAL|retired">中途退赛（FINAL · retired）</option>
                <option value="VOID|void">取消 / 无赛果（VOID，不计分）</option>
              </select>
            </div>
            <div class="tc-field" style="flex:1;min-width:150px;margin:0">
              <label for="confirmScore">比分（可选）</label>
              <input class="tc-input" id="confirmScore" maxlength="120" placeholder="例：21-18 21-19" value="">
            </div>
          </div>
          <div class="tc-field" style="margin:0">
            <label for="confirmReason">操作原因（必填，写入审计日志）</label>
            <textarea class="tc-textarea" id="confirmReason" maxlength="500" placeholder="例：核对来源后确认半决赛赛果；或说明修订依据" required></textarea>
          </div>
          <div class="tc-form-err" id="confirmErr"></div>
        </div>
        <div class="tc-modal-actions">
          <button type="button" class="tc-btn tc-btn-ghost" data-modal-close>取消</button>
          <button type="submit" class="tc-btn tc-btn-primary" id="confirmSubmit">${icon('check')}提交赛果</button>
        </div>
      </form>`,
    onMount(el) {
      const form = el.querySelector('#confirmForm');
      const statusSel = el.querySelector('#confirmStatus');
      const winnerRow = el.querySelector('#winnerRow');
      const err = el.querySelector('#confirmErr');
      statusSel.addEventListener('change', () => {
        const isVoid = statusSel.value.startsWith('VOID');
        winnerRow.style.opacity = isVoid ? '.45' : '1';
        winnerRow.querySelectorAll('input').forEach(i => { i.disabled = isVoid; });
      });
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const reason = el.querySelector('#confirmReason').value.trim();
        if (!reason) { err.textContent = '请填写操作原因'; return; }
        const [status, resolution] = statusSel.value.split('|');
        const winnerInput = el.querySelector('input[name="winner"]:checked');
        const body = {
          status, resolution,
          winnerEntityId: status === 'VOID' ? undefined : (winnerInput ? winnerInput.value : undefined),
          score: el.querySelector('#confirmScore').value.trim() || undefined,
          reason
        };
        const btn = el.querySelector('#confirmSubmit');
        btn.disabled = true; btn.innerHTML = '<span class="tc-spinner" style="width:14px;height:14px"></span>提交中…';
        try {
          const res = await api(`/api/admin/events/${encodeURIComponent(eventId)}/results/${encodeURIComponent(matchId)}/confirm`, { method: 'POST', body });
          closeModal();
          toast(res.changed ? `赛果已确认（${res.match.status}）` : '赛果无变化', 'ok');
          await renderAdmin(root, ctx);
        } catch (e) {
          err.textContent = e.message || '提交失败';
          btn.disabled = false; btn.innerHTML = `${icon('check')}提交赛果`;
        }
      });
    }
  });
}

// ---------- 结算预览 / 执行弹窗 ----------
async function openSettlementPreviewModal(root, ctx, pickemEventId) {
  openModal({
    className: 'is-wide',
    html: `<div class="tc-page-loading" style="padding:34px 10px"><span class="tc-spinner"></span>正在生成只读结算预览…</div>`
  });
  let preview;
  try {
    preview = await api(`/api/admin/pickem/${encodeURIComponent(pickemEventId)}/settlement-preview`, { method: 'POST', body: {} });
  } catch (e) {
    const data = e.data || {};
    const pending = Array.isArray(data.pending) ? data.pending : [];
    const conflicts = Array.isArray(data.conflicts) ? data.conflicts : [];
    const unresolved = Array.isArray(data.unresolved) ? data.unresolved : [];
    openModal({
      html: `
        <div class="tc-modal-head">
          <div><div class="tc-modal-title">暂不可结算</div><div class="tc-modal-sub">${esc(e.code || '')}</div></div>
          <button type="button" class="tc-modal-x" data-modal-close aria-label="关闭">${icon('x')}</button>
        </div>
        <div class="tc-banner is-warn" style="margin-bottom:10px">${icon('alert')}<div>${esc(e.message)}</div></div>
        ${pending.length ? `<div class="tc-small tc-muted" style="margin-bottom:6px">待确认场次（${pending.length}）：</div><div class="tc-row">${pending.map(p => `<span class="tc-code">${Number(p.round) === 0 ? '小组赛' : 'R' + esc(p.round)} · 第 ${Number(p.position) + 1} 场 · ${esc(p.status)}</span>`).join('')}</div>` : ''}
        ${conflicts.length ? `<div class="tc-small tc-muted" style="margin:12px 0 6px">开放中的阻断性冲突（${conflicts.length}）：</div>${conflicts.map(c => `<div class="tc-small" style="margin-bottom:4px">#${esc(c.id)} ${esc(c.kind)} · ${esc(c.value_b || c.field || '')}</div>`).join('')}` : ''}
        ${unresolved.length ? `<div class="tc-small tc-muted" style="margin:12px 0 6px">未映射实体（${unresolved.length}）：</div><div class="tc-row">${unresolved.map(u => `<span class="tc-code">${esc(u.external_id || u.externalId || '')}</span>`).join('')}</div>` : ''}
        <div class="tc-modal-actions"><button type="button" class="tc-btn tc-btn-ghost" data-modal-close>知道了</button></div>`
    });
    return;
  }

  const users = preview.users || [];
  const newAwards = preview.newAwards || [];
  const thresholds = preview.thresholds || [];
  const coinRule = preview.coinRule && preview.coinRule.mode === 'cs_stage_pass' ? preview.coinRule : null;
  const rows = users.map(u => `<tr>
    <td>${esc(u.username)}</td>
    <td class="tc-mono"><b>${esc(u.score)}</b> / ${esc(u.maxScore)}</td>
    <td>${tierBadge(u.tier, u.tier ? tierLabel(u.tier) : null)}</td>
    <td class="tc-mono">${u.previousScore == null ? '<span class="tc-dim">新</span>' : esc(u.previousScore) + (u.changed ? ' →' : '')}${u.previousScore != null && u.changed ? ' <b>' + esc(u.score) + '</b>' : ''}</td>
    <td>${u.award ? (u.award.isNew ? `<span class="tc-badge tone-gold no-dot">新发 ${esc(u.award.name)}</span>` : `<span class="tc-dim">已发放</span>`) : '<span class="tc-dim">—</span>'}</td>
  </tr>`).join('');

  const html = `
    <div class="tc-modal-head">
      <div>
        <div class="tc-modal-title">结算预览 <span class="tc-small tc-dim" style="font-weight:500">${esc(preview.tournament ? preview.tournament.name : '')}</span></div>
        <div class="tc-modal-sub">只读预览，不写入成绩或纪念币；确认后才会执行结算。</div>
      </div>
      <button type="button" class="tc-modal-x" data-modal-close aria-label="关闭">${icon('x')}</button>
    </div>
    <div class="tc-settle-summary">
      <span class="tc-chip">参与用户 <b>${esc(preview.summary.users)}</b></span>
      <span class="tc-chip">理论满分 <b>${esc(preview.maxScore)}</b></span>
      <span class="tc-chip">新发纪念币 <b>${esc(preview.summary.newAwards)}</b></span>
      <span class="tc-chip">规则版本 <b>${esc(preview.rulesetVersion)}</b></span>
      <span class="tc-chip">输入 hash <b class="tc-code">${esc(shortHash(preview.inputHash))}</b></span>
    </div>
    ${preview.alreadySettled ? `<div class="tc-banner is-ok" style="margin-bottom:10px">${icon('check')}<div>相同输入 hash 与规则版本的结算已完成（run #${esc(preview.existingRunId)}）。重复执行不会重复记账或重复发放纪念币。</div></div>` : ''}
    ${preview.coinAwards === false ? `<div class="tc-banner is-warn" style="margin-bottom:10px">${icon('alert')}<div>本活动设置为「不发放纪念币」：结算只写分数与排名，不计算等级、不生成或发放任何纪念币。</div></div>` : ''}
    <div class="tc-row" style="gap:6px;margin-bottom:8px">${preview.coinAwards === false
      ? '<span class="tc-threshold">本活动 <b>不发放纪念币</b></span>'
      : (coinRule
        ? coinRule.stages.map(s => `<span class="tc-threshold">${esc(s.name)} <b>过半过关</b></span>`).join('') + '<span class="tc-threshold">过关 1/2/3 → <b>银/金/钻</b></span>'
        : thresholds.map(t => `<span class="tc-threshold">${esc(t.label)} ≥ <b>${esc(t.min)}</b></span>`).join(''))}</div>
    <div class="tc-table-wrap"><table class="tc-settle-table">
      <thead><tr><th>玩家</th><th>预测得分</th><th>等级</th><th>分数变化</th><th>纪念币</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="5" class="tc-dim">暂无成绩</td></tr>'}</tbody>
    </table></div>
    ${newAwards.length ? `<div style="margin-top:12px"><div class="tc-eyebrow" style="margin-bottom:6px">本次将发放（${newAwards.length}）</div><div class="tc-award-list">${newAwards.map(a => `<div class="tc-award-item">${tierBadge(a.tier, tierLabel(a.tier))}<span>${esc(a.username)} · ${esc(a.name)}</span></div>`).join('')}</div></div>` : ''}
    <div class="tc-divider"></div>
    <div class="tc-field" style="margin-bottom:8px">
      <label for="settleReason">执行原因（执行时必填，写入审计日志）</label>
      <textarea class="tc-textarea" id="settleReason" maxlength="500" placeholder="例：演示：冬季经典赛赛果确认完毕，执行结算"></textarea>
    </div>
    <div class="tc-form-err" id="settleErr"></div>
    <div class="tc-modal-actions">
      <button type="button" class="tc-btn tc-btn-ghost" data-modal-close>关闭</button>
      <button type="button" class="tc-btn tc-btn-primary" id="settleExecuteBtn" ${preview.alreadySettled ? 'disabled' : ''}>${icon('check')}${preview.alreadySettled ? '已完成结算（幂等）' : '执行结算并发放'}</button>
    </div>`;

  // 支持重绘（执行后切换成结果视图）
  const modal = openModal({
    className: 'is-wide',
    html,
    onMount(el) {
      const btn = el.querySelector('#settleExecuteBtn');
      const err = el.querySelector('#settleErr');
      if (!btn) return;
      btn.addEventListener('click', async () => {
        const reason = el.querySelector('#settleReason').value.trim();
        if (!reason) { err.textContent = '执行结算必须填写操作原因'; el.querySelector('#settleReason').focus(); return; }
        err.textContent = '';
        btn.disabled = true; btn.innerHTML = '<span class="tc-spinner" style="width:14px;height:14px"></span>正在结算…';
        try {
          const res = await api(`/api/admin/pickem/${encodeURIComponent(pickemEventId)}/settlement-execute`, { method: 'POST', body: { reason } });
          const awarded = res.awarded || [];
          openModal({
            className: 'is-wide',
            html: `
              <div class="tc-modal-head">
                <div><div class="tc-modal-title">${res.idempotent ? '已完成过相同结算（幂等）' : '结算完成'}</div><div class="tc-modal-sub">run #${esc(res.runId)} · 输入 hash <span class="tc-code">${esc(shortHash(res.inputHash))}</span></div></div>
                <button type="button" class="tc-modal-x" data-modal-close aria-label="关闭">${icon('x')}</button>
              </div>
              <div class="tc-banner is-ok">${icon('check')}<div>${res.idempotent ? '该输入已存在成功结算 run，本次没有新增积分或纪念币。' : `已写入 ${preview.summary.users} 名玩家成绩，新发 ${awarded.length} 枚纪念币。重复执行或赛果修订不会重复发放已发纪念币。`}</div></div>
              ${awarded.length ? `<div class="tc-award-list" style="margin-top:12px">${awarded.map(a => `<div class="tc-award-item">${tierBadge(a.tier, tierLabel(a.tier))}<span>${esc(a.username)} · ${esc(a.definitionId)}</span></div>`).join('')}</div>` : ''}
              <div class="tc-modal-actions"><button type="button" class="tc-btn tc-btn-primary" id="settleDone">完成</button></div>`,
            onMount(el2) {
              el2.querySelector('#settleDone').addEventListener('click', async () => {
                closeModal();
                await renderAdmin(root, ctx);
              });
            }
          });
        } catch (e) {
          err.textContent = e.message || '结算失败';
          btn.disabled = false; btn.innerHTML = `${icon('check')}执行结算并发放`;
        }
      });
    }
  });
  return modal;
}

// ---------- 冲突处理弹窗 ----------
function openResolveConflictModal(root, ctx, conflictId) {
  openModal({
    html: `
      <div class="tc-modal-head">
        <div><div class="tc-modal-title">处理数据冲突 #${esc(conflictId)}</div><div class="tc-modal-sub">请写明核对依据与处理结论；处理后该冲突不再阻断结算。</div></div>
        <button type="button" class="tc-modal-x" data-modal-close aria-label="关闭">${icon('x')}</button>
      </div>
      <form id="conflictForm" autocomplete="off">
        <div class="tc-field"><label for="conflictResolution">处理结论（必填）</label><textarea class="tc-textarea" id="conflictResolution" maxlength="500" placeholder="例：已向来源核对，来源字段错误，等待修正后重新同步" required></textarea></div>
        <div class="tc-field"><label for="conflictReason">操作原因（必填）</label><input class="tc-input" id="conflictReason" maxlength="300" placeholder="写入审计日志的原因" required></div>
        <div class="tc-form-err" id="conflictErr"></div>
        <div class="tc-modal-actions"><button type="button" class="tc-btn tc-btn-ghost" data-modal-close>取消</button><button type="submit" class="tc-btn tc-btn-primary">${icon('check')}标记为已处理</button></div>
      </form>`,
    onMount(el) {
      const form = el.querySelector('#conflictForm');
      const err = el.querySelector('#conflictErr');
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const resolution = el.querySelector('#conflictResolution').value.trim();
        const reason = el.querySelector('#conflictReason').value.trim();
        if (!resolution || !reason) { err.textContent = '处理结论与操作原因均必填'; return; }
        try {
          await api(`/api/admin/events/conflicts/${conflictId}/resolve`, { method: 'POST', body: { resolution, reason } });
          closeModal(); toast('冲突已处理并写入审计', 'ok');
          await renderAdmin(root, ctx);
        } catch (e) { err.textContent = e.message || '处理失败'; }
      });
    }
  });
}

// ---------- 未映射实体处理弹窗 ----------
function openResolveUnresolvedModal(root, ctx, unresolvedId) {
  openModal({
    html: `
      <div class="tc-modal-head">
        <div><div class="tc-modal-title">建立实体映射 #${esc(unresolvedId)}</div><div class="tc-modal-sub">将来源外部 ID 映射到内部实体 ID；映射后需重新同步，签表才会进入校验发布流程。</div></div>
        <button type="button" class="tc-modal-x" data-modal-close aria-label="关闭">${icon('x')}</button>
      </div>
      <form id="unresolvedForm" autocomplete="off">
        <div class="tc-field"><label for="unresolvedEntity">目标内部实体 ID（必填）</label><input class="tc-input" id="unresolvedEntity" maxlength="80" placeholder="例：fy-1256" required></div>
        <div class="tc-field"><label for="unresolvedReason">操作原因（必填）</label><input class="tc-input" id="unresolvedReason" maxlength="300" placeholder="例：核对中羽在线球员页后确认对应关系" required></div>
        <div class="tc-form-err" id="unresolvedErr"></div>
        <div class="tc-modal-actions"><button type="button" class="tc-btn tc-btn-ghost" data-modal-close>取消</button><button type="submit" class="tc-btn tc-btn-primary">${icon('check')}建立映射</button></div>
      </form>`,
    onMount(el) {
      const form = el.querySelector('#unresolvedForm');
      const err = el.querySelector('#unresolvedErr');
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const entityId = el.querySelector('#unresolvedEntity').value.trim();
        const reason = el.querySelector('#unresolvedReason').value.trim();
        if (!entityId || !reason) { err.textContent = '目标实体 ID 与操作原因均必填'; return; }
        try {
          await api(`/api/admin/events/unresolved/${unresolvedId}/resolve`, { method: 'POST', body: { entityId, reason } });
          closeModal(); toast('已建立映射并写入审计；请重新同步该赛事', 'ok');
          await renderAdmin(root, ctx);
        } catch (e) { err.textContent = e.message || '建立映射失败'; }
      });
    }
  });
}

// ---------- 赛事生成器（Beta 一键造赛控制台） ----------
const GEN_TEAM_NAMES = ['中国','日本','韩国','印度尼西亚','丹麦','马来西亚','泰国','中国台北','印度','法国','英格兰','德国','中国香港','荷兰','加拿大','新加坡','美国','西班牙','捷克','乌克兰','澳大利亚','埃及','阿尔及利亚','巴西'];
function genDefaultDates() {
  const pad = (n) => String(n).padStart(2, '0');
  const d = new Date();
  const iso = (x) => x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate());
  const end = new Date(d.getTime() + 6 * 86400000);
  const lock = new Date(d.getTime() + 86400000);
  lock.setHours(20, 0, 0, 0);
  return { start: iso(d), end: iso(end), lock: iso(lock) + 'T' + pad(lock.getHours()) + ':' + pad(lock.getMinutes()) };
}
function renderGeneratorSection() {
  const dd = genDefaultDates();
  return `<section class="tc-card tc-gen-card" id="genCard" data-testid="event-generator">
    <div class="tc-row-between" style="align-items:flex-start;gap:12px;flex-wrap:wrap">
      <div>
        <div class="tc-eyebrow">EVENT GENERATOR · BETA 测试造赛</div>
        <h2 class="tc-section-title" style="margin:4px 0 4px">${icon('spark')}赛事生成器（一键造赛控制台）</h2>
        <p class="tc-small tc-muted" style="margin:0">指定球员/队伍 → 一键生成签表并发布「羽坛预言」；支持随机抽签、自定义截止时间、一键模拟赛果、一键锁盘结算、一键重置预测。纪念币照搬 CS 式阶段过关：提交即铜羽，每阶段猜对一半过关。</p>
      </div>
      <span class="tc-badge tone-brand">管理员专用</span>
    </div>
    <div class="tc-gen-grid">
      <label class="tc-gen-field"><span>赛事名称</span><input class="tc-input" id="genName" maxlength="80" placeholder="例如：2027 羽一把粉丝测试赛"></label>
      <label class="tc-gen-field"><span>赛事级别</span><select class="tc-select" id="genLevel"><option>超级1000</option><option>超级750</option><option selected>超级500</option><option>国际挑战赛</option><option>自定义赛事</option></select></label>
      <label class="tc-gen-field"><span>赛制</span><select class="tc-select" id="genFormat"><option value="knockout">单败淘汰（32/64 签）</option><option value="group_knockout">小组赛制（48 人 · 16 组×3）</option><option value="team_league_knockout">团体赛制（24 队 · 3 组×8）</option></select></label>
      <label class="tc-gen-field"><span>签表人数</span><select class="tc-select" id="genDrawSize"><option value="32" selected>32 签（32强 / 16强 / 8强起 三阶段）</option><option value="64">64 签（64强32强 / 16强 / 8强起 三阶段）</option></select></label>
      <label class="tc-gen-field"><span>开始日期</span><input class="tc-input" type="date" id="genStart" value="${dd.start}"></label>
      <label class="tc-gen-field"><span>结束日期</span><input class="tc-input" type="date" id="genEnd" value="${dd.end}"></label>
      <label class="tc-gen-field"><span>举办城市</span><input class="tc-input" id="genCity" maxlength="40" placeholder="如 上海"></label>
      <label class="tc-gen-field"><span>预测截止（全部阶段统一）</span><input class="tc-input" type="datetime-local" id="genLockAt" value="${dd.lock}"></label>
      <label class="tc-gen-field"><span>落位方式</span><select class="tc-select" id="genSeedMode"><option value="order">按我选的顺序（种子 1..N）</option><option value="random">随机抽签（一键随机落位）</option></select></label>
      <label class="tc-gen-field"><span>生成时赛果</span><select class="tc-select" id="genResultMode"><option value="none">不生成（稍后一键模拟）</option><option value="seed">按种子生成（强队胜）</option><option value="random">随机生成赛果</option></select></label>
      <label class="tc-gen-field"><span>模式</span><select class="tc-select" id="genSim"><option value="1">练习场（可一键模拟结算）</option><option value="0">正式（按截止时间锁定）</option></select></label>
      <label class="tc-gen-field"><span>审计原因</span><input class="tc-input" id="genReason" maxlength="120" value="Beta 测试赛事生成"></label>
      <label class="tc-gen-field tc-gen-full"><span>活动提示文案（可选，显示在预测页顶部）</span><input class="tc-input" id="genNotice" maxlength="200" placeholder="例如：Beta 测试赛，仅测试流程，不发放纪念币"></label>
      <div class="tc-gen-field tc-gen-full"><span>活动选项（创建后仍可在下方「全部赛事管理 → 修改设置/选项」调整）</span>
        <div class="tc-gen-checks">
          <label class="tc-gen-check"><input type="checkbox" id="genCoinAwards" checked><span>发放纪念币<small>关闭 = 本活动不发币，只计分与排名</small></span></label>
          <label class="tc-gen-check"><input type="checkbox" id="genUnlisted"><span>在羽坛预言列表隐藏<small>仅凭链接进入，管理台仍可见</small></span></label>
          <label class="tc-gen-check"><input type="checkbox" id="genAllowEdit" checked><span>允许提交后修改预测<small>关闭 = 每阶段首次提交后锁定</small></span></label>
        </div>
      </div>
    </div>
    <div id="genPickerWrap"></div>
    <div class="tc-gen-actions">
      <button type="button" class="tc-btn tc-btn-ghost tc-btn-sm" id="genShuffle">${icon('shuffle')}随机排序</button>
      <button type="button" class="tc-btn tc-btn-ghost tc-btn-sm" id="genAutoPick">${icon('spark')}按排名一键选满</button>
      <button type="button" class="tc-btn tc-btn-ghost tc-btn-sm" id="genClearPick">${icon('eraser')}清空选择</button>
      <button type="button" class="tc-btn tc-btn-primary" id="genCreate">${icon('play')}一键生成并发布</button>
    </div>
    <div id="genResult"></div>
  </section>`;
}

function setupGenerator(root, ctx) {
  const card = root.querySelector('#genCard');
  if (!card) return;
  const $ = (id) => card.querySelector('#' + id);
  const wrap = $('genPickerWrap');
  const resultEl = $('genResult');
  const formatEl = $('genFormat');
  const sizeEl = $('genDrawSize');
  const state = { players: null, selected: [], filter: '', statusFilter: '', loadErr: '', busy: false };
  const decodeData = (b64) => {
    const KEY = 'fuyiba2026';
    const bin = atob(String(b64 || '').trim());
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) ^ KEY.charCodeAt(i % KEY.length);
    return JSON.parse(new TextDecoder('utf-8').decode(bytes));
  };
  const needCount = () => {
    const f = formatEl.value;
    if (f === 'group_knockout') return 48;
    if (f === 'team_league_knockout') return 24;
    return Number(sizeEl.value) || 32;
  };
  const syncSizeControl = () => {
    const f = formatEl.value;
    if (f === 'knockout') { sizeEl.disabled = false; sizeEl.value = sizeEl.value || '32'; }
    else { sizeEl.disabled = true; sizeEl.value = f === 'group_knockout' ? '48' : '24'; }
  };
  async function ensurePlayers() {
    if (state.players || state.busy) return;
    state.busy = true;
    renderPicker();
    try {
      const r = await fetch('/players.dat.json', { cache: 'default' });
      if (!r.ok) throw new Error('players.dat.json HTTP ' + r.status);
      const all = decodeData(await r.text());
      const arr = Array.isArray(all) ? all : [];
      state.players = arr.filter(p => Array.isArray(p.discipline) && p.discipline.includes('男单'))
        .map(p => ({ sid: p._sid, name: p.name, nameEn: p.nameEn || '', country: p.association || '', rank: p.highestRank, status: p.status || '' }))
        .sort((a, b) => (a.rank != null ? a.rank : 9999) - (b.rank != null ? b.rank : 9999) || String(a.name).localeCompare(String(b.name), 'zh'));
    } catch (e) {
      state.players = [];
      state.loadErr = e.message || '球员库加载失败';
    }
    state.busy = false;
    renderPicker();
  }
  function renderPicker() {
    if (!wrap) return;
    const f = formatEl.value;
    if (f === 'team_league_knockout') {
      const cur = $('genTeams') ? $('genTeams').value : GEN_TEAM_NAMES.join('\n');
      wrap.innerHTML = `<div class="tc-gen-field tc-gen-full">
        <span>参赛队伍（每行一个，需 24 支；可自由改成任意国家/地区名）</span>
        <textarea class="tc-textarea" id="genTeams" rows="8">${esc(cur)}</textarea>
        <div class="tc-small tc-muted" id="genCountTip"></div>
      </div>`;
      const ta = $('genTeams');
      const updateTip = () => {
        const n = ta.value.split(/\n|,/).map(s => s.trim()).filter(Boolean).length;
        const tip = $('genCountTip');
        if (tip) tip.textContent = '当前 ' + n + ' 支（需要 24 支）' + (n === 24 ? ' · 可开始生成' : '');
      };
      ta.addEventListener('input', updateTip);
      updateTip();
      return;
    }
    const need = needCount();
    const q = state.filter.trim().toLowerCase();
    const allPlayers = state.players || [];
    const activeCount = allPlayers.filter(p => p.status === '在役').length;
    const retiredCount = allPlayers.filter(p => p.status === '退役').length;
    const list = allPlayers
      .filter(p => !state.statusFilter || p.status === state.statusFilter)
      .filter(p => !q || String(p.name).toLowerCase().includes(q) || String(p.nameEn).toLowerCase().includes(q));
    const selHtml = state.selected.length
      ? state.selected.map((p, i) => `<button type="button" class="tc-gen-sel-chip" data-gen-remove="${i}" title="点击移除"><span>${i + 1}</span>${esc(p.name)}<em>×</em></button>`).join('')
      : '<span class="tc-dim tc-small">尚未选择球员：从下方搜索点选，或点「按排名一键选满」</span>';
    const grid = state.loadErr
      ? '<div class="tc-dim tc-small">球员库加载失败：' + esc(state.loadErr) + '</div>'
      : (!state.players ? '<div class="tc-dim tc-small">正在加载球员库…</div>' : (list.length ? list.map(p => {
        const idx = state.selected.findIndex(x => x.sid === p.sid);
        return `<button type="button" class="tc-gen-player${idx >= 0 ? ' is-selected' : ''}" data-gen-pick="${esc(p.sid)}"><span class="tc-tseed">${p.rank != null ? esc(p.rank) : '·'}</span><span class="tc-gen-player-name">${esc(p.name)}</span>${idx >= 0 ? '<em>#' + (idx + 1) + '</em>' : ''}</button>`;
      }).join('') : '<div class="tc-dim tc-small">没有匹配的男单球员</div>'));
    wrap.innerHTML = `<div class="tc-gen-picker">
      <div class="tc-gen-picker-head">
        <div class="tc-row" style="gap:8px;flex-wrap:wrap;align-items:center">
          <select class="tc-select tc-gen-status-select" id="genStatusFilter" aria-label="球员状态分类">
            <option value=""${state.statusFilter === '' ? ' selected' : ''}>全部状态（${allPlayers.length}）</option>
            <option value="在役"${state.statusFilter === '在役' ? ' selected' : ''}>现役（${activeCount}）</option>
            <option value="退役"${state.statusFilter === '退役' ? ' selected' : ''}>退役（${retiredCount}）</option>
          </select>
          <input class="tc-input" id="genSearch" style="max-width:220px" placeholder="搜索球员名（男单）" value="${esc(state.filter)}">
          <span class="tc-chip">当前列表 <b>${list.length}</b> 人 · 已选 <b>${state.selected.length}</b> / ${need}</span>
        </div>
        <div class="tc-gen-selected">${selHtml}</div>
      </div>
      <div class="tc-gen-player-grid">${grid}</div>
    </div>`;
    const statusSel = $('genStatusFilter');
    if (statusSel) {
      statusSel.addEventListener('change', () => {
        state.statusFilter = statusSel.value;
        renderPicker();
      });
    }
    const search = $('genSearch');
    if (search) {
      search.addEventListener('input', () => {
        state.filter = search.value;
        renderPicker();
        const s2 = $('genSearch');
        if (s2) { s2.focus(); try { s2.setSelectionRange(s2.value.length, s2.value.length); } catch (e) {} }
      });
    }
  }
  function renderGenResult(res) {
    if (!resultEl) return;
    const fmtLabel = res.format === 'group_knockout' ? '小组赛制 48 人' : (res.format === 'team_league_knockout' ? '团体赛制 24 队' : ('单败淘汰 ' + res.drawSize + ' 签'));
    resultEl.innerHTML = `<div class="tc-gen-result" data-testid="gen-result" data-pickem-id="${esc(res.pickemEventId || '')}">
      <div class="tc-row-between" style="gap:8px;flex-wrap:wrap">
        <b>${icon('check')} 已生成：${esc(res.title || '')}</b>
        <span class="tc-tag">${esc(fmtLabel)}</span>
      </div>
      <div class="tc-small tc-muted">赛事 ID <span class="tc-code">${esc(res.tournamentId || '')}</span> · 活动 ID <span class="tc-code">${esc(res.pickemEventId || '')}</span>${res.matchCount ? ' · 场次 ' + esc(res.matchCount) : ''}${res.lockAt ? ' · 截止 ' + esc(fmtDateTime(res.lockAt)) : ''}</div>
      <div class="tc-gen-result-links">
        ${res.pickemUrl ? `<a class="tc-btn tc-btn-primary tc-btn-sm" href="${esc(res.pickemUrl)}" target="_blank" rel="noopener">${icon('pickem')}打开预测页</a>` : ''}
        ${res.eventUrl ? `<a class="tc-btn tc-btn-ghost tc-btn-sm" href="${esc(res.eventUrl)}" target="_blank" rel="noopener">${icon('hall')}打开赛事与签表</a>` : ''}
        ${res.pickemEventId ? `
          <button type="button" class="tc-btn tc-btn-soft tc-btn-sm" data-gen-op="simulate-results" data-mode="seed">${icon('play')}一键模拟赛果（按种子）</button>
          <button type="button" class="tc-btn tc-btn-soft tc-btn-sm" data-gen-op="simulate-results" data-mode="random">${icon('shuffle')}一键模拟赛果（随机）</button>
          <button type="button" class="tc-btn tc-btn-primary tc-btn-sm" data-gen-op="settle">${icon('trophy')}一键锁盘结算</button>
          <button type="button" class="tc-btn tc-btn-ghost tc-btn-sm" data-gen-op="reset">${icon('rotate')}一键重置预测并重新开放</button>
        ` : ''}
      </div>
      <div class="tc-small tc-muted" style="margin-top:6px">测试流程：把「打开预测页」链接发给粉丝 → 他们登录并提交预测 → 回到管理台点「提前锁盘并结算」（会立即截止预测；赛果未完成会自动按随机模拟）→ 玩家在收藏室领纪念币。创建后的赛事随时可在下方「全部赛事管理」里锁盘 / 模拟赛果 / 提前结算 / 修改截止时间 / 重置 / 删除。</div>
    </div>`;
  }
  async function genCall(action, body, btn) {
    if (btn) btn.disabled = true;
    try {
      const res = await api('/api/admin/events/generate', { method: 'POST', body: { action, ...body } });
      return res;
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  $('genCreate')?.addEventListener('click', async () => {
    const btn = $('genCreate');
    const f = formatEl.value;
    let players;
    if (f === 'team_league_knockout') {
      const names = ($('genTeams')?.value || '').split(/\n|,/).map(s => s.trim()).filter(Boolean);
      if (names.length !== 24) { toast('团体赛需要 24 支队伍（当前 ' + names.length + ' 支）', 'error'); return; }
      players = names.map(name => ({ name }));
    } else {
      const need = needCount();
      if (state.selected.length !== need) { toast('请选择 ' + need + ' 名球员（当前 ' + state.selected.length + ' 名）', 'error'); return; }
      players = state.selected.map(p => ({ sid: p.sid, name: p.name, nameEn: p.nameEn, country: p.country }));
    }
    const body = {
      name: $('genName').value.trim() || ((f === 'group_knockout' ? '小组赛制测试赛' : (f === 'team_league_knockout' ? '团体赛测试赛' : '单败淘汰测试赛')) + ' · ' + new Date().toLocaleDateString('zh-CN')),
      level: $('genLevel').value,
      format: f,
      drawSize: f === 'knockout' ? Number(sizeEl.value) : needCount(),
      players,
      seedMode: $('genSeedMode').value,
      resultMode: $('genResultMode').value,
      simulationMode: $('genSim').value === '1',
      coinAwards: $('genCoinAwards').checked,
      unlisted: $('genUnlisted').checked,
      allowEdit: $('genAllowEdit').checked,
      notice: $('genNotice').value.trim() || undefined,
      startDate: $('genStart').value || undefined,
      endDate: $('genEnd').value || undefined,
      city: $('genCity').value.trim() || undefined,
      lockAt: $('genLockAt').value ? new Date($('genLockAt').value).toISOString() : undefined,
      reason: $('genReason').value.trim() || 'Beta 测试赛事生成'
    };
    try {
      const res = await genCall('create', body, btn);
      toast('赛事已生成并发布', 'ok');
      renderGenResult(res);
      resultEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) {
      toast(e.message || '生成失败', 'error');
    }
  });
  resultEl?.addEventListener('click', async (evt) => {
    const btn = evt.target.closest('[data-gen-op]');
    if (!btn) return;
    const id = btn.closest('[data-pickem-id]')?.dataset.pickemId;
    if (!id) return;
    const op = btn.dataset.genOp;
    const confirmMsg = op === 'reset'
      ? '重置会清空该活动的全部预测、成绩与已发纪念币，并重新开放预测。确定继续吗？'
      : op === 'settle'
        ? '将立即截止预测并结算（赛果未完成会先按随机自动模拟）。确定继续吗？'
        : '将立即锁定全部阶段并写入模拟赛果。确定继续吗？';
    if (!window.confirm(confirmMsg)) return;
    toast(op === 'simulate-results' ? '正在模拟赛果…' : op === 'settle' ? '正在锁盘结算…' : '正在重置…', 'info');
    try {
      const res = await genCall(op, { pickemEventId: id, resultMode: op === 'settle' ? 'random' : (btn.dataset.mode || 'seed'), reason: '赛事生成器：' + op }, btn);
      if (op === 'simulate-results') toast('已模拟 ' + (res.matchCount || 0) + ' 场赛果（' + (res.mode === 'seed' ? '按种子' : '随机') + '）', 'ok');
      else if (op === 'settle') toast(res.idempotent ? '已完成过相同结算（幂等）' : '结算完成（run #' + res.runId + '）', 'ok');
      else toast('已重置预测数据并重新开放活动', 'ok');
    } catch (e) { toast(e.message || '操作失败', 'error'); }
  });
  wrap?.addEventListener('click', (evt) => {
    const pick = evt.target.closest('[data-gen-pick]');
    if (pick) {
      const sid = pick.dataset.genPick;
      const p = (state.players || []).find(x => String(x.sid) === String(sid));
      if (!p) return;
      const idx = state.selected.findIndex(x => x.sid === p.sid);
      if (idx >= 0) state.selected.splice(idx, 1);
      else {
        if (state.selected.length >= needCount()) { toast('已选满 ' + needCount() + ' 名球员，请先移除再选', 'error'); return; }
        state.selected.push(p);
      }
      renderPicker();
      return;
    }
    const rm = evt.target.closest('[data-gen-remove]');
    if (rm) {
      state.selected.splice(Number(rm.dataset.genRemove), 1);
      renderPicker();
    }
  });
  formatEl?.addEventListener('change', () => {
    syncSizeControl();
    state.selected = [];
    state.filter = '';
    renderPicker();
    if (formatEl.value !== 'team_league_knockout') ensurePlayers();
  });
  sizeEl?.addEventListener('change', () => {
    if (state.selected.length > needCount()) state.selected = state.selected.slice(0, needCount());
    renderPicker();
  });
  $('genShuffle')?.addEventListener('click', () => {
    if (formatEl.value === 'team_league_knockout') {
      const ta = $('genTeams');
      if (!ta) return;
      const lines = ta.value.split(/\n|,/).map(s => s.trim()).filter(Boolean);
      for (let i = lines.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [lines[i], lines[j]] = [lines[j], lines[i]]; }
      ta.value = lines.join('\n');
      ta.dispatchEvent(new Event('input'));
      toast('已随机排序参赛队伍', 'ok');
      return;
    }
    for (let i = state.selected.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [state.selected[i], state.selected[j]] = [state.selected[j], state.selected[i]]; }
    renderPicker();
    toast('已随机排序已选球员（种子序号随顺序变化）', 'ok');
  });
  $('genAutoPick')?.addEventListener('click', async () => {
    const f = formatEl.value;
    if (f === 'team_league_knockout') {
      const ta = $('genTeams');
      if (ta) { ta.value = GEN_TEAM_NAMES.join('\n'); ta.dispatchEvent(new Event('input')); }
      toast('已填入默认 24 支队伍', 'ok');
      return;
    }
    await ensurePlayers();
    if (!state.players || !state.players.length) { toast('球员库不可用：' + (state.loadErr || '加载失败'), 'error'); return; }
    const need = needCount();
    const pool = state.players.filter(p => !state.statusFilter || p.status === state.statusFilter);
    if (pool.length < need) {
      toast(`${state.statusFilter || '全部'}男单只有 ${pool.length} 人，不足 ${need} 人，请切换分类或手动选择`, 'error');
      return;
    }
    state.selected = pool.slice(0, need).map(p => ({ ...p }));
    renderPicker();
    toast(`已按最高排名从「${state.statusFilter === '在役' ? '现役' : (state.statusFilter === '退役' ? '退役' : '全部')}」一键选满 ${need} 名男单球员`, 'ok');
  });
  $('genClearPick')?.addEventListener('click', () => {
    if (formatEl.value === 'team_league_knockout') {
      const ta = $('genTeams');
      if (ta) { ta.value = ''; ta.dispatchEvent(new Event('input')); }
    }
    state.selected = [];
    state.filter = '';
    renderPicker();
  });
  // 初始化
  syncSizeControl();
  renderPicker();
  ensurePlayers();
}

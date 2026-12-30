/* 羽一把 · 预热签表（v79 阶段一）
   外链脚本：index.html 用 <script src="/bracket.js" defer> 引入。
   顶层 function 声明会覆盖 index.html 中的同名空壳
   （refreshBracketCard / openBracket / brConsumeDeepLink / brGetAgg）。
   跨文件访问一律走 window.FY（index.html 末尾一次性导出），本文件不依赖内联变量。 */
'use strict';

/* ==================== 常量 ==================== */
const BR_DISC = { ms: '男单', ws: '女单', md: '男双', wd: '女双', xd: '混双' };
const BR_STORE_MINE = 'fuyiba_br_v1';       // 我的提交：{eventId:{size,slots,win,semis,champion,ts}}
const BR_STORE_AGG = 'fuyiba_br_agg_v1';     // 聚合：{events:[eventId],hitChampion,hitSemis}
const BR_AWARD_KEY = e => 'fuyiba_br_award_' + e;
const BR_SITE = 'https://fuyiba-cig.pages.dev';
const BR_TOUCH = (window.matchMedia && window.matchMedia('(pointer:coarse)').matches) || 'ontouchstart' in window;

/* ==================== 状态 ==================== */
const BR = {
  evs: [],        // 赛事配置（来自 FY.BRACKET_EVENTS）
  ev: null,       // 当前赛事
  size: 8,        // 8 | 16
  pool: [],       // 参赛池 sid 数组（长度 = size）
  slots: [],      // 首轮摆阵：size 个 sid 或 null
  win: [],        // win[r][m] = 该场胜者 sid 或 null（r>=1 轮的参赛者由此推导）
  mode: 'edit',   // edit | read（已截止 / 看他人签表）
  selChip: null,  // 选中的池球员 sid
  selSlot: null,  // 选中的首轮格子下标
  board: null,    // 服务端排行榜
  myEntry: null,  // 服务端返回的我的签表
  stats: null,
  viewUser: null, // 看他人签表时的 {id,username}
  busy: false,
  token: 0        // 请求令牌，防切换赛事时旧响应回填
};

/* ==================== 小工具 ==================== */
function brEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function brEl(id) { return document.getElementById(id); }
function brToast(m, err) { try { FY.toast(m, err); } catch (e) { } }
function brLock(msg) { brToast(msg || '请先登录后再操作'); try { FY.openOverlay('ovAuth'); } catch (e) { } }

// 北京时间字符串 → 是否已过截止；无时区按 +08:00，纯日期补到当天结束（与后端 deadlinePassed 一致）
function brDeadlinePassed(deadline) {
  if (!deadline) return false;
  let s = String(deadline).trim();
  if (!s) return false;
  if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) {
    s = s.replace(' ', 'T');
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += 'T23:59:59';
    s += '+08:00';
  }
  const d = new Date(s);
  if (isNaN(d.getTime())) return false;
  return Date.now() > d.getTime();
}
function brDeadlineText(deadline) {
  if (!deadline) return '不限';
  const d = new Date(deadline);
  if (isNaN(d.getTime())) return deadline;
  const p = n => (n < 10 ? '0' : '') + n;
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function brById(sid) {
  const P = FY.PLAYERS || [];
  for (const p of P) if (+p._sid === +sid) return p;
  return null;
}
function brName(sid) { const p = brById(sid); return p ? p.name : '?'; }
function brFlagOf(sid) { const p = brById(sid); return p ? (FY.flag(p.association) || '🏸') : '🏸'; }
function brDiscName(ev) { return BR_DISC[ev && ev.disc] || '未知项目'; }

/* ==================== 本地存储 ==================== */
function brGetMine() { try { return JSON.parse(localStorage.getItem(BR_STORE_MINE) || '{}') || {}; } catch (e) { return {}; } }
function brSaveMine(id, o) {
  const m = brGetMine(); m[id] = o;
  try { localStorage.setItem(BR_STORE_MINE, JSON.stringify(m)); } catch (e) { }
}
function brAggLoad() {
  try {
    const o = JSON.parse(localStorage.getItem(BR_STORE_AGG) || '{}') || {};
    return { events: Array.isArray(o.events) ? o.events : [], hitChampion: o.hitChampion || 0, hitSemis: o.hitSemis || 0 };
  } catch (e) { return { events: [], hitChampion: 0, hitSemis: 0 }; }
}
function brAggSave(o) { try { localStorage.setItem(BR_STORE_AGG, JSON.stringify(o)); } catch (e) { } }
// 成就上下文用：参与场次 = 本地提交过 或 已开奖结算过 的去重赛事数
function brGetAgg() {
  const mine = brGetMine(), a = brAggLoad(), ids = new Set(Object.keys(mine));
  (a.events || []).forEach(id => ids.add(id));
  return { played: ids.size, hitChampion: (a.hitChampion || 0) > 0, hitSemis: a.hitSemis || 0 };
}

/* ==================== 签表模型 ==================== */
function brInitWin(size) {
  const R = Math.round(Math.log2(size)), w = [];
  for (let r = 0; r < R; r++) w.push(new Array(size / Math.pow(2, r + 1)).fill(null));
  return w;
}
function brSubWinners(size) { return Math.round(Math.log2(size)) - 2; } // 半决赛所在轮次
// 第 r 轮第 i 个格子的球员（r=0 取首轮摆阵，r>0 取上一轮该场胜者）
function brSlotSid(r, i) {
  if (r === 0) return BR.slots[i] || null;
  const row = BR.win[r - 1];
  return (row && row[i] != null) ? row[i] : null;
}
// 剪枝：胜者必须是该场两名参赛者之一，否则作废（自上而下，r 越小越先确定）
function brPrune() {
  for (let r = 0; r < BR.win.length; r++) {
    for (let m = 0; m < BR.win[r].length; m++) {
      const w = BR.win[r][m];
      if (w == null) continue;
      const a = brSlotSid(r, 2 * m), b = brSlotSid(r, 2 * m + 1);
      if (a == null || b == null || (w !== a && w !== b)) BR.win[r][m] = null;
    }
  }
}
function brSemis() {
  const sr = brSubWinners(BR.size), out = [];
  for (let i = 0; i < 4; i++) out.push(brSlotSid(sr, i));
  return out;
}
function brChampion() { const R = Math.round(Math.log2(BR.size)); return brSlotSid(R, 0); }
function brRoundTitle(size, matches) {
  if (matches === 1) return '决赛';
  if (matches === 2) return '半决赛';
  return '1/' + matches + ' 决赛';
}
// 参赛池：pool 数组直接用；pool:'auto' 为该项目全部球员（在役优先 → 最高排名升序 → 单项冠军数降序），前 size 位视作种子
function brBuildPool(ev, size) {
  if (Array.isArray(ev.pool) && ev.pool.length) return ev.pool.map(Number);
  const label = BR_DISC[ev.disc];
  const list = (FY.PLAYERS || []).filter(p => Array.isArray(p.discipline) && p.discipline.includes(label));
  const act = p => (p.status === '在役' ? 0 : 1);
  list.sort((a, b) => act(a) - act(b) || (a.highestRank || 9999) - (b.highestRank || 9999) || (b.individualTitles || 0) - (a.individualTitles || 0));
  return list.map(p => +p._sid);
}
function brNormalizeWin(w, size) {
  const base = brInitWin(size);
  if (!Array.isArray(w)) return base;
  for (let r = 0; r < base.length; r++) {
    const src = Array.isArray(w[r]) ? w[r] : [];
    for (let i = 0; i < base[r].length; i++) base[r][i] = (src[i] == null ? null : +src[i]);
  }
  return base;
}
// 从服务端的我的签表恢复（跨设备时 slots 全量、四强/冠军可定位，中间轮次按 win 尽力还原）
// keepSlots=true（真实签表）时保留官方对阵，只恢复推演结果
function brApplyEntry(entry, keepSlots) {
  if (!entry) return;
  const size = [8, 16, 32].includes(+entry.size) ? +entry.size : BR.size;
  if (size !== BR.size) return;
  const set = new Set(BR.pool);
  if (!keepSlots) {
    BR.slots = new Array(BR.size).fill(null);
    (entry.slots || []).forEach((s, i) => { if (i < BR.size && set.has(+s)) BR.slots[i] = +s; });
  }
  if (Array.isArray(entry.win)) { BR.win = brNormalizeWin(entry.win, BR.size); brPrune(); return; }
  // 兜底：仅有 semis/champion 时定位到对应轮次
  const R = Math.round(Math.log2(BR.size)), sr = brSubWinners(BR.size);
  (entry.semis || []).forEach((s, m) => { if (BR.win[sr - 1] && m < BR.win[sr - 1].length) BR.win[sr - 1][m] = +s; });
  if (entry.champion != null && BR.win[R - 1]) BR.win[R - 1][0] = +entry.champion;
  brPrune();
}

/* ==================== 渲染 ==================== */
function brRenderAll() {
  brRenderHeader(); brRenderToolbar(); brRenderInfo(); brRenderPool();
  brRenderBracket(); brRenderFoot(); brRenderLb();
}
function brRenderHeader() {
  const el = brEl('brHeader'); if (!el || !BR.ev) return;
  el.textContent = '🎯 ' + brGroupOf(BR.ev) + ' · ' + BR.size + ' 强';
}
// 赛事分组：下拉按 g 字段归类（同组多规模合并为一项，规模按钮组内切换）
function brGroupOf(ev) { return (ev && (ev.g || ev.name)) || ''; }
function brGroups() {
  const out = [];
  BR.evs.forEach(e => {
    const g = brGroupOf(e);
    let grp = out.find(x => x.g === g);
    if (!grp) { grp = { g, evs: [] }; out.push(grp); }
    grp.evs.push(e);
  });
  return out;
}
function brRenderToolbar() {
  const gs = brGroups();
  const sel = brEl('brEvent');
  if (sel) {
    const cur = brGroupOf(BR.ev);
    sel.innerHTML = gs.map(x => `<option value="${brEsc(x.g)}"${x.g === cur ? ' selected' : ''}>${brEsc(x.g)}</option>`).join('');
    sel.disabled = gs.length < 2;
  }
  const seg = brEl('brSizeSeg');
  if (seg) {
    const grp = gs.find(x => x.g === brGroupOf(BR.ev));
    seg.querySelectorAll('button').forEach(b => {
      const v = +b.dataset.v;
      const has = !!(grp && grp.evs.some(e => +e.size === v));
      b.classList.toggle('on', v === BR.size);
      b.disabled = !has || v === BR.size;
      b.title = has ? (v === BR.size ? '' : '切换到 ' + v + ' 强签表') : '本项目暂无 ' + v + ' 强赛事';
    });
  }
  const tb = document.querySelector('.br-toolbar');
  if (tb) tb.querySelectorAll('button.btn').forEach(b => {
    const isEditTool = /brShuffle|brClear/.test(b.getAttribute('onclick') || '');
    const locked = BR.ev && BR.ev.draw; // 真实签表：无摆阵工具
    const show = BR.mode === 'edit' && !(isEditTool && locked);
    b.disabled = BR.mode !== 'edit';
    b.style.display = show ? '' : 'none';
  });
}
function brRenderInfo() {
  const el = brEl('brInfo'); if (!el) return;
  const ev = BR.ev; if (!ev) { el.innerHTML = ''; return; }
  const ended = brDeadlinePassed(ev.deadline);
  const mine = brGetMine()[ev.id];
  const my = BR.myEntry;
  const parts = [];
  parts.push(`<b>${brEsc(brDiscName(ev))}</b> · ${BR.size} 人签表 · 截止 ${brEsc(brDeadlineText(ev.deadline))}`);
  parts.push(ended ? '<b style="color:#ff8a8a">已截止</b>' : '<b style="color:var(--g)">可提交</b>（截止前可反复修改）');
  if (mine && !my) parts.push('本机已提交');
  if (BR.viewUser) parts.push(`正在查看 <b>${brEsc(BR.viewUser.username || ('#' + BR.viewUser.id))}</b> 的签表`);
  if (BR.stats && BR.stats.count != null) parts.push(`已有 ${BR.stats.count} 人提交`);
  if (my && my.hitChampion != null || (my && my.hitSemis != null)) {
    parts.push(`开奖结果：四强命中 <b>${my.hitSemis || 0}/4</b> · 冠军 ${my.hitChampion ? '<b>命中 🏆</b>' : '未中'}`);
  }
  if (BR.mode === 'edit') {
    if (BR.viewUser) parts.push('<span style="color:var(--gray)">正在查看他人签表（只读）。</span>');
    else if (BR.ev.draw) parts.push('<span style="color:var(--gray)">官方签表已锁定（来源：中羽在线）：点击对阵中的球员即可推演晋级路线，选出四强与冠军后提交。</span>');
    else if (brPhase() === 'place') parts.push('<span style="color:var(--gray)">① 摆阵中：点上方球员池的卡片（可搜索全项目球员）→ 再点首轮空位放入（桌面可直接拖拽；点已放好的格子可选中再点另一格交换）</span>');
    else parts.push('<span style="color:var(--gray)">② 推演中：点对阵中的球员 = 判定他晋级下一轮（再点一次取消）；想重新摆阵可点格子里的 ×</span>');
  }
  el.innerHTML = parts.join('<br>');
}
function brRenderPool() {
  const el = brEl('brPool'), row = brEl('brSearchRow'); if (!el) return;
  if (BR.mode !== 'edit' || !BR.pool.length || (BR.ev && BR.ev.draw)) { // 真实签表无需摆阵，隐藏球员池
    el.innerHTML = ''; el.style.display = 'none';
    if (row) row.style.display = 'none';
    return;
  }
  el.style.display = '';
  if (row) row.style.display = '';
  el.innerHTML = BR.pool.map((sid, idx) => {
    const p = brById(sid);
    const used = BR.slots.includes(sid);
    const seed = idx < Math.min(BR.size, 16); // 种子金框上限 16（32 强赛不至于半池金框）
    const cls = 'br-chip' + (seed ? ' seed' : '') + (used ? ' used' : '') + (BR.selChip === sid ? ' sel' : '');
    const drag = (!BR_TOUCH && !used) ? ' draggable="true"' : '';
    const title = p ? ((p.nameEn || '') + (seed ? ' · 种子' : '')) : '';
    return `<div class="${cls}" data-sid="${sid}"${drag} onclick="brChipTap(this)" title="${brEsc(title)}">`
      + `<span class="br-flag">${brFlagOf(sid)}</span><span>${brEsc(brName(sid))}</span></div>`;
  }).join('');
  const si = brEl('brSearch');
  brPoolFilter(si ? si.value : '');
}
// 池内搜索：中文名 / 英文名 / 别称，仅显隐过滤（不重渲染，不丢焦点）
function brPoolFilter(v) {
  const el = brEl('brPool'), cnt = brEl('brPoolCount');
  if (!el) return;
  const q = String(v || '').trim().toLowerCase();
  let vis = 0;
  el.querySelectorAll('.br-chip').forEach(c => {
    const p = brById(+c.dataset.sid);
    let hit = !q;
    if (!hit && p) {
      const hay = [p.name, p.nameEn].concat(Array.isArray(p.aliases) ? p.aliases : []).join(' ').toLowerCase();
      hit = hay.includes(q);
    }
    c.style.display = hit ? '' : 'none';
    if (hit) vis++;
  });
  if (cnt) cnt.textContent = q
    ? (vis ? `匹配 ${vis} / ${BR.pool.length}` : '无匹配球员')
    : `${BR.pool.length} 位${brDiscName(BR.ev)}球员 · 金框为种子`;
}
function brRenderBracket() {
  const el = brEl('brBracket'); if (!el) return;
  if (!BR.ev) { el.innerHTML = '<div class="br-empty-tip">请选择赛事</div>'; return; }
  const R = Math.round(Math.log2(BR.size));
  let html = '';
  for (let r = 0; r < R; r++) {
    const cnt = BR.size / Math.pow(2, r);          // 本轮格子数
    const matches = cnt / 2;
    html += `<div class="br-round"><div class="br-round-title">${brRoundTitle(BR.size, matches)}</div>`;
    for (let m = 0; m < matches; m++) {
      const i0 = 2 * m, i1 = 2 * m + 1;
      const w = BR.win[r][m];
      html += '<div class="br-match">' + brSlotHtml(r, i0, w) + brSlotHtml(r, i1, w) + '</div>';
    }
    html += '</div>';
  }
  // 冠军列
  const champ = brChampion();
  html += '<div class="br-round"><div class="br-round-title">🏆 冠军</div>'
    + (champ == null
      ? '<div class="br-champ empty">待推演</div>'
      : `<div class="br-champ"><span class="br-flag">${brFlagOf(champ)}</span>${brEsc(brName(champ))}</div>`)
    + '</div>';
  el.innerHTML = html;
}
function brSlotHtml(r, i, winSid) {
  const sid = brSlotSid(r, i);
  const seed = r === 0 ? `<span class="br-seed">${i + 1}</span>` : '';
  if (sid == null) {
    return `<div class="br-slot empty" data-r="${r}" data-i="${i}" data-sid="">${seed}空位</div>`;
  }
  const isWin = (winSid != null && winSid === sid) ? ' win' : '';
  const sel = (r === 0 && BR.selSlot === i) ? ' sel' : '';
  const drag = (r === 0 && BR.mode === 'edit' && !BR_TOUCH) ? ' draggable="true"' : '';
  const rm = (r === 0 && BR.mode === 'edit') ? '<span class="br-rm" onclick="brRmSlot(this,event)" title="移除">×</span>' : '';
  return `<div class="br-slot${isWin}${sel}" data-r="${r}" data-i="${i}" data-sid="${sid}"${drag} onclick="brSlotTap(this)">`
    + `${seed}<span class="br-flag">${brFlagOf(sid)}</span><span class="br-nm">${brEsc(brName(sid))}</span>${rm}</div>`;
}
function brRenderFoot() {
  const el = brEl('brFoot'); if (!el) return;
  const ev = BR.ev; if (!ev) { el.innerHTML = ''; return; }
  const my = BR.myEntry || brGetMine()[ev.id];
  const btns = [];
  if (BR.mode === 'edit') {
    btns.push(`<button class="btn" onclick="brSubmit()"${BR.busy ? ' disabled' : ''}>${BR.busy ? '提交中…' : (my ? '✔ 更新我的签表' : '提交我的签表')}</button>`);
  }
  if (my) btns.push('<button class="btn" onclick="brShare()">🔗 复制分享链接</button>');
  if (BR.viewUser) btns.push('<button class="btn" onclick="openBracket()">摆我自己的签表</button>');
  btns.push('<button class="btn" onclick="brReload()">↻ 刷新</button>');
  el.innerHTML = btns.join('');
}
function brRenderLb() {
  const el = brEl('brLb'); if (!el) return;
  const rows = BR.board || [];
  if (!rows.length) { el.style.display = 'none'; el.innerHTML = ''; return; }
  el.style.display = '';
  const uid = (FY.authUser && FY.authUser.id) || 0;
  el.innerHTML = '<h4>🏅 提交榜单（' + rows.length + ' 人）</h4>' + rows.map((r, i) => {
    const mine = r.userId === uid ? ' me' : '';
    let score;
    if (r.hitChampion == null && r.hitSemis == null) score = '<span class="br-lb-score">待开奖</span>';
    else score = `<span class="br-lb-score">四强 <b>${r.hitSemis || 0}</b>/4${r.hitChampion ? ' · 冠军 <b>🏆</b>' : ''}</span>`;
    return `<div class="br-lb-row${mine}"><span class="br-lb-rank">${i + 1}</span>`
      + `<span class="br-lb-name">${brEsc(r.username)}</span>`
      + `<span class="br-lb-score">${brFlagOf(r.champion)} ${brEsc(brName(r.champion))}</span>${score}</div>`;
  }).join('');
}

/* ==================== 交互 ==================== */
function brPlace(idx, sid) {
  if (BR.ev && BR.ev.draw) return; // 真实签表：官方对阵不可改
  const old = BR.slots.indexOf(sid);
  if (old >= 0 && old !== idx) BR.slots[old] = null; // 已在签表中 → 移动
  BR.slots[idx] = sid;
  brPrune();
}
function brChipTap(el) {
  if (BR.mode !== 'edit' || (BR.ev && BR.ev.draw)) return;
  const sid = +el.dataset.sid;
  if (BR.slots.includes(sid)) { brToast('该球员已在签表中：点他的格子可移动，点 × 可移除'); return; }
  if (BR.selSlot != null) { brPlace(BR.selSlot, sid); BR.selSlot = null; BR.selChip = null; brRenderAll(); return; }
  BR.selChip = (BR.selChip === sid ? null : sid);
  BR.selSlot = null;
  brRenderAll();
}
// 阶段：真实签表直接推演；其余首轮还有空位 = 摆阵，摆满 = 推演
function brPhase() { return (!BR.ev.draw && BR.slots.some(s => s == null)) ? 'place' : 'pick'; }
function brSlotTap(el) {
  if (BR.mode !== 'edit') return;
  const r = +el.dataset.r, i = +el.dataset.i;
  if (r === 0 && brPhase() === 'place') {
    const sid = BR.slots[i] || null;
    if (BR.selChip != null) { brPlace(i, BR.selChip); BR.selChip = null; BR.selSlot = null; brRenderAll(); return; }
    if (BR.selSlot != null && BR.selSlot !== i) { // 两格交换
      const a = BR.slots[BR.selSlot];
      BR.slots[BR.selSlot] = BR.slots[i]; BR.slots[i] = a;
      BR.selSlot = null; brPrune(); brRenderAll(); return;
    }
    BR.selChip = null;
    BR.selSlot = (sid && BR.selSlot !== i) ? i : null;
    brRenderAll();
    return;
  }
  // 推演：点对阵中的一方 = 判定该场胜者（再点一次取消）
  const sid = brSlotSid(r, i);
  if (sid == null) { brToast('该位置还没有球员，请先完成上一轮推演'); return; }
  if (brSlotSid(r, i % 2 === 0 ? i + 1 : i - 1) == null) { brToast('该场还没有对手，请先完成上一轮推演'); return; }
  const m = Math.floor(i / 2);
  BR.win[r][m] = (BR.win[r][m] === sid) ? null : sid;
  BR.selChip = null; BR.selSlot = null;
  brPrune(); brRenderAll();
}
function brRmSlot(el, ev) {
  if (ev && ev.stopPropagation) ev.stopPropagation();
  if (BR.mode !== 'edit' || (BR.ev && BR.ev.draw)) return; // 真实签表不可改首轮
  const slot = el.closest('.br-slot'); // data-i 在父级格子上，× 自身没有
  const i = +(slot && slot.dataset.i);
  if (!Number.isFinite(i)) return;
  BR.slots[i] = null;
  BR.selSlot = null;
  brPrune(); brRenderAll();
}
function brShuffle() {
  if (BR.mode !== 'edit' || (BR.ev && BR.ev.draw)) return;
  const a = BR.pool.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
  BR.slots = a.length >= BR.size ? a.slice(0, BR.size) : new Array(BR.size).fill(null);
  BR.win = brInitWin(BR.size);
  BR.selChip = null; BR.selSlot = null;
  brRenderAll();
}
function brClear() {
  if (BR.mode !== 'edit' || (BR.ev && BR.ev.draw)) return;
  BR.slots = new Array(BR.size).fill(null);
  BR.win = brInitWin(BR.size);
  BR.selChip = null; BR.selSlot = null;
  brRenderAll();
  brToast('已清空，可重新摆阵');
}
function brSelectEvent() {
  const sel = brEl('brEvent'); if (!sel) return;
  const grp = brGroups().find(x => x.g === sel.value);
  if (!grp) return;
  // 切组时优先保持当前规模，组内没有则取最小规模
  const ev = grp.evs.find(e => +e.size === BR.size) || grp.evs.slice().sort((a, b) => +a.size - +b.size)[0];
  if (ev && (!BR.ev || ev.id !== BR.ev.id)) brLoadEvent(ev, 0);
  else brRenderToolbar();
}
// 规模切换：同项目内 8/16/32 强互换（本质是切到同组对应规模的赛事）
function brSelectSize(v) {
  v = +v;
  if (!BR.ev || v === BR.size) return;
  const grp = brGroups().find(x => x.g === brGroupOf(BR.ev));
  const ev = grp && grp.evs.find(e => +e.size === v);
  if (ev) brLoadEvent(ev, 0);
}
function brReload() { if (BR.ev) brLoadEvent(BR.ev, BR.viewUser ? BR.viewUser.id : 0); }

/* ==================== 提交 / 分享 ==================== */
async function brSubmit() {
  if (BR.mode !== 'edit' || !BR.ev || BR.busy) return;
  if (BR.slots.length !== BR.size || BR.slots.some(s => s == null)) { brToast('请先把首轮签表摆满 ' + BR.size + ' 位球员'); return; }
  const semis = brSemis();
  if (semis.some(s => s == null) || new Set(semis).size !== 4) { brToast('请完成推演，选出 4 强'); return; }
  const champ = brChampion();
  if (champ == null) { brToast('请选出你预测的冠军'); return; }
  if (!FY.authGetToken()) { brLock('请先登录后再提交签表'); return; }
  BR.busy = true; brRenderFoot();
  let res;
  try {
    res = await FY.authApi('/api/bracket', {
      action: 'submit', event: BR.ev.id, size: BR.size,
      slots: BR.slots.slice(), win: BR.win, semis, champion: champ, dataVer: FY.DATA_VERSION
    });
  } catch (e) { res = { status: 0, data: {} }; }
  BR.busy = false;
  const data = (res && res.data) || {};
  if (!data.ok) { brToast(data.error || ('提交失败（' + (res ? res.status : '网络错误') + '）'), true); brRenderFoot(); return; }
  brSaveMine(BR.ev.id, { size: BR.size, slots: BR.slots.slice(), win: BR.win, semis, champion: champ, ts: Date.now() });
  BR.myEntry = data.myEntry || null; BR.board = data.board || null; BR.stats = data.stats || null;
  brToast('🎯 签表已提交！赛后可回来查看命中');
  try { FY.checkAch(); } catch (e) { }
  brRenderAll();
  try { refreshBracketCard(); } catch (e) { }
}
function brShare() {
  const uid = (FY.authUser && FY.authUser.id) || 0;
  if (!uid) { brLock('登录后才能分享自己的签表'); return; }
  if (!BR.ev) return;
  FY.copyText(BR_SITE + '/?br=' + encodeURIComponent(BR.ev.id + ':' + uid));
}
// 开奖后回到页面：按命中发币（每场仅一次，防重键 fuyiba_br_award_<event>）
function brRewardIfAny() {
  const ev = BR.ev, me = BR.myEntry;
  if (!ev || !ev.result || !me) return;
  if (me.hitChampion == null && me.hitSemis == null) return;
  const key = BR_AWARD_KEY(ev.id);
  let done = false; try { done = !!localStorage.getItem(key); } catch (e) { }
  if (done) return;
  try { localStorage.setItem(key, '1'); } catch (e) { }
  const agg = brAggLoad();
  if (!agg.events.includes(ev.id)) agg.events.push(ev.id);
  agg.hitChampion = (agg.hitChampion || 0) + (me.hitChampion ? 1 : 0);
  agg.hitSemis = Math.max(agg.hitSemis || 0, me.hitSemis || 0);
  brAggSave(agg);
  const gain = (me.hitChampion ? 300 : 0) + (me.hitSemis || 0) * 60;
  if (gain > 0) { FY.addCoins(gain); brToast(`🎉 签表开奖：四强命中 ${me.hitSemis || 0}/4${me.hitChampion ? ' · 冠军命中' : ''} → 🪙+${gain}`); }
}

/* ==================== 数据加载 ==================== */
async function brLoadEvent(ev, viewUid) {
  if (!(FY.PLAYERS || []).length) { brToast('题库尚未加载完成，请稍后再试', true); return; }
  const tk = ++BR.token;
  BR.ev = ev;
  BR.viewUser = null;
  BR.size = [8, 16, 32].includes(+ev.size) ? +ev.size : 8;
  BR.pool = brBuildPool(ev, BR.size);
  BR.slots = new Array(BR.size).fill(null);
  // 真实签表：预填官方首轮对阵（两位相邻 = 一场）
  if (ev.draw && Array.isArray(ev.slots) && ev.slots.length === BR.size) {
    const valid = new Set(BR.pool);
    ev.slots.forEach((s, i) => { if (valid.has(+s)) BR.slots[i] = +s; });
  }
  BR.win = brInitWin(BR.size);
  BR.selChip = null; BR.selSlot = null;
  BR.board = null; BR.myEntry = null; BR.stats = null;
  BR.mode = brDeadlinePassed(ev.deadline) ? 'read' : 'edit';
  const si = brEl('brSearch'); if (si) si.value = ''; // 切赛事清空池内搜索
  // 本机快照先回填（离线也能看到自己摆的阵）；真实签表只恢复推演结果，不覆盖官方对阵
  const local = brGetMine()[ev.id];
  if (local && local.size === BR.size && (ev.draw || Array.isArray(local.slots))) {
    if (!ev.draw) {
      const set = new Set(BR.pool);
      local.slots.forEach((s, i) => { if (i < BR.size && set.has(+s)) BR.slots[i] = +s; });
    }
    if (Array.isArray(local.win)) BR.win = brNormalizeWin(local.win, BR.size);
    brPrune();
  }
  brRenderAll();

  const q = viewUid ? ('?event=' + encodeURIComponent(ev.id) + '&user=' + encodeURIComponent(viewUid)) : ('?event=' + encodeURIComponent(ev.id));
  let res;
  try { res = await FY.authApi('/api/bracket' + q, null); } catch (e) { res = { status: 0, data: {} }; }
  if (tk !== BR.token) return; // 期间切换了赛事，丢弃
  const data = (res && res.data) || {};
  if (!data.ok) {
    if (viewUid) {
      brToast(data.error || '未找到该用户的签表', true);
      BR.mode = 'read';
      brRenderAll();
      return;
    }
    brToast('云端数据加载失败（' + (res ? res.status : '网络错误') + '），当前为本机快照', true);
    brRenderAll();
    return;
  }
  if (viewUid) {
    BR.viewUser = { id: viewUid, username: (data.entry && data.entry.username) || ('#' + viewUid) };
    BR.mode = 'read';
    brApplyEntry(data.entry, !!(BR.ev && BR.ev.draw));
    brRenderAll();
    return;
  }
  BR.board = data.board || [];
  BR.myEntry = data.myEntry || null;
  BR.stats = data.stats || null;
  if (data.event && data.event.result) BR.ev = Object.assign({}, BR.ev, { result: data.event.result });
  if (BR.myEntry) brApplyEntry(BR.myEntry, !!(BR.ev && BR.ev.draw));
  brRewardIfAny();
  brRenderAll();
}

/* ==================== 屏幕开关（镜像 gotoChampScreen） ==================== */
function brShowScreen() {
  const menu = brEl('menuScreen'), bs = brEl('bracketScreen');
  if (!bs) return;
  if (bs.style.display === 'block') { window.scrollTo(0, 0); return; }
  menu.style.opacity = '0'; menu.style.transform = 'translateY(-12px)';
  setTimeout(() => {
    menu.style.display = 'none'; menu.style.opacity = ''; menu.style.transform = '';
    bs.style.display = 'block'; bs.style.opacity = '0'; bs.style.transform = 'translateY(12px)';
    window.scrollTo(0, 0);
    requestAnimationFrame(() => { bs.style.opacity = '1'; bs.style.transform = ''; });
  }, 280);
}

/* ==================== 对外入口（覆盖 index.html 空壳） ==================== */
function openBracket() {
  BR.evs = (FY.BRACKET_EVENTS || []).slice();
  if (!BR.evs.length) { brToast('暂无签表赛事', true); return; }
  brShowScreen();
  window.scrollTo(0, 0);
  const ev = BR.evs.find(e => e.id === (BR.ev && BR.ev.id)) || BR.evs[0];
  brLoadEvent(ev, 0);
}
function refreshBracketCard() {
  const cnt = brEl('brCount'); if (!cnt) return;
  const evs = FY.BRACKET_EVENTS || [];
  const dot = brEl('brDot'), desc = brEl('brDesc');
  if (!evs.length) {
    cnt.textContent = '暂无赛事';
    if (desc) desc.textContent = '自由摆阵 · 预测冠军';
    if (dot) dot.style.display = 'none';
    return;
  }
  const mine = brGetMine();
  const open = evs.filter(e => !brDeadlinePassed(e.deadline));
  // 按组统计（同组 8/16/32 强算一项，做过任一规模即算该项已提交）
  const openGroups = [];
  open.forEach(e => { const g = brGroupOf(e); if (!openGroups.includes(g)) openGroups.push(g); });
  const done = openGroups.filter(g => open.some(e => brGroupOf(e) === g && mine[e.id])).length;
  if (desc) desc.textContent = openGroups.length ? openGroups[0] + (openGroups.length > 1 ? ` 等 ${openGroups.length} 项` : '') : '本期赛事已截止';
  cnt.textContent = openGroups.length ? (done + '/' + openGroups.length + ' 已提交') : '已截止';
  if (dot) dot.style.display = (openGroups.length && done < openGroups.length) ? 'block' : 'none';
}
// 深链 ?br=<eventId>:<userId>（仿 rtConsumeDeepLink）
function brConsumeDeepLink() {
  let raw = '';
  try { raw = new URLSearchParams(location.search).get('br') || ''; } catch (e) { return; }
  if (!raw) return;
  const parts = String(raw).split(':');
  if (parts.length !== 2) return;
  const evId = parts[0].trim(), uid = parseInt(parts[1], 10);
  if (!evId || !Number.isFinite(uid) || uid <= 0) return;
  try { history.replaceState(null, '', location.pathname); } catch (e) { }
  setTimeout(() => {
    const evs = (FY.BRACKET_EVENTS || []);
    const ev = evs.find(e => e.id === evId);
    if (!ev) { brToast('该签表赛事已下线', true); return; }
    if (!(FY.PLAYERS || []).length) { brToast('题库尚未加载完成，请稍后再试', true); return; }
    BR.evs = evs.slice();
    brShowScreen();
    brLoadEvent(ev, uid);
  }, 700);
}

/* ==================== 桌面拖拽（触屏设备禁用，只走点选） ==================== */
(function brInitDnd() {
  if (BR_TOUCH) return;
  let drag = null;
  document.addEventListener('dragstart', e => {
    const t = e.target;
    const chip = t && t.closest ? t.closest('.br-chip') : null;
    const slot = t && t.closest ? t.closest('.br-slot') : null;
    if (chip && !chip.classList.contains('used') && BR.mode === 'edit') {
      drag = { sid: +chip.dataset.sid };
    } else if (slot && slot.dataset.r === '0' && slot.dataset.sid && BR.mode === 'edit') {
      drag = { sid: +slot.dataset.sid };
    } else return;
    try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(drag.sid)); } catch (_) { }
  });
  document.addEventListener('dragover', e => {
    if (!drag) return;
    const slot = e.target && e.target.closest ? e.target.closest('.br-slot') : null;
    if (!slot || slot.dataset.r !== '0') return;
    e.preventDefault();
    slot.classList.add('sel');
  });
  document.addEventListener('dragleave', e => {
    const slot = e.target && e.target.closest ? e.target.closest('.br-slot') : null;
    if (slot) slot.classList.remove('sel');
  });
  document.addEventListener('drop', e => {
    const slot = e.target && e.target.closest ? e.target.closest('.br-slot') : null;
    const d = drag; drag = null;
    if (!slot || !d || slot.dataset.r !== '0' || BR.mode !== 'edit') return;
    e.preventDefault();
    brPlace(+slot.dataset.i, d.sid);
    BR.selChip = null; BR.selSlot = null;
    brRenderAll();
  });
  document.addEventListener('dragend', () => {
    drag = null;
    document.querySelectorAll('#brBracket .br-slot.sel').forEach(el => el.classList.remove('sel'));
  });
})();

/* ==================== 启动 ==================== */
try { brConsumeDeepLink(); } catch (e) { }
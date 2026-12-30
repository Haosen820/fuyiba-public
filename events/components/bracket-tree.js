// 树状签表组件：按轮次分列 + 精确网格行跨度对齐 + SVG 连接线
// 结构：第 1 行为各轮次表头；第 2 行为 16 等分单位行（32 签为例），每场比赛按 2^(round-1) 行跨度居中，
// 因此上一轮两场的中心恰好是下一轮一场的中心，连接线由 DOM 实测坐标绘制。
import { esc } from '../services/ui.js';

export function renderTreeBoard({ drawSize, stages, matches, mode = 'view', renderHead, renderNode, ariaLabel = '淘汰赛签表' }) {
  const baseRows = Math.max(1, Math.round(Number(drawSize) / 2) || 16);
  const byRound = new Map();
  for (const m of matches || []) {
    if (!byRound.has(m.round)) byRound.set(m.round, []);
    byRound.get(m.round).push(m);
  }
  const heads = stages.map((st, i) => {
    const list = (byRound.get(st.round) || []).slice().sort((a, b) => a.position - b.position);
    const span = Math.pow(2, Math.max(1, Number(st.round)) - 1);
    const slots = list.map(m => {
      const start = Number(m.position) * span + 1;
      const isWinner = m.winnerId && (m.status === 'FINAL' || m.status === 'REVISED' || m.status === 'BYE');
      const winAttr = isWinner ? ' data-winner="1"' : '';
      return `<div class="tc-tree-slot" data-round="${st.round}" data-position="${m.position}"${winAttr} style="grid-row:${start} / span ${span}">${renderNode(m, st)}</div>`;
    }).join('');
    return `<div class="tc-tree-col" data-round="${st.round}" style="grid-column:${i + 1}">
      <div class="tc-tree-head ${mode === 'view' ? 'is-view' : 'is-sticky'}" data-round="${st.round}">${renderHead(st)}</div>
      <div class="tc-tree-body" data-round="${st.round}">${slots}</div>
    </div>`;
  }).join('');
  return `<div class="tc-tree-shell">
    <div class="tc-tree-hint">签表较宽，可左右滑动查看完整对阵 →</div>
    <div class="tc-tree-scroll" tabindex="0" aria-label="${esc(ariaLabel)}">
      <div class="tc-tree-board is-${mode}" data-base-rows="${baseRows}" style="--rounds:${Math.max(stages.length, 1)};--base-rows:${baseRows}">
        ${heads}
        <svg class="tc-tree-lines" aria-hidden="true"></svg>
      </div>
    </div>
  </div>`;
}

let activeCleanup = null;

// 在签表插入 DOM 后调用：按实测坐标绘制树状连接线；已晋级场次到下一轮的连线高亮
export function bindTreeConnectors(root) {
  if (activeCleanup) {
    try { activeCleanup(); } catch (e) {}
    activeCleanup = null;
  }
  const board = root && root.querySelector ? root.querySelector('.tc-tree-board') : null;
  if (!board) return () => {};
  const svg = board.querySelector('.tc-tree-lines');
  if (!svg) return () => {};

  let disposed = false;
  let rafId = 0;
  let timerId = 0;

  const draw = () => {
    if (disposed) return;
    if (!board.isConnected) { dispose(); return; }
    const bRect = board.getBoundingClientRect();
    const w = board.offsetWidth || board.scrollWidth;
    const h = board.offsetHeight || board.scrollHeight;
    if (!w || !h) return;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));
    const slots = [...board.querySelectorAll('.tc-tree-slot')];
    const map = new Map();
    for (const s of slots) map.set(Number(s.dataset.round) + ':' + Number(s.dataset.position), s);
    const rounds = [...new Set(slots.map(s => Number(s.dataset.round)))].sort((a, b) => a - b);
    const paths = [];
    for (let i = 0; i < rounds.length - 1; i++) {
      const r = rounds[i], nr = rounds[i + 1];
      for (const [key, slot] of map.entries()) {
        const [sr, sp] = key.split(':').map(Number);
        if (sr !== r) continue;
        const targetSlot = map.get(nr + ':' + Math.floor(sp / 2));
        if (!targetSlot) continue;
        const a = slot.querySelector('.tc-tnode') || slot;
        const b = targetSlot.querySelector('.tc-tnode') || targetSlot;
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        const x1 = ar.right - bRect.left + 1;
        const y1 = ar.top - bRect.top + ar.height / 2;
        const x2 = br.left - bRect.left - 1;
        const y2 = br.top - bRect.top + br.height / 2;
        const midX = (x1 + x2) / 2;
        const adv = slot.dataset.winner === '1' ? ' class="is-adv"' : '';
        paths.push(`<path${adv} d="M${x1.toFixed(1)} ${y1.toFixed(1)} H${midX.toFixed(1)} V${y2.toFixed(1)} H${x2.toFixed(1)}"/>`);
      }
    }
    svg.innerHTML = paths.join('');
  };

  const schedule = () => {
    if (disposed) return;
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(draw);
  };
  const onResize = () => schedule();
  window.addEventListener('resize', onResize);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(rafId);
    clearTimeout(timerId);
    window.removeEventListener('resize', onResize);
    if (activeCleanup === dispose) activeCleanup = null;
  };
  activeCleanup = dispose;

  schedule();
  timerId = setTimeout(schedule, 140);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule).catch(() => {});
  return dispose;
}

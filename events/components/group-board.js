// 小组赛棋盘：16 组 × 3 人单循环（与淘汰树并列的第二套签表系统）
// 2027 起超级 1000 与世锦赛男单：48 人 → 16 组 × 3 人循环 → 小组第一进 16 强淘汰赛。
import { esc } from '../services/ui.js';

export const GROUP_LETTERS = 'ABCDEFGHIJKLMNOP'.split('');

export function groupLetter(index) {
  return GROUP_LETTERS[Number(index)] || ('G' + (Number(index) + 1));
}

function renderStandings(group) {
  const rows = Array.isArray(group.standings) ? group.standings : [];
  if (!rows.length) return '';
  return `<div class="tc-group-standings" data-testid="group-standings">${rows.map(r => `<div class="tc-group-row${r.qualified ? ' is-qualified' : ''}">
    <span class="tc-group-rank">${esc(r.rank != null ? r.rank : '')}</span>
    <span class="tc-tseed">${r.seed != null ? esc(r.seed) : '·'}</span>
    <span class="tc-group-player" title="${esc(r.name || r.entityId || '')}">${esc(r.name || r.entityId || '')}</span>
    <span class="tc-group-record">${Number(r.wins) || 0}胜${Number(r.losses) || 0}负</span>
    ${r.qualified ? '<span class="tc-group-qual">出线</span>' : ''}
  </div>`).join('')}</div>`;
}

export function renderGroupBoard({ groups, mode = 'view', renderNode, renderStageHead, ariaLabel = '小组赛签表' }) {
  const cards = (Array.isArray(groups) ? groups : []).map((g, idx) => {
    const letter = g.id || g.letter || groupLetter(g.index != null ? g.index : idx);
    const label = g.label || `${letter}组`;
    const ordered = (g.matches || []).slice().sort((a, b) => Number(a.position) - Number(b.position));
    const nodes = ordered.map(m => (renderNode ? renderNode(m, { ...g, letter, index: g.index != null ? g.index : idx }) : '')).join('');
    return `<section class="tc-group-card" data-group="${esc(letter)}" data-testid="group-card">
      <div class="tc-group-card-head">
        <span class="tc-group-name">${esc(label)}</span>
        <span class="tc-group-tag">${mode === 'pickem' ? '3 场 · 第一出线' : '单循环 · 第一出线'}</span>
      </div>
      ${mode === 'pickem' ? '' : renderStandings(g)}
      <div class="tc-group-matches">${nodes}</div>
    </section>`;
  }).join('');
  return `<div class="tc-group-shell is-${esc(mode)}">
    ${renderStageHead ? `<div class="tc-group-stage-head">${renderStageHead()}</div>` : ''}
    <div class="tc-group-grid" data-testid="group-grid" role="list" aria-label="${esc(ariaLabel)}">${cards}</div>
  </div>`;
}

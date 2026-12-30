// 赛事详情 · 签表（只读版）：淘汰赛树 + 小组赛棋盘 + 团体联赛/淘汰赛棋盘（三套签表系统并存）
import { esc } from '../services/ui.js';
import { renderTreeBoard } from './bracket-tree.js';
import { renderGroupBoard, groupLetter, GROUP_LETTERS } from './group-board.js';
import {
  renderTeamLeagueBoard, renderTeamKnockoutBoard, renderTeamViewNode, disciplineLabel
} from './team-board.js';

function viewSide(m, side) {
  const decided = m.status === 'FINAL' || m.status === 'REVISED';
  const bye = m.status === 'BYE' || m.resolution === 'bye';
  if (!side) {
    return `<div class="tc-tside is-empty"><span class="tc-tseed">·</span><span class="tc-tname">${bye ? '轮空' : '待定'}</span></div>`;
  }
  const win = m.winnerId === side.id && (decided || bye);
  const lose = decided && m.winnerId && m.winnerId !== side.id;
  return `<div class="tc-tside ${win ? 'is-adv' : ''} ${lose ? 'is-loser' : ''}">
    <span class="tc-tseed">${side.seed != null ? esc(side.seed) : '·'}</span>
    <span class="tc-tname" title="${esc(side.name)}">${esc(side.name)}</span>
  </div>`;
}

function viewNode(m, opts = {}) {
  const decided = m.status === 'FINAL' || m.status === 'REVISED';
  const bye = m.status === 'BYE' || m.resolution === 'bye';
  const pending = m.status === 'RESULT_PENDING' || m.status === 'LIVE';
  const tbd = !bye && !m.sideA && !m.sideB;
  const cls = ['tc-tnode', 'is-view'];
  if (bye) cls.push('is-bye');
  if (tbd) cls.push('is-tbd');
  if (pending) cls.push('is-pending');
  if (m.status === 'LIVE') cls.push('is-live');
  if (decided) cls.push('is-final');

  let chip = '';
  if (m.score) chip = `<span class="tc-tchip is-score">${esc(m.score)}</span>`;
  else if (m.status === 'RESULT_PENDING') chip = '<span class="tc-tchip is-pending">赛果待确认</span>';
  else if (m.status === 'LIVE') chip = '<span class="tc-tchip is-pending">进行中</span>';
  else if (bye) chip = '<span class="tc-tchip is-bye">轮空晋级</span>';
  else if (m.status === 'VOID') chip = '<span class="tc-tchip is-void">取消</span>';
  const label = opts.label || ('#' + (Number(m.position) + 1));

  return `<div class="${cls.join(' ')}">
    <div class="tc-tnode-top"><span class="tc-tnode-no">${esc(label)}</span>${chip}</div>
    ${viewSide(m, m.sideA)}
    ${viewSide(m, m.sideB)}
  </div>`;
}

function knockoutHead(st) {
  return `<div class="tc-thead-top"><span class="tc-round-name">${esc(st.name)}</span></div>
    <div class="tc-thead-state">单题 ${st.weight} 分 · ${st.matchCount} 场</div>`;
}

function renderGroupKnockoutDraw(draw) {
  const allMatches = draw.matches || [];
  const koStages = (draw.stages || []).filter(st => Number(st.round) >= 1);
  const koMatches = allMatches.filter(m => Number(m.round) >= 1);
  const groupMatches = allMatches.filter(m => Number(m.round) === 0).sort((a, b) => Number(a.position) - Number(b.position));
  const sourceGroups = Array.isArray(draw.groups) && draw.groups.length
    ? draw.groups
    : GROUP_LETTERS.map((letter, index) => ({ id: letter, label: `${letter}组`, index }));
  const groups = sourceGroups.map((g, idx) => {
    const letter = g.id || groupLetter(idx);
    return {
      ...g,
      id: letter,
      label: g.label || `${letter}组`,
      index: g.index != null ? g.index : idx,
      matches: groupMatches.filter(m => (m.group || groupLetter(Math.floor(Number(m.position) / 3))) === letter)
    };
  });
  const groupHtml = renderGroupBoard({
    mode: 'view',
    groups,
    ariaLabel: '小组赛签表',
    renderNode: (m) => viewNode(m, { label: m.groupMatch != null ? `第 ${Number(m.groupMatch) + 1} 场` : `#${Number(m.position) + 1}` })
  });
  const koHtml = renderTreeBoard({
    drawSize: draw.knockoutSize || 16,
    stages: koStages,
    matches: koMatches,
    mode: 'view',
    ariaLabel: '淘汰赛签表',
    renderHead: knockoutHead,
    renderNode: (m) => viewNode(m)
  });
  return `<div class="tc-format-stack">
    <section class="tc-format-block">
      <div class="tc-format-title"><span>第一阶段 · 小组赛</span><small>${esc(draw.drawSize || 48)} 人 · ${esc(draw.groupCount || 16)} 组 × ${esc(draw.groupSize || 3)} 人单循环 · 小组第一晋级 16 强</small></div>
      ${groupHtml}
    </section>
    <section class="tc-format-block">
      <div class="tc-format-title"><span>第二阶段 · 淘汰赛</span><small>16 强 → 1/4 决赛 → 半决赛 → 决赛（单场淘汰）</small></div>
      ${koHtml}
    </section>
  </div>`;
}

function renderTeamDraw(draw) {
  const allMatches = draw.matches || [];
  const stageWeight = (round) => {
    const st = (draw.stages || []).find(s => Number(s.round) === Number(round));
    return st ? st.weight : 1;
  };
  const leagueMatches = allMatches.filter(m => Number(m.round) === 0);
  const leagueTies = (draw.leagueTies || []).map(t => ({
    key: `L${t.position}`, position: t.position, group: t.group, matchday: t.matchday,
    teamA: t.teamA, teamB: t.teamB, scoreA: t.scoreA, scoreB: t.scoreB,
    winnerTeamId: t.winnerTeamId, complete: t.complete,
    matches: leagueMatches
      .filter(m => Number(m.tieIndex) === Number(t.position))
      .sort((a, b) => Number(a.matchInTie) - Number(b.matchInTie))
  }));
  const koSource = (draw.knockout && draw.knockout.rounds) ? draw.knockout.rounds : [];
  const koRounds = koSource.map(r => ({
    round: r.round,
    name: r.name,
    weight: stageWeight(r.round),
    tieCount: r.tieCount,
    byes: Number(r.round) === 1 ? (draw.knockout.byes || []).map(b => ({ slot: b.slot, seed: b.seed, team: b.team, roundName: r.name })) : [],
    ties: (r.ties || []).map(t => ({
      key: `K${r.round}-${t.tieIndex}`, round: r.round, tieIndex: t.tieIndex,
      teamA: t.teamA, teamB: t.teamB, scoreA: t.scoreA, scoreB: t.scoreB,
      winnerTeamId: t.winnerTeamId, complete: t.complete,
      matches: allMatches
        .filter(m => Number(m.round) === Number(r.round) && Number(m.tieIndex) === Number(t.tieIndex))
        .sort((a, b) => Number(a.matchInTie) - Number(b.matchInTie))
    }))
  }));
  const leagueHtml = renderTeamLeagueBoard({
    groups: draw.groups || [], ties: leagueTies, mode: 'view',
    renderNode: (m) => renderTeamViewNode(m),
    tiesPerTeam: draw.tiesPerTeam || 3, qualifiersTotal: draw.qualifiersTotal || 12
  });
  const koHtml = renderTeamKnockoutBoard({
    rounds: koRounds, mode: 'view', renderNode: (m) => renderTeamViewNode(m)
  });
  return `<div class="tc-format-stack">
    <section class="tc-format-block">
      <div class="tc-format-title"><span>第一阶段 · 联赛</span><small>${esc(draw.drawSize || 24)} 队 · ${esc(draw.groupCount || 3)} 组 × ${esc(draw.groupSize || 8)} · 每队 ${esc(draw.tiesPerTeam || 3)} 场 · 五场三胜逐项计分 · 总排名前 ${esc(draw.qualifiersTotal || 12)} 晋级</small></div>
      ${leagueHtml}
    </section>
    <section class="tc-format-block">
      <div class="tc-format-title"><span>第二阶段 · 淘汰赛</span><small>${esc(draw.qualifiersTotal || 12)} 队 → 16 签 + ${esc(draw.knockoutByes || 4)} 轮空 · 三场两胜（${esc((draw.knockoutDisciplines || ['MS', 'WS', 'XD']).map(disciplineLabel).join('/'))}；2-0 后第 3 场不进行）</small></div>
      ${koHtml}
    </section>
  </div>`;
}

export function renderDrawBoard(draw) {
  if (draw && draw.format === 'team_league_knockout') return renderTeamDraw(draw);
  if (draw && draw.format === 'group_knockout') return renderGroupKnockoutDraw(draw);
  return renderTreeBoard({
    drawSize: draw.drawSize,
    stages: draw.stages || [],
    matches: draw.matches || [],
    mode: 'view',
    ariaLabel: '淘汰赛签表',
    renderHead: (st) => `<div class="tc-thead-top"><span class="tc-round-name">${esc(st.name)}</span></div>
      <div class="tc-thead-state">单题 ${st.weight} 分 · ${st.matchCount} 场</div>`,
    renderNode: (m) => viewNode(m)
  });
}

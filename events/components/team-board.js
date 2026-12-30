// 团体赛棋盘（第三套签表系统：团体联赛 + 淘汰赛）
// 2027 苏迪曼杯：24 队 · 3 组 × 8 · 每队联赛 3 场团体对抗（五场三胜，逐项预测 5 个单项即可推出比分）
// 联赛总排名前 12 晋级 → 16 签 + 4 轮空 → 淘汰赛三场两胜（2-0 后第 3 场不进行、不计分）。
import { esc } from '../services/ui.js';

export const TEAM_DISCIPLINE_LABELS = { MS: '男单', WS: '女单', MD: '男双', WD: '女双', XD: '混双' };

export function disciplineLabel(code) {
  return TEAM_DISCIPLINE_LABELS[String(code || '').toUpperCase()] || code || '';
}

function sideName(team) {
  if (!team) return '待定';
  return team.name || team.entityId || team.id || '待定';
}

function sideSeed(team) {
  return team && team.seed != null ? team.seed : null;
}

// 联赛小组积分榜
export function renderTeamStandingsRows(rows, opts = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const head = `<div class="tc-team-row is-head">
    <span class="tc-team-rank">#</span>
    <span class="tc-tseed">种</span>
    <span class="tc-team-name">队伍</span>
    <span class="tc-team-stat">场</span>
    <span class="tc-team-stat">胜</span>
    <span class="tc-team-stat">单项差</span>
    <span class="tc-team-points">积分</span>
    <span class="tc-team-flag"></span>
  </div>`;
  const body = list.map((r, idx) => `<div class="tc-team-row${r.qualified ? ' is-qualified' : ''}" data-team-id="${esc(r.teamId || r.entityId || '')}">
    <span class="tc-team-rank">${esc(r.groupRank != null ? r.groupRank : (r.rank != null ? r.rank : idx + 1))}</span>
    <span class="tc-tseed">${r.seed != null ? esc(r.seed) : '·'}</span>
    <span class="tc-team-name" title="${esc(sideName(r))}">${esc(sideName(r))}</span>
    <span class="tc-team-stat">${esc(r.tiesPlayed || 0)}</span>
    <span class="tc-team-stat">${esc(r.tieWins || 0)}</span>
    <span class="tc-team-stat">${r.matchDiff > 0 ? '+' + esc(r.matchDiff) : esc(r.matchDiff || 0)}</span>
    <span class="tc-team-points">${esc(r.points || 0)}<small>分</small></span>
    <span class="tc-team-flag">${r.qualified ? '<span class="tc-group-qual">出线</span>' : ''}</span>
  </div>`).join('');
  return `<div class="tc-team-standings" data-testid="team-standings">${head}${body}</div>`;
}

// 只读单项节点（签表 / 赛程展示）
export function renderTeamViewNode(m) {
  const status = m.status;
  const decided = status === 'FINAL' || status === 'REVISED';
  const voided = status === 'VOID' || m.resolution === 'void';
  const bye = status === 'BYE';
  const pending = status === 'RESULT_PENDING' || status === 'LIVE';
  const tbd = !m.sideA && !m.sideB;
  const cls = ['tc-tnode', 'is-view', 'is-team'];
  if (voided) cls.push('is-bye');
  if (tbd) cls.push('is-tbd');
  if (pending) cls.push('is-pending');
  if (status === 'LIVE') cls.push('is-live');
  if (decided) cls.push('is-final');
  let chip = '';
  if (voided) chip = '<span class="tc-tchip is-void">不进行</span>';
  else if (m.score) chip = `<span class="tc-tchip is-score">${esc(m.score)}</span>`;
  else if (status === 'RESULT_PENDING') chip = '<span class="tc-tchip is-pending">待确认</span>';
  else if (status === 'LIVE') chip = '<span class="tc-tchip is-pending">进行中</span>';
  else if (bye) chip = '<span class="tc-tchip is-bye">轮空</span>';
  const side = (s) => {
    if (!s) return '<div class="tc-tside is-empty"><span class="tc-tseed">·</span><span class="tc-tname">待定</span></div>';
    const win = !voided && !tbd && ((decided && m.winnerId === s.id) || (bye && m.winnerId === s.id));
    const lose = decided && m.winnerId && m.winnerId !== s.id;
    return `<div class="tc-tside ${win ? 'is-adv' : ''} ${lose ? 'is-loser' : ''}">
      <span class="tc-tseed">${sideSeed(s) != null ? esc(sideSeed(s)) : '·'}</span>
      <span class="tc-tname" title="${esc(sideName(s))}">${esc(sideName(s))}</span>
    </div>`;
  };
  return `<div class="${cls.join(' ')}">
    <div class="tc-tnode-top"><span class="tc-tnode-no">${esc(m.disciplineLabel || disciplineLabel(m.discipline))}</span>${chip}</div>
    ${side(m.sideA)}
    ${side(m.sideB)}
  </div>`;
}

function tieScoreDefault(tie, mode) {
  if (mode === 'pickem') return tie.scoreText || '未预测';
  if (tie.status === 'void') return '不进行';
  if (tie.complete || (Number(tie.scoreA) + Number(tie.scoreB)) > 0) return `${Number(tie.scoreA) || 0} : ${Number(tie.scoreB) || 0}`;
  return '未赛';
}

// 单个团体对抗卡片（5 单项联赛 / 最多 3 单项淘汰赛）
export function renderTeamTieCard({ tie, mode = 'view', renderNode, showMeta = true }) {
  const a = tie.teamA, b = tie.teamB;
  const winnerId = tie.winnerTeamId || tie.winnerId || null;
  const showResult = mode !== 'pickem' || tie.showResult === true;
  const winA = showResult && winnerId && a && winnerId === a.id;
  const winB = showResult && winnerId && b && winnerId === b.id;
  const meta = mode === 'pickem'
    ? (tie.matchday ? `第 ${tie.matchday} 轮` : (tie.meta || ''))
    : (tie.matchday ? `第 ${tie.matchday} 轮` : (tie.meta || ''));
  const nodes = (tie.matches || []).map(m => (renderNode ? renderNode(m, tie) : '')).join('');
  const scoreCls = ['tc-tie-score'];
  if (mode === 'pickem' && tie.hasPrediction) scoreCls.push('is-predicted');
  return `<div class="tc-tie-card${tie.bye ? ' is-bye' : ''}" data-tie-key="${esc(tie.key || '')}" data-team-a="${esc(a && a.id ? a.id : '')}" data-team-b="${esc(b && b.id ? b.id : '')}" data-stage-round="${tie.stageRound != null ? esc(tie.stageRound) : ''}">
    <div class="tc-tie-head">
      ${showMeta ? `<span class="tc-tie-meta">${esc(meta)}</span>` : '<span class="tc-tie-meta"></span>'}
      <span class="${scoreCls.join(' ')}" data-tie-score>${esc(tieScoreDefault(tie, mode))}</span>
    </div>
    <div class="tc-tie-teams">
      <span class="tc-tie-team is-a${winA ? ' is-winner' : ''}" title="${esc(sideName(a))}"><span class="tc-tseed">${sideSeed(a) != null ? esc(sideSeed(a)) : '·'}</span><span class="tc-tie-team-name">${esc(sideName(a))}</span></span>
      <span class="tc-tie-vs">VS</span>
      <span class="tc-tie-team is-b${winB ? ' is-winner' : ''}" title="${esc(sideName(b))}"><span class="tc-tseed">${sideSeed(b) != null ? esc(sideSeed(b)) : '·'}</span><span class="tc-tie-team-name">${esc(sideName(b))}</span></span>
    </div>
    <div class="tc-tie-matches">${nodes}</div>
  </div>`;
}

export function renderTeamByeCard(bye) {
  const team = bye.team || bye;
  return `<div class="tc-tie-card is-bye" data-testid="team-bye-card">
    <div class="tc-tie-head"><span class="tc-tie-meta">轮空</span><span class="tc-tie-score is-bye">直接晋级</span></div>
    <div class="tc-tie-teams is-single">
      <span class="tc-tie-team is-a is-winner"><span class="tc-tseed">${team.seed != null ? esc(team.seed) : '·'}</span><span class="tc-tie-team-name">${esc(sideName(team))}</span></span>
    </div>
    <div class="tc-tie-bye-note">${bye.seed ? `种子 ${esc(bye.seed)} · ` : ''}${esc(bye.slot != null ? `签位 ${Number(bye.slot) + 1}` : '')} 轮空晋级 ${esc(bye.roundName || '')}</div>
  </div>`;
}

// 联赛阶段：3 个小组（积分榜 + 每队 3 场 / 每组 12 场对抗卡片）
export function renderTeamLeagueBoard({ groups, ties, mode = 'view', renderStageHead, renderNode, tiesPerTeam = 3, qualifiersTotal = 12, ariaLabel = '团体联赛阶段' }) {
  const list = Array.isArray(groups) ? groups.slice().sort((a, b) => String(a.id).localeCompare(String(b.id))) : [];
  const groupHtml = list.map(g => {
    const gTies = (ties || []).filter(t => (t.group || '') === g.id)
      .sort((a, b) => (Number(a.matchday) || 0) - (Number(b.matchday) || 0) || (Number(a.position) || 0) - (Number(b.position) || 0));
    return `<section class="tc-team-group" data-group="${esc(g.id)}" data-testid="team-group">
      <div class="tc-team-group-head">
        <h3>${esc(g.label || (g.id + '组'))}</h3>
        <span class="tc-small tc-muted">${(g.standings || []).length} 队 · 每队 ${esc(tiesPerTeam)} 场 · 总排名前 ${esc(qualifiersTotal)} 晋级淘汰赛</span>
      </div>
      ${renderTeamStandingsRows(g.standings || [])}
      <div class="tc-tie-grid" role="list" aria-label="${esc((g.label || g.id) + ' 对阵')}">${gTies.map(t => renderTeamTieCard({ tie: t, mode, renderNode })).join('')}</div>
    </section>`;
  }).join('');
  return `<div class="tc-team-league" role="list" aria-label="${esc(ariaLabel)}">
    ${renderStageHead ? `<div class="tc-group-stage-head">${renderStageHead()}</div>` : ''}
    ${groupHtml || '<div class="tc-empty"><div class="tc-empty-sub">暂无分组信息</div></div>'}
  </div>`;
}

function defaultKoHead(r) {
  return `<div class="tc-thead-top"><span class="tc-round-name">${esc(r.name || '')}</span><span class="tc-thead-weight">单题 ${esc(r.weight || 1)} 分</span></div>
    <div class="tc-thead-state">${r.tieCount != null ? `${r.tieCount} 场团体对抗` : ''}</div>`;
}

// 淘汰赛阶段：4 轮列（12进8 含 4 轮空 / 1/4 / 半决赛 / 决赛）
export function renderTeamKnockoutBoard({ rounds, mode = 'view', renderNode, renderHead, ariaLabel = '团体淘汰赛签表' }) {
  const cols = (rounds || []).map(r => {
    const byes = (r.byes || []).map(renderTeamByeCard).join('');
    const ties = (r.ties || []).map(t => renderTeamTieCard({ tie: t, mode, renderNode })).join('');
    return `<div class="tc-team-ko-col" data-round="${esc(r.round)}">
      <div class="tc-team-ko-head">${renderHead ? renderHead(r) : defaultKoHead(r)}</div>
      <div class="tc-team-ko-body">${byes}${ties}</div>
    </div>`;
  }).join('');
  return `<div class="tc-team-ko-shell">
    <div class="tc-tree-hint">签表较宽，可左右滑动查看完整对阵 →</div>
    <div class="tc-team-ko-scroll" tabindex="0" aria-label="${esc(ariaLabel)}">
      <div class="tc-team-ko-board" style="--ko-rounds:${Math.max((rounds || []).length, 1)}">${cols}</div>
    </div>
  </div>`;
}

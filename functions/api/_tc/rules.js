// 羽一把 · 赛事中心 / PICK'EM 规则核心（纯函数，无运行环境依赖）
// 被 Pages Functions（服务端权威）、本地测试与演示数据脚本共同复用。
// 约定：
//   - 实体（球员/组合）使用内部实体 ID；对阵只比较实体 ID，不使用显示名。
//   - 签表 slots 为长度 2^n 的数组，相邻两格即首轮一场；null 表示轮空（BYE）。
//   - 比赛稳定 ID：<disciplineId>:r<round>:m<position>（round 从 1 开始，position 从 0 开始）。

export const DISCIPLINES = { MS: '男单', WS: '女单', MD: '男双', WD: '女双', XD: '混双', TEAM: '团体' };
export const DRAW_DISCIPLINES = ['MS', 'WS', 'MD', 'WD', 'XD'];

// ---------- 两套签表赛制 ----------
// knockout：传统单败淘汰签表（8/16/32/64/128 签，轮空自动晋级）。
// group_knockout：小组赛 + 淘汰赛（2027 起超级 1000 与世锦赛男单新赛制）。
//   男单 48 人 → 16 组 × 3 人单循环（每组 3 场，共 48 场）→ 小组第一晋级 16 强单败淘汰（8+4+2+1=15 场），共 63 场。
//   轮次约定：round 0 = 小组赛（position 0..47，每组 3 场：A1-A2 / A1-A3 / A2-A3）；round 1..4 = 16强 / 1/4决赛 / 半决赛 / 决赛。
//   羽坛预言作答口径（v2）：小组赛每组只猜 1 名出线者（16 题），淘汰赛按用户自己填写的顺序逐轮推导（用户选出的胜者进入下一轮）。
export const FORMAT_KNOCKOUT = 'knockout';
export const FORMAT_GROUP_KNOCKOUT = 'group_knockout';
export const GROUP_KNOCKOUT_SPEC = {
  format: FORMAT_GROUP_KNOCKOUT,
  formatLabel: '小组赛 + 淘汰赛',
  drawSize: 48,
  groupCount: 16,
  groupSize: 3,
  matchesPerGroup: 3,
  qualifiersPerGroup: 1,
  knockoutSize: 16,
  groupWeight: 1,
  groupLetters: 'ABCDEFGHIJKLMNOP'.split('')
};
export const GROUP_KNOCKOUT_RULESET_VERSION = 'pickem-ms-group-v2';
// 48 人小组赛制理论满分 = 16×1（每组出线者 1 题）+ 8×2 + 4×3 + 2×5 + 1×8 = 62；按 32 签示例门槛比例换算后取整
export const GROUP_KNOCKOUT_SAMPLE_THRESHOLDS = [
  { tier: 'bronze', label: '铜', min: 20 },
  { tier: 'silver', label: '银', min: 32 },
  { tier: 'gold', label: '金', min: 44 },
  { tier: 'diamond', label: '钻石', min: 54 }
];

// ---------- 第三套赛制：团体联赛 + 淘汰赛（2027 苏迪曼杯） ----------
// 男/女团体赛事不按单打签表处理：24 队分 3 组 × 8 队，每队联赛阶段只打 3 场团体对抗（不是完整循环）；
// 联赛每场团体对抗为五场三胜（实际赛果 5 个单项全部进行并计入积分）；
// 积分 = 赢下的单项数 + 获胜额外 2 分（5-0=7、4-1=6、3-2=5、2-3=2、1-4=1、0-5=0）；总排名前 12 晋级淘汰赛；
// 淘汰赛为 16 签位 + 4 个轮空，团体对抗五场三胜（5 个单项：男单/女单/男双/女双/混双，先到 3 胜即结束，剩余场次不进行=VOID 不计分）。
// 羽坛预言作答口径（v2）：联赛阶段只预测出线的 12 个国家/地区队；淘汰赛按用户填写的顺序逐轮推导，团体对抗内逐项填，
// 一方先到 3 胜（如 3-0）后剩余单项自动无需填写。
// 轮次约定：round 0 = 联赛阶段（实际赛果 36 场对抗 × 5 单项 = 180 场）；round 1..4 = 12进8 / 1/4决赛 / 半决赛 / 决赛。
export const FORMAT_TEAM_LEAGUE_KNOCKOUT = 'team_league_knockout';
export const TEAM_LEAGUE_KNOCKOUT_SPEC = {
  format: FORMAT_TEAM_LEAGUE_KNOCKOUT,
  formatLabel: '团体联赛 + 淘汰赛',
  drawSize: 24,
  groupCount: 3,
  groupSize: 8,
  tiesPerTeam: 3,
  leagueDisciplines: ['MS', 'WS', 'MD', 'WD', 'XD'],
  leagueTieSize: 5,
  qualifiersTotal: 12,
  knockoutSize: 16,
  knockoutByes: 4,
  knockoutDisciplines: ['MS', 'WS', 'MD', 'WD', 'XD'],
  knockoutTieSize: 5,
  knockoutWinsNeeded: 3,
  tieWinBonusPoints: 2,
  leagueWeight: 1,
  knockoutWeights: { 1: 2, 2: 3, 3: 5, 4: 8 }
};
export const TEAM_RULESET_VERSION = 'pickem-team-v2';
// 理论满分 = 12×1（小组赛 12 个出线名额）+ 20×2 + 20×3 + 10×5 + 5×8 = 202；按 32 签示例门槛比例换算
export const TEAM_SAMPLE_THRESHOLDS = [
  { tier: 'bronze', label: '铜', min: 65 },
  { tier: 'silver', label: '银', min: 105 },
  { tier: 'gold', label: '金', min: 144 },
  { tier: 'diamond', label: '钻石', min: 176 }
];
export const TEAM_DISCIPLINE_LABELS = { MS: '男单', WS: '女单', MD: '男双', WD: '女双', XD: '混双' };

// 轮次权重按「该轮开始时剩余人数」确定，与总签位数无关。
// 32 签：32强 1 / 16强 2 / 1/4决赛 3 / 半决赛 5 / 决赛 8 → 16*1+8*2+4*3+2*5+1*8 = 62
export const ROUND_WEIGHTS = { 64: 1, 32: 1, 16: 2, 8: 3, 4: 5, 2: 8 };

export const TRUSTED_RESULT_STATUSES = new Set(['FINAL', 'REVISED']);
export const RESULT_STATUSES = ['SCHEDULED', 'LIVE', 'RESULT_PENDING', 'FINAL', 'REVISED', 'VOID'];
export const MATCH_STATUSES = [...RESULT_STATUSES, 'BYE'];
export const PICKEM_STATUSES = ['DRAFT', 'PUBLISHED', 'SETTLING', 'SETTLED', 'SUSPENDED', 'CANCELLED'];

export const RULESET_VERSION = 'pickem-ms-v1';

// 32 签示例门槛 —— 仅为历史回测前的候选样例，不代表对所有赛事的正式承诺。
export const SAMPLE_THRESHOLDS = [
  { tier: 'bronze', label: '铜', min: 20 },
  { tier: 'silver', label: '银', min: 32 },
  { tier: 'gold', label: '金', min: 44 },
  { tier: 'diamond', label: '钻石', min: 54 }
];

export const TIER_LABELS = { bronze: '铜', silver: '银', gold: '金', diamond: '钻石', beta: 'Beta' };
export const TIER_ORDER = ['bronze', 'silver', 'gold', 'diamond'];

export function normalizeIso(value) {
  if (value == null || value === '') return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export function nowIso() {
  return new Date().toISOString();
}

// ---------- 签表结构 ----------

export function roundsForSize(size) {
  if (!Number.isInteger(size) || size < 2) return 0;
  let n = size, r = 0;
  while (n > 1) {
    if (n % 2 !== 0) return 0;
    n /= 2;
    r++;
  }
  return r;
}

export function roundName(round, size) {
  const remaining = size / Math.pow(2, round - 1);
  if (remaining === 2) return '决赛';
  if (remaining === 4) return '半决赛';
  if (remaining === 8) return '1/4决赛';
  return remaining + '强';
}

export function roundWeight(round, size) {
  const remaining = size / Math.pow(2, round - 1);
  return ROUND_WEIGHTS[remaining] ?? 1;
}

export function stageWeights(size) {
  const R = roundsForSize(size);
  if (!R) return null;
  const out = [];
  for (let round = 1; round <= R; round++) {
    out.push({ round, name: roundName(round, size), weight: roundWeight(round, size) });
  }
  return out;
}

// ---------- 赛制辅助（淘汰赛 / 小组赛+淘汰赛 共用） ----------

export function normalizeFormat(format) {
  const s = String(format || '').toLowerCase();
  if (s === FORMAT_GROUP_KNOCKOUT) return FORMAT_GROUP_KNOCKOUT;
  if (s === FORMAT_TEAM_LEAGUE_KNOCKOUT) return FORMAT_TEAM_LEAGUE_KNOCKOUT;
  return FORMAT_KNOCKOUT;
}

export function isGroupKnockoutFormat(format) {
  return normalizeFormat(format) === FORMAT_GROUP_KNOCKOUT;
}

export function isTeamLeagueKnockoutFormat(format) {
  return normalizeFormat(format) === FORMAT_TEAM_LEAGUE_KNOCKOUT;
}

export function formatLabelOf(format) {
  const fmt = normalizeFormat(format);
  if (fmt === FORMAT_GROUP_KNOCKOUT) return GROUP_KNOCKOUT_SPEC.formatLabel;
  if (fmt === FORMAT_TEAM_LEAGUE_KNOCKOUT) return TEAM_LEAGUE_KNOCKOUT_SPEC.formatLabel;
  return '单败淘汰';
}

// 从快照 / rules_json 读取团队赛配置（缺省用 2027 苏迪曼杯默认值）
export function teamSpecFrom(source = {}) {
  const s = source && typeof source === 'object' ? source : {};
  const src = s.teamSpec && typeof s.teamSpec === 'object' ? s.teamSpec : s;
  const pick = (k) => (src[k] != null ? src[k] : TEAM_LEAGUE_KNOCKOUT_SPEC[k]);
  return {
    ...TEAM_LEAGUE_KNOCKOUT_SPEC,
    groupCount: Number(pick('groupCount')),
    groupSize: Number(pick('groupSize')),
    tiesPerTeam: Number(pick('tiesPerTeam')),
    leagueTieSize: Number(pick('leagueTieSize')),
    qualifiersTotal: Number(pick('qualifiersTotal')),
    knockoutSize: Number(pick('knockoutSize')),
    knockoutByes: Number(pick('knockoutByes')),
    knockoutTieSize: Number(pick('knockoutTieSize')),
    knockoutWinsNeeded: Number(pick('knockoutWinsNeeded')),
    tieWinBonusPoints: Number(pick('tieWinBonusPoints')),
    leagueDisciplines: Array.isArray(pick('leagueDisciplines')) ? pick('leagueDisciplines') : TEAM_LEAGUE_KNOCKOUT_SPEC.leagueDisciplines,
    knockoutDisciplines: Array.isArray(pick('knockoutDisciplines')) ? pick('knockoutDisciplines') : TEAM_LEAGUE_KNOCKOUT_SPEC.knockoutDisciplines
  };
}

export function teamTieCount(spec = TEAM_LEAGUE_KNOCKOUT_SPEC) {
  return Math.round(spec.groupCount * spec.groupSize * spec.tiesPerTeam / 2);
}

// 淘汰赛某轮真实团体对抗数（12 队 16 签：12进8 有 4 场 + 4 个轮空；1/4 4；半决赛 2；决赛 1）
export function teamKnockoutTieCount(round, spec = TEAM_LEAGUE_KNOCKOUT_SPEC) {
  const r = Number(round);
  if (r <= 0) return 0;
  const slots = spec.knockoutSize / Math.pow(2, r);
  if (r === 1) return Math.max(0, slots - spec.knockoutByes);
  return slots;
}

export function teamMatchMeta(round, position, spec = TEAM_LEAGUE_KNOCKOUT_SPEC) {
  const r = Number(round), p = Number(position);
  if (r === 0) {
    const tieIndex = Math.floor(p / spec.leagueTieSize);
    const matchInTie = p % spec.leagueTieSize;
    return { stage: 'league', tieIndex, matchInTie, discipline: spec.leagueDisciplines[matchInTie] || null };
  }
  const tieIndex = Math.floor(p / spec.knockoutTieSize);
  const matchInTie = p % spec.knockoutTieSize;
  return { stage: 'knockout', tieIndex, matchInTie, discipline: spec.knockoutDisciplines[matchInTie] || null };
}

export function groupLabel(groupIndex) {
  return GROUP_KNOCKOUT_SPEC.groupLetters[Number(groupIndex)] || ('G' + (Number(groupIndex) + 1));
}

export function groupPairings(groupSize = GROUP_KNOCKOUT_SPEC.groupSize) {
  if (Number(groupSize) === 3) return [[0, 1], [0, 2], [1, 2]];
  const out = [];
  for (let i = 0; i < groupSize; i++) for (let j = i + 1; j < groupSize; j++) out.push([i, j]);
  return out;
}

// 羽坛预言「小组出线者」题目的稳定 ID：<disciplineId>:r0:g<组序号>（每组 1 题，3 名候选）
export function groupQuestionId(disciplineId, groupIndex) {
  return `${String(disciplineId || '')}:r0:g${Number(groupIndex) || 0}`;
}

export function parseGroupQuestionId(id) {
  const m = /^(.*):r0:g(\d+)$/.exec(String(id || ''));
  if (!m) return null;
  return { disciplineId: m[1], groupIndex: Number(m[2]) };
}

// 团体赛「联赛出线队」题目 ID：<disciplineId>:r0:t<teamId>（每支参赛队 1 题，选中即预测其出线）
export function teamQualifierQuestionId(disciplineId, teamId) {
  return `${String(disciplineId || '')}:r0:t${String(teamId || '')}`;
}

export function parseTeamQualifierQuestionId(id) {
  const m = /^(.*):r0:t(.+)$/.exec(String(id || ''));
  if (!m) return null;
  return { disciplineId: m[1], teamId: m[2] };
}

// 小组赛 round 0 的 position → 组序号 / 组字母 / 组内第几场（0 起）
export function groupInfoForPosition(position, groupSize = GROUP_KNOCKOUT_SPEC.groupSize) {
  const perGroup = groupPairings(groupSize).length;
  const p = Math.max(0, Number(position) || 0);
  const groupIndex = Math.floor(p / perGroup);
  return { groupIndex, group: groupLabel(groupIndex), matchInGroup: p % perGroup };
}

// 赛制对应的阶段列表（小组赛制：round 0 小组赛 1 分/场 + 16 强 2 / 1/4 决赛 3 / 半决赛 5 / 决赛 8）
export function stageWeightsFor(format, drawSize = 32, teamSpec = TEAM_LEAGUE_KNOCKOUT_SPEC) {
  if (isGroupKnockoutFormat(format)) {
    const ko = stageWeights(GROUP_KNOCKOUT_SPEC.knockoutSize) || [];
    return [{ round: 0, name: '小组赛', weight: GROUP_KNOCKOUT_SPEC.groupWeight }, ...ko];
  }
  if (isTeamLeagueKnockoutFormat(format)) {
    const spec = teamSpecFrom(teamSpec);
    return [
      { round: 0, name: '联赛阶段', weight: spec.leagueWeight },
      { round: 1, name: '12进8', weight: spec.knockoutWeights[1] },
      { round: 2, name: '1/4决赛', weight: spec.knockoutWeights[2] },
      { round: 3, name: '半决赛', weight: spec.knockoutWeights[3] },
      { round: 4, name: '决赛', weight: spec.knockoutWeights[4] }
    ];
  }
  return stageWeights(drawSize);
}

// 某轮题目数量（小组赛首轮 = 每组 1 道出线者题共 16 题；团体赛联赛 = 猜 12 个出线名额、淘汰赛按 5 单项；传统签表按 drawSize 递减）
export function stageQuestionCount(round, format = FORMAT_KNOCKOUT, drawSize = 32, teamSpec = TEAM_LEAGUE_KNOCKOUT_SPEC) {
  const r = Number(round);
  if (isGroupKnockoutFormat(format)) {
    if (r === 0) return GROUP_KNOCKOUT_SPEC.groupCount * GROUP_KNOCKOUT_SPEC.qualifiersPerGroup;
    return GROUP_KNOCKOUT_SPEC.knockoutSize / Math.pow(2, r);
  }
  if (isTeamLeagueKnockoutFormat(format)) {
    const spec = teamSpecFrom(teamSpec);
    if (r === 0) return spec.qualifiersTotal;
    return teamKnockoutTieCount(r, spec) * spec.knockoutTieSize;
  }
  return Number(drawSize) / Math.pow(2, r);
}

export function maxScoreForStages(stages, format = FORMAT_KNOCKOUT, drawSize = 32, teamSpec = TEAM_LEAGUE_KNOCKOUT_SPEC) {
  return (Array.isArray(stages) ? stages : []).reduce(
    (sum, st) => sum + Number(st.weight || 0) * stageQuestionCount(st.round, format, drawSize, teamSpec), 0
  );
}

export function matchRoundName(round, format = FORMAT_KNOCKOUT, drawSize = 32) {
  const r = Number(round);
  if (isGroupKnockoutFormat(format)) {
    if (r === 0) return '小组赛';
    return roundName(r, GROUP_KNOCKOUT_SPEC.knockoutSize);
  }
  if (isTeamLeagueKnockoutFormat(format)) {
    return ({ 0: '联赛阶段', 1: '12进8', 2: '1/4决赛', 3: '半决赛', 4: '决赛' })[r] || `第 ${r} 轮`;
  }
  return roundName(r, drawSize);
}

export function matchKey(round, position) {
  return round + ':' + position;
}

export function matchId(disciplineId, round, position) {
  return disciplineId + ':r' + round + ':m' + position;
}

// CS 式硬币阶段过关规则（2026-12 负责人拍板）：
// 铜 = 参与并保存/完成任意竞猜；银 = 3 阶段过 1；金 = 过 2；钻石 = 3 阶段全过。
// 每阶段「答对一半及以上」算过关（奇数题向上取整，如 7 题需对 4 题）。
// 三个阶段：单败赛 = 首轮（32强/64强+32强） / 16强 / 8强+4强+决赛；小组赛制 = 小组赛 / 16强 / 8强+4强+决赛；团体赛 = 联赛阶段 / 12进8 / 8强+4强+决赛。
export function buildCoinRule(format, drawSize = 32) {
  const fmt = normalizeFormat(format);
  const base = {
    mode: 'cs_stage_pass',
    version: 'cs-stage-pass-v1',
    label: 'CS 式阶段过关',
    passRatio: 0.5,
    tiers: { silver: 1, gold: 2, diamond: 3 }
  };
  if (fmt === FORMAT_GROUP_KNOCKOUT) {
    return {
      ...base,
      stages: [
        { id: 'group', name: '小组赛', rounds: [0] },
        { id: 'r16', name: '16强', rounds: [1] },
        { id: 'finals', name: '8强/4强/决赛', rounds: [2, 3, 4] }
      ]
    };
  }
  if (fmt === FORMAT_TEAM_LEAGUE_KNOCKOUT) {
    return {
      ...base,
      stages: [
        { id: 'league', name: '联赛阶段', rounds: [0] },
        { id: 'r16', name: '12进8', rounds: [1] },
        { id: 'finals', name: '8强/4强/决赛', rounds: [2, 3, 4] }
      ]
    };
  }
  const R = roundsForSize(Number(drawSize));
  if (!R || R < 3) return null;
  const finalRounds = [R - 2, R - 1, R];
  const r16Round = R - 3;
  const earlyRounds = [];
  for (let r = 1; r < r16Round; r++) earlyRounds.push(r);
  const stages = [];
  if (earlyRounds.length) {
    const firstRemaining = Number(drawSize) / Math.pow(2, earlyRounds[0] - 1);
    const lastRemaining = Number(drawSize) / Math.pow(2, earlyRounds[earlyRounds.length - 1] - 1);
    const name = earlyRounds.length === 1 ? `${firstRemaining}强` : `${firstRemaining}强/${lastRemaining}强`;
    stages.push({ id: 'early', name, rounds: earlyRounds });
  }
  stages.push({ id: 'r16', name: '16强', rounds: [r16Round] });
  stages.push({ id: 'finals', name: '8强/4强/决赛', rounds: finalRounds });
  if (stages.length < 3) return null;
  return { ...base, stages };
}

export function defaultRuleset(drawSize = 32, format = FORMAT_KNOCKOUT, opts = {}) {
  const fmt = normalizeFormat(format);
  const isGroup = fmt === FORMAT_GROUP_KNOCKOUT;
  const isTeam = fmt === FORMAT_TEAM_LEAGUE_KNOCKOUT;
  const size = isGroup ? GROUP_KNOCKOUT_SPEC.drawSize : (isTeam ? TEAM_LEAGUE_KNOCKOUT_SPEC.drawSize : Number(drawSize));
  const spec = isTeam ? teamSpecFrom(opts) : null;
  const stages = stageWeightsFor(fmt, size, spec) || [];
  const coinRule = buildCoinRule(fmt, size);
  const base = {
    rulesetVersion: isTeam ? TEAM_RULESET_VERSION : (isGroup ? GROUP_KNOCKOUT_RULESET_VERSION : RULESET_VERSION),
    discipline: isTeam ? 'TEAM' : 'MS',
    format: fmt,
    drawSize: size,
    coinRule,
    weights: Object.fromEntries(stages.map(s => [String(s.round), s.weight])),
    thresholds: (isTeam ? TEAM_SAMPLE_THRESHOLDS : (isGroup ? GROUP_KNOCKOUT_SAMPLE_THRESHOLDS : SAMPLE_THRESHOLDS)).map(t => ({ ...t })),
    sampleThresholds: true,
    policies: {
      bye: 'no_question',
      void: 'exclude_from_denominator',
      withdraw: 'compensate_full_points_if_answered',
      minCompleteness: 0,
      drawChange: 'suspend_for_review',
      ...(isGroup ? { groupTiebreak: ['wins', 'head_to_head', 'games_diff', 'points_diff', 'seed'] } : {})
    },
    formula: isGroup
      ? 'total_score = Σ(该阶段预测正确题数 × 该阶段权重)；小组赛 1 分/场，16强 2 分、1/4决赛 3 分、半决赛 5 分、决赛 8 分'
      : 'total_score = Σ(该阶段预测正确题数 × 该阶段权重)'
  };
  if (isGroup) {
    Object.assign(base, {
      groupCount: GROUP_KNOCKOUT_SPEC.groupCount,
      groupSize: GROUP_KNOCKOUT_SPEC.groupSize,
      qualifiersPerGroup: GROUP_KNOCKOUT_SPEC.qualifiersPerGroup,
      knockoutSize: GROUP_KNOCKOUT_SPEC.knockoutSize
    });
  }
  if (isTeam) {
    Object.assign(base, {
      groupCount: spec.groupCount,
      groupSize: spec.groupSize,
      tiesPerTeam: spec.tiesPerTeam,
      leagueDisciplines: spec.leagueDisciplines,
      leagueTieSize: spec.leagueTieSize,
      qualifiersTotal: spec.qualifiersTotal,
      knockoutDisciplines: spec.knockoutDisciplines,
      knockoutTieSize: spec.knockoutTieSize,
      knockoutWinsNeeded: spec.knockoutWinsNeeded,
      knockoutSize: spec.knockoutSize,
      knockoutByes: spec.knockoutByes,
      teamSpec: {
        groupCount: spec.groupCount, groupSize: spec.groupSize, tiesPerTeam: spec.tiesPerTeam,
        leagueDisciplines: spec.leagueDisciplines, leagueTieSize: spec.leagueTieSize,
        qualifiersTotal: spec.qualifiersTotal, knockoutSize: spec.knockoutSize, knockoutByes: spec.knockoutByes,
        knockoutDisciplines: spec.knockoutDisciplines, knockoutTieSize: spec.knockoutTieSize,
        knockoutWinsNeeded: spec.knockoutWinsNeeded, tieWinBonusPoints: spec.tieWinBonusPoints,
        leagueWeight: spec.leagueWeight, knockoutWeights: spec.knockoutWeights
      },
      policies: {
        ...base.policies,
        leaguePoints: '联赛赛果：每赢 1 个单项得 1 分，赢下团体对抗额外 +2 分（5-0=7 / 4-1=6 / 3-2=5 / 2-3=2 / 1-4=1 / 0-5=0）',
        qualify: `联赛总排名前 ${spec.qualifiersTotal} 晋级淘汰赛（16 签 + ${spec.knockoutByes} 轮空）；预测只需选出 ${spec.qualifiersTotal} 支出线队伍`,
        knockoutTie: `淘汰赛五场三胜（${spec.knockoutDisciplines.join('/')}），先到 ${spec.knockoutWinsNeeded} 胜即结束，剩余场次不进行不计分；预测按填写顺序推导，3-0 后无需填写剩余单项`
      },
      formula: 'total_score = Σ(该阶段预测正确题数 × 该阶段权重)；联赛出线者每题 1 分（共 12 题），12进8 2 分、1/4决赛 3 分、半决赛 5 分、决赛 8 分'
    });
  }
  return base;
}

// ---------- 场次状态辅助 ----------

export function isBye(m) {
  return !!m && (m.status === 'BYE' || m.resolution === 'bye');
}

export function isVoid(m) {
  return !!m && (m.status === 'VOID' || m.resolution === 'void');
}

// 选手退赛/弃权导致对手直接晋级的场次（resolution = walkover / retired）：
// 评分规则按「退赛补偿」处理——只要用户提交了该场预测，即使猜错也按命中给分。
export function isWithdrawal(m) {
  if (!m) return false;
  const r = String(m.resolution || '').toLowerCase();
  return r === 'walkover' || r === 'retired';
}

export function isTrustedResult(m) {
  return !!m && TRUSTED_RESULT_STATUSES.has(m.status) && !!(m.winnerId || m.winner_id) && !isBye(m);
}

// 一场的产出：winner(已定晋级者) / empty(无人晋级) / tbd(未定)
export function outcomeOf(m) {
  if (!m) return { kind: 'tbd' };
  if (m.status === 'VOID') return { kind: 'empty' };
  if (m.status === 'BYE') return m.winnerId ? { kind: 'winner', id: m.winnerId } : { kind: 'empty' };
  if ((m.status === 'FINAL' || m.status === 'REVISED') && m.winnerId) return { kind: 'winner', id: m.winnerId };
  return { kind: 'tbd' };
}

function blankMatch(disciplineId, round, position, scheduledAt = null) {
  return {
    id: matchId(disciplineId, round, position),
    disciplineId, round, position,
    sideA: null, sideB: null,
    status: 'SCHEDULED', resolution: null,
    winnerId: null, loserId: null, score: null,
    scheduledAt,
    sourceUpdatedAt: null,
    source: 'system'
  };
}

// 按上游结果写入下游双方；返回 { sideA, sideB, autoStatus, autoWinner, finalA, finalB }
function sidesFromUpstream(fa, fb) {
  const oa = outcomeOf(fa);
  const ob = outcomeOf(fb);
  const sideA = oa.kind === 'winner' ? oa.id : null;
  const sideB = ob.kind === 'winner' ? ob.id : null;
  const finalA = oa.kind !== 'tbd';
  const finalB = ob.kind !== 'tbd';
  let autoStatus = null, autoWinner = null;
  if (finalA && finalB) {
    if (!sideA && !sideB) { autoStatus = 'VOID'; autoWinner = null; }
    else if (!sideA || !sideB) { autoStatus = 'BYE'; autoWinner = sideA || sideB; }
    else { autoStatus = 'SCHEDULED'; autoWinner = null; }
  }
  return { sideA, sideB, finalA, finalB, autoStatus, autoWinner };
}

// 小组赛 + 淘汰赛骨架：48 人分 16 组（每组 3 场单循环）+ 16 强单败淘汰（8+4+2+1）
function buildGroupKnockoutSkeleton({ disciplineId, slots, seeds = null, schedule = [] }) {
  if (!Array.isArray(slots)) return { ok: false, code: 'INVALID_DRAW', error: 'slots 必须为数组' };
  const size = slots.length;
  if (size !== GROUP_KNOCKOUT_SPEC.drawSize) {
    return { ok: false, code: 'INVALID_DRAW', error: `小组赛男单签表需为 ${GROUP_KNOCKOUT_SPEC.drawSize} 人（${GROUP_KNOCKOUT_SPEC.groupCount} 组 × ${GROUP_KNOCKOUT_SPEC.groupSize} 人）` };
  }
  if (seeds != null && (!Array.isArray(seeds) || seeds.length !== size)) {
    return { ok: false, code: 'INVALID_DRAW', error: '种子数组长度必须与参赛人数一致' };
  }
  if (!disciplineId) return { ok: false, code: 'INVALID_DRAW', error: '缺少 disciplineId' };
  const seen = new Set();
  for (let i = 0; i < size; i++) {
    const id = slots[i];
    if (id == null) return { ok: false, code: 'INVALID_DRAW', error: `第 ${i + 1} 位参赛者为空，小组赛签表不允许轮空` };
    if (typeof id !== 'string' || !id) return { ok: false, code: 'INVALID_DRAW', error: '签表实体 ID 非法' };
    if (seen.has(id)) return { ok: false, code: 'INVALID_DRAW', error: '签表内出现重复实体：' + id };
    seen.add(id);
  }
  const schedMap = new Map();
  for (const s of Array.isArray(schedule) ? schedule : []) {
    if (!s) continue;
    const r = Number(s.round), p = Number(s.position);
    if (Number.isInteger(r) && r >= 0 && Number.isInteger(p) && p >= 0 && s.scheduled_at != null) {
      const iso = normalizeIso(s.scheduled_at);
      if (iso) schedMap.set(matchKey(r, p), iso);
    }
  }
  const list = [];
  const pairings = groupPairings(GROUP_KNOCKOUT_SPEC.groupSize);
  for (let g = 0; g < GROUP_KNOCKOUT_SPEC.groupCount; g++) {
    const groupSlots = slots.slice(g * GROUP_KNOCKOUT_SPEC.groupSize, (g + 1) * GROUP_KNOCKOUT_SPEC.groupSize);
    for (let k = 0; k < pairings.length; k++) {
      const position = g * pairings.length + k;
      const m = blankMatch(disciplineId, 0, position, schedMap.get(matchKey(0, position)) || null);
      m.sideA = groupSlots[pairings[k][0]];
      m.sideB = groupSlots[pairings[k][1]];
      list.push(m);
    }
  }
  const koSize = GROUP_KNOCKOUT_SPEC.knockoutSize;
  const R = roundsForSize(koSize);
  for (let round = 1; round <= R; round++) {
    const count = koSize / Math.pow(2, round);
    for (let position = 0; position < count; position++) {
      list.push(blankMatch(disciplineId, round, position, schedMap.get(matchKey(round, position)) || null));
    }
  }
  return {
    ok: true,
    matches: list,
    format: FORMAT_GROUP_KNOCKOUT,
    groupCount: GROUP_KNOCKOUT_SPEC.groupCount,
    groupSize: GROUP_KNOCKOUT_SPEC.groupSize,
    knockoutSize: koSize
  };
}

// ---------- 团体联赛 + 淘汰赛（team_league_knockout） ----------

function teamConfigFromMatches(matches, specInput = null) {
  const spec = teamSpecFrom(specInput || {});
  const leagueRows = (matches || []).filter(m => Number(m.round) === 0).sort((a, b) => Number(a.position) - Number(b.position));
  const ties = [];
  const teamOrder = [];
  const seen = new Set();
  const tieCount = Math.floor(leagueRows.length / spec.leagueTieSize);
  for (let ti = 0; ti < tieCount; ti++) {
    const first = leagueRows[ti * spec.leagueTieSize];
    if (!first) continue;
    const teamA = first.sideA, teamB = first.sideB;
    ties.push({ position: ti, group: null, matchday: 1, teamA, teamB });
    for (const t of [teamA, teamB]) if (t && !seen.has(t)) { seen.add(t); teamOrder.push(t); }
  }
  return {
    format: FORMAT_TEAM_LEAGUE_KNOCKOUT,
    drawSize: teamOrder.length,
    groupCount: spec.groupCount,
    groupSize: spec.groupSize,
    tiesPerTeam: spec.tiesPerTeam,
    leagueTies: ties,
    slots: teamOrder.map((entityId, i) => ({ slot: i, entityId, seed: null })),
    seeds: teamOrder.map(() => null)
  };
}

function buildTeamLeagueKnockoutSkeleton({ disciplineId, slots, seeds = null, schedule = [], teamConfig = null }) {
  if (!Array.isArray(slots)) return { ok: false, code: 'INVALID_DRAW', error: 'slots 必须为数组' };
  const spec = teamSpecFrom(teamConfig || {});
  if (slots.length !== spec.drawSize) {
    return { ok: false, code: 'INVALID_DRAW', error: `团体赛签表需为 ${spec.drawSize} 支队伍` };
  }
  if (!disciplineId) return { ok: false, code: 'INVALID_DRAW', error: '缺少 disciplineId' };
  const seen = new Set();
  for (let i = 0; i < slots.length; i++) {
    const id = slots[i];
    if (id == null) return { ok: false, code: 'INVALID_DRAW', error: `第 ${i + 1} 支队伍为空` };
    if (typeof id !== 'string' || !id) return { ok: false, code: 'INVALID_DRAW', error: '队伍实体 ID 非法' };
    if (seen.has(id)) return { ok: false, code: 'INVALID_DRAW', error: '签表内出现重复队伍：' + id };
    seen.add(id);
  }
  const tiesRaw = teamConfig && Array.isArray(teamConfig.leagueTies) ? teamConfig.leagueTies : [];
  if (!tiesRaw.length) return { ok: false, code: 'INVALID_DRAW', error: '缺少联赛阶段对阵（leagueTies）' };
  const ties = tiesRaw.slice().sort((a, b) => Number(a.position) - Number(b.position));
  const schedMap = new Map();
  for (const s of Array.isArray(schedule) ? schedule : []) {
    if (!s) continue;
    const r = Number(s.round), p = Number(s.position);
    if (Number.isInteger(r) && r >= 0 && Number.isInteger(p) && p >= 0 && s.scheduled_at != null) {
      const iso = normalizeIso(s.scheduled_at);
      if (iso) schedMap.set(matchKey(r, p), iso);
    }
  }
  const list = [];
  for (let ti = 0; ti < ties.length; ti++) {
    const tie = ties[ti];
    const teamA = tie.teamA != null ? tie.teamA : tie.team_a;
    const teamB = tie.teamB != null ? tie.teamB : tie.team_b;
    if (!teamA || !teamB) return { ok: false, code: 'INVALID_DRAW', error: '联赛对阵缺少队伍' };
    if (teamA === teamB) return { ok: false, code: 'INVALID_DRAW', error: '联赛对阵双方不能相同' };
    for (let k = 0; k < spec.leagueTieSize; k++) {
      const position = ti * spec.leagueTieSize + k;
      const m = blankMatch(disciplineId, 0, position, schedMap.get(matchKey(0, position)) || null);
      m.sideA = teamA; m.sideB = teamB;
      list.push(m);
    }
  }
  const R = roundsForSize(spec.knockoutSize) || 4;
  for (let round = 1; round <= R; round++) {
    const tieCount = teamKnockoutTieCount(round, spec);
    for (let ti = 0; ti < tieCount; ti++) {
      for (let k = 0; k < spec.knockoutTieSize; k++) {
        const position = ti * spec.knockoutTieSize + k;
        list.push(blankMatch(disciplineId, round, position, schedMap.get(matchKey(round, position)) || null));
      }
    }
  }
  return { ok: true, matches: list, format: FORMAT_TEAM_LEAGUE_KNOCKOUT };
}

// 团体联赛积分榜：每赢 1 个单项 1 分 + 赢下团体对抗额外 2 分；同分按 胜场 → 单项胜差 → 种子序
export function teamLeagueStandings(snapshot, matches, specInput = null) {
  const spec = specInput ? teamSpecFrom(specInput) : teamSpecFrom(snapshot || {});
  const snap = snapshot || {};
  const slots = Array.isArray(snap.slots) ? snap.slots : [];
  const seedById = new Map();
  for (const s of slots) if (s && s.entityId != null) seedById.set(s.entityId, s.seed != null ? Number(s.seed) : null);
  const leagueTies = (Array.isArray(snap.leagueTies) ? snap.leagueTies : [])
    .slice().sort((a, b) => Number(a.position) - Number(b.position));
  const rowsByPos = new Map();
  for (const m of matches || []) if (Number(m.round) === 0) rowsByPos.set(Number(m.position), m);
  const stats = new Map();
  const ensure = (teamId) => {
    if (!stats.has(teamId)) {
      stats.set(teamId, {
        teamId, seed: seedById.has(teamId) ? seedById.get(teamId) : null, group: null,
        points: 0, tieWins: 0, tieLosses: 0, tiesPlayed: 0,
        matchWins: 0, matchLosses: 0, matchDiff: 0, groupRank: null, rank: null, qualified: false
      });
    }
    return stats.get(teamId);
  };
  for (let g = 0; g < spec.groupCount; g++) {
    for (let i = 0; i < spec.groupSize; i++) {
      const s = slots[g * spec.groupSize + i];
      if (s && s.entityId != null) ensure(s.entityId).group = groupLabel(g);
    }
  }
  let leagueComplete = leagueTies.length > 0;
  for (const tie of leagueTies) {
    if (!tie) { leagueComplete = false; continue; }
    const teamA = tie.teamA != null ? tie.teamA : tie.team_a;
    const teamB = tie.teamB != null ? tie.teamB : tie.team_b;
    if (!teamA || !teamB) { leagueComplete = false; continue; }
    const a = ensure(teamA), b = ensure(teamB);
    if (tie.group) { a.group = a.group || tie.group; b.group = b.group || tie.group; }
    let winsA = 0, winsB = 0, pending = 0;
    for (let k = 0; k < spec.leagueTieSize; k++) {
      const row = rowsByPos.get(Number(tie.position) * spec.leagueTieSize + k);
      if (!row) { pending++; continue; }
      if (isVoid(row)) continue;
      const done = (row.status === 'FINAL' || row.status === 'REVISED') && (row.winnerId || row.winner_id);
      if (!done) { pending++; continue; }
      const w = row.winnerId || row.winner_id;
      if (w === teamA) winsA++; else if (w === teamB) winsB++;
    }
    if (pending === 0) {
      a.tiesPlayed++; b.tiesPlayed++;
      a.matchWins += winsA; a.matchLosses += winsB; b.matchWins += winsB; b.matchLosses += winsA;
      a.matchDiff += winsA - winsB; b.matchDiff += winsB - winsA;
      a.points += winsA + (winsA > winsB ? spec.tieWinBonusPoints : 0);
      b.points += winsB + (winsB > winsA ? spec.tieWinBonusPoints : 0);
      if (winsA > winsB) { a.tieWins++; b.tieLosses++; }
      else if (winsB > winsA) { b.tieWins++; a.tieLosses++; }
    } else {
      leagueComplete = false;
    }
  }
  const seedOf = r => (r.seed != null ? r.seed : 999);
  const list = [...stats.values()];
  list.sort((a, b) => (b.points - a.points) || (b.tieWins - a.tieWins) || (b.matchDiff - a.matchDiff) ||
    (b.matchWins - a.matchWins) || (seedOf(a) - seedOf(b)) || (a.teamId < b.teamId ? -1 : a.teamId > b.teamId ? 1 : 0));
  list.forEach((r, i) => { r.rank = i + 1; r.qualified = i < spec.qualifiersTotal; });
  const groups = {};
  for (let g = 0; g < spec.groupCount; g++) {
    const id = groupLabel(g);
    groups[id] = list.filter(r => r.group === id).map((r, idx) => ({ ...r, groupRank: idx + 1 }));
  }
  const qualified = leagueComplete ? list.filter(r => r.qualified).sort((a, b) => a.rank - b.rank) : [];
  return { complete: leagueComplete, teams: list, groups, qualified };
}

// 总结一个团体对抗（联赛 5 项 / 淘汰赛最多 3 项）的比分与胜者
export function summarizeTeamTie({ round, tieIndex, matches = [], disciplineCount = 3, winsNeeded = 2, teamA = null, teamB = null }) {
  const rows = [];
  for (let k = 0; k < disciplineCount; k++) {
    const row = matches.find(m => Number(m.round) === Number(round) && Number(m.position) === Number(tieIndex) * disciplineCount + k);
    if (row) rows.push(row);
  }
  let a = teamA, b = teamB;
  if (!a || !b) {
    const first = rows.find(r => (r.sideA != null || r.side_a != null));
    if (first) { a = a || first.sideA || first.side_a; b = b || first.sideB || first.side_b; }
  }
  let scoreA = 0, scoreB = 0, pending = 0, voidCount = 0;
  for (const r of rows) {
    if (isVoid(r)) { voidCount++; continue; }
    const w = r.winnerId != null ? r.winnerId : r.winner_id;
    if ((r.status === 'FINAL' || r.status === 'REVISED') && w) {
      if (w === a) scoreA++; else if (w === b) scoreB++;
    } else pending++;
  }
  const winnerTeamId = scoreA >= winsNeeded ? a : (scoreB >= winsNeeded ? b : null);
  return { teamA: a, teamB: b, scoreA, scoreB, winnerTeamId, complete: winnerTeamId != null, pending, voidCount, rows };
}

// 出线队按「队伍种子顺位」落位 12 强签表（与羽坛预言里用户只选出线队、其余签位自动推导的口径一致）
export function sortTeamQualifiersBySeed(teamIds, snapshot) {
  const slots = snapshot && Array.isArray(snapshot.slots) ? snapshot.slots : [];
  const seedOf = new Map();
  for (const s of slots) {
    const id = s && typeof s === 'object' ? (s.entityId != null ? s.entityId : s.id) : s;
    if (id != null) seedOf.set(String(id), s && s.seed != null ? Number(s.seed) : null);
  }
  const list = (Array.isArray(teamIds) ? teamIds : []).slice();
  const key = (id) => (seedOf.has(String(id)) && seedOf.get(String(id)) != null ? seedOf.get(String(id)) : 999);
  list.sort((a, b) => key(a) - key(b) || (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
  return list;
}

function teamR16Template(qualified) {
  const q = qualified || [];
  return [
    { tieIndex: 0, slot: 1, teamA: q[7] || null, teamB: q[8] || null },
    { tieIndex: 1, slot: 2, teamA: q[4] || null, teamB: q[11] || null },
    { tieIndex: 2, slot: 5, teamA: q[10] || null, teamB: q[5] || null },
    { tieIndex: 3, slot: 6, teamA: q[6] || null, teamB: q[9] || null }
  ];
}

function fillTeamTieSides(rows, round, tieIndex, teamA, teamB, spec) {
  for (let k = 0; k < spec.knockoutTieSize; k++) {
    const m = rows.find(x => Number(x.round) === round && Number(x.position) === tieIndex * spec.knockoutTieSize + k);
    if (!m) continue;
    m.sideA = teamA || null;
    m.sideB = teamB || null;
  }
}

function processTeamKnockoutTieRow({ m, res, tieRows, spec }) {
  const round = Number(m.round), position = Number(m.position);
  let winsA = 0, winsB = 0;
  const baseA = m.sideA, baseB = m.sideB;
  for (const r of tieRows) {
    if (isVoid(r)) continue;
    if ((r.status === 'FINAL' || r.status === 'REVISED') && r.winnerId) {
      if (r.winnerId === baseA) winsA++; else if (r.winnerId === baseB) winsB++;
    }
  }
  const decidedAlready = winsA >= spec.knockoutWinsNeeded || winsB >= spec.knockoutWinsNeeded;
  if (decidedAlready) {
    if (res) {
      const st = String(res.status || '').toUpperCase();
      if (st === 'VOID') {
        m.status = 'VOID'; m.resolution = 'void'; m.winnerId = null; m.loserId = null; m.score = cleanScore(res.score);
        return { ok: true };
      }
      return { ok: false, code: 'TIE_DECIDED', error: '该团体对抗已分出胜负，剩余场次不进行', round, position };
    }
    m.status = 'VOID'; m.resolution = 'void'; m.winnerId = null; m.loserId = null; m.source = 'system';
    return { ok: true };
  }
  if (!res) return { ok: true };
  const applied = applyResultFields(m, res);
  if (!applied.ok) return { ok: false, ...applied, round, position };
  Object.assign(m, applied.match);
  return { ok: true };
}

function resolveTeamKnockoutBracket({ disciplineId, snapshot, schedule = [], results = [] }) {
  const cfg = snapshot && (snapshot.slots || snapshot.leagueTies) ? snapshot : teamConfigFromMatches(snapshot && snapshot.matches ? snapshot.matches : [], snapshot);
  const spec = teamSpecFrom(cfg || {});
  const slots = (Array.isArray(cfg.slots) ? cfg.slots : []).map(s => (s && typeof s === 'object') ? (s.entityId != null ? s.entityId : s.id) : s);
  const built = buildTeamLeagueKnockoutSkeleton({ disciplineId, slots, schedule, teamConfig: cfg });
  if (!built.ok) return built;
  const matches = built.matches;
  const resMap = new Map();
  for (const r of Array.isArray(results) ? results : []) {
    if (!r) continue;
    const round = Number(r.round), position = Number(r.position);
    if (!Number.isInteger(round) || round < 0 || !Number.isInteger(position) || position < 0) {
      return { ok: false, code: 'BAD_RESULT', error: '赛果轮次/场次非法' };
    }
    const key = matchKey(round, position);
    if (!matches.some(m => m.round === round && m.position === position)) {
      return { ok: false, code: 'BAD_RESULT', error: '赛果指向不存在的场次 ' + key };
    }
    if (resMap.has(key)) return { ok: false, code: 'BAD_RESULT', error: '同一场次收到重复赛果 ' + key };
    resMap.set(key, r);
  }
  // 1) 联赛阶段单项赛果
  for (const m of matches.filter(x => x.round === 0)) {
    const res = resMap.get(matchKey(0, m.position));
    if (!res) continue;
    const applied = applyResultFields(m, res);
    if (!applied.ok) return { ok: false, ...applied, round: 0, position: m.position };
    Object.assign(m, applied.match);
  }
  // 2) 联赛积分榜 → 前 12 晋级 → 填充淘汰赛
  const standings = teamLeagueStandings(cfg, matches, spec);
  const qualifiedIds = standings.complete ? sortTeamQualifiersBySeed(standings.qualified.map(r => r.teamId), cfg) : [];
  if (qualifiedIds.length >= spec.qualifiersTotal) {
    const r16 = teamR16Template(qualifiedIds);
    for (const t of r16) fillTeamTieSides(matches, 1, t.tieIndex, t.teamA, t.teamB, spec);
    let prevWinners = null;
    for (let round = 1; round <= 4; round++) {
      const tieCount = teamKnockoutTieCount(round, spec);
      if (round >= 2) {
        let pairs;
        if (round === 2) {
          const w = prevWinners || [];
          pairs = [
            [qualifiedIds[0] || null, w[0] || null],
            [w[1] || null, qualifiedIds[3] || null],
            [qualifiedIds[2] || null, w[2] || null],
            [w[3] || null, qualifiedIds[1] || null]
          ];
        } else if (round === 3) {
          const w = prevWinners || [];
          pairs = [[w[0] || null, w[1] || null], [w[2] || null, w[3] || null]];
        } else {
          const w = prevWinners || [];
          pairs = [[w[0] || null, w[1] || null]];
        }
        for (let ti = 0; ti < tieCount; ti++) fillTeamTieSides(matches, round, ti, pairs[ti] ? pairs[ti][0] : null, pairs[ti] ? pairs[ti][1] : null, spec);
      }
      const winners = [];
      for (let ti = 0; ti < tieCount; ti++) {
        const tieRows = [];
        for (let k = 0; k < spec.knockoutTieSize; k++) {
          const m = matches.find(x => Number(x.round) === round && Number(x.position) === ti * spec.knockoutTieSize + k);
          if (!m) continue;
          const res = resMap.get(matchKey(round, m.position));
          const st = processTeamKnockoutTieRow({ m, res, tieRows, spec });
          if (!st.ok) return st;
          tieRows.push(m);
        }
        const sum = summarizeTeamTie({ round, tieIndex: ti, matches, disciplineCount: spec.knockoutTieSize, winsNeeded: spec.knockoutWinsNeeded });
        winners.push(sum.winnerTeamId || null);
      }
      prevWinners = winners;
    }
  } else {
    // 联赛尚未完成：淘汰赛对阵待定；如强行带淘汰赛赛果则按 SIDES_TBD 拒绝
    for (const m of matches.filter(x => x.round >= 1)) {
      const res = resMap.get(matchKey(m.round, m.position));
      if (!res) continue;
      const applied = applyResultFields(m, res);
      if (!applied.ok) return { ok: false, ...applied, round: m.round, position: m.position };
      Object.assign(m, applied.match);
    }
  }
  return { ok: true, matches, format: FORMAT_TEAM_LEAGUE_KNOCKOUT };
}

// 淘汰赛结构（轮空 + 各轮团体对抗）供前端签表/赛程展示
export function teamKnockoutStructure(snapshot, matches) {
  const spec = teamSpecFrom(snapshot || {});
  const standings = teamLeagueStandings(snapshot, matches, spec);
  const qualified = standings.complete ? standings.qualified : [];
  const q = sortTeamQualifiersBySeed(qualified.map(r => r.teamId), snapshot);
  const byes = q.length >= spec.qualifiersTotal ? [
    { slot: 0, seed: 1, teamId: q[0] },
    { slot: 3, seed: 4, teamId: q[3] },
    { slot: 4, seed: 3, teamId: q[2] },
    { slot: 7, seed: 2, teamId: q[1] }
  ] : [];
  const rounds = [];
  for (let round = 1; round <= 4; round++) {
    const tieCount = teamKnockoutTieCount(round, spec);
    const ties = [];
    for (let ti = 0; ti < tieCount; ti++) {
      const first = (matches || []).find(m => Number(m.round) === round && Number(m.position) === ti * spec.knockoutTieSize);
      const sum = summarizeTeamTie({ round, tieIndex: ti, matches: matches || [], disciplineCount: spec.knockoutTieSize, winsNeeded: spec.knockoutWinsNeeded });
      ties.push({
        tieIndex: ti,
        teamA: first ? (first.sideA != null ? first.sideA : first.side_a) : (sum.teamA || null),
        teamB: first ? (first.sideB != null ? first.sideB : first.side_b) : (sum.teamB || null),
        scoreA: sum.scoreA, scoreB: sum.scoreB,
        winnerTeamId: sum.winnerTeamId, complete: sum.complete, pending: sum.pending, voidCount: sum.voidCount
      });
    }
    rounds.push({ round, name: matchRoundName(round, FORMAT_TEAM_LEAGUE_KNOCKOUT), tieCount, ties });
  }
  return { byes, rounds, qualified };
}

function applyTeamMatchResult(matches, input, opts = {}) {
  const cfgInput = opts.snapshot && (opts.snapshot.slots || opts.snapshot.leagueTies) ? opts.snapshot : teamConfigFromMatches(matches, opts.spec || opts.snapshot || {});
  const spec = teamSpecFrom(cfgInput || {});
  const round = Number(input.round), position = Number(input.position);
  const target = matches.find(m => Number(m.round) === round && Number(m.position) === position);
  if (!target) return { ok: false, code: 'NOT_FOUND', error: '场次不存在' };
  const applied = applyResultFields(target, { ...input, source: input.source || 'admin' }, { confirmOnly: true });
  if (!applied.ok) return applied;

  // 用目标赛果覆盖现有赛果列表后整体重算（团队赛依赖关系跨团体对抗轮次）
  const results = [];
  for (const m of matches) {
    if (Number(m.round) === round && Number(m.position) === position) continue;
    if (m.status === 'FINAL' || m.status === 'REVISED') {
      results.push({ round: m.round, position: m.position, status: m.status, winnerEntityId: m.winnerId, score: m.score, resolution: m.resolution });
    } else if (m.status === 'VOID') {
      results.push({ round: m.round, position: m.position, status: 'VOID', score: m.score, resolution: 'void' });
    }
  }
  if (applied.match.status === 'FINAL' || applied.match.status === 'REVISED') {
    results.push({ round, position, status: applied.match.status, winnerEntityId: applied.match.winnerId, score: applied.match.score, resolution: applied.match.resolution });
  } else if (applied.match.status === 'VOID') {
    results.push({ round, position, status: 'VOID', score: applied.match.score, resolution: 'void' });
  }
  const resolved = resolveTeamKnockoutBracket({ disciplineId: target.disciplineId || input.disciplineId || '', snapshot: cfgInput, schedule: opts.schedule || [], results });
  if (!resolved.ok) return resolved;
  const newList = resolved.matches;

  // 下游/其它已确认赛果若因本次修改被改写或取消 → DEPENDENT
  for (const old of matches) {
    if (Number(old.round) === round && Number(old.position) === position) continue;
    if (old.status !== 'FINAL' && old.status !== 'REVISED') continue;
    const next = newList.find(m => m.id === old.id);
    if (!next || next.status === 'VOID' || next.status === 'BYE' || (next.status !== 'FINAL' && next.status !== 'REVISED') || next.winnerId !== old.winnerId) {
      return { ok: false, code: 'DEPENDENT', error: '上游结果变化会影响已有确认赛果的下游场次', round: old.round, position: old.position };
    }
  }

  const nextTarget = newList.find(m => Number(m.round) === round && Number(m.position) === position) || applied.match;
  // 已确认赛果同胜者改比分 → 标 REVISED
  if (target.status === 'FINAL' && (nextTarget.status === 'FINAL' || nextTarget.status === 'REVISED')) {
    const changed = nextTarget.winnerId !== target.winnerId || nextTarget.score !== target.score || nextTarget.resolution !== target.resolution;
    if (changed) nextTarget.status = 'REVISED';
  }
  const changed = matches.some(old => {
    const next = newList.find(m => m.id === old.id);
    return !next || next.status !== old.status || next.winnerId !== old.winnerId || next.sideA !== old.sideA || next.sideB !== old.sideB || next.score !== old.score;
  });
  if (!changed) return { ok: true, matches: matches.map(m => ({ ...m })), changed: false, match: nextTarget };
  return { ok: true, matches: newList, changed: true, match: nextTarget };
}

// 由签表 slots 生成骨架（首轮落位 + 轮空自动晋级；后续轮次按已定胜者填充）
export function buildSkeleton({ disciplineId, slots, seeds = null, schedule = [], format = FORMAT_KNOCKOUT, teamConfig = null }) {
  if (isGroupKnockoutFormat(format)) return buildGroupKnockoutSkeleton({ disciplineId, slots, seeds, schedule });
  if (isTeamLeagueKnockoutFormat(format)) return buildTeamLeagueKnockoutSkeleton({ disciplineId, slots, seeds, schedule, teamConfig });
  if (!Array.isArray(slots)) return { ok: false, code: 'INVALID_DRAW', error: 'slots 必须为数组' };
  const size = slots.length;
  const R = roundsForSize(size);
  if (!R) return { ok: false, code: 'INVALID_DRAW', error: '签位规模需为 2 的幂' };
  if (!disciplineId) return { ok: false, code: 'INVALID_DRAW', error: '缺少 disciplineId' };
  if (seeds != null && (!Array.isArray(seeds) || seeds.length !== size)) {
    return { ok: false, code: 'INVALID_DRAW', error: '种子数组长度必须与签位一致' };
  }
  const seen = new Set();
  for (const id of slots) {
    if (id == null) continue;
    if (typeof id !== 'string' || !id) return { ok: false, code: 'INVALID_DRAW', error: '签表实体 ID 非法' };
    if (seen.has(id)) return { ok: false, code: 'INVALID_DRAW', error: '签表内出现重复实体：' + id };
    seen.add(id);
  }
  const schedMap = new Map();
  for (const s of Array.isArray(schedule) ? schedule : []) {
    if (!s) continue;
    const r = Number(s.round), p = Number(s.position);
    if (Number.isInteger(r) && r >= 1 && Number.isInteger(p) && p >= 0 && s.scheduled_at != null) {
      const iso = normalizeIso(s.scheduled_at);
      if (iso) schedMap.set(matchKey(r, p), iso);
    }
  }
  const list = [];
  for (let round = 1; round <= R; round++) {
    const count = size / Math.pow(2, round);
    for (let position = 0; position < count; position++) {
      list.push(blankMatch(disciplineId, round, position, schedMap.get(matchKey(round, position)) || null));
    }
  }
  // 首轮落位
  const r1Count = size / 2;
  for (let p = 0; p < r1Count; p++) {
    const m = list.find(x => x.round === 1 && x.position === p);
    const a = slots[p * 2] ?? null;
    const b = slots[p * 2 + 1] ?? null;
    if (!a && !b) return { ok: false, code: 'INVALID_DRAW', error: `首轮第 ${p + 1} 场双方均为空，签表非法` };
    m.sideA = a;
    m.sideB = b;
    if (!a || !b) {
      m.status = 'BYE';
      m.resolution = 'bye';
      m.winnerId = a || b;
      m.source = 'system';
    }
  }
  // 后续轮次按轮空/自动晋级填充
  for (let round = 2; round <= R; round++) {
    const count = size / Math.pow(2, round);
    for (let position = 0; position < count; position++) {
      const m = list.find(x => x.round === round && x.position === position);
      const fa = list.find(x => x.round === round - 1 && x.position === position * 2);
      const fb = list.find(x => x.round === round - 1 && x.position === position * 2 + 1);
      const s = sidesFromUpstream(fa, fb);
      m.sideA = s.sideA;
      m.sideB = s.sideB;
      if (s.finalA && s.finalB) {
        if (s.autoStatus === 'BYE') {
          m.status = 'BYE';
          m.resolution = 'bye';
          m.winnerId = s.autoWinner;
          m.source = 'system';
        } else if (s.autoStatus === 'VOID') {
          m.status = 'VOID';
          m.resolution = 'void';
          m.winnerId = null;
          m.source = 'system';
        }
      }
    }
  }
  return { ok: true, matches: list };
}

function cleanScore(v) {
  if (v == null) return null;
  const s = String(v).trim().slice(0, 120);
  return s || null;
}

function normalizeResultStatus(v) {
  const s = String(v || '').toUpperCase();
  return RESULT_STATUSES.includes(s) ? s : null;
}

function normalizeResolution(v, status) {
  const r = String(v || '').toLowerCase();
  if (status === 'VOID') return 'void';
  if (r === 'walkover' || r === 'retired' || r === 'normal') return r;
  return 'normal';
}

// 将一条来源/管理员赛果应用到匹配对象（只做字段校验与写入，不做下游推进）
function applyResultFields(m, res, opts = {}) {
  const status = normalizeResultStatus(res.status);
  if (!status) return { ok: false, code: 'INVALID_STATUS', error: '赛果状态非法：' + res.status };
  if (opts.confirmOnly && status !== 'FINAL' && status !== 'VOID') {
    return { ok: false, code: 'INVALID_STATUS', error: '确认接口只接受 FINAL 或 VOID' };
  }
  if (isBye(m)) return { ok: false, code: 'BYE', error: '轮空场次无需录入赛果' };
  if (status === 'VOID') {
    return {
      ok: true,
      match: {
        ...m, status: 'VOID', resolution: 'void',
        winnerId: null, loserId: null, score: cleanScore(res.score),
        source: res.source || m.source || 'manual',
        sourceUpdatedAt: normalizeIso(res.sourceUpdatedAt) || m.sourceUpdatedAt || null
      }
    };
  }
  if (!TRUSTED_RESULT_STATUSES.has(status)) {
    // SCHEDULED / LIVE / RESULT_PENDING：只更新状态，不带胜者
    return {
      ok: true,
      match: {
        ...m, status, winnerId: null, loserId: null, resolution: null,
        source: res.source || m.source || 'manual',
        sourceUpdatedAt: normalizeIso(res.sourceUpdatedAt) || m.sourceUpdatedAt || null
      }
    };
  }
  if (!m.sideA || !m.sideB) {
    return { ok: false, code: 'SIDES_TBD', error: '对阵双方尚未确定，不能录入赛果' };
  }
  const winnerId = res.winnerEntityId != null ? String(res.winnerEntityId) : '';
  if (winnerId !== m.sideA && winnerId !== m.sideB) {
    return { ok: false, code: 'INVALID_ENTITY', error: '胜者必须是本场对阵双方之一' };
  }
  const loserId = winnerId === m.sideA ? m.sideB : m.sideA;
  return {
    ok: true,
    match: {
      ...m,
      status,
      resolution: normalizeResolution(res.resolution, status),
      winnerId, loserId,
      score: cleanScore(res.score),
      source: res.source || m.source || 'manual',
      sourceUpdatedAt: normalizeIso(res.sourceUpdatedAt) || m.sourceUpdatedAt || null
    }
  };
}

// ---------- 小组赛积分与同分判定 ----------
// 记分串按「胜者分数在前」的惯例解析（如 21-18 19-21 21-15）；只用于同分时的局分差/总分差。
export function parseScoreSets(score) {
  const out = { gamesWon: 0, gamesLost: 0, pointsFor: 0, pointsAgainst: 0 };
  const tokens = String(score || '').match(/\d+\s*[-:]\s*\d+/g) || [];
  for (const tok of tokens) {
    const parts = tok.split(/[-:]/).map(x => Number(x.trim()));
    const a = parts[0], b = parts[1];
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    if (a > b) out.gamesWon++; else if (b > a) out.gamesLost++;
    out.pointsFor += a; out.pointsAgainst += b;
  }
  return out;
}

// 3 人小组单循环排名：胜场 → 两人同分看相互战绩 → 局分差 → 总分差 → 种子序 → 实体 ID
export function resolveGroupStandings({ slots, seeds = [], matches = [], qualifiersPerGroup = GROUP_KNOCKOUT_SPEC.qualifiersPerGroup } = {}) {
  const ids = (Array.isArray(slots) ? slots : []).filter(Boolean);
  const rows = new Map();
  ids.forEach((id, idx) => rows.set(id, {
    entityId: id,
    seed: seeds && seeds[idx] != null && Number.isFinite(Number(seeds[idx])) ? Number(seeds[idx]) : null,
    wins: 0, losses: 0, played: 0,
    gamesWon: 0, gamesLost: 0, pointsFor: 0, pointsAgainst: 0
  }));
  const h2h = new Map();
  let effective = 0, decided = 0;
  for (const m of Array.isArray(matches) ? matches : []) {
    if (!m || isVoid(m)) continue;
    effective++;
    const done = (m.status === 'FINAL' || m.status === 'REVISED') && m.winnerId;
    if (!done) continue;
    const a = rows.get(m.sideA), b = rows.get(m.sideB);
    if (!a || !b) continue;
    const w = rows.get(m.winnerId);
    const l = m.winnerId === m.sideA ? b : (m.winnerId === m.sideB ? a : null);
    if (!w || !l) continue;
    decided++;
    w.wins++; l.losses++; w.played++; l.played++;
    h2h.set([w.entityId, l.entityId].sort().join('|'), w.entityId);
    const sets = parseScoreSets(m.score);
    w.gamesWon += sets.gamesWon; w.gamesLost += sets.gamesLost;
    w.pointsFor += sets.pointsFor; w.pointsAgainst += sets.pointsAgainst;
    l.gamesWon += sets.gamesLost; l.gamesLost += sets.gamesWon;
    l.pointsFor += sets.pointsAgainst; l.pointsAgainst += sets.pointsFor;
  }
  const complete = Array.isArray(matches) && matches.length > 0 && effective > 0 && decided === effective;
  const list = [...rows.values()].map(r => ({
    ...r,
    gamesDiff: r.gamesWon - r.gamesLost,
    pointsDiff: r.pointsFor - r.pointsAgainst
  }));
  const seedOf = r => (r.seed != null ? r.seed : 999);
  const fallback = (a, b) => (b.gamesDiff - a.gamesDiff) || (b.pointsDiff - a.pointsDiff) ||
    (seedOf(a) - seedOf(b)) || (a.entityId < b.entityId ? -1 : a.entityId > b.entityId ? 1 : 0);
  list.sort((a, b) => (b.wins - a.wins) || fallback(a, b));
  // 两人同胜场：先比较相互战绩（3 人循环同分时无两人相互优势，按局分差/总分差/种子序）
  for (let i = 0; i < list.length;) {
    let j = i;
    while (j < list.length && list[j].wins === list[i].wins) j++;
    if (j - i === 2) {
      const x = list[i], y = list[j - 1];
      const hw = h2h.get([x.entityId, y.entityId].sort().join('|'));
      if (hw === y.entityId) { list[i] = y; list[j - 1] = x; }
    }
    i = j;
  }
  const ranked = list.map((r, idx) => ({ ...r, rank: idx + 1, qualified: complete && idx < qualifiersPerGroup }));
  return {
    complete,
    standings: ranked,
    qualifiers: complete ? ranked.slice(0, qualifiersPerGroup).map(r => r.entityId) : [],
    winnerId: complete && ranked.length ? ranked[0].entityId : null
  };
}

// 从当前小组赛场次还原每组 3 个签位顺序（slot0/slot1/slot2）与组内场次
function groupStateFromMatches(matches) {
  const byGroup = new Map();
  for (const m of matches) {
    if (Number(m.round) !== 0) continue;
    const { groupIndex } = groupInfoForPosition(m.position);
    if (!byGroup.has(groupIndex)) byGroup.set(groupIndex, []);
    byGroup.get(groupIndex).push(m);
  }
  const out = [];
  for (let g = 0; g < GROUP_KNOCKOUT_SPEC.groupCount; g++) {
    const ms = (byGroup.get(g) || []).slice().sort((a, b) => Number(a.position) - Number(b.position));
    const m0 = ms.find(x => Number(x.position) % 3 === 0);
    const m1 = ms.find(x => Number(x.position) % 3 === 1);
    const m2 = ms.find(x => Number(x.position) % 3 === 2);
    if (!m0 || !m1 || !m2) { out.push(null); continue; }
    out.push({ groupIndex: g, matches: [m0, m1, m2], slots: [m0.sideA, m0.sideB, m1.sideB] });
  }
  return out;
}

function computeGroupQualifiers(matches, seeds = null) {
  const groups = groupStateFromMatches(matches);
  return groups.map(g => {
    if (!g) return { complete: false, qualifier: null, standings: [] };
    const base = g.groupIndex * GROUP_KNOCKOUT_SPEC.groupSize;
    const seedForGroup = Array.isArray(seeds) ? seeds.slice(base, base + GROUP_KNOCKOUT_SPEC.groupSize) : [];
    const st = resolveGroupStandings({ slots: g.slots, seeds: seedForGroup, matches: g.matches });
    return { complete: st.complete, qualifier: st.winnerId, standings: st.standings };
  });
}

// 将每组第一写入 16 强对阵：相邻两小组第一交手（A1 vs B1、C1 vs D1 …）
function fillKnockoutSidesFromGroups(list, seeds = null) {
  const quals = computeGroupQualifiers(list, seeds);
  const r16Count = GROUP_KNOCKOUT_SPEC.knockoutSize / 2;
  for (let p = 0; p < r16Count; p++) {
    const m = list.find(x => Number(x.round) === 1 && Number(x.position) === p);
    if (!m) continue;
    const qa = quals[2 * p], qb = quals[2 * p + 1];
    m.sideA = qa && qa.qualifier ? qa.qualifier : null;
    m.sideB = qb && qb.qualifier ? qb.qualifier : null;
  }
  return quals;
}

function resolveGroupKnockoutBracket({ disciplineId, slots, seeds = null, schedule = [], results = [] }) {
  const built = buildGroupKnockoutSkeleton({ disciplineId, slots, seeds, schedule });
  if (!built.ok) return built;
  const matches = built.matches;
  const R = roundsForSize(GROUP_KNOCKOUT_SPEC.knockoutSize);
  const resMap = new Map();
  for (const r of Array.isArray(results) ? results : []) {
    if (!r) continue;
    const round = Number(r.round), position = Number(r.position);
    if (!Number.isInteger(round) || round < 0 || !Number.isInteger(position) || position < 0) {
      return { ok: false, code: 'BAD_RESULT', error: '赛果轮次/场次非法' };
    }
    const key = matchKey(round, position);
    if (!matches.some(m => m.round === round && m.position === position)) {
      return { ok: false, code: 'BAD_RESULT', error: '赛果指向不存在的场次 ' + key };
    }
    if (resMap.has(key)) return { ok: false, code: 'BAD_RESULT', error: '同一场次收到重复赛果 ' + key };
    resMap.set(key, r);
  }
  // 1) 小组赛结果（round 0）
  for (const m of matches.filter(x => x.round === 0)) {
    const res = resMap.get(matchKey(0, m.position));
    if (!res) continue;
    const applied = applyResultFields(m, res);
    if (!applied.ok) return { ok: false, ...applied, round: 0, position: m.position };
    Object.assign(m, applied.match);
  }
  // 2) 由小组第一填 16 强对阵（小组未完成则该侧待定）
  fillKnockoutSidesFromGroups(matches, seeds);
  // 3) 淘汰赛结果（round 1..4）
  for (let round = 1; round <= R; round++) {
    const count = GROUP_KNOCKOUT_SPEC.knockoutSize / Math.pow(2, round);
    for (let position = 0; position < count; position++) {
      const m = matches.find(x => x.round === round && x.position === position);
      if (round >= 2) {
        const fa = matches.find(x => x.round === round - 1 && x.position === position * 2);
        const fb = matches.find(x => x.round === round - 1 && x.position === position * 2 + 1);
        const s = sidesFromUpstream(fa, fb);
        if (s.finalA && s.finalB) {
          m.sideA = s.sideA;
          m.sideB = s.sideB;
          if (s.autoStatus === 'BYE') { m.status = 'BYE'; m.resolution = 'bye'; m.winnerId = s.autoWinner; m.source = 'system'; }
          else if (s.autoStatus === 'VOID') { m.status = 'VOID'; m.resolution = 'void'; m.winnerId = null; m.source = 'system'; }
        } else {
          m.sideA = s.sideA;
          m.sideB = s.sideB;
        }
      }
      const res = resMap.get(matchKey(round, position));
      if (!res) continue;
      const applied = applyResultFields(m, res);
      if (!applied.ok) return { ok: false, ...applied, round, position };
      Object.assign(m, applied.match);
    }
  }
  return { ok: true, matches, format: FORMAT_GROUP_KNOCKOUT };
}

// 从签表与赛果完整推演一次（同步管线使用；不依赖旧数据，天然可重复）
// results: [{round, position, status, winnerEntityId?, score?, resolution?, sourceUpdatedAt?}]
export function resolveBracket({ disciplineId, slots, seeds = null, schedule = [], results = [], format = FORMAT_KNOCKOUT, teamConfig = null }) {
  if (isGroupKnockoutFormat(format)) {
    return resolveGroupKnockoutBracket({ disciplineId, slots, seeds, schedule, results });
  }
  if (isTeamLeagueKnockoutFormat(format)) {
    return resolveTeamKnockoutBracket({ disciplineId, snapshot: teamConfig, schedule, results });
  }
  const built = buildSkeleton({ disciplineId, slots, seeds, schedule });
  if (!built.ok) return built;
  const matches = built.matches;
  const R = roundsForSize(slots.length);
  const resMap = new Map();
  for (const r of Array.isArray(results) ? results : []) {
    if (!r) continue;
    const round = Number(r.round), position = Number(r.position);
    if (!Number.isInteger(round) || round < 1 || !Number.isInteger(position) || position < 0) {
      return { ok: false, code: 'BAD_RESULT', error: '赛果轮次/场次非法' };
    }
    const key = matchKey(round, position);
    if (!matches.some(m => m.round === round && m.position === position)) {
      return { ok: false, code: 'BAD_RESULT', error: '赛果指向不存在的场次 ' + key };
    }
    if (resMap.has(key)) return { ok: false, code: 'BAD_RESULT', error: '同一场次收到重复赛果 ' + key };
    resMap.set(key, r);
  }
  for (let round = 1; round <= R; round++) {
    const count = slots.length / Math.pow(2, round);
    for (let position = 0; position < count; position++) {
      const m = matches.find(x => x.round === round && x.position === position);
      if (round >= 2) {
        const fa = matches.find(x => x.round === round - 1 && x.position === position * 2);
        const fb = matches.find(x => x.round === round - 1 && x.position === position * 2 + 1);
        const s = sidesFromUpstream(fa, fb);
        if (s.finalA && s.finalB) {
          m.sideA = s.sideA;
          m.sideB = s.sideB;
          if (s.autoStatus === 'BYE') {
            m.status = 'BYE'; m.resolution = 'bye'; m.winnerId = s.autoWinner; m.source = 'system';
          } else if (s.autoStatus === 'VOID') {
            m.status = 'VOID'; m.resolution = 'void'; m.winnerId = null; m.source = 'system';
          }
        } else {
          // 上游尚未定出胜负：本场不可能有合法赛果
          m.sideA = s.sideA;
          m.sideB = s.sideB;
        }
      }
      const res = resMap.get(matchKey(round, position));
      if (!res) continue;
      const applied = applyResultFields(m, res);
      if (!applied.ok) {
        return { ok: false, ...applied, round, position };
      }
      Object.assign(m, applied.match);
    }
  }
  return { ok: true, matches };
}

// 小组赛制下的单场赛果确认/修订：小组赛场次改动会重算该组排名并影响 16 强对阵；淘汰赛部分沿用原推进逻辑
function applyGroupMatchResult(matches, input, opts = {}) {
  const round = Number(input.round), position = Number(input.position);
  const target = matches.find(m => Number(m.round) === round && Number(m.position) === position);
  if (!target) return { ok: false, code: 'NOT_FOUND', error: '场次不存在' };
  const applied = applyResultFields(target, { ...input, source: input.source || 'admin' }, { confirmOnly: true });
  if (!applied.ok) return applied;

  const nextTarget = { ...applied.match };
  const changed = nextTarget.status !== target.status ||
    nextTarget.winnerId !== target.winnerId ||
    nextTarget.score !== target.score ||
    nextTarget.resolution !== target.resolution;
  if (target.status === 'FINAL' && nextTarget.status === 'FINAL' && changed) nextTarget.status = 'REVISED';
  if (!changed) return { ok: true, matches: matches.map(m => ({ ...m })), changed: false, match: nextTarget };

  const list = matches.map(m => (m === target ? nextTarget : { ...m }));
  const seeds = Array.isArray(opts.seeds) ? opts.seeds : null;
  const R = roundsForSize(GROUP_KNOCKOUT_SPEC.knockoutSize);

  if (round === 0) {
    // 小组赛果变化 → 重新计算各组第一，刷新 16 强对阵（已有确认赛果的 16 强场次不允许被静默改写）
    const quals = computeGroupQualifiers(list, seeds);
    const r16Count = GROUP_KNOCKOUT_SPEC.knockoutSize / 2;
    for (let p = 0; p < r16Count; p++) {
      const m = list.find(x => Number(x.round) === 1 && Number(x.position) === p);
      if (!m) continue;
      const qa = quals[2 * p], qb = quals[2 * p + 1];
      const nextA = qa && qa.qualifier ? qa.qualifier : null;
      const nextB = qb && qb.qualifier ? qb.qualifier : null;
      const hasConfirmed = m.status === 'FINAL' || m.status === 'REVISED';
      if (hasConfirmed) {
        if (m.sideA !== nextA || m.sideB !== nextB) {
          return { ok: false, code: 'DEPENDENT', error: '小组赛果变化会改变已确认的淘汰赛对阵，请先按流程处理淘汰赛场次', round: 1, position: p };
        }
      } else {
        m.sideA = nextA;
        m.sideB = nextB;
        if (!nextA || !nextB || m.status === 'BYE' || m.status === 'VOID') {
          m.status = 'SCHEDULED'; m.resolution = null; m.winnerId = null;
        }
      }
    }
  }

  // 淘汰赛下游推进：小组赛变化从 1/4 决赛开始检查；淘汰赛变化从其下一轮开始
  const startRound = round === 0 ? 2 : Math.max(round + 1, 2);
  for (let r = startRound; r <= R; r++) {
    const count = GROUP_KNOCKOUT_SPEC.knockoutSize / Math.pow(2, r);
    for (let p = 0; p < count; p++) {
      const m = list.find(x => Number(x.round) === r && Number(x.position) === p);
      if (!m) continue;
      const fa = list.find(x => Number(x.round) === r - 1 && Number(x.position) === p * 2);
      const fb = list.find(x => Number(x.round) === r - 1 && Number(x.position) === p * 2 + 1);
      const s = sidesFromUpstream(fa, fb);
      const hasConfirmed = m.status === 'FINAL' || m.status === 'REVISED';
      if (s.finalA && s.finalB) {
        if (hasConfirmed) {
          if (m.sideA !== s.sideA || m.sideB !== s.sideB) {
            return { ok: false, code: 'DEPENDENT', error: '下游场次已有确认赛果，请先按流程处理下游场次', round: r, position: p };
          }
        } else {
          m.sideA = s.sideA;
          m.sideB = s.sideB;
          if (s.autoStatus === 'BYE') { m.status = 'BYE'; m.resolution = 'bye'; m.winnerId = s.autoWinner; }
          else if (s.autoStatus === 'VOID') { m.status = 'VOID'; m.resolution = 'void'; m.winnerId = null; }
          else if (m.status === 'BYE' || m.status === 'VOID') {
            m.status = 'SCHEDULED'; m.resolution = null; m.winnerId = null;
          }
        }
      } else {
        if (hasConfirmed) {
          return { ok: false, code: 'DEPENDENT', error: '上游结果变化会影响已有确认赛果的下游场次', round: r, position: p };
        }
        m.sideA = s.sideA;
        m.sideB = s.sideB;
      }
    }
  }
  return { ok: true, matches: list, changed: true, match: nextTarget };
}

// 管理员确认/修订单场赛果：在现有 matches 上应用并向下游推进；下游已有相冲突的确认赛果时拒绝。
export function applyMatchResult(matches, input, opts = {}) {
  if (isTeamLeagueKnockoutFormat(opts.format) || (opts.snapshot && isTeamLeagueKnockoutFormat(opts.snapshot.format))) {
    return applyTeamMatchResult(matches, input, opts);
  }
  if (isGroupKnockoutFormat(opts.format) || (Array.isArray(matches) && matches.some(m => Number(m.round) === 0))) {
    return applyGroupMatchResult(matches, input, opts);
  }
  const round = Number(input.round), position = Number(input.position);
  const target = matches.find(m => m.round === round && m.position === position);
  if (!target) return { ok: false, code: 'NOT_FOUND', error: '场次不存在' };
  const applied = applyResultFields(target, { ...input, source: input.source || 'admin' }, { confirmOnly: true });
  if (!applied.ok) return applied;

  const nextTarget = { ...applied.match };
  const changed = nextTarget.status !== target.status ||
    nextTarget.winnerId !== target.winnerId ||
    nextTarget.score !== target.score ||
    nextTarget.resolution !== target.resolution;
  // 已有 FINAL 结果被改写 → 新状态 REVISED（保留修订语义）
  if (target.status === 'FINAL' && nextTarget.status === 'FINAL' && changed) nextTarget.status = 'REVISED';
  if (!changed) return { ok: true, matches: matches.map(m => ({ ...m })), changed: false, match: nextTarget };

  const list = matches.map(m => m === target ? nextTarget : { ...m });
  const R = Math.max(...list.map(m => m.round));
  for (let r = round + 1; r <= R; r++) {
    const count = list.filter(m => m.round === r).length;
    for (let p = 0; p < count; p++) {
      const m = list.find(x => x.round === r && x.position === p);
      const fa = list.find(x => x.round === r - 1 && x.position === p * 2);
      const fb = list.find(x => x.round === r - 1 && x.position === p * 2 + 1);
      const s = sidesFromUpstream(fa, fb);
      const hasConfirmed = m.status === 'FINAL' || m.status === 'REVISED';
      if (s.finalA && s.finalB) {
        if (hasConfirmed) {
          if (m.sideA !== s.sideA || m.sideB !== s.sideB) {
            return { ok: false, code: 'DEPENDENT', error: '下游场次已有确认赛果，请先按流程处理下游场次', round: r, position: p };
          }
        } else {
          m.sideA = s.sideA;
          m.sideB = s.sideB;
          if (s.autoStatus === 'BYE') { m.status = 'BYE'; m.resolution = 'bye'; m.winnerId = s.autoWinner; }
          else if (s.autoStatus === 'VOID') { m.status = 'VOID'; m.resolution = 'void'; m.winnerId = null; }
          else if (m.status === 'BYE' || m.status === 'VOID') {
            // 之前自动判轮空/取消，现在双方都有人了 → 恢复未开始
            m.status = 'SCHEDULED'; m.resolution = null; m.winnerId = null;
          }
        }
      } else {
        if (hasConfirmed) {
          return { ok: false, code: 'DEPENDENT', error: '上游结果变化会影响已有确认赛果的下游场次', round: r, position: p };
        }
        m.sideA = s.sideA;
        m.sideB = s.sideB;
      }
    }
  }
  return { ok: true, matches: list, changed: true, match: nextTarget };
}

// ---------- 签表校验 ----------

export function validateDrawInput({ discipline, drawSize, slots, seeds = null, format = FORMAT_KNOCKOUT, teamConfig = null }) {
  const errors = [];
  if (isTeamLeagueKnockoutFormat(format)) {
    if (String(discipline).toUpperCase() !== 'TEAM') errors.push('团体赛必须使用 TEAM 项目');
    const spec = teamSpecFrom(teamConfig || {});
    if (Number(drawSize) !== spec.drawSize) errors.push(`团体赛签表需为 ${spec.drawSize} 支队伍`);
    if (!Array.isArray(slots) || slots.length !== Number(drawSize)) {
      errors.push('签位数组长度与参赛队伍数不一致');
      return { ok: false, errors };
    }
    const seen = new Set();
    const groupOf = new Map();
    for (let i = 0; i < slots.length; i++) {
      const id = slots[i];
      if (id == null) { errors.push(`第 ${i + 1} 支队伍为空`); continue; }
      if (typeof id !== 'string' || !id) { errors.push(`第 ${i + 1} 支队伍 ID 非法`); continue; }
      if (seen.has(id)) errors.push('签表内出现重复队伍：' + id);
      seen.add(id);
      groupOf.set(id, groupLabel(Math.floor(i / spec.groupSize)));
    }
    if (seen.size < spec.drawSize) errors.push(`有效参赛队伍不足 ${spec.drawSize} 支`);
    if (seeds != null) {
      if (!Array.isArray(seeds) || seeds.length !== slots.length) errors.push('种子数组长度必须与队伍数一致');
      else {
        const used = new Set();
        for (const s of seeds) {
          if (s == null) continue;
          const n = Number(s);
          if (!Number.isInteger(n) || n < 1) { errors.push('种子序号必须为正整数'); break; }
          if (used.has(n)) { errors.push('种子序号重复：' + n); break; }
          used.add(n);
        }
      }
    }
    const tiesRaw = teamConfig && Array.isArray(teamConfig.leagueTies) ? teamConfig.leagueTies : [];
    const expectedTies = teamTieCount(spec);
    if (tiesRaw.length !== expectedTies) errors.push(`联赛阶段对阵数应为 ${expectedTies} 场（当前 ${tiesRaw.length}）`);
    const appearances = new Map();
    const groupTies = new Map();
    const seenPair = new Set();
    for (const t of tiesRaw) {
      if (!t) { errors.push('联赛对阵存在空条目'); continue; }
      const teamA = t.teamA != null ? t.teamA : t.team_a;
      const teamB = t.teamB != null ? t.teamB : t.team_b;
      if (!teamA || !teamB) { errors.push('联赛对阵缺少队伍'); continue; }
      if (teamA === teamB) { errors.push('联赛对阵双方不能相同：' + teamA); continue; }
      if (!seen.has(teamA) || !seen.has(teamB)) { errors.push('联赛对阵包含签表外队伍'); continue; }
      const ga = groupOf.get(teamA), gb = groupOf.get(teamB);
      if (ga !== gb) errors.push(`联赛对阵跨组：${teamA}（${ga}）vs ${teamB}（${gb}）`);
      const pairKey = [teamA, teamB].sort().join('|');
      if (seenPair.has(pairKey)) errors.push('联赛对阵出现重复交手：' + pairKey);
      seenPair.add(pairKey);
      appearances.set(teamA, (appearances.get(teamA) || 0) + 1);
      appearances.set(teamB, (appearances.get(teamB) || 0) + 1);
      groupTies.set(ga, (groupTies.get(ga) || 0) + 1);
    }
    for (const id of seen) {
      if ((appearances.get(id) || 0) !== spec.tiesPerTeam) {
        errors.push(`队伍 ${id} 联赛阶段应打 ${spec.tiesPerTeam} 场（当前 ${appearances.get(id) || 0} 场）`);
      }
    }
    const tiesPerGroup = Math.round(spec.groupSize * spec.tiesPerTeam / 2);
    for (let g = 0; g < spec.groupCount; g++) {
      const id = groupLabel(g);
      if ((groupTies.get(id) || 0) !== tiesPerGroup) errors.push(`${id} 组联赛对阵数应为 ${tiesPerGroup} 场（当前 ${groupTies.get(id) || 0} 场）`);
    }
    return { ok: errors.length === 0, errors };
  }
  if (!DRAW_DISCIPLINES.includes(discipline)) errors.push('不支持的项目：' + discipline + '（TEAM 使用独立模型）');
  if (isGroupKnockoutFormat(format)) {
    if (Number(drawSize) !== GROUP_KNOCKOUT_SPEC.drawSize) {
      errors.push(`小组赛男单签表需为 ${GROUP_KNOCKOUT_SPEC.drawSize} 人（${GROUP_KNOCKOUT_SPEC.groupCount} 组 × ${GROUP_KNOCKOUT_SPEC.groupSize} 人）`);
    }
    if (!Array.isArray(slots) || slots.length !== Number(drawSize)) {
      errors.push('签位数组长度与参赛人数不一致');
      return { ok: false, errors };
    }
    const seen = new Set();
    for (let i = 0; i < slots.length; i++) {
      const id = slots[i];
      if (id == null) { errors.push(`第 ${i + 1} 位参赛者为空（小组赛不允许轮空）`); continue; }
      if (typeof id !== 'string' || !id) { errors.push(`第 ${i + 1} 签实体 ID 非法`); continue; }
      if (seen.has(id)) errors.push('签表内出现重复实体：' + id);
      seen.add(id);
    }
    if (seen.size < GROUP_KNOCKOUT_SPEC.drawSize) errors.push(`有效参赛实体不足 ${GROUP_KNOCKOUT_SPEC.drawSize} 人`);
    if (seeds != null) {
      if (!Array.isArray(seeds) || seeds.length !== slots.length) errors.push('种子数组长度必须与参赛人数一致');
      else {
        const used = new Set();
        for (const s of seeds) {
          if (s == null) continue;
          const n = Number(s);
          if (!Number.isInteger(n) || n < 1) { errors.push('种子序号必须为正整数'); break; }
          if (used.has(n)) { errors.push('种子序号重复：' + n); break; }
          used.add(n);
        }
      }
    }
    return { ok: errors.length === 0, errors };
  }
  const R = roundsForSize(Number(drawSize));
  if (!R || ![8, 16, 32, 64, 128].includes(Number(drawSize))) errors.push('签位规模需为 8/16/32/64/128');
  if (!Array.isArray(slots) || slots.length !== Number(drawSize)) {
    errors.push('签位数组长度与 draw_size 不一致');
    return { ok: false, errors };
  }
  const seen = new Set();
  let nonEmpty = 0;
  for (let i = 0; i < slots.length; i++) {
    const id = slots[i];
    if (id == null) continue;
    nonEmpty++;
    if (typeof id !== 'string' || !id) { errors.push(`第 ${i + 1} 签实体 ID 非法`); continue; }
    if (seen.has(id)) errors.push('签表内出现重复实体：' + id);
    seen.add(id);
  }
  if (nonEmpty < 2) errors.push('有效参赛实体不足 2 个');
  if (seeds != null) {
    if (!Array.isArray(seeds) || seeds.length !== slots.length) errors.push('种子数组长度必须与签位一致');
    else {
      const used = new Set();
      for (const s of seeds) {
        if (s == null) continue;
        const n = Number(s);
        if (!Number.isInteger(n) || n < 1) { errors.push('种子序号必须为正整数'); break; }
        if (used.has(n)) { errors.push('种子序号重复：' + n); break; }
        used.add(n);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

// ---------- 计分与等级 ----------

export function resolveTier(score, thresholds) {
  const list = (Array.isArray(thresholds) ? thresholds : [])
    .filter(t => t && typeof t.tier === 'string' && Number.isFinite(Number(t.min)))
    .sort((a, b) => Number(b.min) - Number(a.min));
  for (const t of list) if (Number(score) >= Number(t.min)) return t.tier;
  return null;
}

// 单用户预测评分。
// predictions: [{matchId, winnerEntityId}] 或 {matchId: entityId}
// matches: 当前完整场次（含最终赛果）
// stages: [{round, weight}]；thresholds: [{tier, label, min}]（旧版按分门槛）
// coinRule: { mode:'cs_stage_pass', passRatio, stages:[{id,name,rounds}], tiers:{silver,gold,diamond} }（新版 CS 式阶段过关）
// format: 'group_knockout' 时 round 0 按「每组 1 道出线者题」计分（实际出线者取自 16 强对阵对应一侧）
// 任一非轮空/非取消场次结果未达可信状态 → { ok:false, code:'RESULT_PENDING' }（暂缓结算）
export function scorePredictions({ predictions, matches, stages, thresholds, coinRule = null, format = null }) {
  const predMap = new Map();
  if (Array.isArray(predictions)) {
    for (const p of predictions) {
      if (!p) continue;
      const id = p.matchId ?? p.match_id;
      const pick = p.winnerEntityId ?? p.winner_entity_id ?? p.pick;
      if (id != null) predMap.set(String(id), pick == null ? null : String(pick));
    }
  } else if (predictions instanceof Map) {
    for (const [k, v] of predictions.entries()) predMap.set(String(k), v == null ? null : String(v));
  } else if (predictions && typeof predictions === 'object') {
    for (const [k, v] of Object.entries(predictions)) predMap.set(String(k), v == null ? null : String(v));
  }
  const stageByRound = new Map((stages || []).map(s => [Number(s.round), s]));
  // 轮次可取 0（小组赛制 round 0 = 小组赛）及 1..N（淘汰赛）；按实际存在的轮次升序计分
  const rounds = [...new Set((matches || []).map(m => Number(m.round)).filter(Number.isFinite))].sort((a, b) => a - b);
  if (!rounds.length) return { ok: false, code: 'EMPTY', error: '没有可结算的场次' };

  let score = 0, maxScore = 0, correctCount = 0, wrongCount = 0, missingCount = 0, voidCount = 0, totalQuestions = 0;
  const detail = [];
  const unresolved = [];
  const fmt = normalizeFormat(format);
  const isGroupFormat = isGroupKnockoutFormat(fmt);
  const isTeamFormat = isTeamLeagueKnockoutFormat(fmt);
  // 从场次 ID 还原 disciplineId 前缀（用于拼出小组出线者题目 ID）
  const disciplinePrefix = (() => {
    for (const m of matches || []) {
      if (!m) continue;
      if (typeof m.id === 'string') {
        const i = m.id.lastIndexOf(':r');
        if (i > 0) return m.id.slice(0, i);
      }
      if (m.disciplineId) return String(m.disciplineId);
    }
    return '';
  })();

  for (const round of rounds) {
    const stage = stageByRound.get(round);
    if (!stage) return { ok: false, code: 'BAD_STAGES', error: '阶段配置缺少第 ' + round + ' 轮' };
    const weight = Number(stage.weight) | 0;
    const rows = matches.filter(m => Number(m.round) === round).sort((a, b) => a.position - b.position);

    // 团体赛制 round 0：只计 12 道「出线队」题（实际出线的 12 支队伍各 1 题，选对即命中）
    if (isTeamFormat && round === 0) {
      const pendingLeague = rows.find(m => !isBye(m) && !isVoid(m) && !isTrustedResult(m));
      if (pendingLeague) {
        unresolved.push({ matchId: pendingLeague.id, round: 0, position: pendingLeague.position, status: pendingLeague.status });
        continue;
      }
      // 实际出线的 12 队出现在淘汰赛（round>=1）对阵中：12进8 的 8 队 + 1/4 决赛里的前 4 种子轮空队
      const qualifierSet = new Set();
      for (const m of matches || []) {
        if (Number(m.round) < 1) continue;
        const a = m.sideA ?? m.side_a ?? null;
        const b = m.sideB ?? m.side_b ?? null;
        if (a) qualifierSet.add(String(a));
        if (b) qualifierSet.add(String(b));
      }
      const qualifiers = [...qualifierSet];
      const wantQualifiers = TEAM_LEAGUE_KNOCKOUT_SPEC.qualifiersTotal;
      if (qualifiers.length < wantQualifiers) {
        unresolved.push({ matchId: `${disciplinePrefix}:r0`, round: 0, position: 0, status: 'LEAGUE_PENDING' });
        continue;
      }
      // 联赛阶段出现退赛：若用户选的队伍因退赛未出线，用补偿名额抵一个未选中的出线队（不改变总题数）
      const withdrawTeams = new Set();
      for (const m of rows) {
        if (!isWithdrawal(m)) continue;
        for (const id of [m.sideA ?? m.side_a, m.sideB ?? m.side_b]) if (id) withdrawTeams.add(String(id));
      }
      let withdrawCredits = 0;
      if (withdrawTeams.size) {
        const pickedTeams = new Set();
        for (const [k, v] of predMap.entries()) {
          const tq = parseTeamQualifierQuestionId(k);
          if (!tq || tq.disciplineId !== disciplinePrefix || !v) continue;
          if (!qualifierSet.has(v) && withdrawTeams.has(v)) pickedTeams.add(v);
        }
        withdrawCredits = pickedTeams.size;
      }
      for (let i = 0; i < qualifiers.length; i++) {
        const team = qualifiers[i];
        const qid = teamQualifierQuestionId(disciplinePrefix, team);
        totalQuestions++;
        maxScore += weight;
        const pick = predMap.get(qid) || null;
        let outcome, points = 0, compensated = false;
        if (!pick) {
          if (withdrawCredits > 0) {
            withdrawCredits--;
            outcome = 'correct'; points = weight; correctCount++; compensated = true;
          } else {
            outcome = 'missing'; missingCount++; wrongCount++;
          }
        } else if (pick === team) {
          outcome = 'correct'; points = weight; correctCount++;
        } else if (withdrawTeams.has(pick)) {
          outcome = 'correct'; points = weight; correctCount++; compensated = true;
        } else {
          outcome = 'wrong'; wrongCount++;
        }
        score += points;
        detail.push({ matchId: qid, round: 0, position: i, stageId: stage.id || null, weight, pick, actual: team, outcome, points, maxPoints: weight, resultVersion: null, ...(compensated ? { compensated: true } : {}) });
      }
      continue;
    }

    // 小组赛制 round 0：每组只计 1 道「谁出线」题（16 题），实际答案取自 16 强对应签位
    if (isGroupFormat && round === 0) {
      const r1Rows = matches.filter(m => Number(m.round) === 1);
      for (let g = 0; g < GROUP_KNOCKOUT_SPEC.groupCount; g++) {
        const qid = groupQuestionId(disciplinePrefix, g);
        const groupRows = rows.filter(m => groupInfoForPosition(m.position).groupIndex === g);
        if (groupRows.length && groupRows.every(isVoid)) {
          voidCount++;
          detail.push({ matchId: qid, round: 0, position: g, stageId: stage.id || null, weight, pick: predMap.get(qid) || null, actual: null, outcome: 'void', points: 0, maxPoints: 0, resultVersion: null });
          continue;
        }
        const pendingMatch = groupRows.find(m => !isVoid(m) && !isTrustedResult(m));
        if (pendingMatch) {
          unresolved.push({ matchId: pendingMatch.id, round: 0, position: pendingMatch.position, status: pendingMatch.status });
          continue;
        }
        const r1 = r1Rows.find(m => Number(m.position) === Math.floor(g / 2));
        let actual = null;
        if (r1) {
          if (isBye(r1)) actual = r1.winnerId ?? r1.sideA ?? r1.side_a ?? r1.sideB ?? r1.side_b ?? null;
          else actual = g % 2 === 0 ? (r1.sideA ?? r1.side_a ?? null) : (r1.sideB ?? r1.side_b ?? null);
        }
        if (!actual) {
          unresolved.push({ matchId: qid, round: 0, position: g, status: 'GROUP_PENDING' });
          continue;
        }
        totalQuestions++;
        maxScore += weight;
        const pick = predMap.get(qid) || null;
        // 组内出现退赛：若用户所选选手因退赛出局，也按命中补偿
        const withdrawPlayers = new Set();
        for (const gm of groupRows) {
          if (!isWithdrawal(gm)) continue;
          for (const id of [gm.sideA ?? gm.side_a, gm.sideB ?? gm.side_b]) if (id) withdrawPlayers.add(String(id));
        }
        let outcome, points = 0, compensated = false;
        if (!pick) {
          outcome = 'missing'; missingCount++; wrongCount++;
        } else if (pick === actual) {
          outcome = 'correct'; points = weight; correctCount++;
        } else if (withdrawPlayers.has(pick)) {
          outcome = 'correct'; points = weight; correctCount++; compensated = true;
        } else {
          outcome = 'wrong'; wrongCount++;
        }
        score += points;
        detail.push({ matchId: qid, round: 0, position: g, stageId: stage.id || null, weight, pick, actual, outcome, points, maxPoints: weight, resultVersion: null, ...(compensated ? { compensated: true } : {}) });
      }
      continue;
    }

    for (const m of rows) {
      if (isBye(m)) continue; // 轮空不形成题目、不计入满分
      if (isVoid(m)) {
        voidCount++;
        detail.push({ matchId: m.id, round, position: m.position, stageId: stage.id || null, weight, pick: predMap.get(m.id) || null, actual: null, outcome: 'void', points: 0, maxPoints: 0, resultVersion: m.resultVersion ?? null });
        continue;
      }
      if (!isTrustedResult(m)) {
        unresolved.push({ matchId: m.id, round, position: m.position, status: m.status });
        continue;
      }
      totalQuestions++;
      maxScore += weight;
      const pick = predMap.get(m.id) || null;
      // 退赛/弃权场次（walkover / retired）：只要作答，填错也按命中给分
      const withdraw = isWithdrawal(m);
      let outcome, points = 0, compensated = false;
      if (!pick) {
        outcome = 'missing'; missingCount++; wrongCount++;
      } else if (pick === m.winnerId) {
        outcome = 'correct'; points = weight; correctCount++;
      } else if (withdraw) {
        outcome = 'correct'; points = weight; correctCount++; compensated = true;
      } else {
        outcome = 'wrong'; wrongCount++;
      }
      score += points;
      detail.push({ matchId: m.id, round, position: m.position, stageId: stage.id || null, weight, pick, actual: m.winnerId, outcome, points, maxPoints: weight, resultVersion: m.resultVersion ?? null, ...(compensated ? { compensated: true } : {}) });
    }
  }
  if (unresolved.length) {
    return { ok: false, code: 'RESULT_PENDING', error: '存在未确认赛果的场次，暂缓结算', unresolved };
  }
  let tier = resolveTier(score, thresholds);
  let stageResults = null;
  let stagesPassed = null;
  if (coinRule && coinRule.mode === 'cs_stage_pass') {
    const ratio = Number(coinRule.passRatio) > 0 ? Number(coinRule.passRatio) : 0.5;
    const defs = Array.isArray(coinRule.stages) ? coinRule.stages : [];
    stageResults = defs.map(def => {
      const rounds = new Set((def.rounds || []).map(r => Number(r)));
      const rows = detail.filter(d => rounds.has(Number(d.round)) && d.outcome !== 'void');
      const total = rows.length;
      const correct = rows.filter(d => d.outcome === 'correct').length;
      const need = total > 0 ? Math.ceil(total * ratio - 1e-9) : 0;
      const passed = total > 0 && correct >= need;
      return { id: def.id || '', name: def.name || '', rounds: [...rounds].sort((a, b) => a - b), total, correct, need, passed };
    });
    stagesPassed = stageResults.filter(s => s.passed).length;
    const submitted = [...predMap.values()].some(v => v != null);
    if (!submitted) {
      tier = null;
    } else {
      const t = coinRule.tiers || { silver: 1, gold: 2, diamond: 3 };
      if (stagesPassed >= Number(t.diamond)) tier = 'diamond';
      else if (stagesPassed >= Number(t.gold)) tier = 'gold';
      else if (stagesPassed >= Number(t.silver)) tier = 'silver';
      else tier = 'bronze';
    }
  }
  return {
    ok: true, score, maxScore, correctCount, wrongCount, missingCount, voidCount, totalQuestions, tier, detail,
    ...(stageResults ? { stageResults, stagesPassed, coinRule: coinRule.mode } : {})
  };
}

// ---------- 状态与时间 ----------

export function effectivePickemStatus(event, stages, now = nowIso()) {
  const stored = String(event.status || 'DRAFT');
  if (stored !== 'PUBLISHED') return stored;
  const list = Array.isArray(stages) ? stages : [];
  if (!list.length) return 'READY';
  const opens = list.map(s => s.opens_at).filter(Boolean).sort();
  const locks = list.map(s => s.locks_at).filter(Boolean).sort();
  if (locks.length && now >= locks[locks.length - 1]) return 'LOCKED';
  if (opens.length && now < opens[0]) return 'READY';
  return 'OPEN';
}

export function stageState(stage, now = nowIso()) {
  if (stage.opens_at && now < stage.opens_at) return 'UPCOMING';
  if (now >= stage.locks_at) return 'LOCKED';
  return 'OPEN';
}

export function effectiveTournamentStatus(t) {
  return String(t.status || 'SCHEDULED');
}

// ---------- 通用工具 ----------

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

export async function sha256Hex(text) {
  const enc = new TextEncoder();
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(String(text)));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// 确定性伪随机（演示数据/单元测试用；不参与生产结算决策）
export function hashSeed(str) {
  let h = 2166136261 >>> 0;
  const s = String(str == null ? '' : str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function makeRng(seed) {
  let a = (typeof seed === 'number' ? seed : hashSeed(seed)) >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

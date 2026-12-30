// 生成问答题库 quiz.dat：知识题(players.json 自动生成) + 反向猜(程序生成+唯一性校验) + 规则题(quiz-rules.json 手写)
// 用法: node crawler/build-quiz.mjs
// 输出: quiz.dat（encode-dat 同款 XOR+base64），外加 quiz-report.json 供审查
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const KEY = 'fuyiba2026';

const players = JSON.parse(fs.readFileSync(path.join(ROOT, 'players.json'), 'utf8'));
const rules = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'quiz-rules.json'), 'utf8'));
const matchesDoc = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'matches.json'), 'utf8'));
const tourEditions = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'tournaments.json'), 'utf8')).editions;
const levelByTid = new Map(tourEditions.map(e => [e.tid, e.level || '']));

// 确定性 PRNG（cyrb53 种子 → mulberry32），保证同一份 players.json 生成同一套题
function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(cyrb53('fuyiba-quiz-v1'));
function pick(arr) { return arr[Math.floor(rnd() * arr.length)]; }
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1));[a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// 出题只用「知名度及格」的球员：拿过冠军或进过前 5 或退役名将，避免无人认识
const known = players.filter(p => p.individualTitles + p.teamTitles >= 1 || p.highestRank <= 5);
const lefties = known.filter(p => p.hand === '左');
const retired = known.filter(p => p.status === '退役');

const quizzes = [];
let id = 0;
const qSeen = new Set(); // 题面+选项集合签名，避免同一道题（同答案/同干扰项，仅选项顺序不同）重复入库
function addQ(type, q, options, answer, note) {
  // options: 字符串数组; answer: 正确项下标
  const seen = new Set(options.map(o => o.toString()));
  if (seen.size !== options.length) return false; // 干扰项重复，丢弃
  const sig = type + '|' + q + '|=' + options[answer]; // 同题型同题面同正确答案即视为同一题（干扰项差异不算新题）
  if (qSeen.has(sig)) return false;
  qSeen.add(sig);
  quizzes.push({ id: id++, type, q, o: options, a: answer, ...(note ? { n: note } : {}) });
  return true;
}
function addChoice(type, q, correct, wrongs, note) {
  // wrongs: 候选干扰项数组，取前 3 个去重且≠correct
  const ws = [];
  for (const w of shuffle(wrongs)) {
    const s = w.toString();
    if (s !== correct.toString() && !ws.includes(s)) ws.push(s);
    if (ws.length === 3) break;
  }
  if (ws.length < 3) return false;
  const opts = shuffle([correct.toString(), ...ws]);
  return addQ(type, q, opts, opts.indexOf(correct.toString()), note);
}

// ============ 题型 1：知识题（trivia） ============

// 1a. 持拍手："以下哪位球员是左手持拍？"（干扰项必须传名字字符串，传对象会 toString 成 [object Object] 全被去重丢弃——v58 遗留 bug，v67 修复）
for (let i = 0; i < 40; i++) {
  const c = pick(lefties);
  const wrongs = known.filter(p => p.hand !== '左' && p !== c);
  // 干扰项优先同协会或同项目，迷惑性更强
  const sameAssoc = wrongs.filter(p => p.association === c.association).map(p => p.name);
  const sameDisc = wrongs.filter(p => p.discipline.some(d => c.discipline.includes(d))).map(p => p.name);
  addChoice('trivia', '以下哪位球员是左手持拍？', c.name, [...shuffle(sameAssoc), ...shuffle(sameDisc), ...shuffle(wrongs.map(p => p.name))]);
}

// 1b. 协会："【X】代表哪个协会出战？"
const assocPool = [...new Set(players.map(p => p.association))];
for (let i = 0; i < 120; i++) {
  const c = pick(known);
  addChoice('trivia', `【${c.name}】代表哪个协会出战？`, c.association, assocPool);
}

// 1c. 冠军数："【X】职业生涯拿过几个单项世界冠军？"（it≥2 的人才值得问）
const champPool = known.filter(p => p.individualTitles >= 2);
for (let i = 0; i < 70; i++) {
  const c = pick(champPool);
  const t = c.individualTitles;
  const near = [t - 2, t - 1, t + 1, t + 2, t + 3].filter(n => n >= 0 && n !== t);
  addChoice('trivia', `【${c.name}】职业生涯拿过几个单项世界冠军（奥运+世锦赛）？`, t, near);
}

// 1d. 最高排名："【X】职业生涯最高世界排名是多少？"（rank≤10 才有辨识度）
const rankPool = known.filter(p => p.highestRank <= 10 && p.highestRank > 0);
for (let i = 0; i < 130; i++) {
  const c = pick(rankPool);
  const t = c.highestRank;
  const near = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter(n => n !== t).map(n => `第${n}位`);
  addChoice('trivia', `【${c.name}】职业生涯最高世界排名是多少？`, `第${t}位`, near);
}

// 1e. 项目："【X】的主项是？"（只出主项≥2 或易混淆的）
const discPool = known.filter(p => p.discipline.length >= 2 || p.discipline.includes('混双'));
const allDisc = ['男单', '女单', '男双', '女双', '混双'];
for (let i = 0; i < 60; i++) {
  const c = pick(discPool);
  const correct = c.discipline.join(' / ');
  const wrongs = [];
  // 干扰项：同数量但不同组合
  for (let k = 0; k < 30 && wrongs.length < 6; k++) {
    const cand = c.discipline.length === 1 ? [pick(allDisc)] : shuffle(allDisc).slice(0, c.discipline.length);
    const s = cand.join(' / ');
    if (s !== correct && !wrongs.includes(s)) wrongs.push(s);
  }
  addChoice('trivia', `【${c.name}】的主项是？`, correct, wrongs);
}

// 1f. 状态："以下哪位球员已经退役？"
for (let i = 0; i < 80; i++) {
  const c = pick(retired);
  const wrongs = known.filter(p => p.status === '在役');
  addChoice('trivia', '以下哪位球员已经退役？', c.name, wrongs.map(p => p.name));
}
// 1f-2. 反向状态："以下哪位球员仍在役？"
for (let i = 0; i < 80; i++) {
  const c = pick(known.filter(p => p.status === '在役'));
  if (!c) continue;
  const wrongs = known.filter(p => p.status === '退役');
  addChoice('trivia', '以下哪位球员目前仍在役？', c.name, wrongs.map(p => p.name));
}

// 1g. 出生年代："【X】出生于哪一年？"
for (let i = 0; i < 150; i++) {
  const c = pick(known.filter(p => p.birthYear > 0));
  if (!c) continue;
  const t = c.birthYear;
  const near = [t - 3, t - 2, t - 1, t + 1, t + 2, t + 3].map(String);
  addChoice('trivia', `【${c.name}】出生于哪一年？`, String(t), near);
}

// 1h. 团体世界冠军数："【X】拿过几个团体世界冠军（汤姆斯杯/尤伯杯/苏迪曼杯）？"（tt≥2 才值得问，115 人池）
const ttPool = known.filter(p => p.teamTitles >= 2);
for (let i = 0; i < 120; i++) {
  const c = pick(ttPool);
  const t = c.teamTitles;
  const near = [t - 2, t - 1, t + 1, t + 2, t + 3].filter(n => n >= 0 && n !== t);
  addChoice('trivia', `【${c.name}】拿过几个团体世界冠军（汤姆斯杯/尤伯杯/苏迪曼杯）？`, t, near);
}

// 1i. 中文别称："别称【石头】指的是哪位球员？"
// 只取 2-4 字中文别称，且排除：本名截字（清晨/思维）、与本名共字≥2 的繁简/音译/婚后改姓名（东野有纱→五十岚有纱、德差波尔→德差波）、
// 等长共字译名（内维尔→内瓦尔）、撞名；全局别称须唯一
const allNames = new Set(players.map(p => p.name));
const sharedHanzi = (a, b) => new Set([...a].filter(c => b.includes(c))).size;
const nickMap = new Map();
for (const p of known) {
  for (const a of (p.aliases || [])) {
    if (!/^[一-龥]{2,4}$/.test(a) || a === p.name) continue;
    const sc = sharedHanzi(a, p.name);
    if (allNames.has(a)) continue;
    if (p.name.includes(a)) continue;
    if (sc >= 2) continue;
    if (a.length === p.name.length && sc >= 1) continue;
    if (!nickMap.has(a)) nickMap.set(a, p);
    else if (nickMap.get(a) !== p) nickMap.set(a, null); // 别称撞名，废弃
  }
}
const nickEntries = [...nickMap].filter(([, p]) => p);
for (const [nick, c] of shuffle(nickEntries)) { // 池子小（26 个），全量收录避免随机抽样碰撞浪费
  const wrongs = known.filter(p => p !== c).map(p => p.name);
  addChoice('trivia', `别称【${nick}】指的是哪位羽球选手？`, c.name, wrongs, `${c.name}，球迷别称「${nick}」`);
}

// 1j. 反向协会："以下哪位球员代表【印尼】出战？"（known 池≥4 人的协会 12 个，同区其他协会球员做干扰）
const assocMembers = new Map();
for (const p of known) {
  if (!assocMembers.has(p.association)) assocMembers.set(p.association, []);
  assocMembers.get(p.association).push(p);
}
const assocRevList = [...assocMembers].filter(([, arr]) => arr.length >= 4);
for (const [assoc, arr] of shuffle(assocRevList)) {
  for (let k = 0; k < 4; k++) { // 每协会最多 4 题
    const c = pick(arr);
    const sameRegion = known.filter(p => p.association !== assoc && p.region === c.region).map(p => p.name);
    const others = known.filter(p => p.association !== assoc && p.region !== c.region).map(p => p.name);
    addChoice('trivia', `以下哪位球员代表【${assoc}】出战国际赛场？`, c.name, [...shuffle(sameRegion), ...shuffle(others)]);
  }
}

// 1k. 英文名："【石宇奇】的国际赛注册英文名是？"（同姓球员优先做干扰，迷惑性强；限 known 球员）
const enBySurname = new Map();
for (const p of known) {
  const s = (p.nameEn || '').split(/\s+/)[0];
  if (!s) continue;
  if (!enBySurname.has(s)) enBySurname.set(s, []);
  enBySurname.get(s).push(p.nameEn);
}
for (let i = 0; i < 100; i++) {
  const c = pick(known.filter(p => p.nameEn && /[a-zA-Z]/.test(p.nameEn)));
  const surname = c.nameEn.split(/\s+/)[0];
  const sameSurname = (enBySurname.get(surname) || []).filter(n => n !== c.nameEn);
  const rest = known.filter(p => p.nameEn !== c.nameEn).map(p => p.nameEn);
  addChoice('trivia', `【${c.name}】的国际赛注册英文名是？`, c.nameEn, [...shuffle(sameSurname), ...shuffle(rest)]);
}

// 1l. 反向排名："以下哪位球员最高排名曾达到世界第一？"
const rank1Pool = known.filter(p => p.highestRank === 1);
for (let i = 0; i < 110; i++) {
  const c = pick(rank1Pool);
  if (!c) continue;
  const wrongs = known.filter(p => p.highestRank > 1 || p.highestRank === 0);
  addChoice('trivia', '以下哪位球员最高世界排名曾达到第一？', c.name, wrongs.map(p => p.name));
}

// ============ 题型 2：反向猜（给条件选唯一球员） ============
// 条件模板：每个模板是一个 {desc(p) 描述函数, match(p) 判定函数} 数组组合
const conds = [
  { d: '左手持拍', m: p => p.hand === '左' },
  { d: '右手持拍', m: p => p.hand === '右' },
  { d: '已退役', m: p => p.status === '退役' },
  { d: '仍在役', m: p => p.status === '在役' },
  { d: '单项世界冠军 ≥ 2 个', m: p => p.individualTitles >= 2 },
  { d: '从未拿过单项世界冠军', m: p => p.individualTitles === 0 },
  { d: '团体世界冠军 ≥ 3 个', m: p => p.teamTitles >= 3 },
  { d: '最高世界排名第一', m: p => p.highestRank === 1 },
  { d: '主项是男单', m: p => p.discipline.length === 1 && p.discipline[0] === '男单' },
  { d: '主项是女单', m: p => p.discipline.length === 1 && p.discipline[0] === '女单' },
  { d: '主项含男双', m: p => p.discipline.includes('男双') },
  { d: '主项含女双', m: p => p.discipline.includes('女双') },
  { d: '主项含混双', m: p => p.discipline.includes('混双') },
  { d: '1990 年后出生', m: p => p.birthYear >= 1990 },
  { d: '1985 年前出生', m: p => p.birthYear > 0 && p.birthYear < 1985 },
  { d: '来自中国', m: p => p.association === '中国' },
  { d: '来自东南亚', m: p => p.region === 'SoutheastAsia' },
  { d: '来自欧洲', m: p => p.region === 'Europe' },
  { d: '来自日韩', m: p => p.association === '日本' || p.association === '韩国' },
  { d: '1995 年后出生', m: p => p.birthYear >= 1995 },
  { d: '2000 年后出生', m: p => p.birthYear >= 2000 },
  { d: '单项世界冠军 ≥ 3 个', m: p => p.individualTitles >= 3 },
  { d: '团体世界冠军 ≥ 5 个', m: p => p.teamTitles >= 5 },
  { d: '最高排名第一且仍在役', m: p => p.highestRank === 1 && p.status === '在役' },
  { d: '主项是双打', m: p => ['男双', '女双', '混双'].some(d => p.discipline.includes(d)) },
  { d: '主项是单打', m: p => ['男单', '女单'].some(d => p.discipline.includes(d)) },
  { d: '来自印尼', m: p => p.association === '印尼' },
  { d: '来自马来西亚', m: p => p.association === '马来西亚' },
  { d: '来自丹麦', m: p => p.association === '丹麦' },
  { d: '来自韩国', m: p => p.association === '韩国' },
  { d: '来自日本', m: p => p.association === '日本' },
  { d: '来自中华台北', m: p => p.association === '中华台北' },
  { d: '来自泰国', m: p => p.association === '泰国' },
  { d: '来自印度', m: p => p.association === '印度' },
  { d: '退役且拿过单项世界冠军', m: p => p.status === '退役' && p.individualTitles >= 1 },
  { d: '左手持拍且拿过单项世界冠军', m: p => p.hand === '左' && p.individualTitles >= 1 },
  { d: '主项含混双且最高排名第一', m: p => p.discipline.includes('混双') && p.highestRank === 1 },
  { d: '1985 年前出生且已退役', m: p => p.birthYear > 0 && p.birthYear < 1985 && p.status === '退役' }
];
let revCount = 0, revTry = 0;
while (revCount < 260 && revTry < 12000) {
  revTry++;
  // 随机抽 3-4 个条件
  const nCond = rnd() < 0.5 ? 3 : 4;
  const cs = shuffle(conds).slice(0, nCond);
  // 在 known 范围内找满足全部条件的球员
  const hits = known.filter(p => cs.every(c => c.m(p)));
  if (hits.length < 1 || hits.length > 8) continue; // 太多命中说明条件太宽，区分度差
  const correct = pick(hits);
  // 干扰项：不满足全部条件的知名球员，且尽量满足部分条件（增加迷惑性）
  const decoys = known.filter(p => p !== correct && !cs.every(c => c.m(p)))
    .map(p => ({ p, score: cs.filter(c => c.m(p)).length }))
    .filter(x => x.score >= nCond - 2) // 至少满足 nCond-2 个条件
    .sort((a, b) => b.score - a.score);
  if (decoys.length < 3) continue;
  const q = `哪位球员同时满足：${cs.map(c => c.d).join('、')}？`;
  const ok = addChoice('reverse', q, correct.name, decoys.map(x => x.p.name));
  if (ok) revCount++;
}

// ============ 题型 3：决赛对手（rival，来自 matches.json 643 场经典决赛） ============
// 给年份+赛事+单项+冠军，问决赛击败了谁；干扰项=同单项其他决赛的负者
const DISC_CN = { ms: '男单', ws: '女单', md: '男双', wd: '女双', xd: '混双' };
const pBySid = new Map(players.map(p => [+p._sid, p]));
const nameOfSids = sids => sids.map(s => pBySid.get(+s)?.name).filter(Boolean).join('/');

const losePool = { ms: [], ws: [], md: [], wd: [], xd: [] };
for (const m of matchesDoc.matches) {
  const ln = nameOfSids(m.lose);
  if (ln && !losePool[m.disc].includes(ln)) losePool[m.disc].push(ln);
}
const rivalCands = [];
for (const m of matchesDoc.matches) {
  // 注：不对「胜方+负方对阵」去重——同对阵在不同年份/赛事是不同知识点（题面含年份赛事），
  // 同届同项重复已由 build-matches 管道保证不会发生
  const wn = nameOfSids(m.win), ln = nameOfSids(m.lose);
  if (!wn || !ln) continue;
  const wrongs = losePool[m.disc].filter(x => x !== ln);
  if (wrongs.length < 3) continue;
  rivalCands.push({ m, wn, ln, wrongs });
}
const RIVAL_TARGET = 320;
// 顶级赛事优先（奥运/世锦赛/世界杯/总决赛/全英），保证经典对决入选；其余超级赛补足
const isTopTier = m => /奥运会|世界锦标赛|世界杯|总决赛/.test(levelByTid.get(m.tid) || '') || /全英/.test(m.sname);
const topCands = rivalCands.filter(c => isTopTier(c.m));
const normalCands = rivalCands.filter(c => !isTopTier(c.m));
function rivalDiscQueues(cands) {
  const b = { ms: [], ws: [], md: [], wd: [], xd: [] };
  for (const c of shuffle(cands)) b[c.m.disc].push(c);
  return Object.keys(b).map(d => b[d]);
}
function drawRival(queues, n) { // 五项轮转抽取，保证单项分布均衡
  let added = 0;
  while (added < n) {
    let progressed = false;
    for (const q of queues) {
      if (added >= n) break;
      const c = q.shift();
      if (!c) continue;
      progressed = true;
      const sname = c.m.sname.replace(/^\d{4}年/, ''); // 届名自带年份前缀，题干统一用 m.year
      const ok = addChoice('rival',
        `${c.m.year}年${sname}${DISC_CN[c.m.disc]}决赛，${c.wn} 击败的对手是？`,
        c.ln, c.wrongs,
        `${c.wn} 以 ${c.m.score.split(',').join('，')} 取胜夺冠`);
      if (ok) added++;
    }
    if (!progressed) break;
  }
  return added;
}
let rivalCount = drawRival(rivalDiscQueues(topCands), RIVAL_TARGET);
rivalCount += drawRival(rivalDiscQueues(normalCands), RIVAL_TARGET - rivalCount);
console.log(`[rival] 顶级赛事池 ${topCands.length} / 普通池 ${normalCands.length}，入选 ${rivalCount}`);

// ============ 题型 4：规则判断题（手写） ============
for (const r of rules) {
  addQ('rule', r.q, ['正确', '错误'], r.a ? 0 : 1, r.note);
}

// ============ 输出 ============
const TYPE_NAME = { trivia: '球员知识', reverse: '反向猜人', rival: '决赛对手', rule: '规则判断' };
const stats = {};
for (const q of quizzes) stats[q.type] = (stats[q.type] || 0) + 1;
console.log('题目统计:', stats, '总计:', quizzes.length);

// 每题附带类型中文名，前端直接用
for (const q of quizzes) q.tn = TYPE_NAME[q.type];

const json = JSON.stringify({ v: 1, quizzes });
const bytes = Buffer.from(json, 'utf8');
for (let i = 0; i < bytes.length; i++) bytes[i] ^= KEY.charCodeAt(i % KEY.length);
fs.writeFileSync(path.join(ROOT, 'quiz.dat.json'), bytes.toString('base64'));
console.log(`quiz.dat.json 写入完成（${(bytes.length / 1024).toFixed(0)}KB）`);

// 审查报告
fs.writeFileSync(path.join(ROOT, 'quiz-report.json'), JSON.stringify(quizzes, null, 1));
console.log('审查报告 -> quiz-report.json');

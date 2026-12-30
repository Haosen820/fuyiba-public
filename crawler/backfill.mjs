// 268 人回填流水线：match（姓名→sid）→ crawl（抓两页解析，断点缓存）→ merge（生成 players.new.json + 报告）
// 用法: node crawler/backfill.mjs match|crawl|merge
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Session, DATA_DIR, sleep } from './waf.mjs';
import { parseStar, parseSuccess, mapCountry, mapDiscipline } from './parse-detail.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PLAYERS = path.join(ROOT, 'players.json');
const MAP = path.join(DATA_DIR, 'sid-map.json');
const MATCH_OUT = path.join(DATA_DIR, 'match.json');
const DET_DIR = path.join(DATA_DIR, 'details');
const NEW_PJ = path.join(ROOT, 'players.new.json');
const REPORT = path.join(ROOT, 'backfill-report.md');
fs.mkdirSync(DET_DIR, { recursive: true });

const normCjk = (s) => String(s || '').replace(/[\s·・•・\-.]/g, '').trim();
const normLat = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
// 游戏协会名 → 站点国家名
const ASSOC_TO_SITE = { '中华台北': '中国台北' };

function loadJson(f) { return JSON.parse(fs.readFileSync(f, 'utf8')); }

// ============ 阶段 1：姓名 → sid ============
function doMatch() {
  const players = loadJson(PLAYERS);
  const map = loadJson(MAP);
  const byCjk = new Map(), byLat = new Map();
  for (const m of map) {
    const c = normCjk(m.name);
    if (!byCjk.has(c)) byCjk.set(c, []);
    byCjk.get(c).push(m);
    const l = normLat(m.nameEn);
    if (l) {
      if (!byLat.has(l)) byLat.set(l, []);
      byLat.get(l).push(m);
    }
  }
  const matched = [], unmatched = [];
  players.forEach((p, idx) => {
    // 已带 _sid（新增球员来自候选池）：直接采用，不参与姓名匹配
    if (p._sid) { matched.push({ idx, name: p.name, sid: +p._sid, by: '_sid', mapName: p.name, mapNameEn: p.nameEn }); return; }
    const siteCountry = ASSOC_TO_SITE[p.association] || p.association;
    let cand = byCjk.get(normCjk(p.name)) || [];
    let by = 'cjk';
    if (!cand.length) {
      // 英文名：完全归一化相等
      cand = byLat.get(normLat(p.nameEn)) || [];
      by = 'latin';
    }
    if (!cand.length) { unmatched.push({ idx, name: p.name, nameEn: p.nameEn, candidates: [] }); return; }
    let pick = cand[0];
    if (cand.length > 1) {
      // 多人同名：优先同协会
      const same = cand.filter(c => c.country === siteCountry);
      if (same.length === 1) pick = same[0];
      else { unmatched.push({ idx, name: p.name, nameEn: p.nameEn, candidates: cand }); return; }
    }
    matched.push({ idx, name: p.name, sid: pick.sid, by, mapName: pick.name, mapNameEn: pick.nameEn });
  });
  fs.writeFileSync(MATCH_OUT, JSON.stringify({ matched, unmatched }, null, 1));
  console.log(`matched ${matched.length} / ${players.length}, unmatched ${unmatched.length}`);
  if (unmatched.length) {
    console.log('--- 需要人工确认 ---');
    unmatched.forEach(u => console.log(`${u.idx}\t${u.name}\t${u.nameEn || ''}\tcands=${u.candidates.map(c => c.sid + ':' + c.name).slice(0, 5).join('|')}`));
  }
}

// ============ 阶段 2：逐人抓详情（断点缓存） ============
async function doCrawl() {
  const { matched } = loadJson(MATCH_OUT);
  const session = new Session({ delay: 4000 });
  let okN = 0, failN = 0;
  for (let i = 0; i < matched.length; i++) {
    const m = matched[i];
    const cache = path.join(DET_DIR, m.sid + '.json');
    if (fs.existsSync(cache)) { okN++; continue; }
    try {
      const starHtml = await session.get(`https://www.badmintoncn.com/cbo_star/star_view.php?sid=${m.sid}`);
      await session.polite();
      const succHtml = await session.get(`https://www.badmintoncn.com/cbo_star/star_viewSuccess.php?sid=${m.sid}`);
      const star = parseStar(starHtml);
      const succ = parseSuccess(succHtml);
      fs.writeFileSync(cache, JSON.stringify({ sid: m.sid, ...star, ...succ }, null, 1));
      okN++;
      console.log(`[${i + 1}/${matched.length}] ${m.name} sid=${m.sid} 🏅${succ.individualTitles} 🏆${succ.teamTitles} rank#${star.highestRank ?? '?'}`);
    } catch (e) {
      failN++;
      console.log(`[${i + 1}/${matched.length}] ${m.name} sid=${m.sid} FAILED: ${e.message}`);
      if (/ratelimit|challenge/.test(e.message)) {
        // 疑似硬封锁：换全新会话（重解 PoW）+ 长冷却 10 分钟
        console.log('[cooldown] hard block suspected -> fresh session + wait 600s');
        session.jar.clear();
        session.saveCookie();
        await sleep(600000);
      }
    }
    await session.polite();
  }
  console.log(`DONE crawl: cached ${okN}, failed ${failN}`);
}

// ============ 阶段 3：合并 + 对账报告 ============
function doMerge() {
  const players = loadJson(PLAYERS);
  const { matched, unmatched } = loadJson(MATCH_OUT);
  const byIdx = new Map(matched.map(m => [m.idx, m]));
  const next = players.map(p => ({ ...p }));
  const lines = ['# 爬虫回填对账报告', '', `生成时间：${new Date().toISOString()}`, ''];
  let applied = 0, missing = 0;
  const diffs = [];
  for (const m of matched) {
    const cache = path.join(DET_DIR, m.sid + '.json');
    if (!fs.existsSync(cache)) { missing++; continue; }
    const d = loadJson(cache);
    const p = next[m.idx];
    const before = { wt: p.worldTitles, rank: p.highestRank, by: p.birthYear, as: p.association };
    p.individualTitles = d.individualTitles;
    p.teamTitles = d.teamTitles;
    p._sid = d.sid;
    if (d.highestRank) p.highestRank = d.highestRank;
    if (d.birthYear) p.birthYear = d.birthYear;
    if (d.countryRaw) {
      const a = mapCountry(d.countryRaw);
      if (a !== p.association) diffs.push({ name: p.name, k: '协会', old: p.association, neu: a });
      p.association = a;
    }
    // 项目：新球员为空则直接采用站点主项；已有项目只做核对，不覆盖（双打球员可能兼项）
    if (d.disciplineRaw) {
      const disc = mapDiscipline(d.disciplineRaw);
      if (!p.discipline || !p.discipline.length) p.discipline = [disc];
      else if (!p.discipline.includes(disc)) diffs.push({ name: p.name, k: '项目(站点主项不在库中)', old: p.discipline.join('/'), neu: disc });
    }
    const changed = (before.wt !== d.individualTitles) || (before.rank !== p.highestRank) || (before.by !== p.birthYear);
    if (changed) {
      applied++;
      diffs.push({ name: p.name, k: '冠军/排名/出生', old: `wt=${before.wt} rank=${before.rank} by=${before.by}`, neu: `🏅${d.individualTitles} 🏆${d.teamTitles} rank=${p.highestRank} by=${p.birthYear}` });
    }
    delete p.worldTitles; // 迁移为新字段
  }
  // 未匹配的人也迁移字段（旧 worldTitles → individualTitles）
  for (const u of unmatched) {
    const p = next[u.idx];
    if (!('individualTitles' in p)) p.individualTitles = p.worldTitles || 0;
    p.teamTitles = 0;
    delete p.worldTitles;
  }
  // 字段顺序整理
  const ordered = next.map(p => ({
    name: p.name, nameEn: p.nameEn, association: p.association, region: p.region,
    birthYear: p.birthYear, discipline: p.discipline,
    individualTitles: p.individualTitles, teamTitles: p.teamTitles,
    highestRank: p.highestRank, status: p.status, hand: p.hand,
    aliases: p.aliases, _sid: p._sid
  }));
  fs.writeFileSync(NEW_PJ, JSON.stringify(ordered, null, 1));

  lines.push(`- 匹配成功：${matched.length}；未匹配：${unmatched.length}；详情缺缓存：${missing}`);
  lines.push(`- 发生变更：${applied} 人`, '');
  lines.push('## 未匹配 / 需人工确认');
  unmatched.forEach(u => lines.push(`- ${u.name}（${u.nameEn || ''}）候选：${u.candidates.map(c => `${c.sid}:${c.name}`).join('，') || '无'}`));
  lines.push('', '## 差异明细');
  diffs.forEach(d => lines.push(`- **${d.name}** [${d.k}] ${d.old} → ${d.neu}`));
  fs.writeFileSync(REPORT, lines.join('\n'));
  console.log(`merge done → players.new.json (${next.length}), report → backfill-report.md (${diffs.length} diffs, ${unmatched.length} unmatched)`);
}

const cmd = process.argv[2];
if (cmd === 'match') doMatch();
else if (cmd === 'crawl') await doCrawl();
else if (cmd === 'merge') doMerge();
else console.log('usage: node crawler/backfill.mjs match|crawl|merge');

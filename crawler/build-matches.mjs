// 决赛比分索引构建：从 badmintoncn tournament_match.php 抓历届决赛比分
// 数据源：tournament_match.php?tid=N&date=YYYY-MM-DD（每天一页；无 date 参数默认最后比赛日）
// 输入：crawler/data/tournaments.json（892 届，含 tid/sid/year/name/start/end）
// 收录：每届 5 个单项的决赛（男单/女单/男双/女双/混双），多天决赛向前逐日翻
// 构建过滤：只保留双方选手全部在库 players.dat 的场次
// 产物：crawler/data/matches.json（明文，gitignored）+ 根目录 matches.dat（XOR+base64）
// 断点续跑：crawler/data/matches-raw.json；用法：node crawler/build-matches.mjs [--fresh] [--delay=ms]
import { Session, DATA_DIR } from './waf.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const RAW = path.join(DATA_DIR, 'matches-raw.json');
const OUT_JSON = path.join(DATA_DIR, 'matches.json');
const REPORT = path.join(DATA_DIR, 'matches-report.txt');
const KEY = 'fuyiba2026';
const BASE = 'https://www.badmintoncn.com';

const fresh = process.argv.includes('--fresh');
const delayArg = process.argv.find(a => a.startsWith('--delay='));
const delay = delayArg ? +delayArg.split('=')[1] : 2200;
const limitArg = process.argv.find(a => a.startsWith('--limit='));
const limit = limitArg ? +limitArg.split('=')[1] : Infinity;

const DISC_MAP = { '男单': 'ms', '女单': 'ws', '男双': 'md', '女双': 'wd', '混双': 'xd' };
const SCORE_RE = /\b(\d+-\d+(?:\s*,\s*\d+-\d+){1,2})\b/;

// ---------- 解析 ----------
// 从 tournament_match.php 单日页面解析所有决赛场次
// 行结构（实测）：td[0]=项目+轮次；td[1]内含 player_all_div_l（左方）/player_all_div_r（右方），
//   green.png 所在方获胜；局分在整行文本中；td[2]=H2H
// 返回 [{disc, win:[sid..], lose:[sid..], score:"21-19, 21-18"}]
function parseFinals(html) {
  const out = [];
  for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const row = m[1];
    if (!row.includes('决赛') || !SCORE_RE.test(row)) continue;
    // 项目：tds[0] 文本
    const td0 = (row.match(/<td[^>]*>([\s\S]*?)<\/td>/) || [])[1] || '';
    const discText = td0.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const discCn = Object.keys(DISC_MAP).find(k => discText.includes(k));
    if (!discCn) continue;
    const disc = DISC_MAP[discCn];
    // 局分
    const sm = row.match(SCORE_RE);
    if (!sm) continue;
    const score = sm[1].replace(/\s+/g, '');
    const games = score.split(',');
    if (games.length < 2 || games.length > 3) continue;
    // 过滤退赛/弃权：每局应有完整比分且至少一方到 11 分（避免 11-6 退赛残局混入）
    const validGame = g => { const [a, b] = g.split('-').map(Number); return Math.max(a, b) >= 11; };
    if (!games.every(validGame)) continue;
    // 左右分割
    const ri = row.indexOf('player_all_div_r');
    if (ri < 0) continue;
    const left = row.slice(0, ri), right = row.slice(ri);
    const sidsOf = s => [...new Set([...s.matchAll(/star_view\.php\?sid=(\d+)/g)].map(x => +x[1]))];
    const lSids = sidsOf(left), rSids = sidsOf(right);
    const expectN = (disc === 'ms' || disc === 'ws') ? 1 : 2;
    if (lSids.length !== expectN || rSids.length !== expectN) continue;
    const leftWins = left.includes('green.png');
    // 局分归一化为胜方视角（站方展示为左方视角：胜方在右时每局 a-b 互换为 b-a）
    let normScore = score;
    if (!leftWins) normScore = games.map(g => { const [a, b] = g.split('-'); return b + '-' + a; }).join(',');
    out.push({ disc, win: leftWins ? lSids : rSids, lose: leftWins ? rSids : lSids, score: normScore });
  }
  return out;
}

// 解码 players.dat 拿在库 sid 集合
function loadLibSids() {
  const b = Buffer.from(fs.readFileSync(path.join(ROOT, 'players.dat.json'), 'utf8'), 'base64');
  for (let i = 0; i < b.length; i++) b[i] ^= KEY.charCodeAt(i % KEY.length);
  const doc = JSON.parse(b.toString('utf8'));
  const set = new Set();
  for (const p of doc) { const sid = +(p._sid ?? p.sid); if (sid) set.add(sid); }
  return set;
}

function shiftDate(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// ---------- 主流程 ----------
async function main() {
  const s = new Session({ delay });
  let state = { done: [], matches: {} }; // matches: tid → [{disc,win,lose,score}]
  if (!fresh && fs.existsSync(RAW)) {
    try { state = JSON.parse(fs.readFileSync(RAW, 'utf8')); console.log(`[resume] ${state.done.length} editions done`); }
    catch { console.log('[resume] raw corrupt, starting fresh'); }
  }

  const tour = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'tournaments.json'), 'utf8'));
  const editions = tour.editions.slice(0, limit);
  console.log(`[load] ${editions.length} editions from tournaments.json`);

  let fetched = 0;
  for (const ed of editions) {
    if (state.done.includes(ed.tid)) continue;
    const allMatches = [];
    let date = ed.end || ed.start;
    if (!date) { state.done.push(ed.tid); continue; }
    // 先抓 end 日，不足 5 场向前翻
    for (let back = 0; back <= 9 && allMatches.length < 5; back++) {
      const d = shiftDate(date, -back);
      if (ed.start && d < ed.start) break;
      try {
        const html = await s.get(`${BASE}/tournament_match.php?tid=${ed.tid}&date=${d}`);
        await s.polite();
        fetched++;
        const finals = parseFinals(html);
        for (const f of finals) {
          // 同单项去重（多天翻页可能重复拿到同一天数据）
          if (!allMatches.some(m => m.disc === f.disc)) allMatches.push(f);
        }
        if (back === 0) console.log(`[${ed.tid}] ${ed.year} ${ed.name} ${d}: ${finals.length} finals`);
        else if (finals.length) console.log(`  back-${back} ${d}: +${finals.length}`);
      } catch (e) {
        console.log(`  [${ed.tid}] ${d} FAIL: ${e.message}`);
      }
    }
    state.matches[ed.tid] = allMatches;
    state.done.push(ed.tid);
    if (state.done.length % 20 === 0) fs.writeFileSync(RAW, JSON.stringify(state));
  }
  fs.writeFileSync(RAW, JSON.stringify(state));

  // 合并 + 在库过滤
  const libSids = loadLibSids();
  console.log(`\n[lib] players.dat 在库 sid ${libSids.size} 个`);
  const inLib = sid => libSids.has(+sid);
  const matches = [];
  for (const ed of editions) {
    const raw = state.matches[ed.tid] || [];
    for (const m of raw) {
      const allIn = [...m.win, ...m.lose].every(inLib);
      if (!allIn) continue;
      matches.push({
        tid: ed.tid, sid: ed.sid, year: ed.year, sname: ed.name,
        disc: m.disc, win: m.win, lose: m.lose, score: m.score
      });
    }
  }
  matches.sort((a, b) => a.year - b.year || a.tid - b.tid || a.disc.localeCompare(b.disc));

  const doc = { v: 1, matches };
  fs.writeFileSync(OUT_JSON, JSON.stringify(doc));

  // 编码 matches.dat.json + roundtrip
  const json = JSON.stringify(doc);
  const bytes = Buffer.from(json, 'utf8');
  for (let i = 0; i < bytes.length; i++) bytes[i] ^= KEY.charCodeAt(i % KEY.length);
  const b64 = bytes.toString('base64');
  fs.writeFileSync(path.join(ROOT, 'matches.dat.json'), b64);
  const back = Buffer.from(b64, 'base64');
  for (let i = 0; i < back.length; i++) back[i] ^= KEY.charCodeAt(i % KEY.length);
  if (back.toString('utf8') !== json) { console.error('ROUNDTRIP MISMATCH'); process.exit(1); }

  // 报告
  const pool = { ms: 0, ws: 0, md: 0, wd: 0, xd: 0 };
  for (const m of matches) pool[m.disc]++;
  const total = Object.values(pool).reduce((a, b) => a + b, 0);
  const lines = [];
  lines.push('=== 决赛比分报告 ===');
  lines.push(`原始届次: ${editions.length}，抓取请求: ${fetched}`);
  lines.push(`在库过滤后场次: ${matches.length}  男单${pool.ms} / 女单${pool.ws} / 男双${pool.md} / 女双${pool.wd} / 混双${pool.xd}`);
  lines.push(`matches.dat: ${(b64.length / 1024).toFixed(1)}KB`);
  lines.push('');
  lines.push('=== 按赛事 ===');
  const bySr = {};
  for (const m of matches) {
    const key = m.sid;
    if (!bySr[key]) bySr[key] = { name: m.sname, count: 0, years: new Set() };
    bySr[key].count++;
    bySr[key].years.add(m.year);
  }
  for (const [sid, v] of Object.entries(bySr).sort((a, b) => b[1].count - a[1].count)) {
    const yrs = [...v.years].sort();
    lines.push(`sid=${String(sid).padStart(3)} ${v.name}: ${v.count}场 ${yrs[0]}-${yrs[yrs.length - 1]}`);
  }
  fs.writeFileSync(REPORT, lines.join('\n'));
  console.log(`\n[done] ${matches.length} matches, ${(b64.length / 1024).toFixed(1)}KB roundtrip OK`);
  console.log(`[report] ${path.relative(ROOT, REPORT)}`);
  console.log(`[stats] requests=${s.stats.requests} challenges=${s.stats.challenges}`);
}

main().catch(e => { console.error('FATAL:', e); process.exit(1); });

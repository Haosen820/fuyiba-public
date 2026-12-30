// 赛事索引构建（v2：12 页全系列索引 + champion 页翻页抓全历史届次）
// 数据源：badmintoncn
//   tournament_series.php?page=N（系列索引，233 系列/12 页，含级别与单项/团体类型）
//   → tournament_series_view.php?id=N（近 5 届元数据）
//   → tournament_series_view.php?id=N&type=champion&page=K（冠军 sid，每页 5 届，无可见翻页链接但参数有效）
// 收录范围：单项赛且级别 ∈ 白名单（奥运/世锦赛/世界杯/总决赛/超级1000-300/洲际锦标赛·运动会·区域运动会单项）
// 构建过滤：只保留至少 1 个单项冠军 sid 在题库 players.dat 中的届次（控制 dat 体积）
// 产物：crawler/data/tournaments.json（明文，gitignored）+ 根目录 tournaments.dat（XOR+base64）
// 断点续跑：crawler/data/tournaments-raw2.json；用法：node crawler/build-tournaments.mjs [--fresh] [--delay=ms]
import { Session, DATA_DIR, sleep } from './waf.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const RAW = path.join(DATA_DIR, 'tournaments-raw2.json');
const OUT_JSON = path.join(DATA_DIR, 'tournaments.json');
const REPORT = path.join(DATA_DIR, 'tournaments-report.txt');
const KEY = 'fuyiba2026';
const BASE = 'https://www.badmintoncn.com';

const LEVEL_OK = new Set([
  '奥运会', '世界锦标赛', '世界杯', '总决赛',
  '超级1000', '超级750', '超级500', '超级300',
  '洲际锦标赛[单项]', '洲际运动会[单项]', '区域运动会[单项]'
]);
const MAX_PAGES = 40;

const fresh = process.argv.includes('--fresh');
const delayArg = process.argv.find(a => a.startsWith('--delay='));
const delay = delayArg ? +delayArg.split('=')[1] : 2400;

// ---------- 解析 ----------
// 索引单页：name="trlist" 行 → id/名称/级别/类型
function parseIndexPage(html) {
  const out = [];
  const trRe = /<tr[^>]*name="trlist"[^>]*>([\s\S]*?)<\/tr>/g;
  for (const m of html.matchAll(trRe)) {
    const row = m[1];
    const lm = row.match(/tournament_series_view\.php\?id=(\d+)[^>]*>([^<]+)</);
    if (!lm) continue;
    const tds = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(x => x[1].replace(/<[^>]+>/g, '').trim());
    out.push({
      id: +lm[1],
      name: lm[2].trim(),
      level: tds[2] || '',
      team: (tds[3] || '').replace(/\s+/g, '').includes('团体')
    });
  }
  return out;
}
function parsePageCount(html) {
  const m = html.match(/(\d+)\/(\d+)/);
  return m ? +m[2] : 1;
}

// series_view 主页：近 5 届元数据
function parseEditionsMeta(html) {
  const out = {};
  const trRe = /<tr[^>]*name="trlist"[^>]*>([\s\S]*?)<\/tr>/g;
  for (const m of html.matchAll(trRe)) {
    const row = m[1];
    const tidM = row.match(/tournament\.php\?tid=(\d+)/);
    if (!tidM) continue;
    const tid = +tidM[1];
    const tds = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(x => x[1].replace(/<[^>]+>/g, '').trim());
    const name = tds[1] || '';
    const ym = name.match(/(\d{4})年/);
    out[tid] = { name, level: tds[2] || '', start: tds[3] || '', end: tds[4] || '', year: ym ? +ym[1] : (tds[3] ? +tds[3].slice(0, 4) : 0) };
  }
  return out;
}

// champion 单页：每行 tid + 年份 + ms/ws/md/wd/xd 冠军 sid
function parseChampions(html) {
  const out = {};
  for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const row = m[1];
    const tidM = row.match(/tournament\w*\.php\?tid=(\d+)/);
    if (!tidM) continue;
    const tid = +tidM[1];
    const tds = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(x => x[1]);
    const yearIdx = tds.findIndex(t => /tournament\w*\.php\?tid=/.test(t));
    if (yearIdx < 0) continue;
    const cells = tds.slice(yearIdx + 1, yearIdx + 6);
    const sids = (cell) => [...(cell || '').matchAll(/star_view\.php\?sid=(\d+)/g)].map(x => +x[1]);
    const ym = (tds[yearIdx].replace(/<[^>]+>/g, '').trim()).match(/(\d{4})/);
    out[tid] = {
      year: ym ? +ym[1] : 0,
      ms: sids(cells[0])[0] || null,
      ws: sids(cells[1])[0] || null,
      md: sids(cells[2]),
      wd: sids(cells[3]),
      xd: sids(cells[4])
    };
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

// ---------- 主流程 ----------
async function main() {
  const s = new Session({ delay });
  let state = { series: [], editions: {}, champions: {}, done: [], pages: {} };
  if (!fresh && fs.existsSync(RAW)) {
    try { state = JSON.parse(fs.readFileSync(RAW, 'utf8')); console.log(`[resume] ${state.done.length} series done, ${state.series.length} indexed`); }
    catch { console.log('[resume] raw corrupt, starting fresh'); }
  }

  // 1) 全 12 页系列索引
  if (!state.series.length) {
    const first = await s.get(`${BASE}/tournament_series.php`);
    await s.polite();
    const totalPages = parsePageCount(first);
    for (let p = 1; p <= totalPages; p++) {
      const html = p === 1 ? first : await s.get(`${BASE}/tournament_series.php?type=0&key=&page=${p}`);
      parseIndexPage(html).forEach(r => { if (!state.series.some(x => x.id === r.id)) state.series.push(r); });
      fs.writeFileSync(RAW, JSON.stringify(state));
      console.log(`[index] page ${p}/${totalPages} → ${state.series.length} series`);
      if (p !== totalPages) await s.polite();
    }
  } else {
    console.log(`[index] ${state.series.length} series (cached)`);
  }

  // 2) 目标系列：单项赛 + 白名单级别
  const targets = state.series.filter(r => !r.team && LEVEL_OK.has(r.level));
  console.log(`[target] ${targets.length} 个目标系列（单项 + 白名单级别）`);
  for (const r of targets) console.log(`  id=${r.id} [${r.level}] ${r.name}`);

  // 3) 逐系列：主页元数据 + champion 翻页到无新届
  for (const sr of targets) {
    if (state.done.includes(sr.id)) { console.log(`[skip] id=${sr.id} ${sr.name}`); continue; }
    console.log(`\n=== id=${sr.id} ${sr.name} (${sr.level}) ===`);
    try {
      const metaHtml = await s.get(`${BASE}/tournament_series_view.php?id=${sr.id}`);
      await s.polite();
      state.editions[sr.id] = parseEditionsMeta(metaHtml);

      let page = 1, addedLast = 1;
      while (page <= MAX_PAGES && addedLast > 0) {
        const url = `${BASE}/tournament_series_view.php?id=${sr.id}&type=champion&page=${page}`;
        const html = await s.get(url);
        await s.polite();
        const champs = parseChampions(html);
        addedLast = 0;
        for (const [tid, c] of Object.entries(champs)) {
          if (!state.champions[tid]) addedLast++;
          if (!state.editions[sr.id][tid]) {
            state.editions[sr.id][tid] = { name: '', level: '', start: '', end: '', year: c.year };
          } else if (!state.editions[sr.id][tid].year && c.year) {
            state.editions[sr.id][tid].year = c.year;
          }
          state.champions[tid] = c;
        }
        console.log(`  champion p${page}: ${Object.keys(champs).length} rows, ${addedLast} new`);
        page++;
      }
      state.pages[sr.id] = page - 1;
    } catch (e) {
      console.log(`  FAIL: ${e.message}`);
    }
    state.done.push(sr.id);
    fs.writeFileSync(RAW, JSON.stringify(state));
  }

  // 4) 合并 + 在库过滤
  const libSids = loadLibSids();
  console.log(`\n[lib] players.dat 在库 sid ${libSids.size} 个`);
  const inLib = (sid) => libSids.has(+sid);
  const editions = [];
  let rawEditionCount = 0;
  for (const [seriesId, metaMap] of Object.entries(state.editions)) {
    const sr = state.series.find(x => x.id === +seriesId);
    if (!sr || sr.team || !LEVEL_OK.has(sr.level)) continue;
    for (const [tid, meta] of Object.entries(metaMap)) {
      const champ = state.champions[tid] || {};
      rawEditionCount++;
      const ch = {
        ms: champ.ms && inLib(champ.ms) ? +champ.ms : null,
        ws: champ.ws && inLib(champ.ws) ? +champ.ws : null,
        md: (champ.md || []).filter(inLib),
        wd: (champ.wd || []).filter(inLib),
        xd: (champ.xd || []).filter(inLib)
      };
      // 双打组合必须两人都在库（parseChampions 已给全员；一人在库一人不在 → 该组合不可出题）
      // 上面 filter 会留下半组，这里还原：原组长度>0 但全员在库才保留
      const fullPair = (orig) => orig && orig.length === 2 && orig.every(inLib) ? orig.map(Number) : [];
      ch.md = fullPair(champ.md || []);
      ch.wd = fullPair(champ.wd || []);
      ch.xd = fullPair(champ.xd || []);
      const hasAny = ch.ms || ch.ws || ch.md.length || ch.wd.length || ch.xd.length;
      if (!hasAny) continue;
      editions.push({
        tid: +tid, sid: +seriesId,
        year: meta.year || champ.year || 0,
        name: meta.name || '',
        level: meta.level || sr.level,
        start: meta.start || '', end: meta.end || '',
        ch
      });
    }
  }
  editions.sort((a, b) => a.sid - b.sid || b.year - a.year || b.tid - a.tid);

  // series 只保留有届次留下的
  const keptSeriesIds = new Set(editions.map(e => e.sid));
  const series = state.series.filter(x => keptSeriesIds.has(x.id)).map(x => ({ id: x.id, name: x.name, team: false }));

  const doc = { v: 2, series, editions };
  fs.writeFileSync(OUT_JSON, JSON.stringify(doc));

  // 5) 编码 tournaments.dat.json + roundtrip
  const json = JSON.stringify(doc);
  const bytes = Buffer.from(json, 'utf8');
  for (let i = 0; i < bytes.length; i++) bytes[i] ^= KEY.charCodeAt(i % KEY.length);
  const b64 = bytes.toString('base64');
  const datOut = path.join(ROOT, 'tournaments.dat.json');
  fs.writeFileSync(datOut, b64);
  const back = Buffer.from(b64, 'base64');
  for (let i = 0; i < back.length; i++) back[i] ^= KEY.charCodeAt(i % KEY.length);
  if (back.toString('utf8') !== json) { console.error('ROUNDTRIP MISMATCH'); process.exit(1); }

  // 6) 报告 + 出题池统计（按前端口径：冠军 sid 全在库的组合）
  const pool = { ms: 0, ws: 0, md: 0, wd: 0, xd: 0 };
  for (const e of editions) {
    if (e.ch.ms) pool.ms++;
    if (e.ch.ws) pool.ws++;
    if (e.ch.md.length === 2) pool.md++;
    if (e.ch.wd.length === 2) pool.wd++;
    if (e.ch.xd.length === 2) pool.xd++;
  }
  const totalQ = pool.ms + pool.ws + pool.md + pool.wd + pool.xd;
  const lines = [];
  lines.push('=== 赛事索引报告 v2 ===');
  lines.push(`目标系列: ${targets.length}（白名单单项），产出系列: ${series.length}`);
  lines.push(`原始届次: ${rawEditionCount}，在库过滤后届次: ${editions.length}`);
  lines.push(`可出题（届×单项）: ${totalQ}  男单${pool.ms} / 女单${pool.ws} / 男双${pool.md} / 女双${pool.wd} / 混双${pool.xd}`);
  lines.push(`tournaments.dat: ${(b64.length / 1024).toFixed(1)}KB`);
  lines.push('');
  lines.push('=== 各系列 ===');
  for (const sr of series) {
    const eds = editions.filter(e => e.sid === sr.id);
    const yrs = eds.map(e => e.year).filter(Boolean).sort((a, b) => a - b);
    const q = ['ms', 'ws', 'md', 'wd', 'xd'].reduce((n, d) => n + eds.filter(e => (Array.isArray(e.ch[d]) ? e.ch[d].length === 2 : !!e.ch[d])).length, 0);
    lines.push(`id=${String(sr.id).padStart(3)} ${sr.name}: ${eds.length}届 ${yrs[0] || '?'}-${yrs[yrs.length - 1] || '?'}, 可出 ${q} 题`);
  }
  fs.writeFileSync(REPORT, lines.join('\n'));
  console.log(`\n[done] ${series.length} series, ${editions.length} editions, ${totalQ} questions`);
  console.log(`[encode] tournaments.dat ${(b64.length / 1024).toFixed(1)}KB roundtrip OK`);
  console.log(`[report] ${path.relative(ROOT, REPORT)}`);
  console.log(`[stats] requests=${s.stats.requests} challenges=${s.stats.challenges}`);
}

main().catch(e => { console.error('FATAL:', e); process.exit(1); });

// 全量构建 sid 映射：翻 list.php 分页，提取 sid/中文名/英文名/国家
// 断点续爬：state 记录已完成页；jsonl 追加原始记录，结束去重生成 sid-map.json
import fs from 'node:fs';
import path from 'node:path';
import { Session, DATA_DIR, sleep } from './waf.mjs';

const BASE = 'https://www.badmintoncn.com/cbo_star/list.php';
const STATE_FILE = path.join(DATA_DIR, 'map-state.json');
const JSONL_FILE = path.join(DATA_DIR, 'sid-map.jsonl');
const OUT_FILE = path.join(DATA_DIR, 'sid-map.json');

const session = new Session({ delay: 6500 });

function parseLastPage(html) {
  const m = html.match(/page=(\d+)"[^>]*>尾页/);
  return m ? Number(m[1]) : null;
}

// 只在主列表 <div class="list"> 区块内解析，避开侧栏 TOP10
const ROW_RE = /star_view\.php\?sid=(\d+)[\s\S]{0,900}?bwflag2\/([\w-]+)\.png"[\s\S]{0,120}?title="([^"]+?)\s*"[\s\S]{0,400}?<strong>([\s\S]*?)<\/strong><br\s*\/?><span class="smalltext graytext">([\s\S]*?)<\/span>/g;

function parseRows(html) {
  const start = html.indexOf('<div class="list">');
  const end = html.indexOf('第1页', start);
  const block = html.slice(start, end > start ? end + 200 : html.length);
  const out = [];
  let m;
  ROW_RE.lastIndex = 0;
  while ((m = ROW_RE.exec(block))) {
    out.push({
      sid: Number(m[1]),
      flag: m[2],
      country: m[3].trim(),
      name: m[4].replace(/<[^>]+>/g, '').trim(),
      nameEn: m[5].replace(/<[^>]+>/g, '').trim()
    });
  }
  return out;
}

function loadState() {
  if (fs.existsSync(STATE_FILE)) return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  return { lastPage: 0, totalPages: null, failed: [] };
}
function saveState(s) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(s));
}

const state = loadState();
if (!state.totalPages) {
  const first = await session.get(BASE + '?page=1');
  state.totalPages = parseLastPage(first) ?? 1485;
  saveState(state);
  console.log(`total pages: ${state.totalPages}`);
}

let appended = 0;
let pending = [...(state.failed || [])];
const pageUrl = (n) => `${BASE}?page=${n}`;

// 启动前静默冷却（环境变量 START_DELAY 秒），让服务端封锁窗口过期
const startDelay = Number(process.env.START_DELAY || 0);
if (startDelay > 0) {
  console.log(`cooldown ${startDelay}s before first request...`);
  await sleep(startDelay * 1000);
}

for (let page = state.lastPage + 1; page <= state.totalPages; page++) {
  let ok = false;
  for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
    try {
      const html = await session.get(pageUrl(page), { referer: page > 1 ? pageUrl(page - 1) : null });
      const rows = parseRows(html);
      if (rows.length === 0) throw new Error('zero rows parsed');
      fs.appendFileSync(JSONL_FILE, rows.map((r) => JSON.stringify({ ...r, page })).join('\n') + '\n');
      appended += rows.length;
      ok = true;
    } catch (e) {
      console.log(`[page ${page}] attempt ${attempt} failed: ${e.message}`);
      if (/ratelimit|challenge/.test(e.message) && attempt < 3) {
        // 疑似 IP 级硬封锁：换全新会话（重解 PoW）+ 长冷却 10 分钟
        console.log('[cooldown] hard block suspected -> fresh session + wait 600s');
        session.jar.clear();
        session.saveCookie();
        await sleep(600000);
      } else {
        await sleep(5000 * attempt);
      }
    }
  }
  if (!ok) pending.push(page);
  state.lastPage = page;
  if (page % 10 === 0 || page === state.totalPages) {
    state.failed = pending;
    saveState(state);
    console.log(`page ${page}/${state.totalPages} (+${appended} rows, req=${session.stats.requests} waf=${session.stats.challenges} pending=${pending.length})`);
  }
  await session.polite();
}

// 补爬失败页（最多两轮，应对中途限流窗口）
for (let round = 1; round <= 2 && pending.length; round++) {
  console.log(`retry round ${round}: ${pending.length} pages`);
  const again = [];
  for (const page of pending) {
    try {
      const html = await session.get(pageUrl(page), { referer: pageUrl(page - 1) });
      const rows = parseRows(html);
      if (!rows.length) throw new Error('zero rows parsed');
      fs.appendFileSync(JSONL_FILE, rows.map((r) => JSON.stringify({ ...r, page })).join('\n') + '\n');
    } catch (e) { again.push(page); console.log(`[page ${page}] retry failed: ${e.message}`); }
    await session.polite();
  }
  pending = again;
}
state.failed = pending;
saveState(state);

// 去重汇总（同 sid 以第一次出现为准）
const bySid = new Map();
for (const line of fs.readFileSync(JSONL_FILE, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  const r = JSON.parse(line);
  if (!bySid.has(r.sid)) bySid.set(r.sid, { sid: r.sid, name: r.name, nameEn: r.nameEn, country: r.country, flag: r.flag });
}
const all = [...bySid.values()].sort((a, b) => a.sid - b.sid);
fs.writeFileSync(OUT_FILE, JSON.stringify(all, null, 1));
console.log(`DONE: ${all.length} unique players, failed pages: [${state.failed.join(',') || 'none'}]`);
console.log(`out: ${OUT_FILE}`);

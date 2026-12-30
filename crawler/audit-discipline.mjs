// 主打项目审查：抓中羽在线「赛事战绩」页，统计球员最近比赛里各项目出场次数，次数最多的即主打项目
// 用法: node crawler/audit-discipline.mjs fetch     抓取并缓存 crawler/data/disc/{sid}.html（断点续跑）
//       node crawler/audit-discipline.mjs report    对比 players.json，输出差异清单 + crawler/data/disc-report.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Session, DATA_DIR } from './waf.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const CACHE_DIR = path.join(DATA_DIR, 'disc');
fs.mkdirSync(CACHE_DIR, { recursive: true });
const DISC = ['男单', '女单', '男双', '女双', '混双'];

const players = JSON.parse(fs.readFileSync(path.join(ROOT, 'players.json'), 'utf8'));

// 解析「赛事战绩」页：返回该年已实际进行的比赛按项目计数
export function parseTour(html) {
  const selM = html.match(/<option value="(\d{4})"\s*selected/);
  const titleM = html.match(/<title>[^<]*?(\d{4})年的比赛数据/);
  const year = Number(selM ? selM[1] : titleM ? titleM[1] : 0) || null;
  const block = html.match(/<select name="month"[\s\S]*?<\/select>/);
  const years = block ? [...block[0].matchAll(/<option value="(\d{4})"/g)].map(m => Number(m[1])) : [];
  const rows = html.split(/<tr[^>]*name="trlist"[^>]*>/i).slice(1);
  const counts = {};
  let played = 0;
  for (const seg of rows) {
    const end = seg.indexOf('</tr>');
    const row = end >= 0 ? seg.slice(0, end) : seg;
    const d = row.match(/<td[^>]*>\s*(男单|女单|男双|女双|混双)\s*<\/td>/);
    if (!d) continue;
    if (/比赛未进行/.test(row)) continue; // 轮空 / 未开赛，不计
    counts[d[1]] = (counts[d[1]] || 0) + 1;
    played++;
  }
  return { year, years, counts, played };
}

// 解析页面底部的「国际赛战绩总览」：各项目生涯胜场数（无近期比赛时的兜底依据）
export function parseOverview(html) {
  const out = {};
  const re = /<td width="25%"><strong>(男单|女单|男双|女双|混双)<\/strong><\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/g;
  let m;
  while ((m = re.exec(html))) {
    const txt = m[2].replace(/<[^>]+>/g, '');
    const num = txt.match(/\d+/);
    if (num) out[m[1]] = Number(num[0]);
  }
  return out;
}

const fileOf = (sid, year) => path.join(CACHE_DIR, year ? `${sid}-${year}.html` : `${sid}.html`);

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
const cmd = isMain ? (process.argv[2] || 'report') : null;

if (cmd === 'fetch') {
  // 分片：node audit-discipline.mjs fetch 0/3 —— 多个进程各用独立 cookie，降低单会话频控压力
  const shardArg = process.argv[3] || '0/1';
  const [si, sn] = shardArg.split('/').map(Number);
  const all = players.filter(p => p._sid);
  const todo = all.filter((_, i) => i % sn === si);
  const session = new Session({
    delay: +(process.env.DISC_DELAY || 1200),
    cookieFile: path.join(DATA_DIR, `cookie-disc-${si}.txt`)
  });
  let ok = 0, skip = 0, fail = 0;
  for (let k = 0; k < todo.length; k++) {
    const p = todo[k];
    const f = fileOf(p._sid);
    let html;
    if (fs.existsSync(f) && fs.statSync(f).size > 5000) { html = fs.readFileSync(f, 'utf8'); skip++; }
    else {
      try {
        html = await session.get(`https://www.badmintoncn.com/cbo_star/star_view_tournament.php?sid=${p._sid}`);
        fs.writeFileSync(f, html, 'utf8');
        ok++;
        await session.polite();
      } catch (e) {
        fail++;
        console.log(`[${si}:${k + 1}/${todo.length}] ${p.name} sid=${p._sid} FAIL ${e.message}`);
        continue;
      }
    }
    const r = parseTour(html);
    console.log(`[${si}:${k + 1}/${todo.length}] ${p.name} sid=${p._sid} 年=${r.year} ${JSON.stringify(r.counts)} 共${r.played}场`);
  }
  console.log(`DONE shard=${shardArg} ok=${ok} skip=${skip} fail=${fail} req=${session.stats.requests} chall=${session.stats.challenges}`);
} else if (cmd === 'report') {
  const out = [];
  for (const p of players) {
    if (!p._sid) continue;
    const f = fileOf(p._sid);
    if (!fs.existsSync(f)) continue;
    const baseHtml = fs.readFileSync(f, 'utf8');
    const base = parseTour(baseHtml);
    const overview = parseOverview(baseHtml);
    const years = [base.year];
    const counts = { ...base.counts };
    const older = (base.years || []).filter(y => y < (base.year || 9999)).sort((a, b) => b - a).slice(0, 2);
    for (const y of older) {
      const fy = fileOf(p._sid, y);
      if (!fs.existsSync(fy)) continue;
      const r = parseTour(fs.readFileSync(fy, 'utf8'));
      if (!r.played) continue;
      years.push(y);
      for (const k in r.counts) counts[k] = (counts[k] || 0) + r.counts[k];
    }
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    out.push({
      name: p.name, nameEn: p.nameEn, sid: p._sid, status: p.status,
      cur: p.discipline || [], counts, total, years, overview,
      top: sorted.length ? sorted[0][0] : null,
      topRatio: sorted.length && total ? sorted[0][1] / total : 0
    });
  }
  fs.writeFileSync(path.join(DATA_DIR, 'disc-report.json'), JSON.stringify(out, null, 2));
  console.log(`已解析 ${out.length} 人，报告写入 crawler/data/disc-report.json`);
}

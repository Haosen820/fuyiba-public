// 生成全员名单清单（按协会分组、连续编号），供用户重排名人堂名单
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const list = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'players.json'), 'utf8'));
const order = ['中国', '日本', '韩国', '印尼', '马来西亚', '丹麦', '泰国', '印度', '中华台北', '中国香港', '新加坡', '越南', '法国', '英格兰', '德国', '西班牙', '保加利亚', '爱尔兰', '俄罗斯', '美国', '荷兰', '巴西', '芬兰', '其他'];
const byC = new Map();
for (const p of list) {
  const k = order.includes(p.association) ? p.association : '其他';
  if (!byC.has(k)) byC.set(k, []);
  byC.get(k).push(p);
}
const lines = [`# 全员名单（共 ${list.length} 人）— 圈出你想要的"名人堂"（简单模式）名单`, '# 用法：直接在本文件里把要的行复制出来发我，或回复编号（如：1,5,23-40）', ''];
let n = 0;
for (const c of order) {
  const g = byC.get(c);
  if (!g) continue;
  lines.push(`\n== ${c}（${g.length}人）==`);
  const row = [];
  for (const p of g) {
    n++;
    row.push(`${n}.${p.name}[${p.status === '退役' ? '退' : '在'}|${(p.discipline || []).join('/') || '项目待爬'}]`);
  }
  for (let i = 0; i < row.length; i += 6) lines.push(row.slice(i, i + 6).join('  '));
}
fs.writeFileSync(path.join(__dirname, '..', 'roster-names.txt'), lines.join('\n'));
console.log(`roster-names.txt written: ${n} players`);

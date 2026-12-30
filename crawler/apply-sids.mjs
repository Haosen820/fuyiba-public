// 应用用户提供的 53 位老将 sid + 特殊说明（1 删除、1 改名、若干别名）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(__dirname, '..', 'players.json');
const norm = (s) => String(s || '').replace(/[\s·・•\-.]/g, '').trim();

const OPS = [
  { del: '王正乾' },
  { find: '东野有纱', name: '五十岚有纱', nameEn: 'Arisa Igarashi', aliases: ['东野有纱', 'Arisa Higashino'], sid: 1274 },
  { find: '黄永棋', sid: 583 },
  { find: '内瓦尔', nameEn: 'Saina Nehwal', aliases: ['内维尔', '赛娜'], sid: 329 },
  { find: '高桥沙也加', sid: 1034 },
  { find: '摩根森', sid: 244 },
  { find: '田卿', sid: 297 },
  { find: '金昭映', sid: 646 },
  { find: '卡夏普', aliases: ['卡什亚普·帕鲁帕里'], sid: 473 },
  { find: '苏庞余', sid: 697 },
  { find: '叶姵延', sid: 278 },
  { find: '金达汶', sid: 1068 },
  { find: '彼德森', sid: 709 },
  { find: '卢敬尧', sid: 990 },
  { find: '杨博涵', sid: 1074 },
  { find: '黄穗', sid: 80 },
  { find: '申昇瓒', sid: 696 },
  { find: '蓬纳帕', sid: 831 },
  { find: '金子祐树', sid: 673 },
  { find: '林德曼', sid: 2271 },
  { find: '大林拓真', sid: 1972 },
  { find: '佐藤冴香', sid: 579 },
  { find: '洪诗涵', sid: 1079 },
  { find: '伊吉特', sid: 1778 },
  { find: '早川贤一', sid: 506 },
  { find: '金沙朗', sid: 589 },
  { find: '刘玄炫', sid: 1703 },
  { find: '郑景银', sid: 555 },
  { find: '骆赢', sid: 462 },
  { find: '骆羽', sid: 463 },
  { find: '梅拉蒂', sid: 667 },
  { find: '里瓦尔迪', sid: 1477 },
  { find: '克里斯·爱德考克', sid: 485 },
  { find: '加布里·爱德考克', sid: 938 },
  { find: '朴泰相', sid: 46 },
  { find: '文萨·波萨那', sid: 32 },
  { find: '周蜜', sid: 39 },
  { find: '王晨', sid: 30 },
  { find: '皮红艳', sid: 19 },
  { find: '卡米拉·马丁', aliases: ['卡米拉·马尔廷'], sid: 18 },
  { find: '郑韶婕', sid: 190 },
  { find: '约·佩斯克', aliases: ['伊万·佩约斯基'], sid: 10008 },
  { find: '陈重名', sid: 75 },
  { find: '李万华', sid: 57 },
  { find: '柳镛成', sid: 207 },
  { find: '葛菲', sid: 43 },
  { find: '魏轶力', sid: 81 },
  { find: '简毓瑾', sid: 223 },
  { find: '程文欣', sid: 224 },
  { find: '李孝贞', sid: 157 },
  { find: '李敬元', sid: 48 },
  { find: '刘永', sid: 38 },
  { find: '罗景民', sid: 59 },
  { find: '西蒙·阿彻', sid: 836 }
];

const list = JSON.parse(fs.readFileSync(FILE, 'utf8'));
let del = 0, upd = 0, miss = [];
for (const op of OPS) {
  if (op.del) {
    const i = list.findIndex(p => norm(p.name) === norm(op.del));
    if (i >= 0) { list.splice(i, 1); del++; }
    else miss.push(op.del);
    continue;
  }
  const p = list.find(q => norm(q.name) === norm(op.find));
  if (!p) { miss.push(op.find); continue; }
  if (op.name) p.name = op.name;
  if (op.nameEn) p.nameEn = op.nameEn;
  if (op.sid) p._sid = op.sid;
  if (op.aliases) {
    p.aliases = p.aliases || [];
    for (const a of op.aliases) if (!p.aliases.includes(a)) p.aliases.push(a);
  }
  upd++;
}
fs.writeFileSync(FILE, JSON.stringify(list, null, 2));
console.log(`deleted ${del}, updated ${upd}, total ${list.length}`);
if (miss.length) console.log('NOT FOUND: ' + miss.join(', '));

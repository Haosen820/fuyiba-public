// 将用户圈选的名人堂名单写入 index.html 的 FAMOUS 集合（名字与 players.json 精确匹配）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const NAMES = [
  // 中国 79
  '石宇奇','李诗沣','林丹','谌龙','陈雨菲','王祉怡','何冰娇','郑思维','黄雅琼','陈清晨','贾一凡','韩悦',
  '赵俊鹏','李雪芮','谢杏芳','蔡赟','张楠','于洋','赵云蕾','黄东萍','王懿律','傅海峰','陆光祖','翁泓阳',
  '雷兰曦','刘玄炫','张殊贤','刘圣书','谭宁','骆赢','夏煊泽','陈金','鲍春来','葛菲','陈宏','吉新鹏',
  '孙俊','赵剑华','王适娴','杜鹏宇','田厚威','黄宇翔','刘雨辰','李俊慧','王昶','梁伟铿','冯彦哲','蒋振邦',
  '魏雅欣','高昉洁','胡哲安','张志杰',
  '李永波','韩健','田秉毅','汤仙虎',
  '何济霆','韩呈恺','周昊东','任翔宇','谭强','孙飞翔','欧烜屹','郭新娃','李怡婧','陈芳卉','程星','张驰',
  '刘亮','王正行','袁安琪','朱轩辰','朱一珺','徐文婧','廖品逸','王汀戈','王子峻','潘胤龙','陈喆涵',
  // 日本 21
  '奈良冈功大','田中涌士','渡边航贵','冲本优大','桃田贤斗','西本拳太','山口茜','宫崎友花','奥原希望',
  '大堀彩','渡边勇大','五十岚有纱','保木卓朗','广田彩花','松本麻佑','松山奈未','志田千阳','岩永玲',
  '田儿贤一','佐佐木翔',
  '明地阳菜',
  // 韩国 19
  '安洗莹','徐承宰','蔡侑玎','李炫一','孙完虎','李龙大','郑在成','李绍希','许侊熙','高成炫','柳延星',
  '申昇瓒','白荷娜','全奕陈','朴成奂','金元浩','姜珉赫',
  '金慧贞','李在福',
  // 印尼 17
  '乔纳坦','法汉','陶菲克','金廷','苏卡穆约','阿尔菲安','阿迪安托','阿山','艾哈迈德','亨德拉','叶诚万','索尼',
  '林水镜','梁海量','伊萨克·苏吉亚托','维德佳佳','兹科',
  // 马来西亚 11
  '李梓嘉','李宗伟','陈蔚强','吴蔚昇','谢定峰','苏伟译','陈堂杰','杜颐沩','梁峻豪','刘国伦',
  '郑凯文',
  // 丹麦 8
  '安赛龙','安东森','盖德','约根森','格姆克','博尔',
  '柯普斯','马蒂亚斯',
  // 泰国 9
  '昆拉武特','帕尼查蓬','因达农','革通','李美妙','德差波','文萨·波萨那','王高伦',
  '猜万',
  // 印度 7
  '拉克什亚','斯里坎特','普兰诺伊','辛杜','兰基雷迪','谢提','阿琼',
  // 中华台北 7
  '周天成','林俊易','戚又仁','李佳豪','王子维','戴资颖','王齐麟',
  // 中国香港 5
  '李卓耀','吴英伦','伍家朗','魏楠','胡赟',
  // 新加坡 2
  '骆建佑','郑加恒',
  // 越南 1
  '阮天明',
  // 法国 5
  '小波波夫','大波波夫','拉尼尔','吉凯尔','德尔吕',
  // 西班牙/爱尔兰/美国 3
  '马林','阮日','张蓓雯',
  // 其他 4
  '杨灿','赖浩俊','李文珊','科登'
];

const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'players.json'), 'utf8'));
const names = new Set(list.map(p => p.name));
const aliasMap = new Map();
for (const p of list) for (const a of (p.aliases || [])) if (!aliasMap.has(a)) aliasMap.set(a, p.name);

const ok = [], missing = [];
for (const n of NAMES) {
  if (names.has(n)) ok.push(n);
  else if (aliasMap.has(n)) ok.push(aliasMap.get(n)); // 别名命中：换成正式名
  else missing.push(n);
}
// 去重保持顺序
const uniq = [...new Set(ok)];

const htmlPath = path.join(ROOT, 'index.html');
let html = fs.readFileSync(htmlPath, 'utf8');
const re = /const FAMOUS = new Set\(\[[\s\S]*?\]\);/;
if (!re.test(html)) { console.log('FAMOUS block not found!'); process.exit(1); }
const block = 'const FAMOUS = new Set([' +
  uniq.map(n => `'${n.replace(/'/g, "\\'")}'`).join(',') + ']);';
html = html.replace(re, block);
fs.writeFileSync(htmlPath, html);
console.log(`FAMOUS updated: ${uniq.length} players (input ${NAMES.length})`);
if (missing.length) console.log('NOT IN ROSTER: ' + missing.join(', '));

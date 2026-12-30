// 将用户已确认的 132 名新球员写入 players.json（带 _sid，后续爬详情直接使用）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(__dirname, '..', 'players.json');

// [中文名, 英文名, 协会, 状态, sid]
const RAW = [
  // 中国 32
  ['陈宏', 'Chen Hong', '中国', '退役', 24], ['吉新鹏', 'JI Xinpeng', '中国', '退役', 26],
  ['董炯', 'Dong Jiong', '中国', '退役', 27], ['孙俊', 'Sun Jun', '中国', '退役', 33],
  ['龚智超', 'GONG Zhichao', '中国', '退役', 35], ['杨阳', 'Yang Yang', '中国', '退役', 96],
  ['赵剑华', 'Jianhua Zhao', '中国', '退役', 97], ['李玲蔚', 'LI Lingwei', '中国', '退役', 108],
  ['韩爱萍', 'HAN Aiping', '中国', '退役', 121], ['杜婧', 'Du Jing', '中国', '退役', 191],
  ['王琳', 'Wang Lin', '中国', '退役', 225], ['汪鑫', 'Wang Xin', '中国', '退役', 376],
  ['王适娴', 'Shixian WANG', '中国', '退役', 424], ['徐晨', 'Xu Chen', '中国', '退役', 270],
  ['柴飚', 'Chai Biao', '中国', '退役', 303], ['杜鹏宇', 'Pengyu Du', '中国', '退役', 305],
  ['田厚威', 'Tian Houwei', '中国', '退役', 468], ['黄宇翔', 'Huang YuXiang', '中国', '在役', 556],
  ['刘雨辰', 'Liu Yu Chen', '中国', '退役', 609], ['李俊慧', 'Li Jun Hui', '中国', '退役', 1091],
  ['王昶', 'Wang Chang', '中国', '在役', 1698], ['梁伟铿', 'Liang Wei Keng', '中国', '在役', 1937],
  ['冯彦哲', 'Feng Yan Zhe', '中国', '在役', 2046], ['蒋振邦', 'Jiang Zhen Bang', '中国', '在役', 2791],
  ['魏雅欣', 'Wei Ya Xin', '中国', '在役', 2087], ['张艺曼', 'Zhang Yi Man', '中国', '在役', 1585],
  ['高昉洁', 'Gao Fang Jie', '中国', '在役', 1461], ['郑波', 'Zheng Bo', '中国', '退役', 63],
  ['汤金华', 'Tang Jinhua', '中国', '退役', 467], ['胡哲安', 'HU Zhe An', '中国', '在役', 3240],
  ['张志杰', 'ZHANG ZHI JIE', '中国', '退役', 4793], ['郭振东', 'Guo ZhenDong', '中国', '退役', 111],
  // 日本 8
  ['田儿贤一', 'Kenichi Tago', '日本', '退役', 324], ['佐佐木翔', 'Sho Sasaki', '日本', '退役', 325],
  ['樱本绚子', 'Ayako Sakuramoto', '日本', '在役', 992], ['保原彩夏', 'Sayaka Hobara', '日本', '在役', 1528],
  ['中西贵映', 'Kie Nakanishi', '日本', '在役', 1691], ['古贺辉', 'Akira KOGA', '日本', '在役', 1731],
  ['斋藤夏', 'Natsu SAITO', '日本', '在役', 1995], ['山下恭平', 'Kyohei YAMASHITA', '日本', '在役', 2012],
  // 韩国 9
  ['朴柱奉', 'Park Joo-bong', '韩国', '退役', 49], ['河泰权', 'Ha Tae kwon', '韩国', '退役', 47],
  ['金文秀', 'Kim Moon Soo', '韩国', '退役', 156], ['吉永雅', 'Young Ah Gil', '韩国', '退役', 130],
  ['朴成奂', 'Park Sung Hwan', '韩国', '退役', 281], ['金元浩', 'Kim Won Ho', '韩国', '在役', 1475],
  ['姜珉赫', 'KANG Min Hyuk', '韩国', '在役', 1711], ['郑娜银', 'JEONG Na Eun', '韩国', '在役', 2065],
  ['罗圣胜', 'Na Sung Seung', '韩国', '在役', 1706],
  // 印尼 18
  ['王莲香', 'Susi SUSANTI', '印尼', '退役', 10], ['林水镜', 'Liem Swie King', '印尼', '退役', 112],
  ['梁海量', 'Rudy Hartono Kurniawan', '印尼', '退役', 162], ['魏仁芳', 'Allan BUDI KUSUMA', '印尼', '退役', 176],
  ['叶诚万', 'Hendrawan', '印尼', '退役', 11], ['佐戈', 'Joko SUPRIANTO', '印尼', '退役', 171],
  ['阿尔比', 'Haryanto Arbi', '印尼', '退役', 170], ['迈纳基', 'Rexy Mainaky', '印尼', '退役', 168],
  ['苏巴格贾', 'Ricky ACHMAD SUBAGDJA', '印尼', '退役', 169], ['维迪安托', 'Nova Widianto', '印尼', '退役', 155],
  ['索尼', 'Sony Dwi Kuncoro', '印尼', '退役', 100], ['波莉', 'Greysia Polii', '印尼', '退役', 338],
  ['拉哈尤', 'Apriyani RAHAYU', '印尼', '在役', 1272], ['苏吉亚托', 'Tommy SUGIARTO', '印尼', '退役', 1128],
  ['毛拉纳', 'Bagas MAULANA', '印尼', '在役', 1821], ['菲克里', 'Muhammad Shohibul FIKRI', '印尼', '在役', 1820],
  ['卡尔南多', 'Leo Rolly CARNANDO', '印尼', '在役', 1894], ['马丁', 'Daniel MARTHIN', '印尼', '在役', 1895],
  // 马来西亚 13
  ['谢定峰', 'Aaron Chia Teng Fong', '马来西亚', '在役', 1493], ['苏伟译', 'Soh Wooi Yik', '马来西亚', '在役', 1466],
  ['吴世飞', 'Goh Sze Fei', '马来西亚', '在役', 1491], ['伊祖丁', 'Nur Izzuddin Rumsani', '马来西亚', '在役', 1492],
  ['陈堂杰', 'CHEN Tang Jie', '马来西亚', '在役', 1531], ['杜颐沩', 'Toh Ee Wei', '马来西亚', '在役', 1532],
  ['许邦荣', 'Hoo Pang Ron', '马来西亚', '在役', 1534], ['梁峻豪', 'Leong Jun Hao', '马来西亚', '在役', 1535],
  ['万炜聪', 'Man Wei Chong', '马来西亚', '在役', 1536], ['黄智勇', 'Ng Tze Yong', '马来西亚', '在役', 1697],
  ['刘国伦', 'Daren Liew', '马来西亚', '退役', 574], ['罗斯林', 'M. Roslin Hashim', '马来西亚', '退役', 60],
  ['吉苏娜', 'Kisona Selvaduray', '马来西亚', '在役', 1659],
  // 丹麦 10
  ['拉尔森', 'Poul-Erik Hoyer', '丹麦', '退役', 15], ['弗罗斯特', 'Morten FROST HANSEN', '丹麦', '退役', 163],
  ['柯普斯', 'Erland Kops', '丹麦', '退役', 749], ['彼得·拉斯姆森', 'Peter Rasmussen', '丹麦', '退役', 209],
  ['帕斯克', 'Lars Paaske', '丹麦', '退役', 16], ['雷伯恩', 'Thomas Laybourn', '丹麦', '退役', 217],
  ['阿斯特鲁普', 'Kim ASTRUP', '丹麦', '在役', 920], ['安德斯', 'Anders Skaarup Rasmussen', '丹麦', '在役', 1222],
  ['格姆克', 'Rasmus Gemke', '丹麦', '在役', 1720], ['博尔', 'Alexandra Bøje', '丹麦', '在役', 1752],
  // 泰国 6
  ['坦农萨克', 'Tanongsak Saensomboonsuk', '泰国', '退役', 476], ['王高伦', 'Kantaphon Wangcharoen', '泰国', '在役', 1524],
  ['本雅帕', 'Benyapa AIMSAARD', '泰国', '在役', 1998], ['伦塔卡恩', 'Nuntakarn AIMSAARD', '泰国', '在役', 1587],
  ['苏皮萨拉', 'Supissara PAEWSAMPRAN', '泰国', '在役', 1817], ['阿努维特', 'Pakin Kuna Anuvit', '泰国', '在役', 1526],
  // 印度 6
  ['普拉尼斯', 'Sai Praneeth BHAMIDIPATI', '印度', '在役', 916], ['谢提', 'Chirag SHETTY', '印度', '在役', 1627],
  ['阿琼', 'M.R. ARJUN', '印度', '在役', 1813], ['乔莉', 'Treesa JOLLY', '印度', '在役', 2160],
  ['葛雅特莉', 'GAYATRI GOPICHAND PULLELA', '印度', '在役', 2161], ['哈尔布', 'Anmol KHARB', '印度', '在役', 8738],
  // 中华台北 7
  ['李佳馨', 'Lee Chia Hsin', '中华台北', '在役', 1081], ['杨博轩', 'Yang Po Hsuan', '中华台北', '在役', 1737],
  ['叶宏蔚', 'YE Hong Wei', '中华台北', '在役', 1926], ['李芳至', 'Fang Chih LEE', '中华台北', '在役', 1935],
  ['李芳任', 'Fang Jen LEE', '中华台北', '在役', 1936], ['邓淳薰', 'TENG Chun Hsun', '中华台北', '在役', 1965],
  ['邱相榤', 'CHIU Hsiang Chieh', '中华台北', '在役', 2817],
  // 其他 23
  ['陈仁杰', 'Chan Yan Kit', '中国香港', '在役', 315], ['吴芷柔', 'Ng Tsz Yau', '中国香港', '在役', 1360],
  ['杨佳敏', 'Yeo Jia Min', '新加坡', '在役', 1403], ['骆建贤', 'Loh Kean Hean', '新加坡', '在役', 1407],
  ['阮天明', 'Nguyen Tien Minh', '越南', '退役', 322], ['武氏庄', 'Vu Thi Trang', '越南', '在役', 1095],
  ['梅克尔', 'Arnaud MERKLE', '法国', '在役', 2114],
  ['尤伯', 'Betty Uber', '英格兰', '退役', 242], ['汤姆斯', 'George Alan Thomas', '英格兰', '退役', 243],
  ['本·莱恩', 'Ben Lane', '英格兰', '在役', 1689], ['文迪', 'Sean VENDY', '英格兰', '在役', 1784],
  ['塔博林', 'Robin Tabeling', '荷兰', '在役', 1578],
  ['马克', 'Marc Zwiebler', '德国', '退役', 409], ['李怡逢', 'Yvonne Li', '德国', '在役', 1676],
  ['阿比扬', 'Pablo Abian', '西班牙', '在役', 1201],
  ['加夫列拉', 'Gabriela Stoeva', '保加利亚', '在役', 1254], ['斯蒂法尼', 'Stefani Stoeva', '保加利亚', '在役', 1255],
  ['阮日', 'Nhat NGUYEN', '爱尔兰', '在役', 1759],
  ['索松诺夫', 'Ivan Sozonov', '俄罗斯', '在役', 630],
  ['白国豪', 'Howard Bach', '美国', '退役', 184], ['王苑力', 'Iris WANG', '美国', '在役', 1787],
  ['科埃略', 'Ygor Coelho de Oliveira', '巴西', '在役', 1631],
  ['奥尔多夫', 'Joakim OLDORFF', '芬兰', '在役', 3981]
];

const REGION = {
  '中国': 'EastAsia', '中华台北': 'EastAsia', '中国香港': 'EastAsia', '日本': 'EastAsia', '韩国': 'EastAsia',
  '马来西亚': 'SoutheastAsia', '印尼': 'SoutheastAsia', '泰国': 'SoutheastAsia', '新加坡': 'SoutheastAsia', '越南': 'SoutheastAsia',
  '印度': 'SouthAsia',
  '丹麦': 'Europe', '法国': 'Europe', '西班牙': 'Europe', '德国': 'Europe', '英格兰': 'Europe',
  '保加利亚': 'Europe', '爱尔兰': 'Europe', '俄罗斯': 'Europe', '芬兰': 'Europe', '荷兰': 'Europe',
  '美国': 'NorthAmerica', '巴西': 'Other'
};
const LEFT_HAND = new Set(['赵剑华']);

const list = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const norm = (s) => String(s || '').replace(/[\s·・•\-.]/g, '').trim();
const existCjk = new Set(list.map(p => norm(p.name)));
const existSid = new Set(list.map(p => p._sid).filter(Boolean));
const existEn = new Set(list.map(p => String(p.nameEn || '').toLowerCase().replace(/[^a-z]/g, '')).filter(Boolean));

const news = [];
for (const [name, nameEn, assoc, status, sid] of RAW) {
  const c = norm(name), l = String(nameEn).toLowerCase().replace(/[^a-z]/g, '');
  if (existCjk.has(c) || existSid.has(sid) || (l && existEn.has(l))) {
    console.log(`SKIP (dup): ${name} sid=${sid}`); continue;
  }
  existCjk.add(c); existSid.add(sid); if (l) existEn.add(l);
  news.push({
    name, nameEn, association: assoc, region: REGION[assoc] || 'Other',
    birthYear: 0, discipline: [], individualTitles: 0, teamTitles: 0,
    highestRank: 99, status, hand: LEFT_HAND.has(name) ? '左' : '右',
    aliases: [], _sid: sid
  });
}
list.push(...news);
fs.writeFileSync(FILE, JSON.stringify(list, null, 2));
console.log(`added ${news.length}, total ${list.length}`);

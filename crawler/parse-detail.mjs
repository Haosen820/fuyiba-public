// 中羽在线球员资料页 / 成绩页解析器（纯函数，便于用样本单测）
// star_view.php  → 国家/生日/项目/最高排名
// star_viewSuccess.php → 单项冠军(hid1奥运+hid4世锦) / 团体冠军(hid6苏杯+hid7汤杯+hid8尤杯)

export function parseStar(html) {
  const out = {};
  let m;
  // 国旗 + 国家名：<img src="images/bwflag/china.png" ... alt="中国 ">
  m = html.match(/bwflag\/[\w-]+\.png"[^>]*?alt="([^"]+?)\s*"/);
  if (m) out.countryRaw = m[1].trim();
  // 生日：1996年2月28日
  m = html.match(/生日：\s*(\d{4})\s*年(?:\s*(\d{1,2})\s*月)?/);
  if (m) { out.birthYear = Number(m[1]); out.birthMonth = m[2] ? Number(m[2]) : null; }
  // 项目：男子单打 / 女子单打 / 男子双打 / 女子双打 / 混合双打
  m = html.match(/项目：\s*(男子单打|女子单打|男子双打|女子双打|混合双打)/);
  if (m) out.disciplineRaw = m[1];
  // 性别
  m = html.match(/性别：\s*(男|女)/);
  if (m) out.gender = m[1];
  // 最高排名：rankbg 图块内的 strong（注意结构：图在前、数字在后）
  m = html.match(/rankbg\d*\.jpg[\s\S]{0,260}?<strong>\s*(\d+)\s*<\/strong>/);
  if (m) out.highestRank = Number(m[1]);
  // 现世界排名（可选参考）
  m = html.match(/世界排名-[^<]*<strong>\s*(\d+)\s*<\/strong>/);
  if (m) out.currentRank = Number(m[1]);
  return out;
}

// 数某一荣誉行内的冠军次数（每个年份一个 <span title="...冠军成员">）
function countHid(html, hid) {
  const m = html.match(new RegExp(`honor\\.php\\?hid=${hid}"[^>]*>[^<]*</a></td>([\\s\\S]*?)</tr>`));
  if (!m) return 0;
  return (m[1].match(/<span\s+title=/g) || []).length;
}

export function parseSuccess(html) {
  const olympic = countHid(html, 1);
  const worlds = countHid(html, 4);
  const sudirman = countHid(html, 6);
  const thomas = countHid(html, 7);
  const uber = countHid(html, 8);
  return {
    olympic,
    worlds,
    individualTitles: olympic + worlds,
    sudirman,
    thomas,
    uber,
    teamTitles: sudirman + thomas + uber
  };
}

// 站点国家名 → 游戏内协会命名
const COUNTRY_MAP = {
  '中国台北': '中华台北',
  '中国香港': '中国香港',
  '中国澳门': '中国澳门'
};
export function mapCountry(raw) {
  return COUNTRY_MAP[raw] || raw;
}

// 站点项目名 → 游戏内项目短名
const DISC_MAP = {
  '男子单打': '男单',
  '女子单打': '女单',
  '男子双打': '男双',
  '女子双打': '女双',
  '混合双打': '混双'
};
export function mapDiscipline(raw) {
  return DISC_MAP[raw] || raw;
}

// FUYIBA 纪念币设计系统（可复用模板配置，单一数据源）
// - 赛事版本（Edition）：正面外圈铭文 + 内圈主题；首发版本为 2026 荷兰公开赛男单
// - 等级（Tier）：金属材质预设（铜 / 银 / 香槟金 / 棱彩钻石）
// - 反面品牌区固定为 FUYIBA 标识，仅等级文字与序列号可变
// 纯 ESM，无 DOM / Three 依赖：3D 查看器、SVG 海报生成器与测试共用。

export const COIN_TEMPLATE_VERSION = '3';

export const COIN_TIERS = {
  bronze: {
    key: 'bronze', label: 'BRONZE', cn: '铜羽纪念币', editionLabel: 'BRONZE EDITION',
    map: { light: '#edcaa4', base: '#b47e50', dark: '#744724', deep: '#3a1f0d' },
    raised: '#ffe2c2', patina: 'rgba(42,20,6,.66)',
    metal: { polished: '#e9ba8e', edge: '#8f5a2e' },
    pbr: { metalness: 1, roughnessRim: 0.16, roughnessArt: 0.13, roughnessEdge: 0.23, envIntensity: 1.04, iridescence: 0 }
  },
  silver: {
    key: 'silver', label: 'SILVER', cn: '银羽纪念币', editionLabel: 'SILVER EDITION',
    map: { light: '#f6f9fd', base: '#c7d1dc', dark: '#7b8898', deep: '#3d4754' },
    raised: '#ffffff', patina: 'rgba(34,42,54,.62)',
    metal: { polished: '#f3f8fd', edge: '#a2b0c0' },
    pbr: { metalness: 1, roughnessRim: 0.14, roughnessArt: 0.11, roughnessEdge: 0.21, envIntensity: 1.08, iridescence: 0 }
  },
  gold: {
    // 香槟金：比常规黄金更淡雅克制，避免塑料感的浓黄
    key: 'gold', label: 'GOLD', cn: '金羽纪念币', editionLabel: 'GOLD EDITION',
    map: { light: '#f9eccb', base: '#dfbf7c', dark: '#a3813f', deep: '#5f4820' },
    raised: '#fff5df', patina: 'rgba(62,48,20,.62)',
    metal: { polished: '#f8e8c4', edge: '#c6a363' },
    pbr: { metalness: 1, roughnessRim: 0.14, roughnessArt: 0.11, roughnessEdge: 0.21, envIntensity: 1.08, iridescence: 0 }
  },
  diamond: {
    // 棱彩钻石：珍珠铂金底 + 薄膜干涉彩虹（iridescence）+ 棱镜环境反射，旋转时五彩流动
    key: 'diamond', label: 'DIAMOND', cn: '钻石羽纪念币', editionLabel: 'DIAMOND EDITION',
    map: { light: '#ffffff', base: '#e8edf8', dark: '#a3b0c8', deep: '#5a6884' },
    raised: '#ffffff', patina: 'rgba(24,34,58,.56)',
    metal: { polished: '#f9fbff', edge: '#bcc9dd' },
    pbr: { metalness: 0.94, roughnessRim: 0.11, roughnessArt: 0.09, roughnessEdge: 0.17, envIntensity: 1.28, iridescence: 1 }
  },
  // Beta 测试限定：黑红模板（墨黑底 + 猩红高光/金属边）
  beta: {
    key: 'beta', label: 'BETA', cn: 'Beta 测试纪念币', editionLabel: 'BETA EDITION',
    map: { light: '#ff6b70', base: '#3a0d12', dark: '#190508', deep: '#060102' },
    raised: '#ffd6d8', patina: 'rgba(5,0,2,.78)',
    metal: { polished: '#d94a52', edge: '#5c0c12' },
    pbr: { metalness: 0.96, roughnessRim: 0.2, roughnessArt: 0.16, roughnessEdge: 0.26, envIntensity: 1.04, iridescence: 0 }
  }
};

export const TIER_ORDER = ['bronze', 'silver', 'gold', 'diamond'];

// 正面内圈主题（与 coin-base.glb 中烘焙的浮雕一致；新赛事版本可用 build-coin-glb.mjs 生成对应主题 GLB）
export const COIN_ARTWORKS = {
  generic: { id: 'generic', label: '通用 · 交叉球拍羽毛球与月桂', geometry: 'artFront' },
  dutch: { id: 'dutch', label: '荷兰 · 风车与郁金香', geometry: 'artFront' },
  malaysia: { id: 'malaysia', label: '马来西亚 · 双子塔与木槿花', geometry: 'artFront' },
  india: { id: 'india', label: '印度 · 印度门与法轮莲花', geometry: 'artFront' },
  indonesia: { id: 'indonesia', label: '印尼 · 国家纪念碑与婆罗浮屠', geometry: 'artFront' },
  germany: { id: 'germany', label: '德国 · 勃兰登堡门与橡叶', geometry: 'artFront' },
  allengland: { id: 'allengland', label: '英格兰 · 全英冠军奖杯与都铎玫瑰', geometry: 'artFront' },
  brand: { id: 'brand', label: 'FUYIBA 品牌标识', geometry: 'artBack' }
};

export const FEATURED_EDITION_ID = 'dutch-open-2026-ms';

// 通用图鉴示例版：等级图鉴 / 未登录展示使用，不绑定任何赛事，也不参与获奖赛事匹配
export const GENERIC_EDITION = {
  id: 'generic-honor',
  artwork: 'generic',
  eventIds: [],
  aliases: [],
  top: 'HONOR COIN',
  bottom: 'BADMINTON CLUB',
  country: '',
  year: '',
  discipline: ''
};

// Beta 测试限定版：黑红模板，不绑定真实赛事；仅 2026-12-25 Beta 测试参与者可领取
export const BETA_EDITION = {
  id: 'beta-tester-2026',
  nameCn: 'Beta 测试纪念币',
  artwork: 'generic',
  eventIds: ['beta-test-2026'],
  aliases: ['beta 测试', 'beta测试', 'beta tester', 'beta test'],
  top: 'FUYIBA BETA',
  bottom: 'TESTER · 2026',
  year: '2026',
  discipline: 'BETA'
};

export const COIN_EDITIONS = {
  'beta-tester-2026': BETA_EDITION,
  'dutch-open-2026-ms': {
    id: 'dutch-open-2026-ms',
    artwork: 'dutch',
    eventIds: ['tc-badmintoncn-2053'],
    aliases: ['荷兰公开赛', '荷兰羽毛球公开赛', 'dutch open', 'netherlands open'],
    top: 'DUTCH OPEN',
    bottom: "MEN'S SINGLES · 2026",
    country: 'NETHERLANDS',
    year: '2026',
    discipline: 'MS',
    tournamentLevel: '超级500',
    levelEn: 'SUPER 500'
  },
  // ---- 2027 赛季重点大赛（1000 / 750 / 500，做到 3 月全英；挑战赛与国内赛事不做）----
  'malaysia-open-2027-ms': {
    id: 'malaysia-open-2027-ms',
    nameCn: '马来西亚公开赛',
    artwork: 'malaysia',
    eventIds: ['tc-badmintoncn-2141'],
    aliases: ['马来西亚公开赛', '马来西亚羽毛球公开赛', 'malaysia open'],
    top: 'MALAYSIA OPEN',
    bottom: "MEN'S SINGLES · 2027",
    country: 'MALAYSIA',
    city: 'KUALA LUMPUR',
    year: '2027',
    discipline: 'MS',
    tournamentLevel: '超级1000',
    levelEn: 'SUPER 1000',
    format: 'group_knockout',
    startDate: '2027-01-21',
    endDate: '2027-01-31'
  },
  'india-open-2027-ms': {
    id: 'india-open-2027-ms',
    nameCn: '印度公开赛',
    artwork: 'india',
    eventIds: [],
    aliases: ['印度公开赛', '印度羽毛球公开赛', 'india open'],
    top: 'INDIA OPEN',
    bottom: "MEN'S SINGLES · 2027",
    country: 'INDIA',
    city: 'NEW DELHI',
    year: '2027',
    discipline: 'MS',
    tournamentLevel: '超级750',
    levelEn: 'SUPER 750',
    startDate: '2027-02-02',
    endDate: '2027-02-07'
  },
  'indonesia-masters-2027-ms': {
    id: 'indonesia-masters-2027-ms',
    nameCn: '印尼大师赛',
    artwork: 'indonesia',
    eventIds: [],
    aliases: ['印尼羽毛球大师赛', '印尼大师赛', '印度尼西亚大师赛', 'indonesia masters'],
    top: 'INDONESIA MASTERS',
    bottom: "MEN'S SINGLES · 2027",
    country: 'INDONESIA',
    city: 'JAKARTA',
    year: '2027',
    discipline: 'MS',
    tournamentLevel: '超级500',
    levelEn: 'SUPER 500',
    startDate: '2027-02-09',
    endDate: '2027-02-14'
  },
  'germany-open-2027-ms': {
    id: 'germany-open-2027-ms',
    nameCn: '德国公开赛',
    artwork: 'germany',
    eventIds: [],
    aliases: ['德国公开赛', '德国羽毛球公开赛', 'german open', 'germany open'],
    top: 'GERMAN OPEN',
    bottom: "MEN'S SINGLES · 2027",
    country: 'GERMANY',
    city: 'MÜLHEIM',
    year: '2027',
    discipline: 'MS',
    tournamentLevel: '超级500',
    levelEn: 'SUPER 500',
    startDate: '2027-02-23',
    endDate: '2027-02-28'
  },
  'all-england-open-2027-ms': {
    id: 'all-england-open-2027-ms',
    nameCn: '全英公开赛',
    artwork: 'allengland',
    eventIds: [],
    aliases: ['全英羽毛球公开赛', '全英公开赛', '全英赛', 'all england'],
    top: 'ALL ENGLAND',
    bottom: "MEN'S SINGLES · 2027",
    country: 'ENGLAND',
    city: 'BIRMINGHAM',
    year: '2027',
    discipline: 'MS',
    tournamentLevel: '超级1000',
    levelEn: 'SUPER 1000',
    format: 'group_knockout',
    startDate: '2027-03-04',
    endDate: '2027-03-14'
  }
};

// 2027 赛季 1–3 月重点大赛版本（超级 1000 / 750 / 500）
export const UPCOMING_EDITIONS_2027 = [
  'malaysia-open-2027-ms',
  'india-open-2027-ms',
  'indonesia-masters-2027-ms',
  'germany-open-2027-ms',
  'all-england-open-2027-ms'
];

// 静态海报资源名：首发荷兰版沿用 coin-<tier>.svg；其它主题（通用/2027 赛事）输出 coin-<artwork>-<tier>.svg
export function posterAssetFor(editionOrId, tier = 'bronze') {
  const t = COIN_TIERS[tier] ? tier : 'bronze';
  const ed = editionOrId ? (typeof editionOrId === 'string' ? COIN_EDITIONS[editionOrId] : editionOrId) : GENERIC_EDITION;
  if (!ed || ed.id === FEATURED_EDITION_ID || !ed.artwork || ed.artwork === 'dutch') return `coin-${t}.svg`;
  return `coin-${ed.artwork}-${t}.svg`;
}

export function disciplineLabel(discipline) {
  const map = { MS: "MEN'S SINGLES", WS: "WOMEN'S SINGLES", MD: "MEN'S DOUBLES", WD: "WOMEN'S DOUBLES", XD: 'MIXED DOUBLES' };
  return map[String(discipline || '').toUpperCase()] || (discipline ? String(discipline).toUpperCase() : "MEN'S SINGLES");
}

// 解析某枚纪念币对应的赛事版本：优先 eventId，再按赛事名称别名；未知赛事按铭文字段动态生成（模板内圈主题沿用当前 GLB）
export function resolveCoinEdition(input = {}) {
  const { eventId, tournamentName, discipline, year } = input;
  const featured = COIN_EDITIONS[FEATURED_EDITION_ID];
  if (eventId) {
    const byId = Object.values(COIN_EDITIONS).find(e => (e.eventIds || []).includes(eventId));
    if (byId) return byId;
  }
  const name = String(tournamentName || '').trim();
  if (name) {
    const lower = name.toLowerCase();
    const byAlias = Object.values(COIN_EDITIONS).find(e => (e.aliases || []).some(a => lower.includes(a.toLowerCase())));
    if (byAlias) return byAlias;
    return {
      id: 'dynamic-' + lower.replace(/\s+/g, '-'),
      artwork: 'generic',
      dynamic: true,
      top: name,
      bottom: `${disciplineLabel(discipline)} · ${year || '2026'}`,
      year: String(year || '2026'),
      discipline: discipline || 'MS'
    };
  }
  return featured;
}

export function frontLegend(edition) {
  const e = edition || COIN_EDITIONS[FEATURED_EDITION_ID];
  return { top: e.top, bottom: e.bottom };
}

export function formatSerial(value) {
  if (value == null || value === '') return null;
  const digits = String(value).replace(/[^0-9]/g, '');
  if (!digits) return null;
  return 'No. ' + digits.padStart(4, '0');
}

export function reverseLegend(tierKey, serial) {
  const tier = COIN_TIERS[tierKey] || COIN_TIERS.gold;
  const top = 'OFFICIAL COMMEMORATIVE COIN';
  const bottom = serial ? `${tier.editionLabel} · ${serial}` : tier.editionLabel;
  return { top, bottom };
}

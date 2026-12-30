// 演示用模拟数据源（provider = mock）
// 依据《技术设计报告 V2.0》§8：BWF / 中羽在线未拿到正式文档与许可前，只实现标准 Provider 接口与模拟数据，
// 页面与元数据必须明确标注「演示数据」，不得伪装成生产级自动同步。
// 本文件只生产 provider 原始 DTO，不直接写库；所有入库都经过正常化 + 校验 + 版本化同步管线。
import { MOCK_PLAYERS } from '../mock-players.js';
import { roundsForSize, roundWeight, stageWeights, makeRng } from '../rules.js';

export const MOCK_PROVIDER_KEY = 'mock';
export const MOCK_PARSER_VERSION = 'mock-parser-v1';

// 标准淘汰签位顺序：1 号在上半区顶端、2 号在下半区底端，1/2 号种子只有决赛相遇
export function seedSlotOrder(n) {
  let arr = [1];
  let size = 1;
  while (size < n) {
    size *= 2;
    const next = [];
    for (const s of arr) {
      next.push(s);
      next.push(size + 1 - s);
    }
    arr = next;
  }
  return arr;
}

function playerBySeed(seedNo) {
  return MOCK_PLAYERS[seedNo - 1];
}
function extId(p) { return 'mock-' + p.sid; }

function isoPlusMinutes(baseIso, minutes) {
  return new Date(new Date(baseIso).getTime() + minutes * 60000).toISOString();
}

function addDays(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00.000Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function simScore(rng) {
  const lp = () => 13 + Math.floor(rng() * 7); // 13..19
  if (rng() < 0.7) return `21-${lp()} 21-${lp()}`;
  return `${lp()}-21 21-${lp()} 21-${lp()}`;
}

function strength(seed, rng) {
  // 种子越靠前实力越强，带少量随机波动（仅演示，确定性可复现）
  const base = 1 / Math.pow(Number(seed) || 32, 0.75);
  return base * (0.75 + rng() * 0.5);
}

// 生成某场赛事的全部场次结果（按签位推进）
// 返回 [{round, position, status, winner_seed, loser_seed, score, resolution}]
function simulateFullResults(eventId, seedTag) {
  const size = 32;
  const R = roundsForSize(size);
  const order = seedSlotOrder(size);
  const rng = makeRng(eventId + ':' + seedTag);
  let entrants = order.map(s => ({ seed: s })); // 当前轮参赛者，按签位顺序
  const out = [];
  for (let round = 1; round <= R; round++) {
    const count = entrants.length / 2;
    const winners = [];
    for (let position = 0; position < count; position++) {
      const a = entrants[position * 2];
      const b = entrants[position * 2 + 1];
      const sa = strength(a.seed, rng);
      const sb = strength(b.seed, rng);
      const aWins = rng() < sa / (sa + sb);
      const w = aWins ? a : b;
      const l = aWins ? b : a;
      out.push({
        round, position,
        status: 'FINAL',
        winner_seed: w.seed,
        loser_seed: l.seed,
        score: simScore(rng),
        resolution: 'normal'
      });
      winners.push(w);
    }
    entrants = winners;
  }
  return out;
}

// 赛事定义（演示：男单 32 签；全部为构造内容，不代表真实赛事/真实赛果）
const EVENT_DEFS = [
  {
    provider_event_id: 'mock-autumn-open-2026',
    name: '羽一把秋季公开赛 2026 · 男单（演示）',
    name_en: 'Fuyiba Autumn Open 2026 (Demo)',
    level: '演示 · 超级 750',
    venue: '羽一把演示体育馆',
    city: '上海',
    country: '中国',
    start_date: '2026-11-09',
    end_date: '2026-11-15',
    status: 'COMPLETED',
    source_updated_at: '2026-11-15T13:40:00.000Z',
    result_phase: 'final',
    sim_seed: 'autumn-2026'
  },
  {
    provider_event_id: 'mock-winter-classic-2026',
    name: '羽一把冬季经典赛 2026 · 男单（演示）',
    name_en: 'Fuyiba Winter Classic 2026 (Demo)',
    level: '演示 · 超级 500',
    venue: '羽一把冬季体育馆',
    city: '成都',
    country: '中国',
    start_date: '2026-12-14',
    end_date: '2026-12-20',
    status: 'IN_PROGRESS',
    source_updated_at: '2026-12-19T12:30:00.000Z',
    result_phase: 'live', // R1/R2/QF 已确认，半决赛一场待确认
    sim_seed: 'winter-2026'
  },
  {
    provider_event_id: 'mock-spring-open-2027',
    name: '羽一把春季公开赛 2027 · 男单（演示）',
    name_en: 'Fuyiba Spring Open 2027 (Demo)',
    level: '演示 · 超级 750',
    venue: '羽一把春季体育馆',
    city: '深圳',
    country: '中国',
    start_date: '2027-05-24',
    end_date: '2027-05-30',
    status: 'SCHEDULED',
    source_updated_at: '2026-12-20T08:00:00.000Z',
    result_phase: 'draw', // 仅签表，无赛果
    sim_seed: 'spring-2027'
  }
];

function buildSchedule(def, size) {
  const stages = stageWeights(size);
  const dayOffsets = { 1: 0, 2: 2, 3: 4, 4: 5, 5: 6 };
  const out = [];
  for (const st of stages) {
    const count = size / Math.pow(2, st.round);
    const day = addDays(def.start_date, dayOffsets[st.round] ?? 0);
    const base = day + 'T02:00:00.000Z';
    for (let position = 0; position < count; position++) {
      out.push({ round: st.round, position, scheduled_at: isoPlusMinutes(base, position * 45) });
    }
  }
  return out;
}

function buildDrawSlots(size) {
  const order = seedSlotOrder(size);
  return order.map((seed, slot) => {
    const p = playerBySeed(seed);
    return { slot, external_id: extId(p), name: p.name, seed };
  });
}

// 生成某赛事的原始 DTO
// opts.final=true：仅用于「演示赛事模拟完赛」（把进行中赛事推进到全部 FINAL，赛事状态 COMPLETED）
function buildRawEvent(def, opts = {}) {
  const size = 32;
  const slots = buildDrawSlots(size);
  const schedule = buildSchedule(def, size);
  const full = simulateFullResults(def.provider_event_id, def.sim_seed);
  const allSeedByRoundPos = new Map(full.map(r => [r.round + ':' + r.position, r]));

  let matches = [];
  let status = def.status;
  let sourceUpdatedAt = def.source_updated_at;
  if (opts.final) {
    if (def.result_phase === 'draw') {
      throw Object.assign(new Error('该演示赛事尚未开赛，不能模拟完赛'), { code: 'NOT_IN_PROGRESS' });
    }
    status = 'COMPLETED';
    sourceUpdatedAt = new Date().toISOString();
    matches = full.map(r => ({
      round: r.round, position: r.position, status: 'FINAL',
      winner_external_id: extId(playerBySeed(r.winner_seed)),
      score: r.score, resolution: r.resolution, source_updated_at: sourceUpdatedAt
    }));
  } else if (def.result_phase === 'live') {
    // R1/R2/QF 全部 FINAL；SF 第 0 场 RESULT_PENDING（不计入可信赛果）；其余未开始
    matches = full
      .filter(r => r.round <= 3)
      .map(r => ({
        round: r.round, position: r.position, status: 'FINAL',
        winner_external_id: extId(playerBySeed(r.winner_seed)),
        score: r.score, resolution: r.resolution, source_updated_at: sourceUpdatedAt
      }));
    // 找到半决赛第 0 场的双方（由 QF 胜者决定）
    const sf0 = full.find(r => r.round === 4 && r.position === 0);
    if (sf0) {
      matches.push({
        round: 4, position: 0, status: 'RESULT_PENDING',
        winner_external_id: null, score: null, resolution: null, source_updated_at: sourceUpdatedAt
      });
    }
  } else if (def.result_phase === 'final') {
    matches = full.map(r => ({
      round: r.round, position: r.position, status: 'FINAL',
      winner_external_id: extId(playerBySeed(r.winner_seed)),
      score: r.score, resolution: r.resolution, source_updated_at: sourceUpdatedAt
    }));
  }

  return {
    provider: MOCK_PROVIDER_KEY,
    provider_event_id: def.provider_event_id,
    name: def.name,
    name_en: def.name_en,
    level: def.level,
    venue: def.venue,
    city: def.city,
    country: def.country,
    start_date: def.start_date,
    end_date: def.end_date,
    status,
    data_status: 'demo',
    source_updated_at: sourceUpdatedAt,
    disciplines: [{
      discipline: 'MS',
      draw_size: size,
      draw: { label: 'mock-draw-v1', slots },
      schedule,
      matches
    }]
  };
}

export const mockProvider = {
  key: MOCK_PROVIDER_KEY,
  label: '模拟数据源（演示）',
  dataStatus: 'demo',
  parserVersion: MOCK_PARSER_VERSION,
  supportsFinalSimulation: true,

  listEvents() {
    return EVENT_DEFS.map(def => ({
      provider_event_id: def.provider_event_id,
      name: def.name,
      status: def.status,
      start_date: def.start_date,
      end_date: def.end_date
    }));
  },

  // 读取当前来源快照
  getEvent(providerEventId) {
    const def = EVENT_DEFS.find(d => d.provider_event_id === providerEventId);
    if (!def) throw Object.assign(new Error('模拟数据源中不存在赛事：' + providerEventId), { code: 'NOT_FOUND' });
    return buildRawEvent(def, {});
  },

  // 演示：把进行中的演示赛事推进为完整赛果（仅 data_status=demo 且由管理员显式触发）
  getFinalEvent(providerEventId) {
    const def = EVENT_DEFS.find(d => d.provider_event_id === providerEventId);
    if (!def) throw Object.assign(new Error('模拟数据源中不存在赛事：' + providerEventId), { code: 'NOT_FOUND' });
    return buildRawEvent(def, { final: true });
  }
};

export const MOCK_EVENT_IDS = EVENT_DEFS.map(d => d.provider_event_id);

export const providers = { [MOCK_PROVIDER_KEY]: mockProvider };

export function getProvider(key) {
  return providers[String(key || '').toLowerCase()] || null;
}

// 供外部（演示脚本/文档）查询某赛事模拟完赛后的确定性赛果摘要
export function mockFinalSummary(providerEventId) {
  const def = EVENT_DEFS.find(d => d.provider_event_id === providerEventId);
  if (!def) throw new Error('未知模拟赛事：' + providerEventId);
  const full = simulateFullResults(def.provider_event_id, def.sim_seed);
  const R = roundsForSize(32);
  const last = full.find(r => r.round === R && r.position === 0);
  return {
    eventId: providerEventId,
    champion: playerBySeed(last.winner_seed),
    matches: full.length
  };
}

// 中羽在线（badmintoncn）真实赛事来源元信息
// 抓取由本地/定时 Node 爬虫 `crawler/tc-badmintoncn.mjs` 完成（WAF PoW、GB18030 解码、低频礼貌抓取），
// 解析为标准 Provider DTO 后经 syncEventWithRaw 入库；Pages Functions 内不做实时抓取。
export const badmintoncnProvider = {
  key: 'badmintoncn',
  label: '中羽在线（badmintoncn）',
  dataStatus: 'provisional',
  parserVersion: 'bcn-crawler-v1',
  supportsFinalSimulation: false,
  runtimeFetch: false,
  listEvents() {
    return [];
  },
  getEvent() {
    throw Object.assign(new Error('中羽在线来源需通过本地爬虫 crawler/tc-badmintoncn.mjs 抓取并导入标准快照'), { code: 'UPSTREAM_UNAVAILABLE' });
  },
  getFinalEvent() {
    throw Object.assign(new Error('真实来源不支持演示模拟完赛'), { code: 'NOT_ALLOWED' });
  }
};

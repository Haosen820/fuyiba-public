// Provider 注册表：mock（演示数据源）+ badmintoncn（真实抓取，由本地爬虫导入快照）
import { mockProvider } from './mock.js';
import { badmintoncnProvider } from './badmintoncn.js';

export const providers = {
  [mockProvider.key]: mockProvider,
  [badmintoncnProvider.key]: badmintoncnProvider
};

export function getProvider(key) {
  return providers[String(key || '').toLowerCase()] || null;
}

export { mockProvider, badmintoncnProvider };

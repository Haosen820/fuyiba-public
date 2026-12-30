-- 羽一把 签表竞猜建表（D1: fuyiba-users）
-- 用法：Cloudflare 控制台 → 存储和数据库 → D1 → fuyiba-users → Console
--       把下面这段全部复制粘贴 → Execute，出现 Success 即完成。

CREATE TABLE IF NOT EXISTS br_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  disc TEXT NOT NULL,
  size INTEGER NOT NULL,
  deadline TEXT,
  result_semis TEXT,
  result_champion INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS br_entries (
  event_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  size INTEGER NOT NULL,
  slots TEXT NOT NULL,
  win TEXT,
  semis TEXT NOT NULL,
  champion INTEGER NOT NULL,
  data_ver INTEGER NOT NULL,
  hit_champion INTEGER,
  hit_semis INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (event_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_br_entries_rank
  ON br_entries (event_id, hit_champion DESC, hit_semis DESC, updated_at ASC);

INSERT OR REPLACE INTO br_events (id, name, disc, size, deadline) VALUES
  ('demo-ms-8',  '男单示范赛 8 强（排名池）',  'ms', 8,  '2026-12-31T23:59:59+08:00'),
  ('demo-ms-16', '男单示范赛 16 强（排名池）', 'ms', 16, '2026-12-31T23:59:59+08:00'),
  ('demo-ms-32', '男单示范赛 32 强（排名池）', 'ms', 32, '2026-12-31T23:59:59+08:00'),
  ('demo-ws-8',  '女单示范赛 8 强（排名池）',  'ws', 8,  '2026-12-31T23:59:59+08:00'),
  ('demo-ws-16', '女单示范赛 16 强（排名池）', 'ws', 16, '2026-12-31T23:59:59+08:00'),
  ('demo-ws-32', '女单示范赛 32 强（排名池）', 'ws', 32, '2026-12-31T23:59:59+08:00'),
  ('denmark2026-ms', '2026 丹麦公开赛 · 男单（超级750）', 'ms', 32, '2026-10-15T18:00:00+08:00');

-- ========== 以下都不用执行，仅供参考 ==========

-- 建完自查（应返回 3 行：br_entries / br_events / idx_br_entries_rank）：
-- SELECT name FROM sqlite_master WHERE name LIKE 'br%' ORDER BY name;

-- 如果之前建过旧表（没有 win 列，API 报 no such column: win 时）单独执行这句：
-- ALTER TABLE br_entries ADD COLUMN win TEXT;

-- 赛后开奖（管理员操作，示例见 git 历史或找我要）：
-- 1) UPDATE br_events SET result_semis='[12,34,56,78]', result_champion=12, updated_at=datetime('now') WHERE id='<eventId>';
-- 2) UPDATE br_entries SET hit_champion=IIF(champion=12,1,0),
--      hit_semis=(SELECT COUNT(*) FROM json_each(semis) WHERE value IN (SELECT value FROM json_each('[12,34,56,78]')))
--    WHERE event_id='<eventId>';

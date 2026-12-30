-- 羽一把 v68 实时对战 D1 schema（数据库 fuyiba-users）
-- 在控制台：存储和数据库 → D1 → fuyiba-users → Console → 整段粘贴执行
-- 注意：SQLite 的 ALTER TABLE ADD COLUMN 不支持 IF NOT EXISTS，
--       若某列已存在，对应语句报 "duplicate column name" 可忽略，其余继续成功。

-- 对局房间（好友房 kind='friend' / 随机匹配房 kind='mm'）
CREATE TABLE IF NOT EXISTS rt_rooms (
  code       TEXT PRIMARY KEY,
  host_id    INTEGER NOT NULL,
  guest_id   INTEGER,
  kind       TEXT NOT NULL,              -- friend | mm
  diff       TEXT NOT NULL,              -- easy | normal | hard
  qper       INTEGER NOT NULL,           -- 每回合题数 3 | 5
  bo         INTEGER NOT NULL,           -- 赛制 1 | 3 | 5
  data_ver   INTEGER NOT NULL,
  status     TEXT NOT NULL DEFAULT 'waiting', -- waiting | playing | finished | aborted
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  started_at TEXT,
  finished_at TEXT,
  host_seen  TEXT NOT NULL DEFAULT (datetime('now')),
  guest_seen TEXT
);

-- 每题作答流水（服务端按 SCORE_RULES 复算 gain；PK 防重放、UPSERT 幂等）
CREATE TABLE IF NOT EXISTS rt_turns (
  code       TEXT NOT NULL,
  user_id    INTEGER NOT NULL,
  round      INTEGER NOT NULL,           -- 0..bo-1 常规回合；bo 起为突然死亡加赛
  idx        INTEGER NOT NULL,           -- 回合内题号；加赛回合固定 0
  won        INTEGER NOT NULL,           -- 0 | 1
  n          INTEGER NOT NULL,           -- 猜中所用次数 1..8（未中为 8）
  gain       INTEGER NOT NULL,           -- 服务端复算的单题得分
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (code, user_id, round, idx)
);

-- 对局结算记录（幂等：一场一行；每日金币计数查本表）
CREATE TABLE IF NOT EXISTS rt_matches (
  code        TEXT PRIMARY KEY,
  host_id     INTEGER NOT NULL,
  guest_id    INTEGER NOT NULL,
  diff        TEXT,
  qper        INTEGER,
  bo          INTEGER,
  host_rounds TEXT,                      -- JSON 各回合总分
  guest_rounds TEXT,
  rounds_json TEXT,                      -- JSON 逐题明细
  winner_id   INTEGER,                   -- NULL = 平局
  walkover    INTEGER NOT NULL DEFAULT 0,
  host_delta  INTEGER NOT NULL DEFAULT 0,
  guest_delta INTEGER NOT NULL DEFAULT 0,
  host_coins  INTEGER NOT NULL DEFAULT 0,
  guest_coins INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- profiles 新增对战字段（pts_rt 全员初始 1000）
ALTER TABLE profiles ADD COLUMN pts_rt     INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE profiles ADD COLUMN rt_played  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE profiles ADD COLUMN rt_wins    INTEGER NOT NULL DEFAULT 0;
ALTER TABLE profiles ADD COLUMN rt_losses  INTEGER NOT NULL DEFAULT 0;

-- 随机匹配队列扫描索引
CREATE INDEX IF NOT EXISTS idx_rt_rooms_match
  ON rt_rooms (status, kind, diff, qper, bo, created_at);
-- 当日金币发放计数
CREATE INDEX IF NOT EXISTS idx_rt_matches_winner
  ON rt_matches (winner_id, created_at);

-- 羽一把 · 赛事中心 / PICK'EM 建表迁移 0001（D1: fuyiba-users）
-- 依据：《赛事中心与 PICK'EM 自动化系统技术设计报告 V2.0》§5 / §6
-- 用法：Cloudflare 控制台 → 存储和数据库 → D1 → fuyiba-users → Console
--       确认已备份后，复制本文件全部内容 → Execute，出现 Success 即完成。
-- 边界：
--   - 仅新增赛事中心专属表，不修改主站 users / profiles / score_log / br_* / rt_* 等既有表。
--   - 生产执行由项目维护者手工完成；本文件不包含任何演示账号、演示赛事或真实外部数据。
--   - 幂等：所有对象均使用 IF NOT EXISTS / INSERT OR IGNORE，可安全重复执行。
--   - 回滚与验证见同目录 README.md。

-- ========== 0. 管理员角色（RBAC 数据源；不设注册入口，由维护者手工授权） ==========
CREATE TABLE IF NOT EXISTS admin_users (
  user_id INTEGER PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('ADMIN')),
  granted_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ========== 1. 竞赛实体（球员/组合/队伍）与外部 ID 映射 ==========
CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'player' CHECK (kind IN ('player','pair','team')),
  display_name TEXT NOT NULL,
  name_en TEXT,
  country TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS players_external_ids (
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (provider, external_id)
);
CREATE INDEX IF NOT EXISTS idx_pei_entity ON players_external_ids (entity_id);

-- ========== 2. 赛事与项目 ==========
CREATE TABLE IF NOT EXISTS tournaments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_en TEXT,
  level TEXT,
  venue TEXT,
  city TEXT,
  country TEXT,
  start_date TEXT,
  end_date TEXT,
  status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','IN_PROGRESS','COMPLETED','CANCELLED')),
  data_status TEXT NOT NULL DEFAULT 'provisional' CHECK (data_status IN ('demo','provisional','verified')),
  source_provider TEXT NOT NULL,
  source_event_id TEXT NOT NULL,
  source_updated_at TEXT,
  last_synced_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (source_provider, source_event_id)
);

CREATE TABLE IF NOT EXISTS tournament_disciplines (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL,
  discipline TEXT NOT NULL CHECK (discipline IN ('MS','WS','MD','WD','XD','TEAM')),
  draw_size INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','IN_PROGRESS','COMPLETED','CANCELLED')),
  current_draw_version_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (tournament_id, discipline)
);

-- ========== 3. 签表版本（append-only，无变化不建版本） ==========
CREATE TABLE IF NOT EXISTS draw_versions (
  id TEXT PRIMARY KEY,
  discipline_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('IMPORTED','VALIDATING','APPROVED','SUPERSEDED','REVIEW_REQUIRED')),
  source_hash TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  validation_json TEXT,
  import_note TEXT,
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  approved_by INTEGER,
  approved_at TEXT,
  UNIQUE (discipline_id, version)
);
CREATE INDEX IF NOT EXISTS idx_dv_discipline ON draw_versions (discipline_id, version DESC);

-- ========== 4. 比赛当前投影 + 赛果版本历史 ==========
CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  discipline_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  position INTEGER NOT NULL,
  side_a TEXT,
  side_b TEXT,
  status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','LIVE','RESULT_PENDING','FINAL','REVISED','VOID','BYE')),
  resolution TEXT,
  winner_id TEXT,
  loser_id TEXT,
  score TEXT,
  scheduled_at TEXT,
  source TEXT,
  source_updated_at TEXT,
  result_version INTEGER NOT NULL DEFAULT 0,
  draw_version_id TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (discipline_id, round, position)
);
CREATE INDEX IF NOT EXISTS idx_matches_disc ON matches (discipline_id, round, position);

CREATE TABLE IF NOT EXISTS match_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  status TEXT NOT NULL,
  winner_id TEXT,
  loser_id TEXT,
  score TEXT,
  resolution TEXT,
  source TEXT,
  source_updated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (match_id, version)
);

-- ========== 5. PICK'EM 活动、阶段、预测与版本历史 ==========
CREATE TABLE IF NOT EXISTS pickem_events (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL,
  discipline_id TEXT NOT NULL,
  title TEXT NOT NULL,
  ruleset_version TEXT NOT NULL,
  rules_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','SETTLING','SETTLED','SUSPENDED','CANCELLED')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  settled_at TEXT,
  UNIQUE (tournament_id, discipline_id)
);

CREATE TABLE IF NOT EXISTS pickem_stages (
  id TEXT PRIMARY KEY,
  pickem_event_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  name TEXT NOT NULL,
  weight INTEGER NOT NULL,
  opens_at TEXT,
  locks_at TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (pickem_event_id, round)
);

CREATE TABLE IF NOT EXISTS predictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  pickem_event_id TEXT NOT NULL,
  stage_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  winner_entity_id TEXT NOT NULL,
  draw_version_id TEXT NOT NULL,
  ruleset_version TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, pickem_event_id, stage_id, match_id)
);
CREATE INDEX IF NOT EXISTS idx_pred_event_user ON predictions (pickem_event_id, user_id);

CREATE TABLE IF NOT EXISTS prediction_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prediction_id INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  pickem_event_id TEXT NOT NULL,
  stage_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  winner_entity_id TEXT NOT NULL,
  draw_version_id TEXT NOT NULL,
  ruleset_version TEXT NOT NULL,
  request_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (prediction_id, revision)
);
CREATE INDEX IF NOT EXISTS idx_predrev_event ON prediction_revisions (pickem_event_id, user_id, created_at);

CREATE TABLE IF NOT EXISTS prediction_requests (
  user_id INTEGER NOT NULL,
  request_id TEXT NOT NULL,
  pickem_event_id TEXT NOT NULL,
  stage_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, request_id)
);

CREATE TABLE IF NOT EXISTS prediction_scores (
  user_id INTEGER NOT NULL,
  pickem_event_id TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  max_score INTEGER NOT NULL DEFAULT 0,
  correct_count INTEGER NOT NULL DEFAULT 0,
  wrong_count INTEGER NOT NULL DEFAULT 0,
  void_count INTEGER NOT NULL DEFAULT 0,
  tier TEXT,
  ruleset_version TEXT NOT NULL,
  draw_version_id TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  settlement_run_id INTEGER,
  settled_at TEXT NOT NULL,
  PRIMARY KEY (user_id, pickem_event_id)
);
CREATE INDEX IF NOT EXISTS idx_scores_rank ON prediction_scores (pickem_event_id, score DESC, correct_count DESC, settled_at ASC);

-- ========== 6. 结算与纪念币（永久荣誉资产，与可消费羽球币完全分离） ==========
CREATE TABLE IF NOT EXISTS settlement_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pickem_event_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('RUNNING','COMPLETED','FAILED','DRY_RUN')),
  input_hash TEXT,
  ruleset_version TEXT NOT NULL,
  draw_version_id TEXT,
  ran_by TEXT NOT NULL,
  trigger_reason TEXT,
  summary_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at TEXT
);
-- 同一活动 + 同一输入 hash + 同一规则版本，只允许存在一个 COMPLETED run（幂等结算的数据库兜底）
CREATE UNIQUE INDEX IF NOT EXISTS uq_settlement_completed
  ON settlement_runs (pickem_event_id, input_hash, ruleset_version)
  WHERE status = 'COMPLETED';

CREATE TABLE IF NOT EXISTS settlement_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  settlement_run_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  pickem_event_id TEXT NOT NULL,
  stage_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  pick_entity_id TEXT,
  actual_winner_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('correct','wrong','void','missing')),
  is_correct INTEGER NOT NULL DEFAULT 0,
  points INTEGER NOT NULL DEFAULT 0,
  max_points INTEGER NOT NULL DEFAULT 0,
  result_version INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (settlement_run_id, user_id, match_id)
);

CREATE TABLE IF NOT EXISTS coin_definitions (
  id TEXT PRIMARY KEY,
  tier TEXT NOT NULL,
  challenge_type TEXT NOT NULL DEFAULT 'SINGLE_EVENT' CHECK (challenge_type IN ('SINGLE_EVENT','FULL_EVENT','TEAM_CHALLENGE')),
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  min_score INTEGER,
  ruleset_version TEXT,
  asset_key TEXT NOT NULL,
  design_json TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS coin_awards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  award_key TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL,
  pickem_event_id TEXT NOT NULL,
  tournament_id TEXT NOT NULL,
  discipline TEXT NOT NULL,
  challenge_type TEXT NOT NULL DEFAULT 'SINGLE_EVENT',
  coin_definition_id TEXT NOT NULL,
  tier TEXT NOT NULL,
  score INTEGER NOT NULL,
  max_score INTEGER NOT NULL,
  ruleset_version TEXT NOT NULL,
  settlement_run_id INTEGER NOT NULL,
  awarded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_coin_awards_user ON coin_awards (user_id, awarded_at DESC);

-- ========== 7. 数据运维：同步记录、原始快照、冲突、未映射实体、审计 ==========
CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('RUNNING','OK','FAILED','PARTIAL')),
  scope_json TEXT,
  summary_json TEXT,
  error TEXT,
  triggered_by TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS source_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sync_run_id INTEGER,
  provider TEXT NOT NULL,
  kind TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  source_updated_at TEXT,
  payload_hash TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  parser_version TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_snapshots_ref ON source_snapshots (provider, source_ref, fetched_at DESC);

CREATE TABLE IF NOT EXISTS unresolved_entities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  display_name TEXT,
  context_json TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED')),
  resolved_entity_id TEXT,
  resolved_by TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (provider, external_id)
);

CREATE TABLE IF NOT EXISTS data_conflicts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  tournament_id TEXT,
  discipline_id TEXT,
  match_id TEXT,
  field TEXT NOT NULL,
  source_a TEXT,
  value_a TEXT,
  source_b TEXT,
  value_b TEXT,
  severity TEXT NOT NULL DEFAULT 'BLOCKING',
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED')),
  resolution TEXT,
  resolved_by TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  dedupe_key TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_conflicts_status ON data_conflicts (status, created_at DESC);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER,
  actor_name TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  reason TEXT,
  before_json TEXT,
  after_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_audit_logs (created_at DESC);

-- ========== 8. 纪念币基础定义（四级单项成绩币；门槛写在活动规则版本里，不写死在这里） ==========
INSERT OR IGNORE INTO coin_definitions (id, tier, challenge_type, name, description, min_score, ruleset_version, asset_key) VALUES
  ('single-bronze',  'bronze',  'SINGLE_EVENT', '铜羽纪念币',   '单项羽坛预言成绩达到该活动规则版本定义的铜牌门槛', NULL, NULL, 'coin-bronze'),
  ('single-silver',  'silver',  'SINGLE_EVENT', '银羽纪念币',   '单项羽坛预言成绩达到该活动规则版本定义的银牌门槛', NULL, NULL, 'coin-silver'),
  ('single-gold',    'gold',    'SINGLE_EVENT', '金羽纪念币',   '单项羽坛预言成绩达到该活动规则版本定义的金牌门槛', NULL, NULL, 'coin-gold'),
  ('single-diamond', 'diamond', 'SINGLE_EVENT', '钻石羽纪念币', '单项羽坛预言成绩达到该活动规则版本定义的钻石门槛', NULL, NULL, 'coin-diamond');

-- 黑红挑战币（FULL_EVENT / TEAM_CHALLENGE）规则尚未由项目负责人确认，暂不写入任何定义，避免造成已启用承诺。

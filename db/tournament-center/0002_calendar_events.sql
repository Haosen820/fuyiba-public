-- 0002：赛程日历表（中羽在线年度赛历抓取，公开只读）
-- 说明：与 tournaments（已接入签表的赛事）通过 (provider, provider_event_id) 关联；
--       同一 tid 可能对应多站/多阶段（如羽超联赛），因此主键包含开始日期与名称哈希。
CREATE TABLE IF NOT EXISTS calendar_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  name TEXT NOT NULL,
  level TEXT,
  category TEXT,
  prize TEXT,
  location TEXT,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  year INTEGER NOT NULL,
  provider_status TEXT,
  detail_url TEXT,
  source_updated_at TEXT NOT NULL,
  raw_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_calendar_events_dates ON calendar_events(start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_calendar_events_year ON calendar_events(year);
CREATE UNIQUE INDEX IF NOT EXISTS ux_calendar_events_provider_tid_start_name
  ON calendar_events(provider, provider_event_id, start_date, name);

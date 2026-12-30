-- 0003：羽坛预言 2027 赛季预热 · 预约提醒表
-- 只记录「谁预约了哪一站」，用于公开预约人数与站内提醒；不涉及奖励、不发币、不影响结算。
-- 幂等：可重复执行。
CREATE TABLE IF NOT EXISTS pickem_reminders (
  user_id INTEGER NOT NULL,
  edition_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, edition_id)
);

CREATE INDEX IF NOT EXISTS idx_pickem_reminders_edition ON pickem_reminders(edition_id);

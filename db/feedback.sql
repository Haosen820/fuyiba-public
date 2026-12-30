-- 羽一把 用户反馈 / 数据纠错建表（D1: fuyiba-users）
-- 用法：Cloudflare 控制台 → 存储和数据库 → D1 → fuyiba-users → Console
--       把下面这段全部复制粘贴 → Execute，出现 Success 即完成。

CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL DEFAULT 'other',      -- data 数据纠错 / bug 反馈 / idea 建议 / other 其他
  content TEXT NOT NULL,
  player TEXT,                             -- 数据纠错时填写的球员名
  contact TEXT,                            -- 联系方式（选填）
  page TEXT,                               -- 提交时所在页面
  user_id INTEGER,
  username TEXT,
  ua TEXT,
  ip TEXT,
  status TEXT NOT NULL DEFAULT 'open',     -- open / done
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_type ON feedback (type, status);

-- ========== 以下都不用执行，仅供参考 ==========

-- 建完自查（应返回 feedback / idx_feedback_created / idx_feedback_type）：
-- SELECT name FROM sqlite_master WHERE name LIKE '%feedback%' ORDER BY name;

-- 查看最新 50 条反馈：
-- SELECT id, created_at, type, player, content, contact, username FROM feedback ORDER BY id DESC LIMIT 50;

-- 只看「数据纠错」：
-- SELECT id, created_at, player, content, contact FROM feedback WHERE type = 'data' ORDER BY id DESC;

-- 标记已处理 / 删除垃圾反馈：
-- UPDATE feedback SET status = 'done' WHERE id = 1;
-- DELETE FROM feedback WHERE id = 1;

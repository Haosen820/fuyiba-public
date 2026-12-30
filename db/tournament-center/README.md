# 赛事中心 / PICK’EM 数据库迁移说明

> 对应设计：《赛事中心与 PICK’EM 自动化系统技术设计报告 V2.0》§5、§15
> 迁移文件：`0001_tournament_center.sql`、`0002_calendar_events.sql`、`0003_pickem_reminders.sql`（按文件名顺序执行）
> 目标库：Cloudflare D1 `fuyiba-users`（绑定名 `DB`，与主站共用，不复制账号体系）

## 1. 迁移内容

只新增赛事中心专属表，不改动主站既有表（`users` / `profiles` / `score_log` / `br_*` / `rt_*` 等）：

| 分组 | 表 |
|---|---|
| 权限 | `admin_users` |
| 实体映射 | `entities`、`players_external_ids` |
| 赛事与签表 | `tournaments`、`tournament_disciplines`、`draw_versions`、`matches`、`match_results` |
| PICK’EM | `pickem_events`、`pickem_stages`、`predictions`、`prediction_revisions`、`prediction_requests`、`prediction_scores` |
| 结算与纪念币 | `settlement_runs`、`settlement_items`、`coin_definitions`、`coin_awards` |
| 数据运维 | `sync_runs`、`source_snapshots`、`unresolved_entities`、`data_conflicts`、`admin_audit_logs` |
| 赛程日历（0002） | `calendar_events`（中羽在线年度赛历抓取，公开只读；按 `(provider, provider_event_id)` 关联已接入赛事） |
| 赛季预热（0003） | `pickem_reminders`（2027 赛季预热「提醒我」预约：user_id + edition_id 唯一，仅用于公开计数与站内提醒，不影响奖励/结算） |

关键约束：

- `tournaments UNIQUE(source_provider, source_event_id)`：同一来源赛事重复同步不重复建赛事。
- `draw_versions UNIQUE(discipline_id, version)` + `source_hash`：签表无变化不建新版本。
- `predictions UNIQUE(user_id, pickem_event_id, stage_id, match_id)`：每人每场唯一当前预测。
- `prediction_requests PRIMARY KEY(user_id, request_id)`：预测写入幂等。
- `coin_awards.award_key UNIQUE`：同一活动同一等级纪念币只发一次。
- `uq_settlement_completed`（部分唯一索引）：同一活动 + 同输入 hash + 同规则版本只允许一个 `COMPLETED` 结算 run。
- `matches UNIQUE(discipline_id, round, position)` 且 `match_results UNIQUE(match_id, version)`：比赛 ID 在项目内稳定，赛果按版本追加。

## 2. 执行前备份

本项目本机无 `CLOUDFLARE_API_TOKEN`，生产 SQL 一律由维护者在 Cloudflare 控制台手工执行。

1. Cloudflare Dashboard → 存储和数据库 → D1 → `fuyiba-users`。
2. 使用 **Export / Backups（Time Travel）** 先导出一份备份，记录当前时间点（Time Travel bookmark）。
3. 在 Console 先执行只读检查，确认已有表没有被重名占用：

```sql
SELECT name FROM sqlite_master
WHERE type='table'
  AND name IN (
    'admin_users','entities','players_external_ids','tournaments','tournament_disciplines',
    'draw_versions','matches','match_results','pickem_events','pickem_stages','predictions',
    'prediction_revisions','prediction_requests','prediction_scores','settlement_runs',
    'settlement_items','coin_definitions','coin_awards','sync_runs','source_snapshots',
    'unresolved_entities','data_conflicts','admin_audit_logs'
  )
ORDER BY name;
```

预期：0 行。若出现同名表，先停下来核对来源，不要直接执行迁移。

## 3. 执行

1. 把 `0001_tournament_center.sql` 全文粘贴进 D1 Console → Execute。
2. 再把 `0002_calendar_events.sql` 全文粘贴进 D1 Console → Execute（新增 `calendar_events` 表及索引，不影响既有表）。
3. 最后把 `0003_pickem_reminders.sql` 全文粘贴进 D1 Console → Execute（新增 `pickem_reminders` 表及索引；未执行时前端预约会降级保存在本机，不影响其他功能）。
4. 幂等：全部 `CREATE ... IF NOT EXISTS` / `INSERT OR IGNORE`，重复执行不会清空或覆盖已有数据。
5. 本迁移**不写入**任何演示账号、演示赛事、管理员授权或真实外部数据。

## 4. 执行后验证

```sql
-- 1) 25 张赛事中心表齐全（0001 23 张 + calendar_events + pickem_reminders）
SELECT COUNT(*) AS tc_tables
FROM sqlite_master
WHERE type='table'
  AND name IN (
    'admin_users','entities','players_external_ids','tournaments','tournament_disciplines',
    'draw_versions','matches','match_results','pickem_events','pickem_stages','predictions',
    'prediction_revisions','prediction_requests','prediction_scores','settlement_runs',
    'settlement_items','coin_definitions','coin_awards','sync_runs','source_snapshots',
    'unresolved_entities','data_conflicts','admin_audit_logs','calendar_events','pickem_reminders'
  );
-- 预期：25

-- 2) 幂等结算索引存在
SELECT name FROM sqlite_master WHERE type='index' AND name='uq_settlement_completed';
-- 预期：1 行

-- 3) 四级纪念币基础定义存在
SELECT id, tier, challenge_type, active FROM coin_definitions ORDER BY id;
-- 预期：single-bronze / single-diamond / single-gold / single-silver，均为 SINGLE_EVENT、active=1

-- 4) 主站既有表仍在（示例）
SELECT name FROM sqlite_master WHERE type='table' AND name IN ('users','profiles','score_log');
```

失败判据：任一预期数量不符、或主站既有表/索引发生变化 → 立即停止上线并按第 5 节回滚。

## 5. 回滚

新增表与主站无外键耦合。若迁移后需要回退：

```sql
DROP TABLE IF EXISTS admin_audit_logs;
DROP TABLE IF EXISTS data_conflicts;
DROP TABLE IF EXISTS unresolved_entities;
DROP TABLE IF EXISTS source_snapshots;
DROP TABLE IF EXISTS sync_runs;
DROP TABLE IF EXISTS coin_awards;
DROP TABLE IF EXISTS coin_definitions;
DROP TABLE IF EXISTS settlement_items;
DROP TABLE IF EXISTS settlement_runs;
DROP TABLE IF EXISTS prediction_scores;
DROP TABLE IF EXISTS prediction_requests;
DROP TABLE IF EXISTS prediction_revisions;
DROP TABLE IF EXISTS predictions;
DROP TABLE IF EXISTS pickem_stages;
DROP TABLE IF EXISTS pickem_events;
DROP TABLE IF EXISTS match_results;
DROP TABLE IF EXISTS matches;
DROP TABLE IF EXISTS draw_versions;
DROP TABLE IF EXISTS tournament_disciplines;
DROP TABLE IF EXISTS tournaments;
DROP TABLE IF EXISTS players_external_ids;
DROP TABLE IF EXISTS entities;
DROP TABLE IF EXISTS admin_users;
```

- 若本次迁移是在生产库首次上线且尚无真实用户数据：按上序 DROP 即可。
- 若已有真实预测/结算/发币数据：**不要 DROP**，优先用 Cloudflare D1 Time Travel 恢复到迁移前时间点，或保留表并仅回退应用代码（旧站不读取这些表，新增表不会影响主站运行）。
- 回滚后核对第 4 节第 4 条，确认主站表完好。

## 6. 管理员授权（不设注册入口）

`admin_users` 默认空表，空表时所有 `/api/admin/*` 返回 403。授权由维护者在 D1 Console 手工执行，例如：

```sql
-- 先查目标用户 id
SELECT id, username FROM users WHERE username = 'YOUR_USERNAME';
-- 授权（CHANGE_ME 为实际 user id）
INSERT OR REPLACE INTO admin_users (user_id, role, granted_by) VALUES (CHANGE_ME, 'ADMIN', 'manual');
-- 撤销
DELETE FROM admin_users WHERE user_id = CHANGE_ME;
```

所有管理端写操作都会写入 `admin_audit_logs`（操作人、动作、原因、变更前后值、时间）。

## 7. 隔离测试库验证

本地模拟 D1（node:sqlite）会在每次开发/测试启动时执行同一份迁移文件，并运行 `tests/tournament-center/` 下的幂等、锁定与结算测试。生产执行前请在隔离测试库用同样的验证 SQL 复核。

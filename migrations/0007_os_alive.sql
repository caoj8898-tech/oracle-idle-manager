-- 系统版本与存活天数（参照 vps-panel-cf，Alex 2026-12-21）。
-- 小管家同步时上报系统版本（/etc/os-release PRETTY_NAME）与内核版本，
-- 入库前清洗、显示时转义。存活天数按北京时间日历日累计、开通日算
-- 第 1 天；alive_base_date 是手动改天数反推的基准日（NULL=自动：
-- 首次同步时间，其次添加机器时间）。离线超过 48 小时没同步时
-- 天数冻结在上次同步那天。
ALTER TABLE machines ADD COLUMN os_pretty TEXT;       -- 如 Ubuntu 24.04.1 LTS
ALTER TABLE machines ADD COLUMN kernel TEXT;          -- 如 6.8.0-1013-oracle
ALTER TABLE machines ADD COLUMN first_seen_at TEXT;   -- 首次同步时刻（ISO）
ALTER TABLE machines ADD COLUMN alive_base_date TEXT; -- 手动存活基准日 YYYY-MM-DD

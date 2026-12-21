-- 区域分组 + 实例详情数据（Alex 2026-12-21 确认效果图）。
-- 首页按区域分组：区域标题前显示对应国家国旗；区域内顺序固定，
-- ARM 第一、后面 AMD 按添加先后（无 ARM 时 AMD 按添加先后），
-- 手动排序只调区域之间的顺序，区域顺序存 regions 表。
-- 机器没填区域时面板按识别/手动国家归到「未分区域」兜底组。
ALTER TABLE machines ADD COLUMN region_name TEXT;       -- 如 圣何塞
ALTER TABLE machines ADD COLUMN region_code TEXT;       -- 如 us-sanjose-1
ALTER TABLE machines ADD COLUMN region_country TEXT;    -- 区域对应国家 ISO 代码，如 US
CREATE TABLE IF NOT EXISTS regions (
  region_key TEXT PRIMARY KEY,                          -- region_code 或 region_name 或兜底键
  sort_order INTEGER NOT NULL DEFAULT 0
);
-- 实例详情页运行情况：小管家同步时上报，面板只显示上次同步快照，
-- 没上报过就显示待同步，不编造数字。
ALTER TABLE machines ADD COLUMN cpu_percent REAL;
ALTER TABLE machines ADD COLUMN mem_used_mb INTEGER;
ALTER TABLE machines ADD COLUMN disk_used_gb REAL;
ALTER TABLE machines ADD COLUMN disk_total_gb REAL;
ALTER TABLE machines ADD COLUMN load_avg REAL;
ALTER TABLE machines ADD COLUMN uptime_days REAL;
ALTER TABLE machines ADD COLUMN tasks_done_today INTEGER;
ALTER TABLE machines ADD COLUMN tasks_failed_today INTEGER;

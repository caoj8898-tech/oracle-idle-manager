-- 事件驱动同步（Alex 2026-12-21）：没有定时请求。
-- 小管家本地静默跑定时任务，只在安装时、任务结束/失败后、手动同步时
-- 联系面板；面板的配置修改先标待下发，下次同步时一起送达。
ALTER TABLE machines ADD COLUMN last_sync_at TEXT;        -- 北京时间显示
ALTER TABLE machines ADD COLUMN last_sync_event TEXT;     -- install / task_end / manual
ALTER TABLE machines ADD COLUMN syncs_today INTEGER NOT NULL DEFAULT 0;
ALTER TABLE machines ADD COLUMN syncs_day TEXT;           -- 北京时间日期
ALTER TABLE machines ADD COLUMN config_pending INTEGER NOT NULL DEFAULT 0;
ALTER TABLE machines ADD COLUMN pending_since TEXT;

-- 时间固定 UTC，不做时区分组/选择（Alex 2026-12-21）。
-- 甲骨文各区域官方计量统一按 UTC，任务节奏也固定 UTC 白天。
-- timezone 列保留无害，已存的任何旧值一次性全部归一化为 'UTC'；
-- 接口收到旧客户端传来的 timezone 也一律归一化为 UTC。
UPDATE machines SET timezone = 'UTC' WHERE timezone <> 'UTC';

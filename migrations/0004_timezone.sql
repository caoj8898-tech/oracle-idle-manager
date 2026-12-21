-- 每台机器的时区（Alex 2026-12-21）：任务按所选时区白天运行，默认 UTC。
-- 只允许白名单：UTC / Asia/Tokyo / Asia/Seoul / Asia/Singapore /
-- America/Los_Angeles（圣何塞）/ America/Phoenix（凤凰城）/
-- America/New_York（阿什本），接口层校验，非法值拒绝。
-- 流量月账期与此时区无关，恒按 Oracle UTC 自然月。
ALTER TABLE machines ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC';

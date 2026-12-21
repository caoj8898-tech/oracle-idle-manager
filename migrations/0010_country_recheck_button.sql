-- 换 IP 手动重查国家（Alex 2026-12-21）：不每次任务结束核对 IP，
-- 面板按钮「我换了IP，更新IP记录」排队，下次同步时回送标记，
-- 小管家查一次并补报结果后清除。查询失败保留排队再试一次，
-- 第二次仍失败就清除，避免无限循环（attempts 记录失败次数）。
ALTER TABLE machines ADD COLUMN country_recheck_pending INTEGER NOT NULL DEFAULT 0;
ALTER TABLE machines ADD COLUMN country_recheck_attempts INTEGER NOT NULL DEFAULT 0;

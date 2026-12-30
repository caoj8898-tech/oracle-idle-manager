-- 隧道自动清理默认放宽：7 天 -> 10 天。
-- 已有旧默认值 7 一并改成 10；用户改过的其它天数不动。
UPDATE settings SET value='10' WHERE key='tunnel_stale_days' AND value='7';
INSERT OR IGNORE INTO settings(key, value) VALUES ('tunnel_stale_days', '10');

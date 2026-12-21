-- 额度保护（照 vps-panel-cf 后期设计）：自计量读/写 + 额度与数据密度设置。
-- quota_counter 一行同时记请求/读/写，计数与自计量合并一次写。
ALTER TABLE quota_counter ADD COLUMN reads REAL NOT NULL DEFAULT 0;
ALTER TABLE quota_counter ADD COLUMN writes REAL NOT NULL DEFAULT 0;

-- 额度与数据密度默认：自动台数、均衡密度、监控总开关开。
INSERT OR IGNORE INTO settings(key, value) VALUES ('quota_count_mode', 'auto');
INSERT OR IGNORE INTO settings(key, value) VALUES ('quota_manual_count', '3');
INSERT OR IGNORE INTO settings(key, value) VALUES ('quota_density', 'balanced');
INSERT OR IGNORE INTO settings(key, value) VALUES ('monitor_master', '1');
-- 实时用量节奏档位（0~3）与所属北京日期；跨天自动恢复 0 档。
INSERT OR IGNORE INTO settings(key, value) VALUES ('pace_tier', '0');
INSERT OR IGNORE INTO settings(key, value) VALUES ('pace_day', '');
-- 全账号用量校准记录（只读令牌在 Worker 密钥 CF_ANALYTICS_TOKEN，不入库）。
INSERT OR IGNORE INTO settings(key, value) VALUES ('calibration_last_check', '');
INSERT OR IGNORE INTO settings(key, value) VALUES ('calibration_account_usage', '');
INSERT OR IGNORE INTO settings(key, value) VALUES ('calibration_error', '');

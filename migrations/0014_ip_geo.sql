-- 服务商 + 地区自动识别（方案 B，Alex 2026-12-21 确认）。
-- 小管家安装注册 / 点「我换了IP」重查时，面板按公网 IP 自动查询
-- 服务商名称和地区（中英双显），存 *_auto 列，默认优先显示；
-- *_manual 是手动备用值，仅在自动查询失败/为空时才显示。
-- 服务商显示在区域标题行（如 Oracle · 圣何塞），实例行不重复。
-- 不存明文 IP（仍只存哈希）。
ALTER TABLE machines ADD COLUMN provider_auto TEXT;      -- 如 Oracle
ALTER TABLE machines ADD COLUMN region_zh_auto TEXT;     -- 如 圣何塞
ALTER TABLE machines ADD COLUMN region_en_auto TEXT;     -- 如 San Jose
ALTER TABLE machines ADD COLUMN geo_country TEXT;        -- 自动识别国家 ISO 代码
ALTER TABLE machines ADD COLUMN geo_checked_at TEXT;     -- 自动识别时间（北京时间）
ALTER TABLE machines ADD COLUMN provider_manual TEXT;    -- 手动备用服务商
ALTER TABLE machines ADD COLUMN region_zh_manual TEXT;   -- 手动备用地区中文
ALTER TABLE machines ADD COLUMN region_en_manual TEXT;   -- 手动备用地区英文

-- 注册国家匹配（可选，Alex 2026-12-21）：注册国家/IP 不确定，
-- 做成每台机器的可选项。country_mode: auto 自动识别 / manual
-- 手动输入 / off 不指定；country_code 是手动填的 ISO 两字母代码
-- （可空）；detected_country 是小管家安装/首次同步时按公网 IP
-- 识别到的国家（可空，识别不到就一直空，不定期查）；auto_match
-- 是「国家匹配」总开关，关了就用通用英文。项目池加语言/区域标签，
-- 推荐时按匹配标签筛选。
ALTER TABLE machines ADD COLUMN country_mode TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE machines ADD COLUMN country_code TEXT;
ALTER TABLE machines ADD COLUMN detected_country TEXT;
ALTER TABLE machines ADD COLUMN auto_match INTEGER NOT NULL DEFAULT 1;
ALTER TABLE projects ADD COLUMN tags TEXT;

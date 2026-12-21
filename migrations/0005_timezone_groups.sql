-- 时区简化为 4 个分组（Alex 2026-12-21）：UTC（默认）/
-- 亚太 Asia/Tokyo（东京/首尔/新加坡）/
-- 美国西部 America/Los_Angeles（圣何塞/凤凰城）/
-- 美国东部 America/New_York（阿什本）。
-- 旧版按城市存的值一次性归一化到所属分组；接口层收到旧值也归一化，
-- 双保险。流量月账期与此时区无关，恒按 Oracle UTC 自然月。
UPDATE machines SET timezone = 'Asia/Tokyo'
  WHERE timezone IN ('Asia/Seoul', 'Asia/Singapore');
UPDATE machines SET timezone = 'America/Los_Angeles'
  WHERE timezone = 'America/Phoenix';

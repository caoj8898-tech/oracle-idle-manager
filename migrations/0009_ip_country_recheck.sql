-- 公网 IP 变化自动重查国家（Alex 2026-12-21）：小管家安装时识别
-- 一次公网 IP 所在国家；之后不新增定时请求，只在既有同步事件
-- （安装/任务结束/手动）顺带核对当前公网 IP，IP 变了就用同一次
-- Cloudflare trace 返回的 loc 更新识别国家，IP 没变沿用缓存，
-- 查询失败保留旧值、下次同步再试。面板只存 IP 的 SHA256 哈希
-- （不存明文 IP），country_checked_at 是上次成功检查时间
-- （北京时间字符串），last_ip_changed_at 是上次发现 IP 变化时间。
ALTER TABLE machines ADD COLUMN last_public_ip_hash TEXT;
ALTER TABLE machines ADD COLUMN country_checked_at TEXT;
ALTER TABLE machines ADD COLUMN last_ip_changed_at TEXT;

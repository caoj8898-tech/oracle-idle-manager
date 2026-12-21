-- 项目池全自动 + 语言可选（Alex 2026-12-21）：
-- 不用手动输入仓库地址/项目名，内置精选池逐台自动分配；
-- 语言每台可选，手动优先于国家建议，未选默认美式英文 en-US。
ALTER TABLE machines ADD COLUMN language_code TEXT;
ALTER TABLE machine_projects ADD COLUMN status TEXT NOT NULL DEFAULT '已自动分配';
ALTER TABLE machine_projects ADD COLUMN last_result TEXT;
ALTER TABLE machine_projects ADD COLUMN last_run_at TEXT;
ALTER TABLE machine_projects ADD COLUMN assigned_at TEXT;

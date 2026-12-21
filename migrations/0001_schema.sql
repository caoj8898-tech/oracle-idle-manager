-- Oracle实例闲置管家 D1 骨架 schema
-- 部署时由 Alex 自己执行迁移；仓库里不放真实 database_id 和任何密钥。

CREATE TABLE IF NOT EXISTS machines (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL DEFAULT 'free',        -- free / upgraded，添加时先选
  arch TEXT,                                        -- ARM / AMD，小管家上报自动识别
  cpu_cores INTEGER,
  ram_mb INTEGER,
  speed_cap_mbps REAL,                              -- 手动改的速度上限，NULL=按档案
  agent_token_hash TEXT NOT NULL,                   -- 只存哈希，明文令牌只显示一次
  site_enabled INTEGER NOT NULL DEFAULT 1,
  dev_enabled INTEGER NOT NULL DEFAULT 1,
  traffic_enabled INTEGER NOT NULL DEFAULT 0,       -- 先网站后流量，默认关
  monitor_enabled INTEGER NOT NULL DEFAULT 1,
  site_template TEXT,
  site_title TEXT,
  site_domain TEXT,
  site_status TEXT NOT NULL DEFAULT '未布置',
  dev_status TEXT NOT NULL DEFAULT '未布置',
  current_task TEXT,
  today_up_gb REAL NOT NULL DEFAULT 0,
  today_down_gb REAL NOT NULL DEFAULT 0,
  month_out_gb REAL NOT NULL DEFAULT 0,
  last_report_at TEXT,
  reports_today INTEGER NOT NULL DEFAULT 0,
  reports_day TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL REFERENCES machines(id),
  type TEXT NOT NULL,                               -- site_deploy / dev_assign / traffic_job
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',           -- pending / dispatched / done / failed
  result TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_machine_status ON tasks(machine_id, status);

-- 项目池：只放 Alex 真感兴趣、真会用的开源项目，逐台分配不同项目。
-- 没有随机拉高星仓库的功能。
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  repo_url TEXT NOT NULL,
  stack TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS machine_projects (
  machine_id TEXT NOT NULL REFERENCES machines(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  PRIMARY KEY (machine_id, project_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- 本项目每日请求计数，配合后端硬上限保护全账号共享免费额度。
CREATE TABLE IF NOT EXISTS quota_counter (
  day TEXT PRIMARY KEY,
  requests INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
-- 网站语言/内容风格：待 Alex 说明注册环境后再定，先留空。
INSERT OR IGNORE INTO settings(key, value) VALUES ('site_language_style', 'pending');
-- 软件名称：默认 Oracle实例闲置管家，面板设置里可改。
INSERT OR IGNORE INTO settings(key, value) VALUES ('app_name', 'Oracle实例闲置管家');

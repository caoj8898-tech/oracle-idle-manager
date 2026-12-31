-- v1.0.31: running metrics samples for 1h rolling averages + net speed.
ALTER TABLE machines ADD COLUMN net_up_mbps REAL;
ALTER TABLE machines ADD COLUMN net_down_mbps REAL;
CREATE TABLE IF NOT EXISTS metric_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  machine_id TEXT NOT NULL,
  sampled_at INTEGER NOT NULL,
  cpu_percent REAL, mem_used_mb REAL, disk_used_gb REAL, load_avg REAL,
  net_up_mbps REAL, net_down_mbps REAL
);
CREATE INDEX IF NOT EXISTS idx_metric_samples_machine_time ON metric_samples(machine_id, sampled_at);

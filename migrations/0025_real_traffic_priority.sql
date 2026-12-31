-- v1.0.30: real-traffic priority state reported by agent.
ALTER TABLE machines ADD COLUMN real_traffic_paused INTEGER;
ALTER TABLE machines ADD COLUMN real_traffic_mbps REAL;
ALTER TABLE machines ADD COLUMN real_traffic_resume_at TEXT;
ALTER TABLE machines ADD COLUMN last_real_traffic_at TEXT;
-- v1.0.30: per-machine manual monthly traffic target (NULL = system random 500-1000GB).
ALTER TABLE machines ADD COLUMN traffic_target_gb INTEGER;

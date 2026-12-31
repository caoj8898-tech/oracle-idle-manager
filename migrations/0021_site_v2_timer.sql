-- v1.0.21: site template v2 auto-redeploy + timer/task reporting.
ALTER TABLE machines ADD COLUMN site_version INTEGER DEFAULT 0;
ALTER TABLE machines ADD COLUMN timer_enabled INTEGER;
ALTER TABLE machines ADD COLUMN timer_next_run TEXT;
ALTER TABLE machines ADD COLUMN timer_last_run TEXT;
ALTER TABLE machines ADD COLUMN last_task_result TEXT;

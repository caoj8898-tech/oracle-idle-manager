-- v1.0.24: lightweight agent check-in (auto fetch queued commands/config).
ALTER TABLE machines ADD COLUMN last_checkin_at TEXT;
ALTER TABLE machines ADD COLUMN checkin_interval_minutes INTEGER;

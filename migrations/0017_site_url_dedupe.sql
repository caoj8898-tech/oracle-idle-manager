-- v1.0.14: site entry URL/port + clean duplicate pending site_deploy (keep latest per machine)
ALTER TABLE machines ADD COLUMN site_url TEXT;
ALTER TABLE machines ADD COLUMN site_port INTEGER;
DELETE FROM tasks WHERE type='site_deploy' AND status IN ('pending','dispatched')
 AND EXISTS (SELECT 1 FROM tasks t2 WHERE t2.machine_id=tasks.machine_id AND t2.type='site_deploy'
   AND t2.status IN ('pending','dispatched')
   AND (t2.created_at>tasks.created_at OR (t2.created_at=tasks.created_at AND t2.rowid>tasks.rowid)));

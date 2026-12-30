-- v1.0.11: old agent only recorded site_deploy commands, tasks stuck dispatched.
UPDATE tasks SET status='pending' WHERE type='site_deploy' AND status='dispatched';
UPDATE machines SET site_status='布置排队中（等待小管家同步）' WHERE site_status='布置排队中';

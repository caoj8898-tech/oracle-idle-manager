-- v1.0.26: store known public IP for port fallback link; clean garbled status prefix.
ALTER TABLE machines ADD COLUMN public_ip TEXT;
UPDATE machines SET site_status=substr(site_status, instr(site_status,'已布置'))
 WHERE instr(site_status,'已布置')>1;

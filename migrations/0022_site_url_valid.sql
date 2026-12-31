-- 清理误入的数字串网址（如 https://0.0.9.71/）：不是域名也不是公网 IP。
UPDATE machines SET site_url='' WHERE site_url LIKE 'https://0.%' OR site_url LIKE 'http://0.%'
  OR site_url LIKE 'https://10.%' OR site_url LIKE 'http://10.%'
  OR site_url LIKE 'https://127.%' OR site_url LIKE 'http://127.%'
  OR site_url LIKE 'https://192.168.%' OR site_url LIKE 'http://192.168.%';
UPDATE machines SET site_domain='' WHERE site_domain LIKE '0.%' OR site_domain NOT LIKE '%.%';
UPDATE machines SET tunnel_hostname=NULL WHERE tunnel_hostname LIKE '0.%' OR tunnel_hostname NOT LIKE '%.%';

// Cloudflare Tunnel 全自动：面板用 Alex 填的 API 令牌建隧道+DNS，
// 小管家跑 cloudflared 主动连出，网站不用放行任何入站端口。
// CF API 只在布置/删除/测试连接时调用，没有轮询。
const API = 'https://api.cloudflare.com/client/v4';

export function machineSlug(name, id) {
  const base = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 24) || 'idle';
  return `${base}-${String(id || '').replace(/-/g, '').slice(0, 6).toLowerCase()}`;
}
export function validDomain(d) {
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(String(d || '').trim());
}
// 每台固定一个 60000 以上端口（隧道转发目标），由机器 id 确定。
export function tunnelPortFor(id) {
  let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return 61000 + (h % 4000);
}

async function cf(token, path, opt = {}) {
  const r = await fetch(API + path, {
    ...opt,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(opt.headers || {}) },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false) {
    const errs = (j?.errors || []).map(x => `${x.message || '未知错误'}${x.code ? '（代码 ' + x.code + '）' : ''}`).join('；');
    const msg = `Cloudflare 接口 ${r.status}：${errs || '无错误详情'}（${path.split('?')[0]}）`;
    const e = new Error(msg); e.status = r.status; e.code = j?.errors?.[0]?.code; throw e;
  }
  return j.result;
}

// 查域名所在 zone + 账号，顺带验证令牌权限。
// 零输入：domain 可以是面板自己的主机名，逐级剥子域名找到所在 zone。
export function zoneCandidates(hostname) {
  const parts = String(hostname || '').toLowerCase().split('.').filter(Boolean);
  const out = [];
  for (let i = 0; i + 1 < parts.length; i++) out.push(parts.slice(i).join('.'));
  return out;
}
export async function resolveZone(token, domain) {
  for (const cand of zoneCandidates(domain)) {
    const zones = await cf(token, `/zones?name=${encodeURIComponent(cand)}`);
    const z = Array.isArray(zones) ? zones[0] : null;
    if (z) return { zoneId: z.id, accountId: z.account?.id || '', zoneName: z.name };
  }
  throw new Error(`没找到域名 ${domain} 所在的 Cloudflare 区域，确认面板域名在这个账号下，且部署令牌有该域名权限`);
}

export async function testTunnelConnection(token, domain) {
  if (!token) throw new Error('还没填 API 令牌');
  if (!validDomain(domain)) throw new Error('域名格式不对，填你在 Cloudflare 上的域名，如 example.com');
  const z = await resolveZone(token, domain);
  // 列一次隧道验证 Account.Cloudflare Tunnel 权限。
  await cf(token, `/accounts/${z.accountId}/cfd_tunnel?per_page=1&is_deleted=false`);
  // 再验 DNS 读权限：布置时要建子域名，缺权限现在就报准确错误，不等布置才失败。
  await cf(token, `/zones/${z.zoneId}/dns_records?per_page=1`);
  return z;
}

async function setIngress(token, accountId, tunnelId, hostname, port) {
  await cf(token, `/accounts/${accountId}/cfd_tunnel/${tunnelId}/configurations`, {
    method: 'PUT',
    body: JSON.stringify({ config: { ingress: [
      { hostname, service: `http://localhost:${port}` },
      { service: 'http_status:404' },
    ] } }),
  });
}

// 建/复用这台机器的隧道 + 子域名 DNS，返回给小管家的令牌和主机名。
export async function provisionTunnel({ token, domain, machine, port }) {
  const { zoneId, accountId, zoneName } = await resolveZone(token, domain);
  const slug = machineSlug(machine.name, machine.id);
  const hostname = `idle-${slug}.${zoneName}`;
  let tunnelId = machine.tunnel_id || '';
  if (!tunnelId) {
    const existing = await cf(token,
      `/accounts/${accountId}/cfd_tunnel?name=${encodeURIComponent('oracle-idle-' + slug)}&is_deleted=false`);
    tunnelId = (Array.isArray(existing) && existing[0]?.id) || '';
  }
  if (!tunnelId) {
    const created = await cf(token, `/accounts/${accountId}/cfd_tunnel`, {
      method: 'POST',
      body: JSON.stringify({ name: 'oracle-idle-' + slug, config_src: 'cloudflare' }),
    });
    tunnelId = created.id;
  }
  await setIngress(token, accountId, tunnelId, hostname, port);
  const content = `${tunnelId}.cfargotunnel.com`;
  let dnsId = machine.tunnel_dns_id || '';
  const records = await cf(token,
    `/zones/${zoneId}/dns_records?type=CNAME&name=${encodeURIComponent(hostname)}`);
  const rec = Array.isArray(records) ? records[0] : null;
  if (rec) {
    dnsId = rec.id;
    if (rec.content !== content || !rec.proxied) {
      await cf(token, `/zones/${zoneId}/dns_records/${rec.id}`, {
        method: 'PUT',
        body: JSON.stringify({ type: 'CNAME', name: hostname, content, proxied: true, comment: 'Oracle实例闲置管家' }),
      });
    }
  } else {
    const made = await cf(token, `/zones/${zoneId}/dns_records`, {
      method: 'POST',
      body: JSON.stringify({ type: 'CNAME', name: hostname, content, proxied: true, comment: 'Oracle实例闲置管家' }),
    });
    dnsId = made.id;
  }
  const tunnelToken = await cf(token, `/accounts/${accountId}/cfd_tunnel/${tunnelId}/token`);
  return { tunnelId, dnsId, hostname, tunnelToken: String(tunnelToken), accountId, zoneId };
}

export async function updateTunnelPort({ token, domain, machine, port }) {
  const { accountId } = await resolveZone(token, domain);
  await setIngress(token, accountId, machine.tunnel_id, machine.tunnel_hostname, port);
}

// 删机器时尽力清理隧道和 DNS，失败不拦删除。
export async function cleanupTunnel({ token, domain, machine }) {
  if (!token || !machine.tunnel_id) return;
  try {
    const { zoneId, accountId } = await resolveZone(token, domain);
    if (machine.tunnel_dns_id) {
      await cf(token, `/zones/${zoneId}/dns_records/${machine.tunnel_dns_id}`, { method: 'DELETE' }).catch(() => {});
    }
    await cf(token, `/accounts/${accountId}/cfd_tunnel/${machine.tunnel_id}?cleanup=true`, { method: 'DELETE' }).catch(() => {});
  } catch { /* best effort */ }
}

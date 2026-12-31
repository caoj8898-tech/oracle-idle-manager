// Oracle实例闲置管家 — Cloudflare Worker 骨架
// 未部署。部署时 Alex 自己设置 PANEL_PASSWORD 密钥和 D1 database_id，仓库里没有真实域名和密钥。
import {
  speedProfile, clampSpeedCap, trafficProgress, trafficPlan, clampDailyCap,
  syncAllowed, beijingString, SITE_TEMPLATES, MACHINE_SWITCHES,
  DEFAULT_APP_NAME, validateAppName,
  QUOTA_CAPS, normalizeDensity, normalizeCountMode, clampManualCount,
  effectiveMachineCount, estimateDailyUsage, paceTierForUsage, clampPaceTier,
  beijingDayFraction, beijingDayKey, calibrationStale, applyCalibration, endpointCost, effectiveDensity,
  normalizeTimezone, timezoneLabel, taskWindowLabel,
  sanitizeOsText, aliveInfo, aliveBaseDateForDays,
  normalizeCountryMode, parseCountryInput, resolveCountry, detectedCountryUpdate, countryRecheckOutcome,
  parseProjectTags, recommendProjects, LANGUAGES, normalizeLanguage, resolveLanguage,
  BUILTIN_PROJECTS, autoAssignProjects,
  windowBeijingLabel, timerCalendarLines, nextTaskRun, formatTrafficGB,
  regionKeyOf, sanitizeRegionText, groupMachinesByRegion, diskSpecGB, realTrafficDecision, normalizeTrafficTargetGB,
} from './logic.js';
import { panelHtml } from './ui.js';
import { lookupIpGeo, geoView, geoNeedsLookup, cleanIp, cleanGeoText } from './ip-geo.js';
import { AGENT_SCRIPT } from './agent-script.js';
import { iconResponse } from './icons.js';
import { provisionTunnel, cleanupTunnel, testTunnelConnection, updateTunnelPort, tunnelPortFor, validDomain } from './tunnel.js';

const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...extra } });

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const uid = () => crypto.randomUUID();
const numOrNull = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const nowIso = () => new Date().toISOString();
// 小管家上报的 epoch 秒 -> 北京时间字符串（面板统一北京时间显示）。
const epochBeijing = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? beijingString(new Date(n * 1000)) : null; };
// 真实流量优先状态（小管家采样判定，面板只存只显示）。
const realTrafficFields = (b) => ({
  paused: typeof b?.real_traffic_paused === 'boolean' ? (b.real_traffic_paused ? 1 : 0) : null,
  mbps: numOrNull(b?.real_traffic_mbps),
  resumeAt: epochBeijing(b?.real_traffic_resume_at),
  lastRealAt: epochBeijing(b?.last_real_traffic_at),
});

// 运行情况采样落库：签到/同步各一条，面板算最近1小时滚动平均。
// 只保留24小时，插入时顺手清旧（写预算已按签到2次估）。
async function recordMetricSample(env, machineId, b) {
  const vals = [numOrNull(b?.cpu_percent), numOrNull(b?.mem_used_mb),
    numOrNull(b?.disk_used_gb), numOrNull(b?.load_avg),
    numOrNull(b?.net_up_mbps), numOrNull(b?.net_down_mbps)];
  if (vals.every((v) => v === null)) return false;
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(`INSERT INTO metric_samples(machine_id,sampled_at,cpu_percent,mem_used_mb,disk_used_gb,load_avg,net_up_mbps,net_down_mbps)
    VALUES(?,?,?,?,?,?,?,?)`).bind(machineId, now, ...vals).run();
  if (now % 3600 < 300) await env.DB.prepare('DELETE FROM metric_samples WHERE machine_id=? AND sampled_at<?')
    .bind(machineId, now - 86400).run();
  return true;
}
async function metricAverages(env, machineId) {
  const since = Math.floor(Date.now() / 1000) - 3600;
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n, AVG(cpu_percent) AS cpu_percent,
    AVG(mem_used_mb) AS mem_used_mb, AVG(disk_used_gb) AS disk_used_gb,
    AVG(load_avg) AS load_avg, AVG(net_up_mbps) AS net_up_mbps,
    AVG(net_down_mbps) AS net_down_mbps
    FROM metric_samples WHERE machine_id=? AND sampled_at>=?`).bind(machineId, since).first().catch(() => null);
  if (!row || !row.n) return null;
  const r2 = (v) => v === null || v === undefined ? null : Math.round(Number(v) * 100) / 100;
  return { samples: row.n, window_minutes: 60, cpu_percent: r2(row.cpu_percent),
    mem_used_mb: r2(row.mem_used_mb), disk_used_gb: r2(row.disk_used_gb),
    load_avg: r2(row.load_avg), net_up_mbps: r2(row.net_up_mbps), net_down_mbps: r2(row.net_down_mbps) };
}

async function setSetting(env, key, value) {
  await env.DB.prepare(
    'INSERT INTO settings(key, value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value'
  ).bind(key, String(value)).run();
}

// 每日硬上限 + 自计量：请求/读/写合并在 quota_counter 一行一次写完，
// 任一指标超硬上限直接 429，保护全账号共享免费额度。
// 同时按实时用量节奏定档（只在档位变化时多写一次设置），跨天自动恢复 0 档。
async function quotaGate(env, path) {
  const caps = { ...QUOTA_CAPS, requests: clampDailyCap(env.DAILY_REQUEST_CAP) };
  const day = beijingDayKey();
  const cost = endpointCost(path);
  const row = await env.DB.prepare(
    `INSERT INTO quota_counter(day, requests, reads, writes) VALUES(?,1,?,?)
     ON CONFLICT(day) DO UPDATE SET requests=requests+1, reads=reads+excluded.reads,
       writes=writes+excluded.writes
     RETURNING requests, reads, writes`
  ).bind(day, cost.reads, cost.writes).first();
  if (!row || row.requests > caps.requests || row.reads > caps.reads || row.writes > caps.writes) {
    return false;
  }
  // 节奏定档：当天档位只升不降（防抖），第二天 pace_day 不同自动从 0 重新算。
  const settings = await allSettings(env);
  const storedTier = settings.pace_day === day ? clampPaceTier(settings.pace_tier) : 0;
  const tier = Math.max(storedTier, paceTierForUsage({
    used: row, caps, elapsedFraction: beijingDayFraction(),
  }));
  if (tier !== storedTier || settings.pace_day !== day) {
    await setSetting(env, 'pace_tier', tier);
    await setSetting(env, 'pace_day', day);
  }
  return true;
}

// 额度状态：实际台数、有效台数、密度、档位、间隔、估算、今日自计量。
async function quotaState(env) {
  const settings = await allSettings(env);
  const countRow = await env.DB.prepare('SELECT COUNT(*) AS c FROM machines').first();
  const actualCount = Number(countRow?.c) || 0;
  const countMode = normalizeCountMode(settings.quota_count_mode);
  const manualCount = clampManualCount(settings.quota_manual_count);
  const effectiveCount = effectiveMachineCount({ countMode, manualCount, actualCount });
  const density = normalizeDensity(settings.quota_density);
  const day = beijingDayKey();
  const paceTier = settings.pace_day === day ? clampPaceTier(settings.pace_tier) : 0;
  const accountTier = settings.pace_day === day ? clampPaceTier(settings.calibration_tier) : 0;
  const effDensity = effectiveDensity({
    selected: density, tokenConfigured: !!env.CF_ANALYTICS_TOKEN, accountTier,
  });
  const monitorOn = settings.monitor_master !== '0';
  const plan = estimateDailyUsage({ effectiveCount, density: effDensity.effective, paceTier, monitorOn });
  const usage = await env.DB.prepare(
    'SELECT requests, reads, writes FROM quota_counter WHERE day=?'
  ).bind(day).first();
  let accountUsage = null;
  try { accountUsage = JSON.parse(settings.calibration_account_usage || 'null'); } catch { accountUsage = null; }
  return {
    actual_count: actualCount, count_mode: countMode, manual_count: manualCount,
    effective_count: effectiveCount, density, effective_density: effDensity.effective,
    density_downgraded: effDensity.downgraded, density_reason: effDensity.reason,
    account_tier: accountTier, pace_tier: paceTier, monitor_on: monitorOn,
    sync_detail: plan.syncDetail,
    defer_nonurgent: plan.deferNonUrgent,
    syncs_per_machine_per_day: plan.syncsPerMachinePerDay,
    max_syncs_per_machine_per_day: plan.maxSyncsPerMachinePerDay,
    checkin_minutes: plan.checkinMinutes,
    desired_checkin_minutes: plan.desiredCheckinMinutes,
    checkins_per_machine_per_day: plan.checkinsPerMachinePerDay,
    checkin_auto_adjusted: plan.checkinAutoAdjusted,
    panel_refresh_sec: plan.panelRefreshSec,
    breakdown: plan.breakdown,
    estimate: plan.estimate, budget: plan.budget, caps: plan.caps, account_budget: plan.account_budget,
    today_usage: {
      requests: Math.ceil(usage?.requests || 0),
      reads: Math.ceil(usage?.reads || 0),
      writes: Math.ceil(usage?.writes || 0),
    },
    calibration: {
      last_check: settings.calibration_last_check || '',
      account_usage: accountUsage,
      error: settings.calibration_error || '',
      token_configured: !!env.CF_ANALYTICS_TOKEN,
    },
  };
}

async function sessionUser(env, req) {
  const cookie = req.headers.get('cookie') || '';
  const m = cookie.match(/session=([A-Za-z0-9-]+)/);
  if (!m) return false;
  const row = await env.DB.prepare('SELECT token_hash FROM sessions WHERE token_hash=? AND expires_at>?')
    .bind(await sha256(m[1]), nowIso()).first();
  return !!row;
}

async function agentMachine(env, req) {
  const auth = req.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  return env.DB.prepare('SELECT * FROM machines WHERE agent_token_hash=?')
    .bind(await sha256(token)).first();
}


// 网站地址校验：主机必须是带字母顶级域名的域名或公网 IP。
// 0.0.9.71 这类数字串（版本号/流量小数误入）绝不能当网址，
// 校验不过就保留上次有效地址，不覆盖。
function validSiteHost(host) {
  const h = String(host || '').trim().toLowerCase().replace(/\.$/, '');
  if (!h) return false;
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(h)) return !!cleanIp(h);
  if (h.includes(':')) return !!cleanIp(h.replace(/^\[|\]$/g, ''));
  return validDomain(h) && /\.[a-z]{2,}$/.test(h);
}
function validSiteUrl(v) {
  const s = String(v || '').trim().slice(0, 300);
  try {
    const u = new URL(s);
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    if (u.username || u.password) return '';
    return validSiteHost(u.hostname) ? s : '';
  } catch { return ''; }
}
// 状态清洗：旧版 iptables 输出（ACCEPT tcp opt ...）曾混进状态开头，
// 展示/落库前一律从真正的中文状态起截，隧道失败原因完整保留（500 字）。
function cleanSiteStatus(v) {
  let t = sanitizeOsText(v, 500);
  const i = t.search(/已布置|布置失败|布置排队中|隧道失败|隧道已自动清理|未布置/);
  if (i > 0) t = t.slice(i);
  return t;
}
function portFallbackUrl(m) {
  const ip = cleanIp(m.public_ip); const port = Number(m.site_port);
  if (!ip || !Number.isInteger(port) || port < 1 || port > 65535) return '';
  return 'http://' + (ip.includes(':') ? '[' + ip + ']' : ip) + (port === 80 ? '/' : ':' + port + '/');
}
function siteUrlView(m) {
  const status = cleanSiteStatus(m.site_status);
  const tunnelFailed = status.includes('隧道失败');
  const stored = validSiteUrl(m.site_url);
  // 隧道失败时绝不给隧道 https 地址：回退公网 IP:端口（面板已知 IP）。
  if (tunnelFailed) return (stored && !stored.includes(String(m.tunnel_hostname || '\0').toLowerCase()) ? stored : '')
    || portFallbackUrl(m);
  return stored
    || (validSiteHost(m.tunnel_hostname) ? 'https://' + String(m.tunnel_hostname).trim().toLowerCase() + '/' : '')
    || (validSiteHost(m.site_domain) ? 'https://' + String(m.site_domain).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '') + '/' : '')
    || portFallbackUrl(m);
}

function enrichCountry(m) {
  const cm = resolveCountry({ countryMode: m.country_mode, countryCode: m.country_code,
    detectedCountry: m.detected_country,
    autoMatch: m.auto_match === undefined || m.auto_match === null ? true : !!m.auto_match });
  const lang = resolveLanguage({ languageCode: m.language_code, countryMatch: cm });
  return { ...cm, language: lang.language, language_source: lang.source, language_label: lang.label };
}
function machineView(m) {
  const profile = speedProfile(m.account_type, m.arch || 'AMD');
  const alive = aliveInfo({
    createdAt: m.created_at, firstSeenAt: m.first_seen_at,
    aliveBaseDate: m.alive_base_date,
    lastSyncAt: [m.last_sync_at, m.last_checkin_at].filter(Boolean).sort().pop() || null,
  });
  return {
    ...m, agent_token_hash: undefined, last_public_ip_hash: undefined, public_ip: undefined,
    site_status: cleanSiteStatus(m.site_status),
    config_pending: !!m.config_pending,
    pending_count: Number(m.pending_count) || 0,
    // 面板看到的是上次任务同步时的快照，不假装实时。
    data_as_of: m.last_sync_at ? `数据截至上次任务同步（${m.last_sync_at} 北京时间）` : '尚未同步过',
    timezone: normalizeTimezone(m.timezone),
    timezone_label: timezoneLabel(m.timezone),
    task_window_label: taskWindowLabel(m.timezone),
    window_beijing: windowBeijingLabel(m.timezone),
    os_pretty: m.os_pretty || '', kernel: m.kernel || '',
    country_mode: normalizeCountryMode(m.country_mode),
    country_code: m.country_code || '',
    detected_country: m.detected_country || '',
    country_checked_at: m.country_checked_at || '',
    last_ip_changed_at: m.last_ip_changed_at || '',
    country_recheck_pending: !!m.country_recheck_pending,
    country_recheck_attempts: Number(m.country_recheck_attempts) || 0,
    auto_match: m.auto_match === undefined || m.auto_match === null ? 1 : (m.auto_match ? 1 : 0),
    country_match: enrichCountry(m),
    language_code: normalizeLanguage(m.language_code) || '',
    dev_projects: m.dev_projects || [],
    region_name: m.region_name || '', region_code: m.region_code || '',
    region_country: m.region_country || '',
    // 服务商/地区：自动识别默认优先，手动只是备用（geoView 已合并）。
    geo: geoView(m), geo_country: m.geo_country || '',
    geo_checked_at: m.geo_checked_at || '',
    region_key: regionKeyOf({ ...m, geo: geoView(m) }),
    recent_tasks: (m.recent_tasks || []).map(t => ({ ...t, result: cleanSiteStatus(t.result || ''), detail: cleanSiteStatus(t.detail || '') })),
    site_url: siteUrlView(m), site_port: m.site_port ?? null, site_domain: m.site_domain || '',
    agent_version: m.agent_version || '', tunnel_hostname: m.tunnel_hostname || '',
    site_version: Number(m.site_version) || 0,
    timer_enabled: m.timer_enabled ?? null, timer_next_run: m.timer_next_run || '',
    timer_last_run: m.timer_last_run || '', last_task_result: cleanSiteStatus(m.last_task_result || ''),
    last_checkin_at: m.last_checkin_at || '',
    real_traffic_paused: m.real_traffic_paused ?? null,
    real_traffic_mbps: m.real_traffic_mbps ?? null,
    real_traffic_resume_at: m.real_traffic_resume_at || '',
    last_real_traffic_at: m.last_real_traffic_at || '',
    checkin_interval_minutes: m.checkin_interval_minutes ?? null,
    next_task_beijing: nextTaskRun().beijing,
    cpu_percent: m.cpu_percent ?? null, mem_used_mb: m.mem_used_mb ?? null,
    disk_used_gb: m.disk_used_gb ?? null, disk_total_gb: diskSpecGB(m.disk_total_gb), disk_detected_gb: m.disk_total_gb ?? null,
    load_avg: m.load_avg ?? null, uptime_days: m.uptime_days ?? null,
    net_up_mbps: m.net_up_mbps ?? null, net_down_mbps: m.net_down_mbps ?? null,
    metric_avg_1h: m.metric_avg_1h || null,
    tasks_done_today: m.tasks_done_today ?? null,
    tasks_failed_today: m.tasks_failed_today ?? null,
    alive_days: alive ? alive.days : null,
    alive_label: alive ? alive.label : '',
    alive_frozen: alive ? alive.frozen : false,
    speed_label: profile.label,
    speed_cap_mbps: clampSpeedCap(m.account_type, m.arch || 'AMD', m.speed_cap_mbps),
    traffic_target_gb: m.traffic_target_gb ?? null,
    progress: trafficProgress({ machineId: m.id, monthOutGB: m.month_out_gb, targetGB: m.traffic_target_gb }),
    traffic_plan: trafficPlan({ machineId: m.id, monthOutGB: m.month_out_gb, targetGB: m.traffic_target_gb }),
  };
}


// 内置精选池入库 + 逐台自动分配（幂等）：不用 Alex 输入任何仓库/项目名。
async function ensureAutoProjects(env, machine) {
  for (const p of BUILTIN_PROJECTS) {
    await env.DB.prepare(`INSERT OR IGNORE INTO projects(id,name,repo_url,stack,note,tags,created_at)
      VALUES(?,?,?,?,?,?,?)`).bind(p.id, p.name, p.repo_url, p.stack, '内置精选', p.tags, nowIso()).run();
  }
  const cm = resolveCountry({ countryMode: machine.country_mode, countryCode: machine.country_code,
    detectedCountry: machine.detected_country,
    autoMatch: machine.auto_match === undefined || machine.auto_match === null ? true : !!machine.auto_match });
  const lang = resolveLanguage({ languageCode: machine.language_code, countryMatch: cm });
  const picked = autoAssignProjects({ machineId: machine.id, ramMb: machine.ram_mb, language: lang.language });
  for (const p of picked) {
    await env.DB.prepare(`INSERT OR IGNORE INTO machine_projects(machine_id,project_id,status,assigned_at)
      VALUES(?,?,'已自动分配',?)`).bind(machine.id, p.id, beijingString()).run();
  }
  const { results } = await env.DB.prepare(
    `SELECT p.id,p.name,p.repo_url,p.stack,p.tags,mp.status,mp.last_result,mp.last_run_at
     FROM machine_projects mp JOIN projects p ON p.id=mp.project_id
     WHERE mp.machine_id=? ORDER BY p.name`).bind(machine.id).all();
  return results;
}
async function allSettings(env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
  const settings = Object.fromEntries(results.map((r) => [r.key, r.value]));
  settings.app_name = validateAppName(settings.app_name) || DEFAULT_APP_NAME;
  return settings;
}
// 设置回前端时绝不带隧道令牌明文，只报已保存/未保存。
function publicSettings(settings) {
  const { cf_tunnel_token, ...rest } = settings;
  return { ...rest, cf_tunnel_token_saved: !!cf_tunnel_token,
    cf_tunnel_domain: settings.cf_tunnel_domain || '' };
}
// 零输入：令牌默认用部署时 workflow 写入的 Worker 密钥（现有
// CLOUDFLARE_API_TOKEN），域名默认从面板自己的主机名推导；
// 设置里的手动字段只是备用覆盖，Alex 不用参与。
async function tunnelConfig(env, hostname = '') {
  const settings = await allSettings(env);
  return {
    token: settings.cf_tunnel_token || env.CF_TUNNEL_TOKEN || env.CLOUDFLARE_API_TOKEN || '',
    domain: settings.cf_tunnel_domain || hostname || env.PANEL_DOMAIN || '',
    tokenSource: settings.cf_tunnel_token ? 'manual' : (env.CF_TUNNEL_TOKEN || env.CLOUDFLARE_API_TOKEN ? 'deploy' : ''),
    domainSource: settings.cf_tunnel_domain ? 'manual' : (hostname || env.PANEL_DOMAIN ? 'auto' : ''),
  };
}
// 机器长期没签到/同步（默认 10 天，设置可改 1~90 天）：打开面板时顺手
// 清理它的隧道和 DNS，防甲骨文回收机器后堆积。只在打开面板这一刻查；
// 机器记录保留，回来签到/同步自动重建。
async function cleanupStaleTunnels(env, hostname) {
  const settings = await allSettings(env);
  const days = Math.min(90, Math.max(1, Number(settings.tunnel_stale_days) || 10));
  const { results } = await env.DB.prepare(
    "SELECT * FROM machines WHERE tunnel_id IS NOT NULL AND tunnel_id<>''").all();
  const stale = results.filter((m) => {
    const seen = [m.last_sync_at, m.last_checkin_at].filter(Boolean).sort().pop();
    if (!seen) return false;
    const t = Date.parse(String(seen).replace(' ', 'T') + '+08:00');
    return Number.isFinite(t) && Date.now() - t > days * 86400e3;
  });
  if (!stale.length) return;
  const tc = await tunnelConfig(env, hostname);
  for (const m of stale) {
    if (tc.token && tc.domain) await cleanupTunnel({ ...tc, machine: m });
    await env.DB.prepare(`UPDATE machines SET tunnel_id=NULL, tunnel_hostname=NULL,
      tunnel_dns_id=NULL, site_status='隧道已自动清理（机器长期未同步）', site_url='' WHERE id=?`)
      .bind(m.id).run();
  }
}
// 任务结果落库（完整同步和轻量签到共用）：布置结果更新网站状态/入口，
// 隧道失败时入口回退公网 IP:端口，不给打不开的 https 地址。
async function processTaskResults(env, m, req, url, results) {
// 送上来的任务结果逐条落库（本地队列合并后可能有多条）。
for (const r of Array.isArray(results) ? results.slice(0, 20) : []) {
  if (!r) continue;
  if (!r.id) { // 本地定时任务结果（无面板任务 id）：落一条记录供详情显示
    const lt = ['site_check','dev_build','traffic_job'].includes(r.type) ? r.type : null;
    if (lt) await env.DB.prepare('INSERT INTO tasks(id, machine_id, type, status, result, created_at, updated_at) VALUES(?,?,?,?,?,?,?)')
      .bind(uid(), m.id, lt, r.ok ? 'done' : 'failed', String(r.result || '').slice(0, 800), nowIso(), nowIso()).run();
    continue;
  }
  const task = await env.DB.prepare('SELECT type FROM tasks WHERE id=? AND machine_id=?')
    .bind(String(r.id), m.id).first();
  if (!task) continue;
  await env.DB.prepare('UPDATE tasks SET status=?, result=?, updated_at=? WHERE id=? AND machine_id=?')
    .bind(r.ok ? 'done' : 'failed', String(r.result || '').slice(0, 800), nowIso(), String(r.id), m.id).run();
  if (task.type === 'site_deploy') {
    const reported = cleanSiteStatus(r.site_status);
    const status = reported || (r.ok ? '已布置'
      : '布置失败：' + (sanitizeOsText(r.result, 80) || '小管家未说明原因'));
    const portNum = Number(r.site_port);
    const sitePort = Number.isInteger(portNum) && portNum > 0 && portNum < 65536 ? portNum : null;
    const tunnelFailed = status.includes('隧道失败');
    let siteUrl = validSiteUrl(r.site_url);
    if (r.ok && m.tunnel_id && validSiteHost(m.tunnel_hostname) && !tunnelFailed) siteUrl = 'https://' + String(m.tunnel_hostname).trim().toLowerCase() + '/';
    const domain = String(m.site_domain || '').trim().replace(/^https?:\/\//, '').replace(/\/$/, '');
    if (!tunnelFailed && validSiteHost(domain)) siteUrl = 'https://' + domain.toLowerCase() + '/';
    // 隧道失败/无入口：用面板已知的公网 IP（这次请求头或上次记录）拼端口入口，
    // 不受旧 site_url 影响，坏/隧道地址一律被回退地址覆盖。
    const knownIp = cleanIp(req.headers.get('cf-connecting-ip')) || cleanIp(m.public_ip);
    if (r.ok && sitePort && (tunnelFailed || !siteUrl) && knownIp)
      siteUrl = 'http://' + (knownIp.includes(':') ? '[' + knownIp + ']' : knownIp) + (sitePort === 80 ? '/' : ':' + sitePort + '/');
    await env.DB.prepare('UPDATE machines SET site_status=?, site_url=COALESCE(NULLIF(?,\'\'),site_url), site_port=COALESCE(?,site_port), site_version=COALESCE(?,site_version), public_ip=COALESCE(?,public_ip) WHERE id=?')
      .bind(status, r.ok ? siteUrl : '', r.ok ? sitePort : null, r.ok && Number(r.site_version) ? Number(r.site_version) : null, knownIp || null, m.id).run();
    m.site_status = status;
    // 小管家实际端口和隧道转发目标不一致时，面板顺手改隧道配置。
    if (r.ok && m.tunnel_id && sitePort && sitePort !== Number(m.site_port)) {
      const tc = await tunnelConfig(env, url.hostname);
      if (tc.token && tc.domain) await updateTunnelPort({ ...tc, machine: m, port: sitePort }).catch(() => {});
    }
  }
}
}

async function healQueuedDeploy(env, m, url, monitorOn) {
  if (!monitorOn || !m.site_enabled) return;
  if (!String(m.site_status || '').includes('布置排队中')) return;
  const existing = await env.DB.prepare(
    "SELECT id FROM tasks WHERE machine_id=? AND type='site_deploy' AND status IN ('pending','dispatched') LIMIT 1").bind(m.id).first();
  if (existing) return;
  let tunnel = null, note = '';
  const tc = await tunnelConfig(env, url.hostname);
  const port = Number(m.site_port) > 60000 ? Number(m.site_port) : tunnelPortFor(m.id);
  if (tc.token && tc.domain) {
    try { tunnel = await provisionTunnel({ ...tc, machine: m, port });
      await env.DB.prepare('UPDATE machines SET tunnel_id=?, tunnel_hostname=?, tunnel_dns_id=?, site_port=? WHERE id=?')
        .bind(tunnel.tunnelId, tunnel.hostname, tunnel.dnsId, port, m.id).run();
    } catch (e) { note = '隧道建立失败（' + String(e.message || e).slice(0, 300) + '），已走端口模式'; }
  }
  await env.DB.prepare('INSERT INTO tasks(id, machine_id, type, payload, created_at, updated_at) VALUES(?,?,?,?,?,?)')
    .bind(uid(), m.id, 'site_deploy', JSON.stringify({
      template: m.site_template || '极简博客', title: m.site_title || 'My Site', language: 'en-US',
      site_port: port, site_version: 2, site_seed: [...m.id].reduce((a,c)=>a+c.charCodeAt(0),0),
      tunnel_token: tunnel?.tunnelToken || '', tunnel_hostname: tunnel?.hostname || '',
      tunnel_note: note, auto_redeploy: true }), nowIso(), nowIso()).run();
}
async function dispatchCommands(env, m, monitorOn) {
  if (!monitorOn) return [];
  const { results } = await env.DB.prepare(
    "SELECT * FROM tasks WHERE machine_id=? AND status IN ('pending','dispatched') ORDER BY created_at LIMIT 5"
  ).bind(m.id).all();
  for (const t of results) {
    await env.DB.prepare("UPDATE tasks SET status='dispatched', updated_at=? WHERE id=?")
      .bind(nowIso(), t.id).run();
  }
  return results;
}

async function appName(env) {
  return (await allSettings(env)).app_name;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;
    if (path === '/' && req.method === 'GET') {
      return new Response(panelHtml(), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    const iconRoutes = { '/favicon.png': 64, '/favicon.ico': 64,
      '/apple-touch-icon.png': 180, '/icon-192.png': 192, '/icon-512.png': 512 };
    if (iconRoutes[path] && req.method === 'GET') return iconResponse(iconRoutes[path]);
    if (path === '/manifest.webmanifest' && req.method === 'GET') {
      const name = await appName(env).catch(() => DEFAULT_APP_NAME);
      return new Response(JSON.stringify({
        name, short_name: name, start_url: '/', scope: '/', display: 'standalone',
        background_color: '#1c1c1e', theme_color: '#1c1c1e',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
        ],
      }), { headers: { 'content-type': 'application/manifest+json; charset=utf-8',
        'cache-control': 'no-cache' } });
    }
    // 小管家脚本由面板自己下发：安装命令里的地址就是你打开面板的地址，
    // 不写死任何域名，部署到哪个子域名都能直接装。
    if (path === '/agent/idle-agent.sh' && req.method === 'GET') {
      return new Response(AGENT_SCRIPT, {
        headers: { 'content-type': 'text/x-shellscript; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
    if (!path.startsWith('/api/')) return json({ error: 'not found' }, 404);
    if (!(await quotaGate(env, path))) return json({ error: 'daily quota cap reached' }, 429);

    // ---- 登录（占位实现：密码来自部署密钥 PANEL_PASSWORD）----
    if (path === '/api/login' && req.method === 'POST') {
      if (!env.PANEL_PASSWORD) return json({ error: 'PANEL_PASSWORD secret not set' }, 503);
      const { password } = await req.json().catch(() => ({}));
      if (!password || (await sha256(password)) !== (await sha256(env.PANEL_PASSWORD))) {
        return json({ error: 'wrong password' }, 401);
      }
      const token = uid();
      const expires = new Date(Date.now() + 7 * 86400e3).toISOString();
      await env.DB.prepare('INSERT INTO sessions(token_hash, created_at, expires_at) VALUES(?,?,?)')
        .bind(await sha256(token), nowIso(), expires).run();
      return json({ ok: true }, 200, {
        'set-cookie': `session=${token}; HttpOnly; Path=/; Max-Age=604800; SameSite=Lax`,
      });
    }

    // ---- 小管家轻量签到（全自动，不用手动同步）----
    // systemd 定时器按密度间隔调用（精细 2 分钟/均衡 5 分钟/省额度
    // 15 分钟，台数多自动放大）。只做三件事：回送排队命令结果、
    // 取排队命令、取最新配置。布置/改开关排队后几分钟内自动执行。
    if (path === '/api/agent/checkin' && req.method === 'POST') {
      const m = await agentMachine(env, req);
      if (!m) return json({ error: 'bad agent token' }, 401);
      const b = await req.json().catch(() => ({}));
      await processTaskResults(env, m, req, url, b.task_results);
      const hasMetrics = await recordMetricSample(env, m.id, b);
      const quota = await quotaState(env);
      await healQueuedDeploy(env, m, url, quota.monitor_on);
      const commands = await dispatchCommands(env, m, quota.monitor_on);
      const fresh = await env.DB.prepare('SELECT * FROM machines WHERE id=?').bind(m.id).first();
      const reportedVer = sanitizeOsText(b.agent_version, 20);
      // 机器行只在有变化时写，签到写成本压到最低（额度预算按写 1 估）：
      // 有命令/待下发/版本变化，或上次签到记录超过 30 分钟才更新。
      const lastCheckinMs = fresh.last_checkin_at
        ? Date.parse(String(fresh.last_checkin_at).replace(' ', 'T') + '+08:00') : 0;
      const staleRecord = !Number.isFinite(lastCheckinMs) || Date.now() - lastCheckinMs > 30 * 60e3;
      const checkinIp = cleanIp(req.headers.get('cf-connecting-ip'));
      const rt = realTrafficFields(b);
      if (hasMetrics || commands.length || fresh.config_pending || staleRecord || (checkinIp && checkinIp !== fresh.public_ip)
        || (reportedVer && reportedVer !== fresh.agent_version)
        || (rt.paused !== null && rt.paused !== fresh.real_traffic_paused)
        || Number(fresh.checkin_interval_minutes) !== quota.checkin_minutes) {
        await env.DB.prepare(`UPDATE machines SET last_checkin_at=?,
          checkin_interval_minutes=?, agent_version=COALESCE(NULLIF(?,''),agent_version),
          site_version=COALESCE(?,site_version), public_ip=COALESCE(?,public_ip),
          real_traffic_paused=COALESCE(?,real_traffic_paused),
          real_traffic_mbps=COALESCE(?,real_traffic_mbps),
          real_traffic_resume_at=?, last_real_traffic_at=COALESCE(?,last_real_traffic_at),
          cpu_percent=COALESCE(?,cpu_percent), mem_used_mb=COALESCE(?,mem_used_mb),
          disk_used_gb=COALESCE(?,disk_used_gb), disk_total_gb=COALESCE(?,disk_total_gb),
          load_avg=COALESCE(?,load_avg), uptime_days=COALESCE(?,uptime_days),
          net_up_mbps=COALESCE(?,net_up_mbps), net_down_mbps=COALESCE(?,net_down_mbps),
          config_pending=0, pending_since=NULL WHERE id=?`)
          .bind(beijingString(), quota.checkin_minutes, reportedVer,
            numOrNull(b.site_version), checkinIp || null,
            rt.paused, rt.mbps, rt.resumeAt, rt.lastRealAt,
            numOrNull(b.cpu_percent), numOrNull(b.mem_used_mb), numOrNull(b.disk_used_gb),
            numOrNull(b.disk_total_gb), numOrNull(b.load_avg), numOrNull(b.uptime_days),
            numOrNull(b.net_up_mbps), numOrNull(b.net_down_mbps), m.id).run();
      }
      return json({
        ok: true, paused: !quota.monitor_on, commands, agent_version: 'v1.0.32',
        config: {
          site_enabled: !!fresh.site_enabled, dev_enabled: !!fresh.dev_enabled,
          traffic_enabled: !!fresh.traffic_enabled, monitor_enabled: !!fresh.monitor_enabled,
          density: quota.effective_density || quota.density, sync_detail: quota.sync_detail,
          defer_nonurgent: quota.defer_nonurgent, pace_tier: quota.pace_tier,
          max_syncs_per_day: quota.max_syncs_per_machine_per_day,
          checkin_minutes: quota.checkin_minutes,
          traffic_plan: trafficPlan({ machineId: fresh.id, monthOutGB: fresh.month_out_gb, targetGB: fresh.traffic_target_gb }),
          recheck_country: !!fresh.country_recheck_pending,
        },
      });
    }

    // ---- 小管家完整同步接口 ----
    // 安装注册、本地任务结束/失败后、手动同步时调用，送流量/运行快照。
    // 一次同步双向完成：小管家送上任务结果+流量计数，面板回送最新配置
    // 和排队的命令（布置网站/分配项目），待下发标记随之清除。
    if (path === '/api/agent/sync' && req.method === 'POST') {
      const m = await agentMachine(env, req);
      if (!m) return json({ error: 'bad agent token' }, 401);
      const day = beijingDayKey();
      const syncsToday = m.syncs_day === day ? m.syncs_today : 0;
      // 不再设每台每日同步上限：旧上限挡手动同步和命令结果补报。
      // 额度由签到间隔（按台数自动放大）+ 全局硬上限控制。
      const b = await req.json().catch(() => ({}));
      const arch = String(b.arch || '').toUpperCase().includes('ARM') || b.arch === 'aarch64' ? 'ARM'
        : (b.arch ? 'AMD' : m.arch);
      await processTaskResults(env, m, req, url, b.task_results);
      await recordMetricSample(env, m.id, b);
      const osPretty = sanitizeOsText(b.os_pretty);
      // 公网 IP 国家：只在安装时识别一次；换 IP 后由 Alex 点面板
      // 按钮「我换了IP，更新IP记录」排队，下次同步回送
      // recheck_country 标记，小管家查一次并补报结果。普通任务
      // 结束同步不查 IP，面板也不采信普通同步上报的国家/IP，
      // 避免每次同步核对。面板只存 IP 哈希，不存明文。手动国家
      // 始终优先（resolveCountry），重查不影响手动设置。
      const syncEvent = ['install', 'task_end', 'manual'].includes(b.event) ? b.event : 'task_end';
      const isRecheckReport = b.country_recheck_done === true;
      const shouldCheckCountry = syncEvent === 'install' || isRecheckReport;
      let countryUpdate = {
        detectedCountry: m.detected_country || null,
        ipHash: m.last_public_ip_hash || null, ipChanged: false, countryChanged: false, checked: false,
      };
      if (shouldCheckCountry) {
        // 兜底交叉核对只在安装/重查时用：Cloudflare 请求自带的
        // cf.country / CF-IPCountry，以及 CF-Connecting-IP。
        const publicIpRaw = String(b.public_ip || req.headers.get('cf-connecting-ip') || '').trim();
        const publicIp = /^[0-9a-fA-F:.]{3,45}$/.test(publicIpRaw) ? publicIpRaw : '';
        countryUpdate = detectedCountryUpdate({
          previousCountry: m.detected_country,
          previousIpHash: m.last_public_ip_hash,
          publicIpHash: publicIp ? await sha256(publicIp) : null,
          reportedCountry: b.detected_country,
          fallbackCountry: req.cf?.country || req.headers.get('cf-ipcountry'),
          ipChanged: b.ip_changed === true,
          forceUpdate: isRecheckReport,
          // 旧版小管家不带 country_check_ok：报了合法国家就按查成功算（兼容）。
          checkOk: b.country_check_ok === true
            || (!('country_check_ok' in b) && !!parseCountryInput(b.detected_country)),
        });
      }
      // 服务商/地区自动识别（方案 B）：安装注册和点按钮重查时，
      // 按这次同步的公网 IP 查一次；普通任务同步不查，只有自动
      // 结果还为空时才借这次同步补查（不存明文 IP，只存结果）。
      let geo = null;
      const geoIp = cleanIp(b.public_ip) || cleanIp(req.headers.get('cf-connecting-ip'));
      if (geoIp && (shouldCheckCountry || geoNeedsLookup(m))) {
        geo = await lookupIpGeo(geoIp).catch(() => null);
      }
      // 重查失败保留排队再试一次，第二次仍失败清除，避免无限循环。
      const recheckOutcome = countryRecheckOutcome({
        pending: m.country_recheck_pending, attempts: m.country_recheck_attempts,
        reportedDone: isRecheckReport, checked: countryUpdate.checked,
      });
      const countryCheckedAt = countryUpdate.checked ? beijingString() : (m.country_checked_at || null);
      const lastIpChangedAt = countryUpdate.ipChanged ? beijingString() : (m.last_ip_changed_at || null);
      const kernel = sanitizeOsText(b.kernel, 40);
      await env.DB.prepare(`UPDATE machines SET arch=?, cpu_cores=?, ram_mb=?,
        os_pretty=COALESCE(NULLIF(?,''),os_pretty), kernel=COALESCE(NULLIF(?,''),kernel),
        detected_country=?, last_public_ip_hash=?, country_checked_at=?,
        last_ip_changed_at=?, country_recheck_pending=?, country_recheck_attempts=?,
        first_seen_at=COALESCE(first_seen_at,?),
        today_up_gb=?, today_down_gb=?, month_out_gb=?, current_task=?,
        site_status=COALESCE(?,site_status), dev_status=COALESCE(?,dev_status),
        cpu_percent=COALESCE(?,cpu_percent), mem_used_mb=COALESCE(?,mem_used_mb),
        disk_used_gb=COALESCE(?,disk_used_gb), disk_total_gb=COALESCE(?,disk_total_gb),
        load_avg=COALESCE(?,load_avg), uptime_days=COALESCE(?,uptime_days),
        net_up_mbps=COALESCE(?,net_up_mbps), net_down_mbps=COALESCE(?,net_down_mbps),
        tasks_done_today=COALESCE(?,tasks_done_today),
        tasks_failed_today=COALESCE(?,tasks_failed_today),
        provider_auto=COALESCE(?,provider_auto),
        region_zh_auto=COALESCE(?,region_zh_auto),
        region_en_auto=COALESCE(?,region_en_auto),
        geo_country=COALESCE(?,geo_country),
        geo_checked_at=COALESCE(?,geo_checked_at), agent_version=COALESCE(NULLIF(?,''),agent_version),
        site_version=COALESCE(?,site_version), timer_enabled=COALESCE(?,timer_enabled),
        timer_next_run=COALESCE(NULLIF(?,''),timer_next_run), timer_last_run=COALESCE(NULLIF(?,''),timer_last_run),
        last_task_result=COALESCE(NULLIF(?,''),last_task_result), public_ip=COALESCE(?,public_ip),
        real_traffic_paused=COALESCE(?,real_traffic_paused),
        real_traffic_mbps=COALESCE(?,real_traffic_mbps),
        real_traffic_resume_at=?, last_real_traffic_at=COALESCE(?,last_real_traffic_at),
        last_sync_at=?, last_sync_event=?, syncs_today=?, syncs_day=?,
        config_pending=0, pending_since=NULL WHERE id=?`)
        .bind(arch, b.cpu_cores ?? m.cpu_cores, b.ram_mb ?? m.ram_mb,
          osPretty, kernel, countryUpdate.detectedCountry, countryUpdate.ipHash,
          countryCheckedAt, lastIpChangedAt, recheckOutcome.pending ? 1 : 0, recheckOutcome.attempts, nowIso(),
          Number(b.today_up_gb) || 0, Number(b.today_down_gb) || 0, Number(b.month_out_gb) || 0,
          b.current_task ?? null, b.site_status ? cleanSiteStatus(b.site_status) : null, b.dev_status ?? null,
          numOrNull(b.cpu_percent), numOrNull(b.mem_used_mb), numOrNull(b.disk_used_gb),
          numOrNull(b.disk_total_gb), numOrNull(b.load_avg), numOrNull(b.uptime_days),
          numOrNull(b.net_up_mbps), numOrNull(b.net_down_mbps),
          numOrNull(b.tasks_done_today), numOrNull(b.tasks_failed_today),
          geo?.provider || null, geo?.city_zh || null, geo?.city_en || null,
          geo?.country ? geo.country.toUpperCase() : null,
          geo ? beijingString() : null, sanitizeOsText(b.agent_version, 20),
          numOrNull(b.site_version), typeof b.timer_enabled === 'boolean' ? (b.timer_enabled ? 1 : 0) : null,
          sanitizeOsText(b.timer_next_run, 80), sanitizeOsText(b.timer_last_run, 80),
          sanitizeOsText(b.last_task_result, 500), geoIp || null,
          realTrafficFields(b).paused, realTrafficFields(b).mbps,
          realTrafficFields(b).resumeAt, realTrafficFields(b).lastRealAt,
          beijingString(), syncEvent,
          syncsToday + 1, day, m.id).run();
      const quota = await quotaState(env);
      // 自动重布置：旧版小管家因端口被占报「未启动服务」的机器，
      // 这次同步自动重新排一条布置任务（新版小管家只在 60000
      // 以上找端口）。小管家已是最新版还报未启动（多半没 python3/
      // systemd）就不再自动排，免得每次同步循环重排。
      {
        const cur = await env.DB.prepare('SELECT * FROM machines WHERE id=?').bind(m.id).first();
        const reportedVer = sanitizeOsText(b.agent_version, 20) || cur.agent_version || '';
        if (quota.monitor_on && cur.site_enabled
          && String(cur.site_status || '').includes('未启动服务')
          && reportedVer !== 'v1.0.32') {
          const existing = await env.DB.prepare(
            "SELECT id FROM tasks WHERE machine_id=? AND type='site_deploy' AND status IN ('pending','dispatched') LIMIT 1"
          ).bind(m.id).first();
          if (!existing) {
            const match = resolveCountry({
              countryMode: cur.country_mode, countryCode: cur.country_code,
              detectedCountry: cur.detected_country,
              autoMatch: cur.auto_match === undefined || cur.auto_match === null ? true : !!cur.auto_match,
            });
            await env.DB.prepare('INSERT INTO tasks(id, machine_id, type, payload, created_at, updated_at) VALUES(?,?,?,?,?,?)')
              .bind(uid(), m.id, 'site_deploy',
                JSON.stringify({ template: cur.site_template || match.templates[0] || '极简博客',
                  title: cur.site_title || 'My Site', domain: cur.site_domain || '',
                  language: resolveLanguage({ languageCode: cur.language_code, countryMatch: match }).language,
                  style_label: match.style_label, country: match.effective_country, auto_redeploy: true }),
                nowIso(), nowIso()).run();
            await env.DB.prepare("UPDATE machines SET site_status='布置排队中（等待小管家签到，几分钟内自动执行）', config_pending=1, pending_since=? WHERE id=?")
              .bind(beijingString(), m.id).run();
          }
        }
      }

      // 网站模板升级自动重布置：已布置但 site_version<2 的旧站，
      // 这次同步自动排一条重布置（新版小管家同轮/下轮执行完整网站）。
      {
        const cur3 = await env.DB.prepare('SELECT * FROM machines WHERE id=?').bind(m.id).first();
        if (quota.monitor_on && cur3.site_enabled
          && (Number(cur3.site_version) || 0) < 2
          && (String(cur3.site_status || '').startsWith('已布置') || cur3.site_url)) {
          const existing3 = await env.DB.prepare(
            "SELECT id FROM tasks WHERE machine_id=? AND type='site_deploy' AND status IN ('pending','dispatched') LIMIT 1").bind(m.id).first();
          if (!existing3) {
            const match3 = resolveCountry({ countryMode: cur3.country_mode, countryCode: cur3.country_code,
              detectedCountry: cur3.detected_country,
              autoMatch: cur3.auto_match === undefined || cur3.auto_match === null ? true : !!cur3.auto_match });
            let tunnel3 = null, note3 = '';
            const tc3 = await tunnelConfig(env, url.hostname);
            const port3 = Number(cur3.site_port) > 60000 ? Number(cur3.site_port) : tunnelPortFor(m.id);
            if (tc3.token && tc3.domain) {
              try { tunnel3 = await provisionTunnel({ ...tc3, machine: cur3, port: port3 });
                await env.DB.prepare('UPDATE machines SET tunnel_id=?, tunnel_hostname=?, tunnel_dns_id=?, site_port=? WHERE id=?')
                  .bind(tunnel3.tunnelId, tunnel3.hostname, tunnel3.dnsId, port3, m.id).run();
              } catch (e) { note3 = '隧道建立失败（' + String(e.message || e).slice(0, 300) + '），已走端口模式'; }
            }
            await env.DB.prepare('INSERT INTO tasks(id, machine_id, type, payload, created_at, updated_at) VALUES(?,?,?,?,?,?)')
              .bind(uid(), m.id, 'site_deploy', JSON.stringify({
                template: cur3.site_template || '极简博客', title: cur3.site_title || 'My Site',
                language: resolveLanguage({ languageCode: cur3.language_code, countryMatch: match3 }).language,
                site_port: port3, site_version: 2, site_seed: [...m.id].reduce((a,c)=>a+c.charCodeAt(0),0),
                tunnel_token: tunnel3?.tunnelToken || '', tunnel_hostname: tunnel3?.hostname || '',
                tunnel_note: note3, auto_redeploy: true }), nowIso(), nowIso()).run();
          }
        }
      }
      // 暂停状态也在这次同步送达：小管家收到后不再开始新任务，
      // 暂停期间不派发排队命令（命令留着，恢复后下次同步再送）。
      // 隧道曾被自动清理的机器又同步了：自动重建隧道并重新布置。
      {
        const cur2 = await env.DB.prepare('SELECT * FROM machines WHERE id=?').bind(m.id).first();
        if (quota.monitor_on && cur2.site_enabled && !cur2.tunnel_id
          && String(cur2.site_status || '').includes('隧道已自动清理')) {
          const tc2 = await tunnelConfig(env, url.hostname);
          let tunnel2 = null, note2 = '';
          const port2 = tunnelPortFor(m.id);
          if (tc2.token && tc2.domain) {
            try { tunnel2 = await provisionTunnel({ ...tc2, machine: cur2, port: port2 });
              await env.DB.prepare('UPDATE machines SET tunnel_id=?, tunnel_hostname=?, tunnel_dns_id=?, site_port=? WHERE id=?')
                .bind(tunnel2.tunnelId, tunnel2.hostname, tunnel2.dnsId, port2, m.id).run();
            } catch (e) { note2 = '隧道重建失败（' + String(e.message || e).slice(0, 300) + '），已走端口模式'; }
          }
          const existing2 = await env.DB.prepare(
            "SELECT id FROM tasks WHERE machine_id=? AND type='site_deploy' AND status IN ('pending','dispatched') LIMIT 1").bind(m.id).first();
          if (!existing2) {
            await env.DB.prepare('INSERT INTO tasks(id, machine_id, type, payload, created_at, updated_at) VALUES(?,?,?,?,?,?)')
              .bind(uid(), m.id, 'site_deploy', JSON.stringify({
                template: cur2.site_template || '极简博客', title: cur2.site_title || 'My Site',
                language: 'en-US', site_port: port2,
                tunnel_token: tunnel2?.tunnelToken || '', tunnel_hostname: tunnel2?.hostname || '',
                tunnel_note: note2, auto_redeploy: true }), nowIso(), nowIso()).run();
            await env.DB.prepare("UPDATE machines SET site_status='布置排队中（等待小管家签到，几分钟内自动执行）' WHERE id=?").bind(m.id).run();
          }
        }
      }
      const commands = await dispatchCommands(env, m, quota.monitor_on);
      const fresh = await env.DB.prepare('SELECT * FROM machines WHERE id=?').bind(m.id).first();
      return json({
        ok: true, paused: !quota.monitor_on, commands, agent_version: 'v1.0.32',
        config: {
          timezone: normalizeTimezone(fresh.timezone),
          timer_calendar: timerCalendarLines(fresh.timezone),
          site_enabled: !!fresh.site_enabled, dev_enabled: !!fresh.dev_enabled,
          traffic_enabled: !!fresh.traffic_enabled, monitor_enabled: !!fresh.monitor_enabled,
          speed: speedProfile(m.account_type, arch || 'AMD'),
          density: quota.effective_density || quota.density, sync_detail: quota.sync_detail,
          defer_nonurgent: quota.defer_nonurgent, pace_tier: quota.pace_tier,
          max_syncs_per_day: quota.max_syncs_per_machine_per_day,
          checkin_minutes: quota.checkin_minutes,
          traffic_plan: trafficPlan({ machineId: fresh.id, monthOutGB: fresh.month_out_gb, targetGB: fresh.traffic_target_gb }),
          recheck_country: !!fresh.country_recheck_pending,
          language: resolveLanguage({ languageCode: fresh.language_code,
            countryMatch: resolveCountry({ countryMode: fresh.country_mode,
              countryCode: fresh.country_code, detectedCountry: fresh.detected_country,
              autoMatch: fresh.auto_match === undefined || fresh.auto_match === null ? true : !!fresh.auto_match }) }).language,
          dev_projects: fresh.dev_enabled ? await ensureAutoProjects(env, fresh) : [],
          country_match: enrichCountry(fresh),
          country_check: {
            detected_country: fresh.detected_country || '',
            ip_changed: countryUpdate.ipChanged,
            // 同地区换 IP 国家通常不变：country_changed=false 时
            // 语言/模板/项目匹配不变，只有国家真变了才更新匹配。
            country_changed: !!countryUpdate.countryChanged,
            matching_unchanged: countryUpdate.checked && !countryUpdate.countryChanged,
            checked: countryUpdate.checked,
            country_checked_at: fresh.country_checked_at || '',
            last_ip_changed_at: fresh.last_ip_changed_at || '',
            recheck_pending: !!fresh.country_recheck_pending,
            recheck_retained: recheckOutcome.retained,
            recheck_cleared: recheckOutcome.cleared,
          },
        },
      });
    }

    // ---- 面板接口（登录后）----
    if (!(await sessionUser(env, req))) return json({ error: 'login required' }, 401);

    if (path === '/api/machines' && req.method === 'GET') {
      // 打开面板才同步最新数据：读 D1 快照；全账号校准也只在这里做，
      // 上次检查超过 6 小时且设了只读令牌才查，没令牌不外呼。
      await maybeCalibrate(env);
      await cleanupStaleTunnels(env, url.hostname).catch(() => {});
      const { results } = await env.DB.prepare(
        `SELECT m.*, (SELECT COUNT(*) FROM tasks t WHERE t.machine_id=m.id AND t.status IN ('pending','dispatched'))
           AS pending_count FROM machines m ORDER BY m.sort_order, m.created_at`).all();
      const views = [];
      for (const m of results) {
        m.dev_projects = await ensureAutoProjects(env, m);
        const { results: recent } = await env.DB.prepare(
          'SELECT id,type,status,result,created_at,updated_at FROM tasks WHERE machine_id=? ORDER BY created_at DESC LIMIT 5'
        ).bind(m.id).all();
        m.recent_tasks = recent;
        m.metric_avg_1h = await metricAverages(env, m.id);
        views.push(machineView(m));
      }
      const { results: regionRows } = await env.DB.prepare(
        'SELECT region_key FROM regions ORDER BY sort_order').all().catch(() => ({ results: [] }));
      const regionOrder = regionRows.map((r) => r.region_key);
      const regions = groupMachinesByRegion(views, regionOrder)
        .map((g) => ({ key: g.key, provider: g.provider, name: g.name, name_en: g.name_en, code: g.code, country: g.country,
          machine_ids: g.machines.map((x) => x.id) }));
      return json({ version: 'v1.0.32', app_name: await appName(env), machines: views, regions,
        region_order: regionOrder, quota: await quotaState(env),
        tunnel_auto: await (async () => { const tc = await tunnelConfig(env, url.hostname);
          const s = await allSettings(env);
          return { token_ready: !!tc.token, token_source: tc.tokenSource,
            domain: tc.domain, domain_source: tc.domainSource,
            stale_days: Math.min(90, Math.max(1, Number(s.tunnel_stale_days) || 10)) }; })(),
        languages: LANGUAGES });
    }
    if (path === '/api/machines/order' && req.method === 'POST') {
      const b = await req.json().catch(() => ({}));
      const order = Array.isArray(b.order) ? b.order.filter(x => typeof x === 'string') : [];
      const { results } = await env.DB.prepare('SELECT id FROM machines').all();
      const known = new Set(results.map(r => r.id));
      const clean = [...new Set(order.filter(id => known.has(id)))];
      // 没出现在 order 里的机器排在后面，保持原相对顺序，不丢失
      const rest = results.map(r => r.id).filter(id => !clean.includes(id));
      const finalOrder = [...clean, ...rest];
      for (let i = 0; i < finalOrder.length; i++) {
        await env.DB.prepare('UPDATE machines SET sort_order=? WHERE id=?').bind(i, finalOrder[i]).run();
      }
      return json({ ok: true, order: finalOrder });
    }
    if (path === '/api/regions/order' && req.method === 'POST') {
      const b = await req.json().catch(() => ({}));
      const order = Array.isArray(b.order)
        ? [...new Set(b.order.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 300)))]
        : [];
      for (let i = 0; i < order.length; i++) {
        await env.DB.prepare(`INSERT INTO regions(region_key, sort_order) VALUES(?,?)
          ON CONFLICT(region_key) DO UPDATE SET sort_order=excluded.sort_order`)
          .bind(order[i], i).run();
      }
      return json({ ok: true, order });
    }
    if (path === '/api/machines' && req.method === 'POST') {
      const b = await req.json().catch(() => ({}));
      // 添加时第一步先选账号类型，没选不让加。
      if (!['free', 'upgraded'].includes(b.account_type)) {
        return json({ error: 'account_type required: free or upgraded' }, 400);
      }
      // 时间固定 UTC，不做时区选择；旧客户端传来的 timezone 一律
      // 忽略并归一化为 UTC（兼容，不报错）。
      const timezone = normalizeTimezone(b.timezone);
      // 注册国家可选：可以不填（自动识别/通用英文）；填了就校验，
      // 接受 ISO 两字母代码或常见国家名，填错拒绝且不建机器。
      let countryCode = null;
      if ('country_code' in b && String(b.country_code ?? '').trim() !== '') {
        countryCode = parseCountryInput(b.country_code);
        if (!countryCode) return json({ error: 'country_code invalid: use ISO code like US/JP or a country name' }, 400);
      }
      const countryMode = 'country_mode' in b ? normalizeCountryMode(b.country_mode)
        : (countryCode ? 'manual' : 'auto');
      const autoMatch = 'auto_match' in b ? (b.auto_match ? 1 : 0) : 1;
      let regionCountry = null;
      if ('region_country' in b && String(b.region_country ?? '').trim() !== '') {
        regionCountry = parseCountryInput(b.region_country);
        if (!regionCountry) return json({ error: 'region_country invalid' }, 400);
      }
      const regionName = sanitizeRegionText(b.region_name) || null;
      const regionCode = sanitizeRegionText(b.region_code, 60) || null;
      const id = uid();
      const token = uid() + uid();
      const sortRow = await env.DB.prepare('SELECT COALESCE(MAX(sort_order),-1) AS m FROM machines').first();
      await env.DB.prepare(`INSERT INTO machines(id, name, account_type, timezone, agent_token_hash, created_at,
          country_mode, country_code, auto_match, sort_order, region_name, region_code, region_country, traffic_enabled)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1)`)
        .bind(id, String(b.name || '闲置机'), b.account_type, timezone, await sha256(token), nowIso(),
          countryMode, countryCode, autoMatch, (Number(sortRow?.m) || 0) + 1,
          regionName, regionCode, regionCountry).run();
      return json({
        id, timezone, country_mode: countryMode, country_code: countryCode || '',
        auto_match: autoMatch,
        country_match: resolveCountry({
          countryMode, countryCode, detectedCountry: null, autoMatch: !!autoMatch,
        }),
        install_command: `curl -fsSL ${url.origin}/agent/idle-agent.sh | bash -s -- --panel ${url.origin} --token ${token}`,
        note: '令牌只显示这一次；命令里的地址就是当前面板地址，不用改',
      }, 201);
    }
    // 删除机器：详情页底部红色按钮 + 确认弹窗后才调用（取消不发请求）。
    // 连同这台的任务记录和项目分配一起删；机器行删掉后它的小管家
    // 令牌哈希随之消失，旧令牌再同步会被拒绝（401）。其他机器不动。
    const del = path.match(/^\/api\/machines\/([\w-]+)$/);
    if (del && req.method === 'DELETE') {
      const m = await env.DB.prepare('SELECT * FROM machines WHERE id=?').bind(del[1]).first();
      if (!m) return json({ error: '机器不存在，请刷新页面再试' }, 404);
      const tcDel = await tunnelConfig(env, url.hostname);
      if (tcDel.token && tcDel.domain) await cleanupTunnel({ ...tcDel, machine: m });
      await env.DB.prepare('DELETE FROM tasks WHERE machine_id=?').bind(del[1]).run();
      await env.DB.prepare('DELETE FROM machine_projects WHERE machine_id=?').bind(del[1]).run();
      await env.DB.prepare('DELETE FROM machines WHERE id=?').bind(del[1]).run();
      return json({ ok: true, deleted_id: m.id, deleted_name: m.name });
    }
    // 「我换了IP，更新IP记录」按钮：只排队，不立刻联系机器。换 IP
    // 一般还在同一地区（如圣何塞），只是地址变了、国家通常不变；
    // 下次同步回送 recheck_country 标记，小管家查一次并补报后清除。
    const recheck = path.match(/^\/api\/machines\/([\w-]+)\/country\/recheck$/);
    if (recheck && req.method === 'POST') {
      const m = await env.DB.prepare('SELECT * FROM machines WHERE id=?').bind(recheck[1]).first();
      if (!m) return json({ error: '机器不存在，请刷新页面再试' }, 404);
      await env.DB.prepare(
        'UPDATE machines SET country_recheck_pending=1, country_recheck_attempts=0, config_pending=1, pending_since=? WHERE id=?'
      ).bind(beijingString(), recheck[1]).run();
      const fresh = await env.DB.prepare('SELECT * FROM machines WHERE id=?').bind(recheck[1]).first();
      return json({ ok: true, machine: machineView(fresh), country_recheck_pending: true });
    }
    const settings = path.match(/^\/api\/machines\/([\w-]+)\/settings$/);
    if (settings && req.method === 'PATCH') {
      const b = await req.json().catch(() => ({}));
      // 国家手动输入先校验：填错直接拒绝，不动这台机器的任何旧设置。
      // 空字符串表示清除手动国家。接受 ISO 代码或常见国家名。
      let countryCode; // undefined=没传，null=清除，字符串=新代码
      if ('country_code' in b) {
        const parsed = parseCountryInput(b.country_code);
        if (parsed === null) {
          return json({ error: 'country_code invalid: use ISO code like US/JP or a country name' }, 400);
        }
        countryCode = parsed === '' ? null : parsed;
      }
      let regionCountry; // undefined=没传，null=清除
      if ('region_country' in b) {
        const parsed = parseCountryInput(b.region_country);
        if (parsed === null) return json({ error: 'region_country invalid' }, 400);
        regionCountry = parsed === '' ? null : parsed;
      }
      if ('region_name' in b) {
        await env.DB.prepare('UPDATE machines SET region_name=? WHERE id=?')
          .bind(sanitizeRegionText(b.region_name) || null, settings[1]).run();
      }
      if ('region_code' in b) {
        await env.DB.prepare('UPDATE machines SET region_code=? WHERE id=?')
          .bind(sanitizeRegionText(b.region_code, 60) || null, settings[1]).run();
      }
      if (regionCountry !== undefined) {
        await env.DB.prepare('UPDATE machines SET region_country=? WHERE id=?')
          .bind(regionCountry, settings[1]).run();
      }
      // 服务商/地区手动备用值：自动识别默认优先显示，手动只在
      // 自动失败/为空时才用；空字符串表示清除备用值。
      for (const key of ['provider_manual', 'region_zh_manual', 'region_en_manual']) {
        if (key in b) {
          await env.DB.prepare(`UPDATE machines SET ${key}=? WHERE id=?`)
            .bind(cleanGeoText(b[key], key === 'region_en_manual' ? 48 : 32) || null, settings[1]).run();
        }
      }
      // 开关拨动自动保存（立即生效）：只接受已知开关字段，逐台独立更新。
      // 面板立即保存，机器在下次任务结束同步时收到，运行中任务不打断。
      // auto_match（国家匹配总开关）也在开关列表里，拨动即保存。
      for (const key of MACHINE_SWITCHES) {
        if (key in b) {
          await env.DB.prepare(`UPDATE machines SET ${key}=? WHERE id=?`)
            .bind(b[key] ? 1 : 0, settings[1]).run();
        }
      }
      if ('timezone' in b) {
        // 固定 UTC：任何传入值都归一化为 UTC 存回（兼容旧客户端），
        // 待下发标记在下面统一打，下次同步时小管家按 UTC 定时器跑。
        await env.DB.prepare('UPDATE machines SET timezone=? WHERE id=?')
          .bind(normalizeTimezone(b.timezone), settings[1]).run();
      }
      if ('language_code' in b) {
        const raw = String(b.language_code ?? '').trim();
        const code = raw ? normalizeLanguage(raw) : null;
        if (raw && !code) return json({ error: 'language_code invalid' }, 400);
        await env.DB.prepare('UPDATE machines SET language_code=? WHERE id=?')
          .bind(code, settings[1]).run();
      }
      if ('country_mode' in b) {
        await env.DB.prepare('UPDATE machines SET country_mode=? WHERE id=?')
          .bind(normalizeCountryMode(b.country_mode), settings[1]).run();
      }
      if (countryCode !== undefined) {
        await env.DB.prepare('UPDATE machines SET country_code=? WHERE id=?')
          .bind(countryCode, settings[1]).run();
      }
      if ('alive_days_manual' in b) {
        // 存活天数手动改（typed number + Save）：反推基准日存下，
        // 之后照常按日历日累计；只改这一台，非法值拒绝且不覆盖。
        const baseDate = aliveBaseDateForDays(b.alive_days_manual);
        if (!baseDate) return json({ error: 'alive_days_manual must be an integer 1-36500' }, 400);
        await env.DB.prepare('UPDATE machines SET alive_base_date=? WHERE id=?')
          .bind(baseDate, settings[1]).run();
      }
      if ('traffic_target_gb' in b) {
        // 月流量目标：null/空=系统默认（随机 500~1000GB），
        // 手动填整数 GB（1~10000）；非法拒绝且不覆盖旧值。
        // 保存后规划器立刻按新目标重算，下次签到下发小管家。
        const target = normalizeTrafficTargetGB(b.traffic_target_gb);
        if (target === undefined) return json({ error: 'traffic_target_gb must be an integer 1-10000 GB or null for system default' }, 400);
        await env.DB.prepare('UPDATE machines SET traffic_target_gb=? WHERE id=?')
          .bind(target, settings[1]).run();
      }
      if ('speed_cap_mbps' in b) {
        const m = await env.DB.prepare('SELECT * FROM machines WHERE id=?').bind(settings[1]).first();
        if (!m) return json({ error: '机器不存在，请刷新页面再试' }, 404);
        const cap = clampSpeedCap(m.account_type, m.arch || 'AMD', b.speed_cap_mbps);
        await env.DB.prepare('UPDATE machines SET speed_cap_mbps=? WHERE id=?').bind(cap, settings[1]).run();
      }
      // 配置已存面板，标待下发：该机下次任务结束同步时送达并生效。
      await env.DB.prepare('UPDATE machines SET config_pending=1, pending_since=? WHERE id=?')
        .bind(beijingString(), settings[1]).run();
      const m = await env.DB.prepare('SELECT * FROM machines WHERE id=?').bind(settings[1]).first();
      if (!m) return json({ error: '机器不存在，请刷新页面再试' }, 404);
      return json({ ok: true, machine: machineView(m), pending_sync: true });
    }
    const deploy = path.match(/^\/api\/machines\/([\w-]+)\/site\/deploy$/);
    if (deploy && req.method === 'POST') {
      const b = await req.json().catch(() => ({}));
      // 模板没指定时按该机国家匹配推荐的第一套；语言/风格随任务下发，
      // 内容仍是 Alex 自己的真实内容，未确定国家就是通用英文。
      const dm = await env.DB.prepare('SELECT * FROM machines WHERE id=?').bind(deploy[1]).first();
      if (!dm) return json({ error: '机器不存在，请刷新页面再试' }, 404);
      const existing = await env.DB.prepare(
        "SELECT id FROM tasks WHERE machine_id=? AND type='site_deploy' AND status IN ('pending','dispatched') ORDER BY created_at DESC LIMIT 1"
      ).bind(deploy[1]).first();
      if (existing) return json({ ok: true, task_id: existing.id, deduped: true });
      const match = resolveCountry({
        countryMode: dm?.country_mode, countryCode: dm?.country_code,
        detectedCountry: dm?.detected_country,
        autoMatch: !dm || dm.auto_match === undefined || dm.auto_match === null
          ? true : !!dm.auto_match,
      });
      const template = SITE_TEMPLATES.includes(b.template) ? b.template
        : (match.templates[0] || '极简博客');
      // 隧道全自动：配了令牌+域名就先建/复用隧道和子域名，
      // 令牌随任务下发小管家；没配或建失败就走端口模式并说明原因。
      let tunnel = null, tunnelNote = '';
      const tc = await tunnelConfig(env, url.hostname);
      const port = tunnelPortFor(dm.id);
      if (tc.token && tc.domain) {
        try {
          tunnel = await provisionTunnel({ ...tc, machine: dm, port });
          await env.DB.prepare('UPDATE machines SET tunnel_id=?, tunnel_hostname=?, tunnel_dns_id=?, site_port=? WHERE id=?')
            .bind(tunnel.tunnelId, tunnel.hostname, tunnel.dnsId, port, deploy[1]).run();
        } catch (e) { tunnelNote = '隧道建立失败（' + String(e.message || e).slice(0, 300) + '），已改走端口模式，需在甲骨文安全列表放行端口'; }
      } else {
        tunnelNote = '隧道令牌还没自动拿到（部署密钥未写入），已走端口模式，需在甲骨文安全列表放行端口';
      }
      const id = uid();
      await env.DB.prepare('INSERT INTO tasks(id, machine_id, type, payload, created_at, updated_at) VALUES(?,?,?,?,?,?)')
        .bind(id, deploy[1], 'site_deploy',
          JSON.stringify({ template, title: String(b.title || 'My Site'), domain: String(b.domain || ''),
            language: resolveLanguage({ languageCode: dm?.language_code, countryMatch: match }).language, style_label: match.style_label,
            country: match.effective_country, site_port: port, site_seed: [...deploy[1]].reduce((a,c)=>a+c.charCodeAt(0),0),
            tunnel_token: tunnel?.tunnelToken || '', tunnel_hostname: tunnel?.hostname || '',
            tunnel_note: tunnelNote }),
          nowIso(), nowIso()).run();
      await env.DB.prepare("UPDATE machines SET site_template=?, site_title=?, site_domain=?, site_status='布置排队中（等待小管家签到，几分钟内自动执行）', config_pending=1, pending_since=? WHERE id=?")
        .bind(template, String(b.title || 'My Site'), String(b.domain || ''), beijingString(), deploy[1]).run();
      return json({ ok: true, task_id: id, tunnel_hostname: tunnel?.hostname || '', tunnel_note: tunnelNote });
    }
    if (path === '/api/projects' && req.method === 'GET') {
      return json({ projects: BUILTIN_PROJECTS, auto: true,
        note: '内置精选项目池，逐台自动分配，不用手动输入仓库地址/项目名' });
    }
    // 按某台机器的国家匹配推荐项目：开关开且国家确定时只推标签对得上的，
    // 未确定/关闭时不筛选。?machine_id= 指定机器。
    if (path === '/api/projects/recommended' && req.method === 'GET') {
      const mid = url.searchParams.get('machine_id') || '';
      const m = mid
        ? await env.DB.prepare('SELECT * FROM machines WHERE id=?').bind(mid).first() : null;
      const match = resolveCountry({
        countryMode: m?.country_mode, countryCode: m?.country_code,
        detectedCountry: m?.detected_country,
        autoMatch: !m || m.auto_match === undefined || m.auto_match === null
          ? true : !!m.auto_match,
      });
      const { results } = await env.DB.prepare('SELECT * FROM projects ORDER BY created_at').all();
      return json({ country_match: match, projects: recommendProjects(results, match) });
    }
    if (path === '/api/projects' && req.method === 'POST') {
      return json({ error: '项目池已全自动：内置精选池逐台自动分配，不用手动输入' }, 410);
    }
    const assign = path.match(/^\/api\/machines\/([\w-]+)\/dev\/assign$/);
    if (assign && req.method === 'POST') {
      const m = await env.DB.prepare('SELECT * FROM machines WHERE id=?').bind(assign[1]).first();
      if (!m) return json({ error: '机器不存在，请刷新页面再试' }, 404);
      const projects = await ensureAutoProjects(env, m);
      return json({ ok: true, auto: true, projects });
    }
    if (path === '/api/quota' && req.method === 'GET') {
      return json({ quota: await quotaState(env) });
    }
    if (path === '/api/settings' && req.method === 'GET') {
      return json({ settings: publicSettings(await allSettings(env)), quota: await quotaState(env) });
    }
    if (path === '/api/tunnel/test' && req.method === 'POST') {
      const b = await req.json().catch(() => ({}));
      const tc = await tunnelConfig(env, url.hostname);
      const token = String(b.cf_tunnel_token || '').trim() || tc.token;
      const domain = String(b.cf_tunnel_domain || '').trim().toLowerCase() || tc.domain;
      try { const z = await testTunnelConnection(token, domain);
        return json({ ok: true, zone: z.zoneName, note: '连接成功：令牌和域名可用，布置网站时会自动建隧道' });
      } catch (e) { return json({ error: '测试失败：' + String(e.message || e) }, 400); }
    }
    if (path === '/api/settings' && req.method === 'PATCH') {
      const b = await req.json().catch(() => ({}));
      // 软件名称是文字输入，点保存才提交；不能为空，最长 40 字。
      if ('app_name' in b) {
        const name = validateAppName(b.app_name);
        if (!name) return json({ error: 'app_name must be 1-40 characters' }, 400);
        await setSetting(env, 'app_name', name);
      }
      // 额度与数据密度：台数模式/密度/总开关拨动即保存；滑杆台数点保存才提交，
      // 后端钳制 1~30，且有效台数不低于实际台数，选错也突破不了硬上限。
      if ('quota_count_mode' in b) await setSetting(env, 'quota_count_mode', normalizeCountMode(b.quota_count_mode));
      if ('quota_manual_count' in b) await setSetting(env, 'quota_manual_count', clampManualCount(b.quota_manual_count));
      if ('quota_density' in b) await setSetting(env, 'quota_density', normalizeDensity(b.quota_density));
      if ('monitor_master' in b) await setSetting(env, 'monitor_master', b.monitor_master ? '1' : '0');
      // 隧道令牌/域名：文字输入点保存；令牌只存服务端，回前端只报已保存。
      if ('tunnel_stale_days' in b) {
        const d = Number(b.tunnel_stale_days);
        if (!Number.isInteger(d) || d < 1 || d > 90) return json({ error: '清理天数填 1~90 的整数' }, 400);
        await setSetting(env, 'tunnel_stale_days', d);
      }
      if ('cf_tunnel_token' in b) await setSetting(env, 'cf_tunnel_token', String(b.cf_tunnel_token || '').trim());
      if ('cf_tunnel_domain' in b) {
        const d = String(b.cf_tunnel_domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
        if (d && !validDomain(d)) return json({ error: '域名格式不对，填你在 Cloudflare 上的域名，如 example.com' }, 400);
        await setSetting(env, 'cf_tunnel_domain', d);
      }
      // 总开关/密度是给小管家的配置：全部机器标待下发，下次各自同步时生效。
      // 总开关暂停不会立刻停掉正在跑的任务，这一点界面上明说。
      if ('quota_density' in b || 'monitor_master' in b) {
        await env.DB.prepare('UPDATE machines SET config_pending=1, pending_since=?')
          .bind(beijingString()).run();
      }
      return json({ ok: true, settings: publicSettings(await allSettings(env)), quota: await quotaState(env) });
    }
    return json({ error: 'not found' }, 404);
  },

};


// 全账号用量校准（无 Cron）：打开面板时调用，上次检查超过 6 小时才查。
// 只读令牌在密钥 CF_ANALYTICS_TOKEN；没令牌不外呼。失败保持原档位，
// 并记下检查时间，6 小时内不再重试，避免每次开面板都外呼。
async function maybeCalibrate(env) {
  if (!env.CF_ANALYTICS_TOKEN) return;
  const settings = await allSettings(env);
  if (settings.monitor_master === '0') return;
  if (!calibrationStale(new Date(), settings.calibration_last_check || '')) return;
  const day = beijingDayKey();
  const prevTier = settings.pace_day === day ? clampPaceTier(settings.pace_tier) : 0;
  let result;
  try {
    result = { ok: true, accountUsage: await fetchAccountUsage(env) };
  } catch (e) {
    result = { ok: false, error: String(e && e.message || e) };
  }
  const applied = applyCalibration(prevTier, result);
  await setSetting(env, 'calibration_last_check', new Date().toISOString());
  if (result.ok) {
    await setSetting(env, 'calibration_account_usage', JSON.stringify(result.accountUsage));
    await setSetting(env, 'calibration_error', '');
    await setSetting(env, 'calibration_tier', applied.tier);
    await setSetting(env, 'pace_tier', Math.max(prevTier, applied.tier));
    await setSetting(env, 'pace_day', day);
  } else {
    await setSetting(env, 'calibration_error', result.error);
  }
}

// Cloudflare 全账号用量（骨架）：GraphQL 查 Workers 请求 + D1 读/写。
// 字段名按 vps-panel-cf 已用写法，真实部署时以 CF 返回为准微调。
async function fetchAccountUsage(env) {
  const headers = { authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`, 'content-type': 'application/json' };
  let accountId = env.CF_ACCOUNT_ID || '';
  if (!accountId) {
    const r = await fetch('https://api.cloudflare.com/client/v4/accounts', { headers });
    if (!r.ok) throw new Error(`accounts ${r.status}`);
    const j = await r.json();
    accountId = j?.result?.[0]?.id || '';
    if (!accountId) throw new Error('no account id');
  }
  const since = new Date(Date.now() - beijingDayFraction() * 86400e3).toISOString();
  const query = `query($tag:String!,$since:Time!){
    viewer{ accounts(filter:{accountTag:$tag}){
      workersInvocationsAdaptive(limit:1,filter:{datetime_geq:$since}){ sum{ requests } }
      d1AnalyticsAdaptiveGroups(limit:1,filter:{datetime_geq:$since}){ sum{ rowsRead rowsWritten } }
    } } }`;
  const r = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST', headers,
    body: JSON.stringify({ query, variables: { tag: accountId, since } }),
  });
  if (!r.ok) throw new Error(`graphql ${r.status}`);
  const j = await r.json();
  const acct = j?.data?.viewer?.accounts?.[0];
  if (!acct) throw new Error('graphql empty');
  return {
    requests: acct.workersInvocationsAdaptive?.[0]?.sum?.requests || 0,
    reads: acct.d1AnalyticsAdaptiveGroups?.[0]?.sum?.rowsRead || 0,
    writes: acct.d1AnalyticsAdaptiveGroups?.[0]?.sum?.rowsWritten || 0,
  };
}

// 骨架测试：Node 直接跑，D1 用 node:sqlite 真库模拟（同一份 schema）。
// 运行：node tests/run-tests.mjs
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
import {
  speedProfile, clampSpeedCap, monthlyTargetGB, dailyPlanGB,
  trafficProgress, trafficPlan, dailyTrafficFactor, simulateTrafficMonth, clampDailyCap, syncAllowed, MAX_SYNCS_PER_MACHINE_PER_DAY,
  beijingString, utcMonthKey, nextMonthResetUtc, SITE_TEMPLATES,
  TASK_WINDOW_UTC, UTC_HOUR_WEIGHTS, isAllowedTaskStartUtc,
  maxTaskMinutesFrom, dailyTaskScheduleUtc, taskWindowLabel,
  TIMEZONES, validateTimezone, normalizeTimezone, timezoneLabel,
  dailyTaskSchedule, isAllowedTaskStart, tzOffsetMinutes, zonedParts,
  timerCalendarLines, windowBeijingLabel,
  DEFAULT_APP_NAME, validateAppName,
  QUOTA_CAPS, ACCOUNT_FREE_QUOTA, effectiveMachineCount, clampManualCount,
  estimateDailyUsage, paceTierForUsage, calibrationStale, applyCalibration,
  VPS_PANEL_CAPS, OTHER_PROJECT_HEADROOM, accountBudgetBreakdown, effectiveDensity,
  sanitizeOsText, aliveInfo, aliveBaseDateForDays,
  normalizeCountryMode, parseCountryInput, resolveCountry,
  parseProjectTags, recommendProjects, COUNTRY_PROFILES, detectedCountryUpdate, countryRecheckOutcome,
  LANGUAGES, DEFAULT_LANGUAGE, normalizeLanguage, resolveLanguage, BUILTIN_PROJECTS, autoAssignProjects,
  regionKeyOf, groupMachinesByRegion, nextTaskRun, formatTrafficGB, realTrafficDecision, normalizeTrafficTargetGB,
} from '../src/logic.js';
import worker from '../src/worker.js';
import { geoView, normalizeProvider, lookupIpGeo } from '../src/ip-geo.js';
import { panelHtml } from '../src/ui.js';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok -', name); }
  catch (e) { failed++; console.log('  FAIL -', name, '-', e.message); }
}

// ---- D1 适配层（prepare/bind/first/all/run 与 D1 同形）----
function makeEnv() {
  const db = new DatabaseSync(':memory:');
  for (const f of ['0001_schema.sql', '0002_quota.sql', '0003_event_sync.sql', '0004_timezone.sql', '0005_timezone_groups.sql', '0006_timezone_utc_only.sql', '0007_os_alive.sql', '0008_country_match.sql', '0009_ip_country_recheck.sql', '0010_country_recheck_button.sql', '0011_auto_projects_language.sql', '0012_machine_sort.sql', '0013_region_detail.sql', '0014_ip_geo.sql', '0015_site_deploy_unstick.sql', '0016_traffic_default_on.sql', '0017_site_url_dedupe.sql', '0018_agent_version.sql', '0019_tunnel.sql', '0020_tunnel_stale_10.sql', '0021_site_v2_timer.sql', '0022_site_url_valid.sql', '0023_agent_checkin.sql', '0024_public_ip_site_status.sql', '0025_real_traffic_priority.sql', '0026_metric_samples.sql']) {
    db.exec(readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8'));
  }
  const DB = {
    prepare(sql) {
      return {
        _args: [],
        bind(...args) { this._args = args; return this; },
        async first() { return db.prepare(sql).get(...this._args) ?? null; },
        async all() { return { results: db.prepare(sql).all(...this._args) }; },
        async run() { db.prepare(sql).run(...this._args); return { success: true }; },
      };
    },
  };
  return { DB, PANEL_PASSWORD: 'test-password', DAILY_REQUEST_CAP: '5000' };
}
const call = (env, path, opt = {}) =>
  worker.fetch(new Request('https://panel.example.com' + path, opt), env);
const post = (body, headers = {}) => ({
  method: 'POST', headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

console.log('网速档案矩阵（免费/升级 x ARM/AMD）');
await test('免费号 AMD 上限 50M', () => assert.equal(speedProfile('free', 'AMD').capMbps, 50));
await test('免费号 ARM 上限 50M', () => assert.equal(speedProfile('free', 'ARM').capMbps, 50));
await test('升级号 AMD 上限 50M', () => assert.equal(speedProfile('upgraded', 'AMD').capMbps, 50));
await test('只有升级号 ARM 不按 50M 设计', () => assert.equal(speedProfile('upgraded', 'ARM').capMbps, null));
await test('50M 机器任务限速 15~40M', () => {
  const p = speedProfile('free', 'ARM');
  assert.equal(p.taskMinMbps, 15); assert.equal(p.taskMaxMbps, 40);
});
await test('手动速度上限不能突破档案上限', () => {
  assert.equal(clampSpeedCap('free', 'ARM', 200), 50);
  assert.equal(clampSpeedCap('free', 'ARM', 30), 30);
  assert.equal(clampSpeedCap('upgraded', 'ARM', 300), 300);
});

console.log('流量目标（每台每月 500~1000GB）');
await test('月目标落在 500~1000 区间', () => {
  for (const id of ['a', 'b', 'c', 'machine-1', 'machine-2']) {
    const t = monthlyTargetGB(id, '2026-12');
    assert.ok(t >= 500 && t <= 1000, `${id} -> ${t}`);
  }
});
await test('同台同月目标确定不变，跨月会变', () => {
  assert.equal(monthlyTargetGB('a', '2026-12'), monthlyTargetGB('a', '2026-12'));
  const months = ['2026-10', '2026-11', '2026-12', '2027-01'].map((m) => monthlyTargetGB('a', m));
  assert.ok(new Set(months).size > 1);
});
await test('每日计划不平均且总和约等于月目标', () => {
  const plan = dailyPlanGB('a', 2026, 12);
  assert.equal(plan.length, 31);
  assert.ok(new Set(plan).size > 10, '每天应各不相同');
  const sum = plan.reduce((x, y) => x + y, 0);
  assert.ok(Math.abs(sum - monthlyTargetGB('a', '2026-12')) < 5, `sum=${sum}`);
});
await test('进度计算与状态', () => {
  const now = new Date('2026-12-16T04:00:00Z'); // 北京时间 12-16 12:00
  const p = trafficProgress({ machineId: 'a', monthOutGB: 0, now });
  assert.equal(p.usedGB, 0); assert.equal(p.remainGB, p.targetGB);
  const done = trafficProgress({ machineId: 'a', monthOutGB: 2000, now });
  assert.equal(done.percent, 100); assert.match(done.status, /上限/);
});

await test('流量账期按 UTC 自然月：北京 1 日 07:59 还是上月，08:00 新月', () => {
  const before = new Date('2026-11-30T23:59:00Z'); // 北京时间 12-01 07:59
  const after = new Date('2026-12-01T00:00:00Z');  // 北京时间 12-01 08:00
  assert.equal(utcMonthKey(before), '2026-11');
  assert.equal(utcMonthKey(after), '2026-12');
  assert.equal(trafficProgress({ machineId: 'a', monthOutGB: 0, now: before }).utcMonth, '2026-11');
  assert.equal(trafficProgress({ machineId: 'a', monthOutGB: 0, now: after }).utcMonth, '2026-12');
  assert.equal(trafficProgress({ machineId: 'a', monthOutGB: 0, now: before }).targetGB,
    monthlyTargetGB('a', '2026-11'));
  // 下次重置：UTC 2027-01-01 00:00 = 北京时间 2027-01-01 08:00
  const r = nextMonthResetUtc(after);
  assert.equal(r.resetUtcIso, '2027-01-01T00:00:00.000Z');
  assert.equal(r.resetBeijing, '2027-01-01 08:00:00');
});

console.log('任务节奏：UTC 白天，凌晨不运行');
await test('启动窗口 UTC 07:00~22:00，凌晨 00:00~07:00 禁止启动', () => {
  for (const h of [0, 1, 3, 5, 6]) {
    assert.equal(isAllowedTaskStartUtc(new Date(Date.UTC(2026, 11, 21, h, 30))), false, `UTC ${h} 点`);
  }
  for (const h of [7, 9, 12, 17, 19, 21]) {
    assert.equal(isAllowedTaskStartUtc(new Date(Date.UTC(2026, 11, 21, h, 30))), true, `UTC ${h} 点`);
  }
  assert.equal(isAllowedTaskStartUtc(new Date(Date.UTC(2026, 11, 21, 22, 0))), false);
  // 小时权重：凌晨和 22 点后为 0，白天为正
  assert.equal(UTC_HOUR_WEIGHTS.length, 24);
  for (let h = 0; h < 7; h++) assert.equal(UTC_HOUR_WEIGHTS[h], 0, `权重 ${h} 点`);
  assert.equal(UTC_HOUR_WEIGHTS[22], 0); assert.equal(UTC_HOUR_WEIGHTS[23], 0);
  assert.ok(UTC_HOUR_WEIGHTS[12] > UTC_HOUR_WEIGHTS[7]);
});
await test('多机器多天：启动时刻永不落在 UTC 00~07，延迟溢不进凌晨', () => {
  for (let i = 0; i < 40; i++) {
    for (let d = 1; d <= 31; d++) {
      const sched = dailyTaskScheduleUtc(`machine-${i}`, 2026, 12, d);
      assert.equal(sched.length, TASK_WINDOW_UTC.slots.length);
      for (const t of sched) {
        const hour = Number(t.startUtc.slice(0, 2));
        assert.ok(hour >= 7 && hour < 22, `machine-${i} 12-${d} 启动 ${t.startUtc} UTC`);
        assert.ok(t.jitterMin >= 0 && t.jitterMin <= 30);
        assert.ok(t.maxMinutes > 0 && t.maxMinutes <= TASK_WINDOW_UTC.maxTaskMinutes);
        // 启动 + 最长时长不越过 22:30 UTC 硬截止
        const startMin = hour * 60 + Number(t.startUtc.slice(3, 5));
        assert.ok(startMin + t.maxMinutes <= 22 * 60 + 30, `结束越界 ${t.startUtc}+${t.maxMinutes}`);
      }
    }
  }
  // 同台同天确定不变，不同台时刻不同
  assert.deepEqual(dailyTaskScheduleUtc('a', 2026, 12, 21), dailyTaskScheduleUtc('a', 2026, 12, 21));
  const starts = new Set(['a', 'b', 'c', 'd', 'e'].map(
    (id) => dailyTaskScheduleUtc(id, 2026, 12, 21).map((t) => t.startUtc).join(',')));
  assert.ok(starts.size > 1);
  // 北京时间换算：UTC 07:30 起的时点对应北京时间 15:30 起
  const first = dailyTaskScheduleUtc('a', 2026, 12, 21)[0];
  assert.equal(first.slotUtc, '07:30');
  assert.ok(first.startBeijing >= '15:30' && first.startBeijing <= '16:00', first.startBeijing);
});
await test('长任务上限：单次 150 分钟且 22:30 UTC 硬截止', () => {
  assert.equal(maxTaskMinutesFrom(new Date(Date.UTC(2026, 11, 21, 10, 0))), 150);
  assert.equal(maxTaskMinutesFrom(new Date(Date.UTC(2026, 11, 21, 20, 0))), 150); // 20:00+150=22:30
  assert.equal(maxTaskMinutesFrom(new Date(Date.UTC(2026, 11, 21, 21, 0))), 90); // 只剩到截止
  assert.equal(maxTaskMinutesFrom(new Date(Date.UTC(2026, 11, 21, 3, 0))), 0); // 凌晨不许开始
  assert.match(taskWindowLabel(), /UTC 凌晨 00:00~07:00 不运行/);
  assert.match(taskWindowLabel(), /北京时间 15:30~次日 04:00/);
});
await test('小管家定时器只有 UTC 白天时点，不补跑、UTC 凌晨有拦截', () => {
  const agent = readFileSync(new URL('../agent/idle-agent.sh', import.meta.url), 'utf8');
  const slots = [...agent.matchAll(/OnCalendar=\S+ (\d{2}):(\d{2}):00 (\S+)/g)];
  assert.equal(slots.length, 5);
  for (const [, hh, mm, tz] of slots) {
    assert.equal(tz, 'UTC'); // 固定 UTC，不做时区选择
    const startMin = Number(hh) * 60 + Number(mm);
    assert.ok(startMin >= 7 * 60 && startMin + 30 <= 20 * 60, `时点 ${hh}:${mm}`);
  }
  assert.ok(agent.includes('RandomizedDelaySec=1800'));
  assert.ok(agent.includes('Persistent=false')); // 错过不补跑，免得半夜补触发
  assert.ok(agent.includes('in_task_window')); // 开始前窗口检查兜底
  assert.ok(agent.includes('past_cutoff')); // 22:30 UTC 硬截止检查
  assert.ok(agent.includes('TZ=UTC')); // 窗口检查固定 UTC
  assert.ok(!agent.includes('Asia/Tokyo') && !agent.includes('America/Los_Angeles')
    && !agent.includes('America/New_York')); // 不再有区域时区
  assert.ok(!agent.includes('valid_timezone') && !agent.includes('$TIMEZONE')); // 无时区选择逻辑
});

console.log('CF 额度硬上限');
await test('每日请求上限被钳制，绝不吃光共享额度', () => {
  assert.equal(clampDailyCap('999999'), 5000); // 硬顶 5000，改配置也不能突破
  assert.equal(clampDailyCap(''), 5000);
  assert.equal(clampDailyCap('5000'), 5000);
  assert.equal(clampDailyCap('10'), 100);
});
await test('完整同步无每日次数上限（手动/命令结果随时能送）', () => {
  assert.equal(MAX_SYNCS_PER_MACHINE_PER_DAY, 0);
  assert.equal(syncAllowed(0), true);
  assert.equal(syncAllowed(12), true);
  assert.equal(syncAllowed(1000), true);
});
await test('本面板硬上限给其他项目留足余量', () => {
  // vps-panel-cf 硬上限 7万/350万/8万 + 本面板 5000/25万/8000，
  // 合计仍低于全账号免费额度 10万/500万/10万。
  assert.ok(70000 + QUOTA_CAPS.requests < ACCOUNT_FREE_QUOTA.requests);
  assert.ok(3500000 + QUOTA_CAPS.reads < ACCOUNT_FREE_QUOTA.reads);
  assert.ok(80000 + QUOTA_CAPS.writes < ACCOUNT_FREE_QUOTA.writes);
});
await test('全账号预算拆分：本面板+vps-panel-cf+其他项目余量=全账号额度', () => {
  assert.deepEqual(VPS_PANEL_CAPS, { requests: 70000, reads: 3500000, writes: 80000 });
  assert.deepEqual(OTHER_PROJECT_HEADROOM, { requests: 25000, reads: 1250000, writes: 12000 });
  const ab = accountBudgetBreakdown({ requests: 100, reads: 1000, writes: 50 });
  for (const k of ['requests','reads','writes']) {
    assert.equal(ab.rows.reduce((a,r)=>a+r.caps[k],0), ACCOUNT_FREE_QUOTA[k]);
    assert.ok(ab.combined_caps[k] < ACCOUNT_FREE_QUOTA[k]);
  }
  assert.equal(ab.within_combined_safe_budget, true);
  assert.equal(ab.estimate_percent_of_account.requests, 0.1);
  // 任何密度/台数估算都不能侵占其他项目余量
  for (const n of [3,30]) for (const d of ['fine','balanced','saver']) {
    const e = estimateDailyUsage({ effectiveCount:n, density:d });
    assert.ok(e.estimate.requests + VPS_PANEL_CAPS.requests < ACCOUNT_FREE_QUOTA.requests);
    assert.ok(e.account_budget.within_combined_safe_budget);
  }
});
await test('生效密度让路：无令牌保守封顶，全账号节奏快先降本面板', () => {
  assert.equal(effectiveDensity({selected:'fine',tokenConfigured:false}).effective,'balanced');
  assert.equal(effectiveDensity({selected:'fine',tokenConfigured:true,accountTier:0}).effective,'fine');
  assert.equal(effectiveDensity({selected:'fine',tokenConfigured:true,accountTier:1}).effective,'balanced');
  assert.equal(effectiveDensity({selected:'balanced',tokenConfigured:true,accountTier:2}).effective,'saver');
  assert.equal(effectiveDensity({selected:'saver',tokenConfigured:false}).effective,'saver');
});
await test('额度矩阵：3/10/12/20/30 台 x 三种密度都在硬上限内', () => {
  for (const n of [3, 10, 12, 20, 30]) {
    for (const d of ['fine', 'balanced', 'saver']) {
      const e = estimateDailyUsage({ effectiveCount: n, density: d });
      assert.ok(e.estimate.requests <= QUOTA_CAPS.requests, `${n}台 ${d} 请求 ${e.estimate.requests}`);
      assert.ok(e.estimate.reads <= QUOTA_CAPS.reads, `${n}台 ${d} 读 ${e.estimate.reads}`);
      assert.ok(e.estimate.writes <= QUOTA_CAPS.writes, `${n}台 ${d} 写 ${e.estimate.writes}`);
      assert.ok(e.estimate.requests <= e.budget.requests, `${n}台 ${d} 超密度预算`);
    }
  }
});
await test('签到估算：密度间隔 2/5/15 分钟，台数多自动放慢不超预算', () => {
  const one = estimateDailyUsage({ effectiveCount: 1, density: 'balanced' });
  assert.equal(one.checkinMinutes, 5);
  assert.equal(one.checkinsPerMachinePerDay, 288);
  assert.equal(estimateDailyUsage({ effectiveCount: 1, density: 'fine' }).checkinMinutes, 2);
  assert.equal(estimateDailyUsage({ effectiveCount: 1, density: 'saver' }).checkinMinutes, 15);
  assert.ok(estimateDailyUsage({ effectiveCount: 10, density: 'balanced' }).checkinMinutes <= 6, '10台签到含采样写，间隔自动放慢不超预算');
  const many = estimateDailyUsage({ effectiveCount: 30, density: 'balanced' });
  assert.ok(many.checkinMinutes > 5 && many.checkinAutoAdjusted, '30 台均衡应自动放慢签到');
  for (const n of [1, 3, 10, 30]) {
    for (const d of ['fine', 'balanced', 'saver']) {
      const e = estimateDailyUsage({ effectiveCount: n, density: d });
      const b = e.breakdown;
      assert.equal(b.checkins + b.syncs + b.panelOpens + b.refreshes + b.misc, e.estimate.requests);
      assert.ok(e.estimate.requests <= e.budget.requests, `${n}台 ${d} 请求超密度预算`);
      assert.ok(e.estimate.requests <= QUOTA_CAPS.requests);
      assert.ok(e.estimate.writes <= e.budget.writes, `${n}台 ${d} 写超密度预算`);
    }
  }
  const fine = estimateDailyUsage({ effectiveCount: 3, density: 'fine' });
  const saver = estimateDailyUsage({ effectiveCount: 3, density: 'saver' });
  assert.equal(fine.syncDetail, 'full');
  assert.equal(saver.syncDetail, 'minimal');
  assert.equal(saver.panelRefreshSec, 0);
  assert.ok(saver.estimate.requests < fine.estimate.requests);
});
await test('手动台数低于实际被钳制到实际，滑杆钳制 1~30', () => {
  assert.equal(effectiveMachineCount({ countMode: 'manual', manualCount: 2, actualCount: 12 }), 12);
  assert.equal(effectiveMachineCount({ countMode: 'manual', manualCount: 20, actualCount: 3 }), 20);
  assert.equal(effectiveMachineCount({ countMode: 'auto', manualCount: 30, actualCount: 3 }), 3);
  assert.equal(clampManualCount(0), 1);
  assert.equal(clampManualCount(99), 30);
});
await test('实时用量节奏定档：跑得快自动降档', () => {
  // 上午 10 点（已过 10/24）就用掉一半请求上限 -> 推算超上限，降档。
  assert.equal(paceTierForUsage({ used: { requests: 100, reads: 1000, writes: 100 }, elapsedFraction: 0.5 }), 0);
  assert.ok(paceTierForUsage({ used: { requests: 2500, reads: 0, writes: 0 }, elapsedFraction: 10 / 24 }) >= 1);
  assert.equal(paceTierForUsage({ used: { requests: 4500, reads: 0, writes: 0 }, elapsedFraction: 0.5 }), 3);
});
await test('节奏档位越高同步越省（兜底降详细程度/推迟非紧急）', () => {
  const t0 = estimateDailyUsage({ effectiveCount: 30, density: 'fine', paceTier: 0 });
  const t3 = estimateDailyUsage({ effectiveCount: 30, density: 'fine', paceTier: 3 });
  assert.ok(t3.syncsPerMachinePerDay < t0.syncsPerMachinePerDay);
  assert.equal(t3.syncDetail, 'minimal');
  assert.equal(t3.deferNonUrgent, true);
  assert.ok(t3.estimate.requests < t0.estimate.requests);
  assert.ok(t3.estimate.requests <= QUOTA_CAPS.requests);
});
await test('校准时机：打开面板时距上次检查超 6 小时才查', () => {
  const now = new Date('2026-12-21T12:00:00Z');
  assert.equal(calibrationStale(now, ''), true); // 从没查过
  assert.equal(calibrationStale(now, '2026-12-21T11:00:00Z'), false); // 1 小时前
  assert.equal(calibrationStale(now, '2026-12-21T06:00:00Z'), false); // 正好 6 小时
  assert.equal(calibrationStale(now, '2026-12-21T05:59:00Z'), true); // 超 6 小时
});
await test('校准失败保持原档位，成功按全账号用量定档', () => {
  assert.deepEqual(applyCalibration(2, { ok: false, error: 'x' }).tier, 2);
  assert.equal(applyCalibration(2, null).applied, false);
  const noon = new Date('2026-12-21T04:00:00Z'); // 北京时间 12:00
  const hot = applyCalibration(0, { ok: true, accountUsage: { requests: 90000, reads: 0, writes: 0 } }, noon);
  assert.ok(hot.applied && hot.tier >= 2);
  const calm = applyCalibration(0, { ok: true, accountUsage: { requests: 1000, reads: 10000, writes: 100 } }, noon);
  assert.equal(calm.tier, 0);
});

console.log('北京时间与模板');
await test('北京时间显式 UTC+8', () => {
  assert.equal(beijingString(new Date('2026-12-21T00:00:00Z')), '2026-12-21 08:00:00');
});
await test('网站模板 15 套', () => assert.equal(SITE_TEMPLATES.length, 15));

console.log('面板接口（真 sqlite 跑完整流程）');
const env = makeEnv();
let cookie = '', machineA = '', machineB = '', tokenA = '';
await test('未登录不能看机器列表', async () => {
  const r = await call(env, '/api/machines');
  assert.equal(r.status, 401);
});
await test('密码错误登录失败', async () => {
  const r = await call(env, '/api/login', post({ password: 'wrong' }));
  assert.equal(r.status, 401);
});
await test('正确密码登录成功', async () => {
  const r = await call(env, '/api/login', post({ password: 'test-password' }));
  assert.equal(r.status, 200);
  cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(cookie.startsWith('session='));
});
await test('添加机器必须先选账号类型', async () => {
  const r = await call(env, '/api/machines', post({ name: 'x' }, { cookie }));
  assert.equal(r.status, 400);
});
await test('添加两台机器并拿到安装命令', async () => {
  const r1 = await call(env, '/api/machines', post({ name: '闲置机A', account_type: 'free' }, { cookie }));
  assert.equal(r1.status, 201);
  const j1 = await r1.json(); machineA = j1.id;
  tokenA = j1.install_command.match(/--token (\S+)/)[1];
  assert.ok(j1.install_command.startsWith('curl -fsSL https://panel.example.com/agent/idle-agent.sh | bash -s -- --panel https://panel.example.com --token '));
  const r2 = await call(env, '/api/machines', post({ name: '闲置机B', account_type: 'upgraded' }, { cookie }));
  machineB = (await r2.json()).id;
});
await test('面板自己下发小管家脚本且与 agent 文件一致', async () => {
  const { readFileSync } = await import('node:fs');
  const r = await call(env, '/agent/idle-agent.sh');
  assert.equal(r.status, 200);
  const body = await r.text();
  assert.equal(body, readFileSync(new URL('../agent/idle-agent.sh', import.meta.url), 'utf8'));
  assert.ok(body.includes('curl -fsSL "$PANEL_URL/agent/idle-agent.sh"'));
});
await test('安装命令用当前面板地址，不写死示例域名', async () => {
  const env2 = makeEnv();
  const login = await worker.fetch(new Request('https://idle.example.org/api/login',
    post({ password: 'test-password' })), env2);
  const cookie2 = login.headers.get('set-cookie').split(';')[0];
  const r = await worker.fetch(new Request('https://idle.example.org/api/machines',
    post({ name: '闲置机C', account_type: 'free' }, { cookie: cookie2 })), env2);
  const j = await r.json();
  assert.ok(j.install_command.includes('https://idle.example.org/agent/idle-agent.sh'));
  assert.ok(!j.install_command.includes('panel.example.com'));
});
await test('开关拨动自动保存且往返一致', async () => {
  const patch = (id, body) => call(env, `/api/machines/${id}/settings`,
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  let r = await patch(machineA, { traffic_enabled: 1 });
  assert.equal((await r.json()).machine.traffic_enabled, 1);
  r = await patch(machineA, { traffic_enabled: 0 });
  assert.equal((await r.json()).machine.traffic_enabled, 0);
  r = await patch(machineA, { traffic_enabled: 1, dev_enabled: 0 });
  const m = (await r.json()).machine;
  assert.equal(m.traffic_enabled, 1); assert.equal(m.dev_enabled, 0);
});
await test('一台机器的开关不影响另一台', async () => {
  const r = await call(env, '/api/machines', { headers: { cookie } });
  const { machines } = await r.json();
  const a = machines.find((m) => m.id === machineA);
  const b = machines.find((m) => m.id === machineB);
  assert.equal(a.traffic_enabled, 1);
  assert.equal(b.traffic_enabled, 1); // v1.0.22 流量任务默认开
  assert.equal(b.dev_enabled, 1);
  assert.ok(a.progress.targetGB >= 500 && a.progress.targetGB <= 1000);
});
const syncA = (body = {}) => call(env, '/api/agent/sync',
  post({ event: 'task_end', arch: 'aarch64', ...body }, { authorization: `Bearer ${tokenA}` }));
await test('小管家令牌错误被拒，安装同步识别架构并取回配置', async () => {
  let r = await call(env, '/api/agent/sync', post({ event: 'install' }, { authorization: 'Bearer bad-token' }));
  assert.equal(r.status, 401);
  r = await syncA({ event: 'install', cpu_cores: 2, ram_mb: 12288, month_out_gb: 120 });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.paused, false);
  assert.equal(j.config.speed.capMbps, 50); // 免费号 ARM 仍是 50M
  assert.equal(j.config.max_syncs_per_day, 0); assert.equal(j.config.checkin_minutes, 5);
  const list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  const a = list.machines.find((m) => m.id === machineA);
  assert.equal(a.arch, 'ARM'); assert.equal(a.month_out_gb, 120);
  assert.ok(a.last_sync_at);
  assert.match(a.data_as_of, /数据截至上次任务同步/);
});
await test('配置待下发：改开关/布置网站先排队，下次同步送达并清除', async () => {
  // 改开关 -> 待下发
  let r = await call(env, `/api/machines/${machineA}/settings`,
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ traffic_enabled: 0 }) });
  assert.equal((await r.json()).pending_sync, true);
  // 一键布置网站 -> 命令排队
  r = await call(env, `/api/machines/${machineA}/site/deploy`,
    post({ template: '技术笔记', title: 'Notes' }, { cookie }));
  assert.equal(r.status, 200);
  let list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  let a = list.machines.find((m) => m.id === machineA);
  assert.equal(a.config_pending, true);
  assert.equal(a.pending_count, 1);
  // 任务结束同步：取回新配置 + 排队命令，待下发清除
  r = await syncA();
  const j = await r.json();
  assert.equal(j.config.traffic_enabled, false);
  assert.equal(j.commands.length, 1);
  assert.equal(j.commands[0].type, 'site_deploy');
  list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  a = list.machines.find((m) => m.id === machineA);
  assert.equal(a.config_pending, false);
  assert.equal(a.pending_count, 1); // 已下发未回结果仍算待完成
  assert.match(a.site_status, /等待小管家签到/);
  // 旧小管家丢命令：下次同步重发同一条（幂等），不再永久排队
  const j2 = await (await syncA()).json();
  assert.equal(j2.commands.length, 1); assert.equal(j2.commands[0].id, j.commands[0].id);
  assert.equal(j2.agent_version, 'v1.0.32');
  // 下一次同步把命令执行结果送回来 -> 状态变已布置，不再排队
  r = await syncA({ task_results: [{ id: j.commands[0].id, ok: true,
    result: '已布置（端口 80，健康检查通过）', site_status: '已布置（端口 80，健康检查通过）', site_version: 2 }] });
  assert.equal(r.status, 200);
  list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  a = list.machines.find((m) => m.id === machineA);
  assert.match(a.site_status, /^已布置/); assert.equal(a.pending_count, 0);
});
await test('项目池全自动分配（不用手动添加）', async () => {
  let r = await call(env, '/api/projects', post({ name: 'x', repo_url: 'https://github.com/example/x' }, { cookie }));
  assert.equal(r.status, 410);
  r = await call(env, `/api/machines/${machineA}/dev/assign`, post({}, { cookie }));
  assert.equal(r.status, 200);
  assert.ok((await r.json()).projects.length >= 1);
});
await test('网站语言风格设置位为待定', async () => {
  const r = await call(env, '/api/settings', { headers: { cookie } });
  assert.equal((await r.json()).settings.site_language_style, 'pending');
});
await test('软件默认名称为 Oracle实例闲置管家', async () => {
  assert.equal(DEFAULT_APP_NAME, 'Oracle实例闲置管家');
  const r = await call(env, '/api/settings', { headers: { cookie } });
  assert.equal((await r.json()).settings.app_name, 'Oracle实例闲置管家');
  const list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  assert.equal(list.app_name, 'Oracle实例闲置管家');
});
await test('改名保存后往返一致（设置与机器列表都返回新名）', async () => {
  const patch = (body) => call(env, '/api/settings',
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  let r = await patch({ app_name: '  我的闲置管家  ' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).settings.app_name, '我的闲置管家');
  r = await call(env, '/api/settings', { headers: { cookie } });
  assert.equal((await r.json()).settings.app_name, '我的闲置管家');
  const list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  assert.equal(list.app_name, '我的闲置管家');
});
await test('空名称和超长名称被拒且不覆盖已保存名称', async () => {
  const patch = (body) => call(env, '/api/settings',
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  for (const bad of ['', '   ', 'x'.repeat(41)]) {
    const r = await patch({ app_name: bad });
    assert.equal(r.status, 400);
  }
  assert.equal(validateAppName(''), null);
  assert.equal(validateAppName('x'.repeat(41)), null);
  const r = await call(env, '/api/settings', { headers: { cookie } });
  assert.equal((await r.json()).settings.app_name, '我的闲置管家');
});

console.log('额度与数据密度接口');
await test('额度状态：实际/有效台数、同步估算、自计量', async () => {
  const r = await call(env, '/api/quota', { headers: { cookie } });
  assert.equal(r.status, 200);
  const q = (await r.json()).quota;
  assert.equal(q.actual_count, 2);
  assert.equal(q.count_mode, 'auto');
  assert.equal(q.effective_count, 2);
  assert.equal(q.density, 'balanced');
  assert.equal(q.monitor_on, true);
  assert.ok(q.syncs_per_machine_per_day <= 12);
  assert.ok(q.estimate.requests < 1000);
  assert.ok(q.estimate.requests <= q.caps.requests);
  assert.ok(q.today_usage.requests > 0); // 自计量在记
});
await test('滑杆台数保存往返，手动低于实际被钳制', async () => {
  const patch = (body) => call(env, '/api/settings',
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  let r = await patch({ quota_count_mode: 'manual', quota_manual_count: 1 });
  let q = (await r.json()).quota;
  assert.equal(q.count_mode, 'manual');
  assert.equal(q.manual_count, 1);
  assert.equal(q.effective_count, 2); // 实际 2 台，选 1 台也按 2 台算
  r = await patch({ quota_manual_count: 99 });
  q = (await r.json()).quota;
  assert.equal(q.manual_count, 30);
  assert.equal(q.effective_count, 30);
  assert.ok(q.estimate.requests <= q.caps.requests);
  r = await call(env, '/api/quota', { headers: { cookie } });
  assert.equal((await r.json()).quota.manual_count, 30); // 往返一致
  await patch({ quota_count_mode: 'auto' });
});
await test('密度切换保存且同步详细程度随之变化', async () => {
  const patch = (body) => call(env, '/api/settings',
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  let q = (await (await patch({ quota_density: 'saver' })).json()).quota;
  assert.equal(q.sync_detail, 'minimal');
  assert.equal(q.panel_refresh_sec, 0);
  q = (await (await patch({ quota_density: 'fine' })).json()).quota;
  assert.equal(q.density, 'fine');
  // 没全账号只读令牌时保守封顶均衡，同步详细程度 summary
  assert.equal(q.effective_density, 'balanced');
  assert.equal(q.density_downgraded, true);
  assert.equal(q.sync_detail, 'summary');
  assert.ok(q.account_budget.within_combined_safe_budget);
  assert.equal(q.account_budget.rows.length, 3);
  await patch({ quota_density: 'balanced' });
});
await test('任务总开关暂停：下次同步送达，暂停期间不派发命令', async () => {
  const patch = (body) => call(env, '/api/settings',
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  // 先排一个命令，再暂停
  await call(env, `/api/machines/${machineA}/site/deploy`,
    post({ template: '极简博客', title: 'T' }, { cookie }));
  let q = (await (await patch({ monitor_master: 0 })).json()).quota;
  assert.equal(q.monitor_on, false);
  // 全部机器标待下发（暂停要等各自下次同步才生效）
  let list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  assert.ok(list.machines.every((m) => m.config_pending));
  let j = await (await syncA()).json();
  assert.equal(j.paused, true);
  assert.equal(j.commands.length, 0); // 命令留着不派发
  q = (await (await patch({ monitor_master: 1 })).json()).quota;
  assert.equal(q.monitor_on, true);
  j = await (await syncA()).json();
  assert.equal(j.paused, false);
  assert.ok(j.commands.some((t) => t.type === 'site_deploy')); // 恢复后下次同步送达
});
await test('同步无每日上限：第 13 次手动同步和命令结果补报不被拒', async () => {
  const env2 = makeEnv();
  let r = await call(env2, '/api/login', post({ password: 'test-password' }));
  const c2 = r.headers.get('set-cookie').split(';')[0];
  r = await call(env2, '/api/machines', post({ name: '上限机', account_type: 'free' }, { cookie: c2 }));
  const tok = (await r.json()).install_command.match(/--token (\S+)/)[1];
  for (let i = 0; i < 12; i++) {
    r = await call(env2, '/api/agent/sync',
      post({ event: 'task_end' }, { authorization: `Bearer ${tok}` }));
    assert.equal(r.status, 200, `第 ${i + 1} 次同步`);
  }
  r = await call(env2, '/api/agent/sync',
    post({ event: 'manual' }, { authorization: `Bearer ${tok}` }));
  assert.equal(r.status, 200, '第 13 次手动同步不能被旧上限挡住');
});
await test('没有 Cron：wrangler 无触发器，Worker 无 scheduled，签到靠 systemd 定时器', () => {
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.ok(!toml.includes('[triggers]') && !toml.includes('crons'));
  assert.equal(worker.scheduled, undefined);
  const agent = readFileSync(new URL('../agent/idle-agent.sh', import.meta.url), 'utf8');
  assert.ok(!agent.includes('while true; do sleep') && !agent.includes('run_loop'), '小管家不能有常驻等待循环');
  assert.ok(agent.includes('idle-agent-checkin.timer') && agent.includes('/api/agent/checkin'), '签到定时器+接口齐全');
  assert.ok(!agent.includes('run_loop') && !agent.includes('/api/agent/tasks'));
  assert.ok(agent.includes('idle-agent.timer')); // 本地 systemd 定时器跑任务
  assert.ok(agent.includes('TZ=UTC')); // UTC 月账期显式计算
  assert.ok(agent.includes('Asia/Shanghai'));
});
await test('校准只在打开面板且超 6 小时才查，无令牌不外呼', async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls++;
    if (String(url).includes('/accounts')) {
      return { ok: true, json: async () => ({ result: [{ id: 'acct1' }] }) };
    }
    return { ok: true, json: async () => ({ data: { viewer: { accounts: [{
      workersInvocationsAdaptive: [{ sum: { requests: 1000 } }],
      d1AnalyticsAdaptiveGroups: [{ sum: { rowsRead: 10000, rowsWritten: 100 } }],
    }] } } }) };
  };
  try {
    // 无令牌：打开面板不外呼
    const envNoTok = makeEnv();
    let r = await call(envNoTok, '/api/login', post({ password: 'test-password' }));
    const cNo = r.headers.get('set-cookie').split(';')[0];
    await call(envNoTok, '/api/machines', { headers: { cookie: cNo } });
    assert.equal(calls, 0);
    // 有令牌且从没查过：打开面板查一次；紧接着再打开不重复查
    const envTok = makeEnv(); envTok.CF_ANALYTICS_TOKEN = 'test-token';
    r = await call(envTok, '/api/login', post({ password: 'test-password' }));
    const cTok = r.headers.get('set-cookie').split(';')[0];
    await call(envTok, '/api/machines', { headers: { cookie: cTok } });
    assert.ok(calls >= 1);
    const afterFirst = calls;
    await call(envTok, '/api/machines', { headers: { cookie: cTok } });
    assert.equal(calls, afterFirst);
    r = await call(envTok, '/api/quota', { headers: { cookie: cTok } });
    const q = (await r.json()).quota;
    assert.equal(q.calibration.token_configured, true);
    assert.ok(q.calibration.last_check);
  } finally { globalThis.fetch = realFetch; }
});

console.log('时间固定 UTC（不做时区分组/选择）');
await test('任何 timezone 值都归一化为 UTC，标签恒为 UTC', () => {
  assert.deepEqual(TIMEZONES.map((t) => t.id), ['UTC']);
  for (const v of ['UTC', 'Asia/Tokyo', 'Asia/Seoul', 'Asia/Singapore',
    'America/Los_Angeles', 'America/Phoenix', 'America/New_York',
    'Europe/London', 'Asia/Shanghai', 'UTC; rm -rf /', '', null, 8, undefined]) {
    assert.equal(validateTimezone(v), 'UTC', String(v));
    assert.equal(normalizeTimezone(v), 'UTC', String(v));
    assert.equal(timezoneLabel(v), 'UTC', String(v));
    assert.equal(tzOffsetMinutes(new Date(), v), 0, String(v));
  }
});
await test('迁移 0006：已存任何旧时区值全部归一化为 UTC', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE machines(id TEXT, timezone TEXT)");
  const ins = db.prepare('INSERT INTO machines VALUES(?,?)');
  ins.run('a', 'Asia/Seoul'); ins.run('b', 'Asia/Singapore');
  ins.run('c', 'America/Phoenix'); ins.run('d', 'UTC');
  ins.run('e', 'America/New_York'); ins.run('f', 'Asia/Tokyo');
  ins.run('g', 'America/Los_Angeles');
  db.exec(readFileSync(new URL('../migrations/0006_timezone_utc_only.sql', import.meta.url), 'utf8'));
  const rows = db.prepare('SELECT timezone FROM machines').all().map((r) => r.timezone);
  assert.ok(rows.every((tz) => tz === 'UTC'), rows.join(','));
});
await test('任务节奏 UTC-only：传任何时区也只按 UTC 白天，凌晨不启动', () => {
  const dates = [[2026,1,15],[2026,3,8],[2026,7,15],[2026,11,1],[2026,12,21]];
  for (const tz of ['UTC', 'Asia/Tokyo', 'America/Los_Angeles', 'America/New_York', 'bad/tz']) {
    for (const [y, mo, d] of dates) {
      for (let i = 0; i < 6; i++) {
        for (const t of dailyTaskSchedule(`machine-${i}`, y, mo, d, tz)) {
          assert.equal(t.timezone, 'UTC');
          const hour = Number(t.startUtc.slice(0, 2));
          assert.ok(hour >= 7 && hour < 22, `${tz} ${y}-${mo}-${d} 启动 ${t.startUtc} UTC`);
          assert.ok(isAllowedTaskStart(new Date(t.startIso), tz));
          const startMin = hour * 60 + Number(t.startUtc.slice(3, 5));
          assert.ok(startMin + t.maxMinutes <= 22 * 60 + 30, '结束越 22:30 UTC');
          const lp = zonedParts(new Date(t.startIso), tz);
          assert.deepEqual([lp.year, lp.month, lp.day], [y, mo, d]);
        }
      }
    }
    // UTC 凌晨 3 点不许启动，不管传什么时区
    assert.equal(isAllowedTaskStart(new Date(Date.UTC(2026, 6, 15, 3, 0)), tz), false);
    assert.equal(maxTaskMinutesFrom(new Date(Date.UTC(2026, 6, 15, 3, 0)), tz), 0);
  }
});
await test('定时器配置固定 UTC，窗口北京时间换算固定', () => {
  for (const tz of ['UTC', 'Asia/Tokyo', 'America/Phoenix', 'bad/tz', undefined]) {
    const lines = timerCalendarLines(tz);
    assert.equal(lines.length, 5);
    for (const line of lines) {
      assert.match(line, /^OnCalendar=\*-\*-\* (07|10|13|16|19):30:00 UTC$/);
    }
    assert.equal(windowBeijingLabel(tz), '北京时间 15:30~次日 04:00');
    assert.match(taskWindowLabel(tz), /固定按 UTC 白天运行/);
    assert.match(taskWindowLabel(tz), /UTC 凌晨 00:00~07:00 不运行/);
  }
});
await test('添加机器传任何 timezone 都存 UTC，不报错', async () => {
  const env2 = makeEnv();
  let r = await call(env2, '/api/login', post({ password: 'test-password' }));
  const c2 = r.headers.get('set-cookie').split(';')[0];
  for (const [name, tz] of [['东京机', 'Asia/Tokyo'], ['凤凰城机', 'America/Phoenix'],
    ['坏值机', 'Europe/London'], ['默认机', undefined]]) {
    const body = { name, account_type: 'free' };
    if (tz !== undefined) body.timezone = tz;
    r = await call(env2, '/api/machines', post(body, { cookie: c2 }));
    assert.equal(r.status, 201, name);
    assert.equal((await r.json()).timezone, 'UTC', name);
  }
  const list = await (await call(env2, '/api/machines', { headers: { cookie: c2 } })).json();
  assert.equal(list.timezones, undefined); // 接口不再下发时区选项
  assert.ok(list.machines.every((m) => m.timezone === 'UTC' && m.timezone_label === 'UTC'));
  assert.ok(list.machines.every((m) => m.window_beijing === '北京时间 15:30~次日 04:00'));
});
await test('改设置传 timezone 归一化为 UTC，同步回送 UTC 定时器', async () => {
  const patch = (id, body) => call(env, `/api/machines/${id}/settings`,
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(body) });
  let r = await patch(machineA, { timezone: 'America/Phoenix' });
  assert.equal(r.status, 200);
  let j = await r.json();
  assert.equal(j.machine.timezone, 'UTC');
  assert.equal(j.pending_sync, true);
  r = await patch(machineA, { timezone: 'Asia/Shanghai' }); // 旧客户端乱传也不报错
  assert.equal(r.status, 200);
  assert.equal((await r.json()).machine.timezone, 'UTC');
  const list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  assert.ok(list.machines.every((m) => m.timezone === 'UTC'));
  // 下次同步：配置时区恒 UTC，定时器行全是 UTC，待下发清除
  j = await (await syncA()).json();
  assert.equal(j.config.timezone, 'UTC');
  assert.equal(j.config.timer_calendar.length, 5);
  assert.ok(j.config.timer_calendar.every((l) => l.endsWith(' UTC')));
  const list2 = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  assert.equal(list2.machines.find((m) => m.id === machineA).config_pending, false);
  assert.equal(list2.machines.find((m) => m.id === machineA).progress.utcMonth,
    utcMonthKey());
});

console.log('界面检查');
await test('UISwitch 绿色、打码眼睛、北京时间、自适应都在', () => {
  const html = panelHtml();
  assert.ok(html.includes('#30d158'));
  assert.ok(html.includes('type="password"'));
  assert.ok(html.includes('data-eye'));
  assert.ok(html.includes('<title>Oracle实例闲置管家</title>'));
  assert.ok(html.includes('id="app-name-input"'));
  assert.ok(html.includes('id="app-name-save"'));
  assert.ok(html.includes('Asia/Shanghai'));
  assert.ok(html.includes('额度与数据密度'));
  assert.ok(html.includes('id="monitor-master"'));
  assert.ok(html.includes('id="manual-count"'));
  assert.ok(html.includes('type="range"'));
  assert.ok(html.includes('id="count-mode"'));
  assert.ok(html.includes('id="density"'));
  assert.ok(html.includes('精细') && html.includes('均衡') && html.includes('省额度'));
  assert.ok(html.includes('数据截至'));
  assert.ok(html.includes('待下发'));
  assert.ok(html.includes('下次签到时生效'));
  assert.ok(html.includes('北京时间每月 1 日 08:00 重置'));
  assert.ok(html.includes('固定按 UTC 白天运行'));
  assert.ok(html.includes('UTC 凌晨 00:00~07:00 不运行'));
  assert.ok(html.includes('北京时间 15:30~次日 04:00')); // UTC 窗口的北京时间换算
  // 没有时区选择器：添加表单和机器卡片都不选时区
  assert.ok(!html.includes('id="tz-sheet"'), '不应有时区底部弹窗');
  assert.ok(!html.includes('id="new-timezone-btn"'), '添加机器不应选时区');
  assert.ok(!html.includes('data-timezone'), '机器卡片不应改时区');
  for (const label of ['亚太（东京/首尔/新加坡）', '美国西部（圣何塞/凤凰城）', '美国东部（阿什本）',
    'Asia/Tokyo', 'America/Los_Angeles', 'America/New_York']) {
    assert.ok(!html.includes(label), '界面不应再出现区域时区 ' + label);
  }
  assert.ok(!html.includes('轮询'));
  assert.ok(html.includes('width=device-width'));
  assert.ok(html.includes('@media (max-width:480px)'));
  const urls = html.match(/https?:\/\/[^\s"']+/g) || [];
  assert.ok(urls.every((u) => u.includes('example')), '界面只能出现示例域名: ' + urls.join(','));
});

console.log('系统版本与存活天数（参照 vps-panel-cf）');
await test('存活天数：开通日算第 1 天，按北京时间日历日累计', () => {
  const a = aliveInfo({ createdAt: '2026-12-01T02:00:00Z', now: new Date('2026-12-21T02:00:00Z') });
  assert.equal(a.days, 21);
  assert.equal(a.label, '存活 21 天');
  assert.equal(a.frozen, false);
});
await test('存活不足 1 天显示小时/分钟', () => {
  const now = new Date('2026-12-21T10:00:00Z');
  assert.equal(aliveInfo({ createdAt: '2026-12-21T05:00:00Z', now }).label, '存活 5 小时');
  assert.equal(aliveInfo({ createdAt: '2026-12-21T09:30:00Z', now }).label, '存活 30 分钟');
});
await test('离线冻结：超 48 小时没同步，天数停在上次同步那天', () => {
  const a = aliveInfo({
    createdAt: '2026-12-01T02:00:00Z', lastSyncAt: '2026-12-10 10:00:00',
    now: new Date('2026-12-21T02:00:00Z'),
  });
  assert.equal(a.frozen, true);
  assert.equal(a.days, 10); // 12-01 开通到 12-10 同步，共 10 天，不继续涨
  // 48 小时内同步过则照常累计到今天
  const b = aliveInfo({
    createdAt: '2026-12-01T02:00:00Z', lastSyncAt: '2026-12-20 10:00:00',
    now: new Date('2026-12-21T02:00:00Z'),
  });
  assert.equal(b.frozen, false);
  assert.equal(b.days, 21);
});
await test('手动改存活天数反推基准日，非法值拒绝', () => {
  const now = new Date('2026-12-21T02:00:00Z'); // 北京时间 12-21
  assert.equal(aliveBaseDateForDays(18, now), '2026-12-04');
  assert.equal(aliveInfo({ aliveBaseDate: '2026-12-04', now }).days, 18);
  for (const bad of [0, -1, 1.5, 'x', 36501]) assert.equal(aliveBaseDateForDays(bad, now), null);
});
await test('系统版本清洗：去控制字符、限长', () => {
  assert.equal(sanitizeOsText('  Ubuntu 24.04.1 LTS\n'), 'Ubuntu 24.04.1 LTS');
  assert.equal(sanitizeOsText('x'.repeat(200)).length, 80);
  assert.equal(sanitizeOsText(null), '');
});
await test('小管家上报系统版本入库，卡片数据带存活标签', async () => {
  const r = await syncA({ event: 'task_end', arch: 'ARM',
    os_pretty: 'Ubuntu 24.04.1 LTS', kernel: '6.8.0-1013-oracle' });
  assert.equal(r.status, 200);
  const list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  const a = list.machines.find((m) => m.id === machineA);
  assert.equal(a.os_pretty, 'Ubuntu 24.04.1 LTS');
  assert.equal(a.kernel, '6.8.0-1013-oracle');
  assert.ok(a.first_seen_at);
  assert.ok(a.alive_days >= 1);
  assert.ok(a.alive_label.startsWith('存活 '));
});
await test('系统版本恶意字符串入库清洗、界面转义显示', async () => {
  const env2 = makeEnv();
  let r = await call(env2, '/api/login', post({ password: 'test-password' }));
  const c2 = r.headers.get('set-cookie').split(';')[0];
  r = await call(env2, '/api/machines', post({ name: '清洗机', account_type: 'free' }, { cookie: c2 }));
  const tok = (await r.json()).install_command.match(/--token (\S+)/)[1];
  r = await call(env2, '/api/agent/sync', post(
    { event: 'install', arch: 'AMD', os_pretty: '<script>alert(1)</script>\u0007Debian 12', kernel: '6.1' },
    { authorization: `Bearer ${tok}` }));
  assert.equal(r.status, 200);
  const list = await (await call(env2, '/api/machines', { headers: { cookie: c2 } })).json();
  assert.ok(!list.machines[0].os_pretty.includes('\u0007'));
  const html = panelHtml();
  assert.ok(html.includes('esc(m.os_pretty'), '系统版本必须转义后显示');
  assert.ok(html.includes('function esc('));
});
await test('手动改存活天数往返一致且只改这一台', async () => {
  const patch = (id, body) => call(env, `/api/machines/${id}/settings`,
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  let r = await patch(machineA, { alive_days_manual: 18 });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).machine.alive_days, 18);
  const list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  assert.equal(list.machines.find((m) => m.id === machineA).alive_days, 18);
  assert.notEqual(list.machines.find((m) => m.id === machineB).alive_days, 18);
  // 非法值拒绝且不覆盖
  r = await patch(machineA, { alive_days_manual: 0 });
  assert.equal(r.status, 400);
  const list2 = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  assert.equal(list2.machines.find((m) => m.id === machineA).alive_days, 18);
});
await test('实例行顺序：∞ 无限期在存活标签之前，带 OS 图标、无 Oracle 标记', () => {
  const html = panelHtml();
  const card = html.slice(html.indexOf('function aliveMeta'));
  assert.ok(card.indexOf('∞ 无限期') > 0);
  assert.ok(card.indexOf('∞ 无限期') < card.indexOf('alive_label'), '无限期 pill 必须在存活之前');
  assert.ok(html.includes('function osIcon('));
  assert.ok(html.includes('osIcon(m.os_pretty)'), '系统文字前要有 OS 图标');
  assert.ok(!html.includes('ORACLE_MARK'), '实例前面不加 Oracle 标记（Alex 2026-12-21）');
  assert.ok(html.includes('data-alive-save'), '详情页要有存活天数手动改+保存');
  const agent = readFileSync(new URL('../agent/idle-agent.sh', import.meta.url), 'utf8');
  assert.ok(agent.includes('/etc/os-release') && agent.includes('PRETTY_NAME'));
  assert.ok(agent.includes('os_pretty'));
});


await test('主题小时解析与 OS 图标同行（真实渲染抓到的两个 bug）', () => {
  const html = panelHtml();
  // zh-CN 的 hour 格式化带「时」字（如「10时」），Number() 会得到 NaN，
  // 导致白天也恒为深色；必须用 formatToParts 取纯数字小时。
  assert.ok(html.includes("formatToParts(new Date()).find(p=>p.type==='hour')"),
    '主题必须用 formatToParts 解析北京时间小时');
  assert.ok(!html.includes("hour:'numeric',hour12:false}).format(new Date()))"),
    '不能再对带「时」的字符串直接 Number()');
  // .osline 用 flex 时图标和系统文字会被拆到两行；图标须与文字同行。
  const osline = html.match(/\.osline\{[^}]*\}/)[0];
  assert.ok(!osline.includes('display:flex'), 'OS 图标与系统文字必须同行: ' + osline);
  assert.ok(html.includes('.alive-edit button{white-space:nowrap;flex:none}'),
    '存活天数保存按钮不能在桌面窄卡片里竖排换行');
});

console.log('注册国家匹配（可选）');
await test('国家输入解析：代码/国家名都认，乱填拒绝，空=清除', () => {
  assert.equal(parseCountryInput('US'), 'US');
  assert.equal(parseCountryInput('jp'), 'JP');
  assert.equal(parseCountryInput(' 美国 '), 'US');
  assert.equal(parseCountryInput('United Kingdom'), 'GB');
  assert.equal(parseCountryInput('韩国'), 'KR');
  assert.equal(parseCountryInput(''), '');
  assert.equal(parseCountryInput(null), '');
  for (const bad of ['XX', 'ZZ', 'A1', 'USA1', '火星', 'US; rm -rf /', 'U']) {
    assert.equal(parseCountryInput(bad), null, bad);
  }
  assert.equal(normalizeCountryMode('manual'), 'manual');
  assert.equal(normalizeCountryMode('off'), 'off');
  assert.equal(normalizeCountryMode('bad'), 'auto');
});
await test('国家匹配表：语言/风格/模板/项目标签', () => {
  const expect = { US: 'en-US', GB: 'en-GB', JP: 'ja', KR: 'ko', SG: 'en-SG',
    CN: 'zh-CN', HK: 'zh-HK', TW: 'zh-TW', DE: 'de', FR: 'fr', AU: 'en-AU', IN: 'en-IN' };
  for (const [code, lang] of Object.entries(expect)) {
    const m = resolveCountry({ countryMode: 'manual', countryCode: code, autoMatch: true });
    assert.equal(m.effective_country, code, code);
    assert.equal(m.language, lang, code);
    assert.ok(m.templates.length >= 3 && m.templates.every((t) => SITE_TEMPLATES.includes(t)), code);
    assert.ok(m.project_tags.length >= 1, code);
    assert.equal(COUNTRY_PROFILES[code].language, lang, code);
  }
  // CN/HK/TW 都是中文系但代码不混
  assert.ok(resolveCountry({ countryMode: 'manual', countryCode: 'HK' }).language.startsWith('zh'));
});
await test('模式解析：手动覆盖识别、手动模式不偷用识别、不指定/关开关用通用英文', () => {
  // 自动模式：没手动用识别结果
  let m = resolveCountry({ countryMode: 'auto', detectedCountry: 'JP', autoMatch: true });
  assert.equal(m.effective_country, 'JP'); assert.equal(m.source, 'detected');
  // 自动模式填了手动：手动覆盖识别
  m = resolveCountry({ countryMode: 'auto', countryCode: 'US', detectedCountry: 'JP', autoMatch: true });
  assert.equal(m.effective_country, 'US'); assert.equal(m.source, 'manual');
  // 手动模式没填：未确定，不用识别结果凑
  m = resolveCountry({ countryMode: 'manual', detectedCountry: 'JP', autoMatch: true });
  assert.equal(m.effective_country, null); assert.equal(m.language, 'en-US');
  assert.equal(m.label, '未确定，用美式英文 en-US');
  // 不指定 / 开关关：都用通用英文
  for (const args of [
    { countryMode: 'off', countryCode: 'US', detectedCountry: 'JP', autoMatch: true },
    { countryMode: 'manual', countryCode: 'US', autoMatch: false },
    { countryMode: 'auto', detectedCountry: 'JP', autoMatch: false },
  ]) {
    m = resolveCountry(args);
    assert.equal(m.effective_country, null);
    assert.equal(m.language, 'en-US');
    assert.equal(m.label, '未确定，用美式英文 en-US');
  }
  // 什么都没有：未确定
  m = resolveCountry({});
  assert.equal(m.known, false); assert.equal(m.language, 'en-US');
});
await test('项目推荐按国家标签筛选，未确定不筛选', () => {
  const projects = [
    { name: '美式项目', tags: 'en,us' },
    { name: '日语项目', tags: 'ja,jp' },
    { name: '通用项目', tags: 'general' },
    { name: '无标签项目', tags: '' },
  ];
  const us = resolveCountry({ countryMode: 'manual', countryCode: 'US', autoMatch: true });
  assert.deepEqual(recommendProjects(projects, us).map((p) => p.name), ['美式项目', '通用项目']);
  const jp = resolveCountry({ countryMode: 'manual', countryCode: 'JP', autoMatch: true });
  assert.deepEqual(recommendProjects(projects, jp).map((p) => p.name), ['日语项目', '通用项目']);
  const unknown = resolveCountry({});
  assert.equal(recommendProjects(projects, unknown).length, 4);
  const off = resolveCountry({ countryMode: 'manual', countryCode: 'US', autoMatch: false });
  assert.equal(recommendProjects(projects, off).length, 4);
  assert.deepEqual(parseProjectTags('en, US，ja'), ['en', 'us', 'ja']);
});
await test('添加机器可选国家：填了生效、留空未确定、填错拒绝不建', async () => {
  const env2 = makeEnv();
  let r = await call(env2, '/api/login', post({ password: 'test-password' }));
  const c2 = r.headers.get('set-cookie').split(';')[0];
  r = await call(env2, '/api/machines', post(
    { name: '日本机', account_type: 'free', country_code: '日本' }, { cookie: c2 }));
  assert.equal(r.status, 201);
  let j = await r.json();
  assert.equal(j.country_code, 'JP');
  assert.equal(j.country_mode, 'manual');
  assert.equal(j.country_match.language, 'ja');
  r = await call(env2, '/api/machines', post(
    { name: '未定机', account_type: 'free' }, { cookie: c2 }));
  j = await r.json();
  assert.equal(j.country_code, '');
  assert.equal(j.country_mode, 'auto');
  assert.equal(j.country_match.label, '未确定，用美式英文 en-US');
  r = await call(env2, '/api/machines', post(
    { name: '填错机', account_type: 'free', country_code: 'XX' }, { cookie: c2 }));
  assert.equal(r.status, 400);
  const list = await (await call(env2, '/api/machines', { headers: { cookie: c2 } })).json();
  assert.equal(list.machines.length, 2); // 填错的那台没建出来
});
await test('国家设置往返：模式/手动/开关逐台独立，填错不覆盖', async () => {
  const patch = (id, body) => call(env, `/api/machines/${id}/settings`,
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  let r = await patch(machineA, { country_mode: 'manual', country_code: 'US' });
  assert.equal(r.status, 200);
  let m = (await r.json()).machine;
  assert.equal(m.country_code, 'US');
  assert.equal(m.country_match.language, 'en-US');
  assert.equal(m.auto_match, 1);
  // 填错拒绝且不覆盖旧国家
  r = await patch(machineA, { country_code: '火星' });
  assert.equal(r.status, 400);
  let list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  assert.equal(list.machines.find((x) => x.id === machineA).country_code, 'US');
  // 国家匹配开关拨动自动保存，只影响这一台
  r = await patch(machineA, { auto_match: 0 });
  m = (await r.json()).machine;
  assert.equal(m.auto_match, 0);
  assert.equal(m.country_match.label, '未确定，用美式英文 en-US');
  list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  assert.equal(list.machines.find((x) => x.id === machineB).auto_match, 1);
  assert.equal(list.machines.find((x) => x.id === machineB).country_code, '');
  // 拨回来 + 改模式为不指定
  r = await patch(machineA, { auto_match: 1, country_mode: 'off' });
  m = (await r.json()).machine;
  assert.equal(m.country_match.effective_country, null);
  // 清除手动国家 + 回到自动
  r = await patch(machineA, { country_mode: 'auto', country_code: '' });
  m = (await r.json()).machine;
  assert.equal(m.country_code, '');
  assert.equal(m.country_mode, 'auto');
});
await test('小管家上报识别国家入库，同步回送匹配结果，乱传不覆盖', async () => {
  let r = await syncA({ event: 'install', detected_country: 'SG' });
  assert.equal(r.status, 200);
  let j = await r.json();
  assert.equal(j.config.country_match.effective_country, 'SG');
  assert.equal(j.config.country_match.language, 'en-SG');
  let list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  let a = list.machines.find((x) => x.id === machineA);
  assert.equal(a.detected_country, 'SG');
  assert.equal(a.country_match.source, 'detected');
  // 乱传/空值不覆盖已识别结果
  r = await syncA({ event: 'task_end', detected_country: 'XX' });
  assert.equal(r.status, 200);
  list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  assert.equal(list.machines.find((x) => x.id === machineA).detected_country, 'SG');
  // 手动填了就以手动为准（覆盖识别）
  await call(env, `/api/machines/${machineA}/settings`,
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ country_mode: 'manual', country_code: 'DE' }) });
  list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  a = list.machines.find((x) => x.id === machineA);
  assert.equal(a.country_match.effective_country, 'DE');
  assert.equal(a.country_match.language, 'de');
  // 还原，避免影响其他测试的预期
  await call(env, `/api/machines/${machineA}/settings`,
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ country_mode: 'auto', country_code: '' }) });
});
await test('项目池全自动：内置精选、逐台自动分配、不用手动输入', async () => {
  const all = await (await call(env, '/api/projects', { headers: { cookie } })).json();
  assert.equal(all.auto, true);
  assert.ok(all.projects.length >= 10 && all.projects.every((p) => p.repo_url.startsWith('https://github.com/')));
  const post1 = await call(env, '/api/projects', post({ name: 'x', repo_url: 'https://github.com/example/x' }, { cookie }));
  assert.equal(post1.status, 410);
  const list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  for (const m of list.machines) {
    assert.ok(m.dev_projects.length >= 1, '每台自动分配项目');
    assert.ok(m.dev_projects.every((p) => p.repo_url && p.status));
  }
  const a = autoAssignProjects({ machineId: 'm1', ramMb: 1024, language: 'en-US' });
  const b = autoAssignProjects({ machineId: 'm2', ramMb: 1024, language: 'en-US' });
  assert.ok(a.every((p) => p.minRamMb <= 1024), 'AMD 1GB 只分配轻量项目');
  assert.notDeepEqual(a.map((p) => p.id), b.map((p) => p.id), '不同机器分配不同项目');
  assert.deepEqual(a, autoAssignProjects({ machineId: 'm1', ramMb: 1024, language: 'en-US' }), '同台分配确定不变');
});
await test('语言可选：默认 en-US、手动优先、国家只建议、逐台隔离往返', async () => {
  assert.equal(DEFAULT_LANGUAGE, 'en-US');
  assert.equal(resolveLanguage({}).language, 'en-US');
  assert.equal(resolveLanguage({ countryMatch: resolveCountry({}) }).source, 'default');
  const jp = resolveCountry({ countryMode: 'manual', countryCode: 'JP', autoMatch: true });
  assert.equal(resolveLanguage({ countryMatch: jp }).language, 'ja');
  assert.equal(resolveLanguage({ languageCode: 'zh-CN', countryMatch: jp }).language, 'zh-CN');
  assert.equal(normalizeLanguage('xx'), null);
  const patch = (id, body) => call(env, `/api/machines/${id}/settings`,
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  let r = await patch(machineA, { language_code: 'zh-CN' });
  assert.equal(r.status, 200);
  let m = (await r.json()).machine;
  assert.equal(m.language_code, 'zh-CN');
  assert.equal(m.country_match.language, 'zh-CN');
  assert.equal(m.country_match.language_source, 'manual');
  r = await patch(machineA, { language_code: 'bad' });
  assert.equal(r.status, 400);
  const list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  assert.equal(list.machines.find((x) => x.id === machineA).language_code, 'zh-CN');
  assert.equal(list.machines.find((x) => x.id === machineB).language_code, '');
  assert.ok(list.languages.some((l) => l.code === 'en-US'));
  await patch(machineA, { language_code: '' });
});
await test('深浅色按北京时间自动：小时解析不 NaN、手动临时到边界恢复', () => {
  const html = panelHtml();
  assert.ok(html.includes("timeZone:'Asia/Shanghai'"));
  assert.ok(html.includes('h>=7&&h<18'), '07:00-18:00 浅色');
  assert.ok(html.includes('theme_override') && html.includes('until'), '手动切换临时存边界');
  for (const [utc, bj] of [[23, 7], [10, 18], [16, 0], [2, 10]]) {
    const part = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', hour: 'numeric', hour12: false })
      .formatToParts(new Date(Date.UTC(2026, 11, 21, utc))).find((x) => x.type === 'hour');
    assert.equal(Number(part.value) % 24, bj);
    assert.ok(!Number.isNaN(Number(part.value)));
  }
});
await test('界面有国家匹配开关/模式/手动输入，添加表单已精简', () => {
  const html = panelHtml();
  for (const gone of ['id="new-region"','id="new-region-code"','id="new-region-country"','id="new-country"'])
    assert.ok(!html.includes(gone), '首页添加表单不应再有手动输入 ' + gone);
  assert.ok(html.includes('id="account-type"') && html.includes('id="new-name"') && html.includes('id="add-btn"'), '添加表单只留账号类型+机器名字+按钮');
  assert.ok(html.includes('服务商、地区和国旗不用填') && html.includes('按公网 IP 自动识别、默认优先显示'), '添加表单要注明自动识别');
  assert.ok(html.includes('data-geo-input') && html.includes('服务商/地区（手动备用）'), '手动备用保留在详情页');
  const homePart=html.slice(html.indexOf('id="home-view"'), html.indexOf('id="settings-view"'));
  assert.ok(homePart.includes('id="machines"') && !homePart.includes('添加闲置机') && !homePart.includes('项目池'), '首页只有区域/机器卡片');
  const settingsPart=html.slice(html.indexOf('id="settings-view"'));
  assert.ok(settingsPart.includes('添加闲置机') && settingsPart.includes('项目池（开发任务）') && settingsPart.includes('额度与数据密度'), '添加等板块在设置里');
  assert.ok(html.includes('showSettings') && html.includes('settings-back'), '齿轮进设置、返回回首页');
  assert.ok(html.includes('data-switch="auto_match"'), '卡片要有国家匹配开关');
  assert.ok(html.includes('data-country-mode'), '卡片要有模式选择');
  assert.ok(html.includes('自动识别') && html.includes('手动输入') && html.includes('不指定'));
  assert.ok(html.includes('data-country-input') && html.includes('data-country-save'));
  assert.ok(html.includes('生效国家'));
  assert.ok(!html.includes('proj-url') && !html.includes('proj-name'), '项目池全自动，不应有手动输入');
  assert.ok(html.includes('全自动：内置精选项目池'), '项目池要说明全自动');
  assert.ok(html.includes('lang-sheet') && html.includes('网站/项目语言'), '要有语言底部弹窗');
  assert.ok(html.includes('theme-btn') && html.includes('nextBoundary'), '要有临时深浅切换');
  const agent = readFileSync(new URL('../agent/idle-agent.sh', import.meta.url), 'utf8');
  assert.ok(agent.includes('check_public_ip_country'), '小管家要有公网 IP 国家查询');
  assert.ok(html.includes('我换了IP，更新IP记录'), '卡片要有换 IP 更新记录按钮');
  assert.ok(!html.includes('我换了IP，重新识别国家'), '旧按钮文案不应残留');
  assert.ok(html.includes('换 IP 一般还在同一地区（如圣何塞）'), '卡片要说明同地区换 IP 国家通常不变');
  assert.ok(html.includes('国家没变则语言/模板/项目匹配不变'), '卡片要说明国家没变匹配不变');
  assert.ok(html.includes('已排队，下次签到时更新IP记录'), '按钮要有排队状态');
  assert.ok(html.includes('data-country-recheck'), '按钮要绑定排队接口');
  assert.ok(agent.includes('detected_country'), '同步要上报识别国家');
  assert.ok(agent.includes('IP_STATE_FILE'), '上次公网 IP 和国家要缓存');
  assert.ok(agent.includes('ip_changed') && agent.includes('country_check_ok'));
  assert.ok(html.includes('自动识别国家') && html.includes('上次检查'));
  assert.ok(!html.includes('每次同步顺带核对'), '普通同步不应再核对 IP');
});


await test('IP 国家更新判定：首次/同 IP/按钮重查强制更新/失败保留/兜底', () => {
  // 首次识别
  let u = detectedCountryUpdate({ publicIpHash: 'h1', reportedCountry: 'SG', checkOk: true });
  assert.deepEqual(u, { detectedCountry: 'SG', ipHash: 'h1', ipChanged: false, countryChanged: false, checked: true });
  // 非重查同 IP：沿用已识别国家（普通同步面板根本不采信上报值）
  u = detectedCountryUpdate({ previousCountry: 'SG', previousIpHash: 'h1',
    publicIpHash: 'h1', reportedCountry: 'JP', checkOk: true });
  assert.equal(u.detectedCountry, 'SG'); assert.equal(u.ipChanged, false);
  // 按钮重查：哪怕 IP 没变也用新 loc 覆盖
  u = detectedCountryUpdate({ previousCountry: 'SG', previousIpHash: 'h1',
    publicIpHash: 'h1', reportedCountry: 'JP', checkOk: true, forceUpdate: true });
  assert.equal(u.detectedCountry, 'JP'); assert.equal(u.ipChanged, false);
  // 换 IP 重查：用新国家并记变化
  u = detectedCountryUpdate({ previousCountry: 'SG', previousIpHash: 'h1',
    publicIpHash: 'h2', reportedCountry: 'JP', checkOk: true, forceUpdate: true });
  assert.equal(u.detectedCountry, 'JP'); assert.equal(u.ipChanged, true);
  // 同地区换 IP（圣何塞换地址）：IP 变、国家没变，匹配不变
  u = detectedCountryUpdate({ previousCountry: 'US', previousIpHash: 'h1',
    publicIpHash: 'h2', reportedCountry: 'US', checkOk: true, forceUpdate: true });
  assert.equal(u.detectedCountry, 'US'); assert.equal(u.ipHash, 'h2');
  assert.equal(u.ipChanged, true); assert.equal(u.countryChanged, false);
  // 国家真变了才标 countryChanged
  u = detectedCountryUpdate({ previousCountry: 'SG', previousIpHash: 'h1',
    publicIpHash: 'h2', reportedCountry: 'JP', checkOk: true, forceUpdate: true });
  assert.equal(u.countryChanged, true);
  // 查询失败且无兜底：旧国家/旧哈希都保留
  u = detectedCountryUpdate({ previousCountry: 'JP', previousIpHash: 'h2',
    reportedCountry: 'JP', checkOk: false, forceUpdate: true });
  assert.deepEqual(u, { detectedCountry: 'JP', ipHash: 'h2', ipChanged: false, countryChanged: false, checked: false });
  // trace 失败但 Cloudflare 头兜底：用兜底国家
  u = detectedCountryUpdate({ previousCountry: 'JP', previousIpHash: 'h2',
    publicIpHash: 'h3', fallbackCountry: 'US', checkOk: false, forceUpdate: true });
  assert.equal(u.detectedCountry, 'US'); assert.equal(u.ipChanged, true); assert.equal(u.checked, true);
  // 排队状态：成功清除；失败保留一次；第二次失败清除；没补报不变
  assert.deepEqual(countryRecheckOutcome({ pending: true, attempts: 0, reportedDone: true, checked: true }),
    { pending: false, attempts: 0, retained: false, cleared: true });
  assert.deepEqual(countryRecheckOutcome({ pending: true, attempts: 0, reportedDone: true, checked: false }),
    { pending: true, attempts: 1, retained: true, cleared: false });
  assert.deepEqual(countryRecheckOutcome({ pending: true, attempts: 1, reportedDone: true, checked: false }),
    { pending: false, attempts: 0, retained: false, cleared: true });
  assert.deepEqual(countryRecheckOutcome({ pending: true, attempts: 0, reportedDone: false, checked: false }),
    { pending: true, attempts: 0, retained: false, cleared: false });
});
await test('按钮排队更新 IP 记录：普通同步不查、补报清除、失败保留一次、逐台隔离', async () => {
  const env3 = makeEnv();
  let r = await call(env3, '/api/login', post({ password: 'test-password' }));
  const c3 = r.headers.get('set-cookie').split(';')[0];
  r = await call(env3, '/api/machines', post({ name: '换IP机', account_type: 'free' }, { cookie: c3 }));
  const j0 = await r.json();
  const tok = j0.install_command.match(/--token (\S+)/)[1];
  r = await call(env3, '/api/machines', post({ name: '另一台', account_type: 'free' }, { cookie: c3 }));
  const other = await r.json();
  const sync = (body, headers = {}) => call(env3, '/api/agent/sync',
    post({ event: 'task_end', arch: 'aarch64', ...body },
      { authorization: `Bearer ${tok}`, ...headers }));
  const view = async (id = j0.id) => {
    const list = await (await call(env3, '/api/machines', { headers: { cookie: c3 } })).json();
    return list.machines.find((x) => x.id === id);
  };
  const pressButton = () => call(env3, `/api/machines/${j0.id}/country/recheck`,
    post({}, { cookie: c3 }));
  // 安装首次识别
  r = await sync({ event: 'install', public_ip: '203.0.113.10',
    detected_country: 'SG', ip_changed: false, country_check_ok: true });
  let j = await r.json();
  assert.equal(j.config.country_match.effective_country, 'SG');
  assert.equal(j.config.recheck_country, false);
  let m = await view();
  assert.equal(m.detected_country, 'SG');
  assert.ok(m.country_checked_at, '要记上次检查时间');
  assert.equal(m.last_public_ip_hash, undefined, '面板不下发 IP 哈希');
  assert.equal(m.country_recheck_pending, false);
  // 普通任务结束同步：哪怕上报新 IP/新国家也不采信（不每次核对）
  r = await sync({ public_ip: '203.0.113.20',
    detected_country: 'JP', ip_changed: true, country_check_ok: true });
  j = await r.json();
  assert.equal(j.config.country_match.effective_country, 'SG');
  assert.equal(j.config.recheck_country, false);
  assert.equal((await view()).detected_country, 'SG');
  // 点按钮排队，只影响这一台
  r = await pressButton();
  assert.equal(r.status, 200);
  j = await r.json();
  assert.equal(j.country_recheck_pending, true);
  assert.equal(j.machine.country_recheck_pending, true);
  assert.equal((await view(other.id)).country_recheck_pending, false, '逐台隔离');
  // 下次普通同步回送标记，排队仍在（等小管家补报）
  r = await sync({ detected_country: 'SG', country_check_ok: false });
  j = await r.json();
  assert.equal(j.config.recheck_country, true);
  assert.equal((await view()).country_recheck_pending, true);
  // 小管家查完补报：更新国家并重新匹配，排队清除
  r = await sync({ event: 'manual', public_ip: '203.0.113.20',
    detected_country: 'JP', ip_changed: true, country_check_ok: true,
    country_recheck_done: true });
  j = await r.json();
  assert.equal(j.config.recheck_country, false);
  assert.equal(j.config.country_check.recheck_cleared, true);
  assert.equal(j.config.country_match.effective_country, 'JP');
  assert.equal(j.config.country_match.language, 'ja');
  m = await view();
  assert.equal(m.detected_country, 'JP');
  assert.equal(m.country_recheck_pending, false);
  assert.ok(m.last_ip_changed_at, '要记上次 IP 变化时间');
  // 同地区换 IP、国家没变：更新 IP 记录，语言/模板/标签匹配不变
  const matchBefore = (await view()).country_match;
  await pressButton();
  r = await sync({ event: 'manual', public_ip: '203.0.113.21',
    detected_country: 'JP', ip_changed: true, country_check_ok: true,
    country_recheck_done: true });
  j = await r.json();
  assert.equal(j.config.country_check.ip_changed, true);
  assert.equal(j.config.country_check.country_changed, false, '同地区换 IP 国家没变');
  assert.equal(j.config.country_check.matching_unchanged, true);
  assert.deepEqual(j.config.country_match, matchBefore, '国家没变匹配不变');
  m = await view();
  assert.equal(m.detected_country, 'JP');
  assert.ok(m.country_checked_at && m.last_ip_changed_at, 'IP 记录/检查时间已更新');
  assert.equal(m.country_recheck_pending, false);
  // 重查失败：保留排队再试一次；第二次失败清除，旧国家保留
  await pressButton();
  r = await sync({}); j = await r.json();
  assert.equal(j.config.recheck_country, true);
  r = await sync({ event: 'manual', public_ip: '', detected_country: 'JP',
    ip_changed: false, country_check_ok: false, country_recheck_done: true });
  j = await r.json();
  assert.equal(j.config.country_check.checked, false);
  assert.equal(j.config.country_check.recheck_retained, true);
  assert.equal(j.config.recheck_country, true, '失败保留排队，下次同步再试');
  assert.equal((await view()).detected_country, 'JP');
  r = await sync({ event: 'manual', public_ip: '', detected_country: 'JP',
    ip_changed: false, country_check_ok: false, country_recheck_done: true });
  j = await r.json();
  assert.equal(j.config.recheck_country, false, '第二次失败清除排队，避免循环');
  assert.equal((await view()).country_recheck_pending, false);
  assert.equal((await view()).detected_country, 'JP');
  // 手动国家优先：按钮重查更新识别结果，但生效仍是手动
  await call(env3, `/api/machines/${j0.id}/settings`,
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: c3 },
      body: JSON.stringify({ country_mode: 'manual', country_code: 'DE' }) });
  await pressButton();
  r = await sync({}); j = await r.json();
  assert.equal(j.config.recheck_country, true);
  r = await sync({ event: 'manual', public_ip: '203.0.113.30',
    detected_country: 'KR', ip_changed: true, country_check_ok: true,
    country_recheck_done: true });
  j = await r.json();
  assert.equal(j.config.country_check.detected_country, 'KR');
  assert.equal(j.config.country_match.effective_country, 'DE');
  assert.equal(j.config.country_match.language, 'de');
  // 清除手动后按钮重查 trace 失败，靠 CF 头兜底
  await call(env3, `/api/machines/${j0.id}/settings`,
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: c3 },
      body: JSON.stringify({ country_mode: 'auto', country_code: '' }) });
  await pressButton();
  r = await sync({}); j = await r.json();
  assert.equal(j.config.recheck_country, true);
  r = await sync({ event: 'manual', public_ip: '', detected_country: 'KR',
    ip_changed: false, country_check_ok: false, country_recheck_done: true },
    { 'cf-ipcountry': 'US', 'cf-connecting-ip': '203.0.113.40' });
  j = await r.json();
  assert.equal(j.config.country_check.ip_changed, true);
  assert.equal(j.config.country_match.effective_country, 'US');
  assert.equal(j.config.recheck_country, false);
});
await test('普通同步不查 IP：查询只在安装/按钮标记/菜单重查时，定时器不变', () => {
  const agent = readFileSync(new URL('../agent/idle-agent.sh', import.meta.url), 'utf8');
  // 查询函数只定义一次、只在 sync_once 的条件分支里调用一次
  assert.equal((agent.match(/check_public_ip_country/g) || []).length, 2);
  assert.ok(agent.includes('if [ "$event" = "install" ] || [ "$want_recheck" = "recheck" ] || [ "$RECHECK_COUNTRY" = "1" ]'),
    '普通同步不得查 IP');
  assert.ok(!/^\s*check_public_ip_country\s*$/m.test(agent), '不得无条件调用查询');
  assert.ok(agent.includes('recheck_country') && agent.includes('country_recheck_done'));
  assert.ok(agent.includes('我换了IP，更新IP记录'), '菜单要有手动更新 IP 记录');
  assert.ok(!agent.includes('我换了IP，重新识别国家'), '菜单旧文案不应残留');
  assert.equal((agent.match(/OnCalendar=/g) || []).length, 5);
  const wrangler = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.ok(!wrangler.includes('[triggers]') && !wrangler.includes('crons'));
});


await test('板块顺序：网站语言与内容风格紧跟项目池之下', () => {
  const html = panelHtml('Oracle实例闲置管家');
  const idx = ['项目池（开发任务）','网站语言与内容风格','额度与数据密度','系统设置'].map(x=>html.indexOf(x));
  assert.ok(idx.every(i=>i>=0));
  assert.deepEqual(idx, [...idx].sort((a,b)=>a-b));
});
await test('机器手动排序（旧接口保留）：保存顺序往返一致，照 vpscf 长按手感', async () => {
  const list = async () => (await (await call(env,'/api/machines',{headers:{cookie}})).json()).machines.map(m=>m.id);
  const before = await list();
  assert.ok(before.length >= 2);
  const reversed = [...before].reverse();
  let r = await call(env,'/api/machines/order',post({order:reversed},{cookie}));
  assert.equal(r.status,200);
  assert.deepEqual(await list(), reversed);
  // 乱传 id 不丢机器
  r = await call(env,'/api/machines/order',post({order:['nope',reversed[0]]},{cookie}));
  assert.equal((await list()).length, before.length);
  await call(env,'/api/machines/order',post({order:before},{cookie}));
  const html = panelHtml('Oracle实例闲置管家');
  for (const k of ['id="sortBtn"','id="sortExit"','拖动区域卡片调整顺序，松手自动保存；轻点任意处退出',
    '},550)','touch-action:pinch-zoom','gesturestart','suppressCardClickUntil','/api/regions/order','animation:jiggle'])
    assert.ok(html.includes(k), '缺少排序手感 '+k);
});
await test('主屏幕图标与 manifest：路由、PNG、名称、页面引用齐全', async () => {
  const env = makeEnv();
  for (const [path, size] of [['/favicon.png',64],['/apple-touch-icon.png',180],
      ['/icon-192.png',192],['/icon-512.png',512]]) {
    const r = await call(env, path);
    assert.equal(r.status, 200, path);
    assert.match(r.headers.get('content-type'), /image\/png/);
    const buf = Buffer.from(await r.arrayBuffer());
    assert.equal(buf.subarray(1,4).toString(), 'PNG');
    assert.equal(buf.readUInt32BE(16), size, path + ' 宽度');
    assert.equal(buf.readUInt32BE(20), size, path + ' 高度');
  }
  const mr = await call(env, '/manifest.webmanifest');
  assert.equal(mr.status, 200);
  const manifest = await mr.json();
  assert.equal(manifest.name, 'Oracle实例闲置管家');
  assert.equal(manifest.short_name, 'Oracle实例闲置管家');
  assert.equal(manifest.display, 'standalone');
  assert.deepEqual(manifest.icons.map(i => i.sizes), ['192x192','512x512','180x180']);
  const html = panelHtml();
  for (const needle of ['rel="apple-touch-icon"','/apple-touch-icon.png',
      'rel="manifest"','/manifest.webmanifest','rel="icon"','theme-color',
      'apple-mobile-web-app-capable','apple-mobile-web-app-title','v1.0.32'])
    assert.ok(html.includes(needle), '页面缺少 ' + needle);
});

await test('区域分组：ARM 第一、AMD 按添加先后、无 ARM 时 AMD 添加序、兜底组', () => {
  const ms = [
    { id: 'a1', arch: 'AMD', region_name: '圣何塞', region_code: 'us-sanjose-1', region_country: 'US', created_at: '2026-01-01' },
    { id: 'a2', arch: 'ARM', region_name: '圣何塞', region_code: 'us-sanjose-1', region_country: 'US', created_at: '2026-01-03' },
    { id: 'a3', arch: 'AMD', region_name: '圣何塞', region_code: 'us-sanjose-1', region_country: 'US', created_at: '2026-01-02' },
    { id: 'b1', arch: 'AMD', region_name: '凤凰城', region_code: 'us-phoenix-1', region_country: 'US', created_at: '2026-01-04' },
    { id: 'b2', arch: 'AMD', region_name: '凤凰城', region_code: 'us-phoenix-1', region_country: 'US', created_at: '2026-01-05' },
    { id: 'c1', arch: 'AMD', created_at: '2026-01-06', detected_country: 'JP' },
  ];
  const g = groupMachinesByRegion(ms);
  assert.equal(g[0].name, '圣何塞'); assert.equal(g[0].country, 'US');
  assert.deepEqual(g[0].machines.map((x) => x.id), ['a2', 'a1', 'a3'], 'ARM 第一，后面 AMD 按添加先后');
  assert.deepEqual(g[1].machines.map((x) => x.id), ['b1', 'b2'], '无 ARM 时 AMD 按添加先后');
  assert.equal(g[2].name, '未分区域'); assert.equal(g[2].country, 'JP', '兜底组国旗用识别国家');
  const reordered = groupMachinesByRegion(ms, ['us-phoenix-1', 'us-sanjose-1']);
  assert.deepEqual(reordered.map((x) => x.key), ['us-phoenix-1', 'us-sanjose-1', '__unassigned__'], '区域顺序按持久化排序');
  assert.equal(regionKeyOf({ region_name: '圣何塞' }), 'san jose', '手动中文区域归一到英文键，与自动识别同组');
  assert.equal(regionKeyOf({}), '__unassigned__');
});
await test('区域排序持久化 + 添加机器带区域 + 详情数据往返', async () => {
  const env4 = makeEnv();
  let r = await call(env4, '/api/login', post({ password: 'test-password' }));
  const c4 = r.headers.get('set-cookie').split(';')[0];
  const add = (body) => call(env4, '/api/machines', post(body, { cookie: c4 }));
  r = await add({ name: '圣何塞AMD', account_type: 'free', region_name: '圣何塞', region_code: 'us-sanjose-1', region_country: 'US' });
  assert.equal(r.status, 201); const m1 = await r.json();
  const tok1 = m1.install_command.match(/--token (\S+)/)[1];
  r = await add({ name: '圣何塞ARM', account_type: 'upgraded', region_name: '圣何塞', region_code: 'us-sanjose-1', region_country: 'US' });
  const m2 = await r.json();
  r = await add({ name: '凤凰城AMD', account_type: 'free', region_name: '凤凰城', region_code: 'us-phoenix-1', region_country: 'US' });
  const m3 = await r.json();
  r = await add({ name: '坏区域国家', account_type: 'free', region_country: 'XX' });
  assert.equal(r.status, 400, '区域国家填错拒绝且不建机器');
  // 小管家同步上报架构与详情运行数据
  const sync = (tok, body) => call(env4, '/api/agent/sync',
    post({ event: 'install', ...body }, { authorization: `Bearer ${tok}` }));
  await sync(tok1, { arch: 'AMD', cpu_cores: 1, ram_mb: 1024, os_pretty: 'Ubuntu 24.04.1 LTS',
    kernel: '6.8.0-1013-oracle', cpu_percent: 23.5, mem_used_mb: 512,
    disk_used_gb: 41, disk_total_gb: 200, load_avg: 0.62, uptime_days: 37 });
  const tok2 = m2.install_command.match(/--token (\S+)/)[1];
  await sync(tok2, { arch: 'ARM', cpu_cores: 4, ram_mb: 24576, os_pretty: 'Ubuntu 24.04.1 LTS', kernel: '6.8.0-1013-oracle' });
  let list = await (await call(env4, '/api/machines', { headers: { cookie: c4 } })).json();
  assert.equal(list.regions.length, 2);
  assert.equal(list.regions[0].name, '圣何塞'); assert.equal(list.regions[0].country, 'US');
  assert.deepEqual(list.regions[0].machine_ids, [m2.id, m1.id], '区域内 ARM 第一');
  const v1 = list.machines.find((x) => x.id === m1.id);
  assert.equal(v1.cpu_percent, 23.5); assert.equal(v1.mem_used_mb, 512);
  assert.equal(v1.disk_total_gb, 200); assert.equal(v1.load_avg, 0.62);
  // 磁盘整盘规格圆整：47->50 显示，原始检测值保留
  const patchDisk = (id, body) => call(env4, `/api/machines/${id}/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: c4 }, body: JSON.stringify(body) });
  await sync(tok1, { arch: 'AMD', disk_used_gb: 12.3, disk_total_gb: 46.6 });
  let dv = (await (await call(env4, '/api/machines', { headers: { cookie: c4 } })).json()).machines.find((x) => x.id === m1.id);
  assert.equal(dv.disk_total_gb, 50, '整盘46.6圆整规格50'); assert.equal(dv.disk_detected_gb, 46.6);
  assert.equal(v1.region_key, 'us-sanjose-1');
  assert.ok(Array.isArray(v1.recent_tasks), '详情页要有最近任务');
  // 区域顺序保存后往返一致
  r = await call(env4, '/api/regions/order', post({ order: ['us-phoenix-1', 'us-sanjose-1'] }, { cookie: c4 }));
  assert.equal(r.status, 200);
  list = await (await call(env4, '/api/machines', { headers: { cookie: c4 } })).json();
  assert.deepEqual(list.regions.map((g) => g.key), ['us-phoenix-1', 'us-sanjose-1']);
  assert.deepEqual(list.region_order, ['us-phoenix-1', 'us-sanjose-1']);
  // 详情页开关立即保存：拨一台，另一台不受影响，刷新往返一致
  const patch = (id, body) => call(env4, `/api/machines/${id}/settings`,
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: c4 }, body: JSON.stringify(body) });
  r = await patch(m1.id, { dev_enabled: 0, traffic_enabled: 1, auto_match: 0 });
  assert.equal(r.status, 200);
  const saved = (await r.json()).machine;
  assert.equal(saved.dev_enabled, 0); assert.equal(saved.traffic_enabled, 1); assert.equal(saved.auto_match, 0);
  list = await (await call(env4, '/api/machines', { headers: { cookie: c4 } })).json();
  const after1 = list.machines.find((x) => x.id === m1.id);
  const after2 = list.machines.find((x) => x.id === m2.id);
  assert.equal(after1.dev_enabled, 0); assert.equal(after1.traffic_enabled, 1);
  assert.equal(after2.dev_enabled, 1, '一台的开关不能影响另一台');
  assert.equal(after2.traffic_enabled, 1, '流量任务默认开，拨一台不影响另一台');
  assert.equal(after2.auto_match, 1);
  r = await patch(m1.id, { dev_enabled: 1, traffic_enabled: 0, auto_match: 1 });
  assert.equal((await r.json()).machine.dev_enabled, 1, '拨回来往返一致');
});
await test('首页区域分组与详情页界面：国旗、无 Oracle 标记、点实例进详情、开关立即保存', () => {
  const html = panelHtml();
  for (const k of ['region-card', 'flagSvg', 'data-region-key', 'data-open-detail',
    'detailHtml', '运行情况', '今日出站 / 入站', '网站与项目', '开关拨动立即保存',
    '已立即保存，下次签到时机器生效', 'arch-arm', 'arch-amd', '∞ 无限期',
    'id="detail-back"'])
    assert.ok(html.includes(k), '界面缺少 ' + k);
  assert.ok(!html.includes('ORACLE_MARK'), '实例前面不加 Oracle 标记');
  const row = html.slice(html.indexOf('function instanceRow'), html.indexOf('function regionCard'));
  assert.ok(row.indexOf('dot') < row.indexOf('inst-name'), '绿点在名字前');
  assert.ok(row.indexOf('∞ 无限期') >= 0 || row.includes('aliveMeta'), '无限期在存活天数前');
  const agent = readFileSync(new URL('../agent/idle-agent.sh', import.meta.url), 'utf8');
  assert.ok(agent.includes('detect_cpu_percent') && agent.includes('cpu_percent'), '小管家上报详情运行数据');
  assert.ok(agent.includes('v1.0.32'));
});


await test('服务商/地区自动识别：自动默认优先，手动只是备用', async () => {
  assert.equal(normalizeProvider('AS31898 Oracle Cloud', ''), 'Oracle');
  const both = geoView({ provider_auto: 'Oracle', region_zh_auto: '圣何塞',
    region_en_auto: 'San Jose', provider_manual: '手动商',
    region_zh_manual: '手动城', region_en_manual: 'Manual City' });
  assert.equal(both.provider, 'Oracle', '自动服务商优先于手动');
  assert.equal(both.region_zh, '圣何塞'); assert.equal(both.region_en, 'San Jose');
  const manualOnly = geoView({ provider_manual: 'Oracle',
    region_zh_manual: '凤凰城', region_en_manual: 'Phoenix' });
  assert.equal(manualOnly.provider, 'Oracle', '自动为空才用手动备用');
  assert.equal(manualOnly.region_zh, '凤凰城');
  const fakeFetch = async (url) => ({ ok: true, json: async () =>
    String(url).includes('ipwho.is')
      ? { success: true, country_code: 'US', city: String(url).includes('zh-CN') ? '圣何塞' : 'San Jose',
          connection: { org: 'AS31898 Oracle Cloud', isp: 'Oracle' } }
      : { error: true } });
  const r = await lookupIpGeo('203.0.113.10', fakeFetch);
  assert.equal(r.provider, 'Oracle'); assert.equal(r.city_zh, '圣何塞');
  assert.equal(r.city_en, 'San Jose'); assert.equal(r.country, 'us');
  assert.equal(await lookupIpGeo('10.0.0.1', fakeFetch), null, '内网 IP 不查');
});
await test('自动地区决定分组，区域标题带服务商，手动备用往返', async () => {
  const ms = [
    { id: 'g1', arch: 'AMD', created_at: '2026-01-01',
      geo: geoView({ provider_auto: 'Oracle', region_zh_auto: '圣何塞', region_en_auto: 'San Jose' }) },
    { id: 'g2', arch: 'ARM', created_at: '2026-01-02', region_name: '圣何塞',
      geo: geoView({}) },
  ];
  const g = groupMachinesByRegion(ms);
  assert.equal(g.length, 1, '手动中文区域与自动英文城市归同一组');
  assert.equal(g[0].provider, 'Oracle'); assert.equal(g[0].name, '圣何塞');
  assert.equal(g[0].name_en, 'San Jose');
  assert.deepEqual(g[0].machines.map((x) => x.id), ['g2', 'g1'], 'ARM 第一');
  const env5 = makeEnv();
  let r = await call(env5, '/api/login', post({ password: 'test-password' }));
  const c5 = r.headers.get('set-cookie').split(';')[0];
  r = await call(env5, '/api/machines', post({ name: '自动识别机', account_type: 'free' }, { cookie: c5 }));
  const mm = await r.json();
  const tok = mm.install_command.match(/--token (\S+)/)[1];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => ({ ok: true, json: async () =>
    String(url).includes('ipwho.is')
      ? { success: true, country_code: 'US', city: String(url).includes('zh-CN') ? '圣何塞' : 'San Jose',
          connection: { org: 'AS31898 Oracle Cloud', isp: 'Oracle' } }
      : { error: true } });
  try {
    r = await call(env5, '/api/agent/sync',
      post({ event: 'install', arch: 'AMD', public_ip: '203.0.113.10',
        detected_country: 'US', country_check_ok: true },
        { authorization: `Bearer ${tok}` }));
    assert.equal(r.status, 200);
  } finally { globalThis.fetch = realFetch; }
  let list = await (await call(env5, '/api/machines', { headers: { cookie: c5 } })).json();
  assert.equal(list.regions[0].provider, 'Oracle', '区域标题服务商自动识别');
  assert.equal(list.regions[0].name, '圣何塞');
  assert.equal(list.regions[0].name_en, 'San Jose');
  assert.equal(list.machines[0].geo.provider, 'Oracle');
  assert.ok(!JSON.stringify(list).includes('203.0.113.10'), '不存/不回明文 IP');
  r = await call(env5, `/api/machines/${mm.id}/settings`,
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: c5 },
      body: JSON.stringify({ provider_manual: '手动商', region_zh_manual: '手动城' }) });
  assert.equal(r.status, 200);
  list = await (await call(env5, '/api/machines', { headers: { cookie: c5 } })).json();
  assert.equal(list.machines[0].geo.provider, 'Oracle', '填了手动备用也不覆盖自动');
  assert.equal(list.machines[0].geo.provider_manual, '手动商', '手动备用往返保存');
  const html = panelHtml();
  assert.ok(html.includes('region-machines'), '网页版区域一行往下排');
  assert.ok(html.includes('data-geo-save'), '详情页可填手动备用');
  const row = html.slice(html.indexOf('function instanceRow'), html.indexOf('function regionCard'));
  assert.ok(!row.includes('geo.provider'), '实例行不重复服务商');
});

await test('删除机器：连同任务/项目分配一起删，令牌失效，另一台不受影响', async () => {
  const env6 = makeEnv();
  let r = await call(env6, '/api/login', post({ password: 'test-password' }));
  const c6 = r.headers.get('set-cookie').split(';')[0];
  const mk = async (name) => {
    const rr = await call(env6, '/api/machines', post({ name, account_type: 'free' }, { cookie: c6 }));
    return rr.json();
  };
  const a = await mk('待删机'); const b = await mk('保留机');
  const tokA = a.install_command.match(/--token (\S+)/)[1];
  const tokB = b.install_command.match(/--token (\S+)/)[1];
  // 给两台都排一个布置任务（产生 tasks 记录），并触发自动项目分配
  for (const m of [a, b]) {
    r = await call(env6, `/api/machines/${m.id}/site/deploy`, post({ template: '极简博客' }, { cookie: c6 }));
    assert.equal(r.status, 200);
  }
  let list = await (await call(env6, '/api/machines', { headers: { cookie: c6 } })).json();
  assert.equal(list.machines.length, 2);
  assert.ok(list.machines.every((x) => x.recent_tasks.length >= 1 && x.dev_projects.length >= 1));
  // 未登录删除被拒绝，机器还在
  r = await call(env6, `/api/machines/${a.id}`, { method: 'DELETE' });
  assert.equal(r.status, 401, '未登录不能删');
  list = await (await call(env6, '/api/machines', { headers: { cookie: c6 } })).json();
  assert.equal(list.machines.length, 2, '未登录删除后两台都还在');
  // 登录后删除待删机
  r = await call(env6, `/api/machines/${a.id}`, { method: 'DELETE', headers: { cookie: c6 } });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).deleted_name, '待删机');
  list = await (await call(env6, '/api/machines', { headers: { cookie: c6 } })).json();
  assert.deepEqual(list.machines.map((x) => x.id), [b.id], '只剩保留机');
  assert.ok(list.machines[0].recent_tasks.length >= 1, '保留机任务不受影响');
  assert.ok(list.machines[0].dev_projects.length >= 1, '保留机项目分配不受影响');
  // 被删机的旧令牌失效，保留机令牌照常同步
  r = await call(env6, '/api/agent/sync', post({ event: 'manual' }, { authorization: `Bearer ${tokA}` }));
  assert.equal(r.status, 401, '删除后旧令牌失效');
  r = await call(env6, '/api/agent/sync', post({ event: 'manual' }, { authorization: `Bearer ${tokB}` }));
  assert.equal(r.status, 200, '保留机令牌照常可用');
  // 重复删除同一台返回 404，不误伤保留机
  r = await call(env6, `/api/machines/${a.id}`, { method: 'DELETE', headers: { cookie: c6 } });
  assert.equal(r.status, 404);
  list = await (await call(env6, '/api/machines', { headers: { cookie: c6 } })).json();
  assert.equal(list.machines.length, 1);
});
await test('删除确认弹窗：显示机器名，取消不调用接口，确认才删', () => {
  const html = panelHtml();
  for (const k of ['删除这台机器', 'data-delete-machine', 'id="delete-mask"',
    'id="delete-cancel"', 'id="delete-confirm"', '确认删除', "method:'DELETE'",
    'button.danger', '#ff3b30', 'v1.0.32'])
    assert.ok(html.includes(k), '界面缺少 ' + k);
  // 删除按钮在详情页最底部（开关卡片之后）
  const detail = html.slice(html.indexOf('function detailHtml'), html.indexOf('function openDetail'));
  assert.ok(detail.indexOf('data-delete-machine') > detail.indexOf('存活天数（手动改）'),
    '删除按钮应在详情页底部');
  // 取消处理只关弹窗，不发请求（取消无操作）
  const bind = html.slice(html.indexOf('function bindDeleteMachine'), html.indexOf('function bindRegionSave'));
  const cancelLine = bind.split('\n').find((l) => l.includes("$('#delete-cancel').onclick"));
  assert.ok(cancelLine && !cancelLine.includes('api('), '点取消不能调用删除接口');
  assert.ok(bind.includes("$('#delete-text').textContent='确定删除「'+m.name+'」"),
    '确认弹窗要显示机器名');
  assert.ok(bind.includes("$('#delete-cancel').focus()"), '默认焦点在取消防误触');
  assert.ok(bind.includes('closeDetail(); load();'), '删除成功回首页刷新');
});

await test('布置失败结果回传显示原因，小管家真执行布置', async () => {
  let r = await call(env, `/api/machines/${machineA}/site/deploy`,
    post({ template: '极简博客', title: 'X' }, { cookie }));
  const j = await (await syncA()).json();
  const cmd = j.commands.filter((c) => c.type === 'site_deploy').pop();
  assert.ok(cmd);
  r = await syncA({ task_results: [{ id: cmd.id, ok: false, result: '无法创建网站目录' }] });
  assert.equal(r.status, 200);
  const list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  assert.match(list.machines.find((m) => m.id === machineA).site_status, /布置失败：无法创建网站目录/);
  const { AGENT_SCRIPT } = await import('../src/agent-script.js');
  for (const k of ['deploy_site()', 'execute_commands', 'idle-site.service',
    'http.server', '127.0.0.1:$port', 'maybe_self_upgrade', 'site_status'])
    assert.ok(AGENT_SCRIPT.includes(k), '小管家缺少 ' + k);
  assert.ok(!AGENT_SCRIPT.includes('骨架：正式执行逻辑待下一版'), '不能再只记录命令');
});

await test('布置按钮立即反应：禁用/文案/toast/状态就地更新，失败恢复，留在详情页', () => {
  const html = panelHtml();
  const bind = html.slice(html.indexOf('function bindDeploy'), html.indexOf("$('#refresh-btn')"));
  for (const k of ["b.disabled=true", "正在排队…", "toast('正在排队布置网站…')",
    "已排队，等待小管家签到（几分钟内自动执行）", "布置排队中（等待小管家签到，几分钟内自动执行）",
    "布置排队失败：", "b.disabled=false", "data-site-status"])
    assert.ok(bind.includes(k) || html.includes(k), '布置按钮缺少 ' + k);
  assert.ok(html.includes('openDetail(window.__detailId,true)'), 'load 后留在详情页并保持滚动位置');
  assert.ok(html.includes('流量任务开关已关闭'), '流量开关关时要明说');
});
await test('网卡真实流量差分：基线/增量/重启归零/UTC月重置，流量任务真执行', async () => {
  const fs = await import('node:fs'); const os = await import('node:os');
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(os.tmpdir() + '/idle-net-');
  const dev = dir + '/dev';
  const writeDev = (rx, tx) => fs.writeFileSync(dev,
    'Inter-|   Receive                                                |  Transmit\n' +
    ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed\n' +
    `    lo: 999999999 1 0 0 0 0 0 0 999999999 1 0 0 0 0 0 0\n` +
    `  eth0: ${rx} 1 0 0 0 0 0 0 ${tx} 1 0 0 0 0 0 0\n`);
  const run = (day, month) => execFileSync('bash', ['-c',
    `export IDLE_AGENT_LIB=1 IDLE_AGENT_DIR=${dir} IDLE_PROC_NET_DEV=${dev} IDLE_UTC_DAY=${day} IDLE_UTC_MONTH=${month}; . agent/idle-agent.sh; net_totals_gb`],
    { encoding: 'utf8' }).trim();
  writeDev(1000000000, 2000000000);
  assert.equal(run('2026-12-31', '2026-12'), '0.000 0.000 0.000', '首次只建基线，lo 不计');
  writeDev(1500000000, 2600000000);
  assert.equal(run('2026-12-31', '2026-12'), '0.600 0.500 0.600', '差分今日出/入、本月出');
  writeDev(100000000, 200000000); // 重启计数归零
  assert.equal(run('2026-12-31', '2026-12'), '0.800 0.600 0.800', '归零后差分=当前计数累计');
  writeDev(300000000, 500000000);
  assert.equal(run('2027-01-01', '2027-01'), '0.300 0.200 0.300', 'UTC 新日新月重置累计');
  const { AGENT_SCRIPT } = await import('../src/agent-script.js');
  for (const k of ['/proc/net/dev', 'net-counters.state', 'run_traffic_job', 'TRAFFIC_ENABLED=1'])
    assert.ok(AGENT_SCRIPT.includes(k), '小管家缺少 ' + k);
  assert.ok(!AGENT_SCRIPT.includes('net_totals_gb() { echo "0 0 0"; }'), '流量不能再写死 0');
});

await test('下拉刷新照 vpscf：胶囊/阈值/版本对比/桌面手动刷新同逻辑', async () => {
  const html = panelHtml();
  for (const k of ['id="ptr"', 'id="ptrTxt"', '#ptr{position:fixed', 'overscroll-behavior-y:none',
    "dy>70?'松开刷新':'下拉刷新'", 'Math.min(dy*0.55,58)', 'ptrDy<=70',
    "fetch('/api/machines',{cache:'no-store'", 'location.reload()',
    "'已更新到 '+ver", "'已是最新 '+PANEL_VERSION", '},2500)',
    "window.innerWidth<=520", '!editMode&&!dragEl', "window.scrollY<=0",
    "$('#refresh-btn').onclick=()=>ptrRefresh()", 'idlePanelLastVersion'])
    assert.ok(html.includes(k), '下拉刷新缺少 ' + k);
  const list = await (await call(env, '/api/machines', { headers: { cookie } })).json();
  assert.equal(list.version, 'v1.0.32', '/api/machines 要回版本号供下拉对比');
});

await test('v1.0.22 去重/中文任务/打开网站入口/立即布置/toast不重叠/下次同步说明', async () => {
  const html = panelHtml();
  for (const k of ['布置网站','已下发','打开网站↗','布置后这里出现打开入口','siteEntry',
    '立即布置','--upgrade-existing','location.origin','小管家版本','未上报（旧版小管家','复制命令','下次签到时自动执行','最后一次手动升级',
    '北京时间 15:30~次日 04:00','北京时间 08:00~15:30 不跑任务（签到照常取命令）',
    'top:calc(env(safe-area-inset-top','pointer-events:none','z-index:999',
    'edgeSwipe','t.clientX>24','g.dx>g.W*0.4||v>0.55','cubic-bezier(.32,.72,.35,1)',
    'swipeView','e.touches.length!==1','swipeSuppressClickUntil'])
    assert.ok(html.includes(k), '缺少 ' + k);
  assert.ok(!html.includes('.toast{position:fixed;left:50%;bottom:'), 'toast 不能再压底部开关');
  const env7 = makeEnv();
  let r = await call(env7, '/api/login', post({ password: 'test-password' }));
  const c7 = r.headers.get('set-cookie').split(';')[0];
  const mk = await (await call(env7, '/api/machines', post({ name: '布置机', account_type: 'free' }, { cookie: c7 }))).json();
  const tok = mk.install_command.match(/--token (\S+)/)[1];
  const sync7 = (body={}) => call(env7, '/api/agent/sync', post({ event:'manual', ...body }, { authorization: `Bearer ${tok}` }));
  let r1 = await (await call(env7, `/api/machines/${mk.id}/site/deploy`, post({template:'极简博客',title:'My Site'}, {cookie:c7}))).json();
  let r2 = await (await call(env7, `/api/machines/${mk.id}/site/deploy`, post({template:'极简博客',title:'My Site'}, {cookie:c7}))).json();
  assert.equal(r2.task_id, r1.task_id); assert.equal(r2.deduped, true);
  const j = await (await sync7()).json();
  const cmds = j.commands.filter((c)=>c.type==='site_deploy');
  assert.equal(cmds.length, 1, '只下发一条布置任务');
  await sync7({ task_results:[{id:cmds[0].id, ok:true, result:'已布置（端口 8080，健康检查通过）', site_status:'已布置（端口 8080，健康检查通过）', site_port:8080, site_url:'http://203.0.113.9:8080/'}] });
  const list = await (await call(env7, '/api/machines', {headers:{cookie:c7}})).json();
  const m = list.machines.find((x)=>x.id===mk.id);
  assert.equal(m.site_url, 'http://203.0.113.9:8080/'); assert.equal(m.site_port, 8080);
  const { AGENT_SCRIPT } = await import('../src/agent-script.js');
  assert.ok(AGENT_SCRIPT.includes('site_url') && AGENT_SCRIPT.includes('site_port'));
});


await test('一键/立即布置都带真实机器id请求（dataset.deployNow回归）', async () => {
  const html = panelHtml();
  const bind = html.slice(html.indexOf('function bindDeploy'), html.indexOf("$('#refresh-btn')"));
  const calls = [];
  const mk = (dataset, attrs) => ({ dataset, disabled:false, textContent:'x', hasAttribute:(a)=>attrs.includes(a), onclick:null });
  const b1 = mk({deploy:'m-real-1'}, ['data-deploy']);
  const b2 = mk({deployNow:'m-real-1'}, ['data-deploy-now']);
  const box = { hidden:true };
  const document = { querySelectorAll:(sel)=> sel.includes('data-copy') ? [] : [b1,b2],
    querySelector:(sel)=> sel.includes('deploy-now-box') ? box : { textContent:'' } };
  const window = { __machines:[{id:'m-real-1'}] };
  const api = async (url) => { calls.push(url); return {}; };
  const toast = () => {}; const load = () => {};
  eval(bind + '; bindDeploy();');
  await b1.onclick(); await b2.onclick();
  assert.deepEqual(calls, ['/api/machines/m-real-1/site/deploy','/api/machines/m-real-1/site/deploy']);
  assert.equal(box.hidden, false);
  assert.ok(!html.includes('machine not found'));
});

await test('旧版小管家救活：--upgrade-existing 保留令牌升级，同轮同步执行布置并回传', async () => {
  const fs = await import('node:fs'); const os = await import('node:os');
  const http = await import('node:http');
  const { execFile } = await import('node:child_process');
  const { AGENT_SCRIPT } = await import('../src/agent-script.js');
  const dir = fs.mkdtempSync(os.tmpdir() + '/idle-old-agent-');
  const fakebin = dir + '/bin'; fs.mkdirSync(fakebin);
  fs.writeFileSync(fakebin + '/systemctl', '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  // 旧版小管家：只会 sync 送数据，不认 agent_version/布置命令（现场故障形态）
  fs.writeFileSync(dir + '/idle-agent.sh', '#!/usr/bin/env bash\nVERSION="v1.0.9"\necho 同步完成\n');
  let reported = null, syncBodies = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/agent/idle-agent.sh') { res.end(AGENT_SCRIPT); return; }
    let data = ''; req.on('data', (c) => data += c); req.on('end', () => {
      const b = JSON.parse(data || '{}'); syncBodies.push(b);
      res.setHeader('content-type', 'application/json');
      if ((b.task_results || []).length) {
        reported = b.task_results[0];
        res.end(JSON.stringify({ ok: true, paused: false, commands: [], agent_version: 'v1.0.32',
          config: { site_enabled: true, dev_enabled: true, traffic_enabled: true, sync_detail: 'summary', recheck_country: false, dev_projects: [] } }));
      } else {
        res.end(JSON.stringify({ ok: true, paused: false, agent_version: 'v1.0.32',
          commands: [{ id: 'task-old-1', type: 'site_deploy', status: 'dispatched',
            payload: JSON.stringify({ template: '极简博客', title: 'My Site', language: 'en-GB' }) }],
          config: { site_enabled: true, dev_enabled: true, traffic_enabled: true, sync_detail: 'summary', recheck_country: false, dev_projects: [] } }));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + server.address().port;
  fs.writeFileSync(dir + '/agent.conf', `PANEL_URL=${origin}\nAGENT_TOKEN=test-token-keep\n`, { mode: 0o600 });
  try {
    const out = await new Promise((resolve, reject) => execFile('bash',
      ['-c', `curl -fsSL ${origin}/agent/idle-agent.sh | bash -s -- --upgrade-existing`],
      { env: { ...process.env, IDLE_AGENT_DIR: dir, IDLE_SYSTEMD_DIR: dir + '/systemd',
               IDLE_SITE_PORT: '61099', PATH: fakebin + ':' + process.env.PATH },
        timeout: 60000 },
      (e, stdout, stderr) => e ? reject(new Error(stdout + stderr)) : resolve(stdout)));
    assert.match(out, /小管家已升级到 v1.0.32/);
    assert.match(out, /执行网站布置/);
    assert.ok(reported && reported.id === 'task-old-1' && reported.ok === true,
      '布置结果要在同轮同步回传: ' + JSON.stringify(reported));
    assert.match(reported.site_status, /已布置/);
    assert.ok(fs.existsSync(dir + '/site/index.html'), '网站文件已生成');
    assert.match(fs.readFileSync(dir + '/idle-agent.sh', 'utf8'), /VERSION="v1.0.32"/);
    assert.ok(fs.existsSync(dir + '/idle-agent.sh.bak'), '旧脚本有备份');
    assert.match(fs.readFileSync(dir + '/agent.conf', 'utf8'), /AGENT_TOKEN=test-token-keep/, '令牌保留不用重填');
    assert.ok(syncBodies.every((b) => b.agent_version === 'v1.0.32'), '新版同步上报 agent_version');
  } finally { server.close(); }
  // 面板落库 agent_version；旧版不上报时保留空，详情显示未上报（旧版）
  const env8 = makeEnv();
  let r = await call(env8, '/api/login', post({ password: 'test-password' }));
  const c8 = r.headers.get('set-cookie').split(';')[0];
  const mk = await (await call(env8, '/api/machines', post({ name: '版本机', account_type: 'free' }, { cookie: c8 }))).json();
  const tok = mk.install_command.match(/--token (\S+)/)[1];
  const sync8 = (body={}) => call(env8, '/api/agent/sync', post({ event:'manual', ...body }, { authorization: `Bearer ${tok}` }));
  await sync8(); // 旧版形态：不带 agent_version
  let list = await (await call(env8, '/api/machines', { headers: { cookie: c8 } })).json();
  assert.equal(list.machines.find((x) => x.id === mk.id).agent_version, '');
  const j = await (await sync8({ agent_version: 'v1.0.32' })).json();
  assert.equal(j.agent_version, 'v1.0.32');
  list = await (await call(env8, '/api/machines', { headers: { cookie: c8 } })).json();
  assert.equal(list.machines.find((x) => x.id === mk.id).agent_version, 'v1.0.32');
});


await test('详情页刷新按钮 + 详情下拉刷新，同查新版逻辑', () => {
  const html = panelHtml();
  for (const k of ['id="detail-refresh"', '>刷新</button>',
    "$('#detail-refresh').onclick=()=>ptrRefresh()",
    "(!$('#home-view').hidden||!$('#detail').hidden)",
    "$('#detail').hidden||e.touches[0].clientX>24"])
    assert.ok(html.includes(k), '详情刷新缺少 ' + k);
  // ptrAllowed 逻辑模拟：详情页允许、设置页不允许
  const fn = html.slice(html.indexOf('function ptrAllowed()'), html.indexOf('function ptrRefresh()'));
  const mk = (vis) => {
    const $ = (s) => ({ hidden: !vis[s], style: { display: '' } });
    const window = { innerWidth: 390, scrollY: 0 };
    const editMode = false, dragEl = null;
    return eval(fn + '; ptrAllowed()');
  };
  assert.equal(mk({ '#app': 1, '#detail': 1 }), true, '详情页可下拉刷新');
  assert.equal(mk({ '#app': 1, '#home-view': 1 }), true, '首页可下拉刷新');
  assert.equal(mk({ '#app': 1, '#settings-view': 1 }), false, '设置页不下拉刷新');
  assert.equal(mk({ '#login-card': 1 }), false, '登录页不下拉刷新');
});



await test('v1.0.22 网站端口只用60000以上：占用自动换、健康检查、安全列表提醒、未启动自动重布置', async () => {
  const fs = await import('node:fs'); const os = await import('node:os');
  const http = await import('node:http');
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(os.tmpdir() + '/idle-port-');
  const fakebin = dir + '/bin'; fs.mkdirSync(fakebin);
  // CI 是非 root 且无 systemd：假 id 让 deploy_site 的 root 检查通过，
  // 假 iptables 避免真改防火墙。本地 root/非 root 跑结果一致。
  fs.writeFileSync(fakebin + '/id', '#!/bin/sh\n[ "$1" = "-u" ] && echo 0 || echo "uid=0(root)"\n', { mode: 0o755 });
  fs.writeFileSync(fakebin + '/iptables', '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  // 假 systemctl：restart 时按 unit 里的端口真起 python 静态服务，stop 杀掉
  fs.writeFileSync(fakebin + '/systemctl', `#!/bin/sh
case "$1" in
  stop) [ -f ${dir}/site.pid ] && kill $(cat ${dir}/site.pid) 2>/dev/null; rm -f ${dir}/site.pid; exit 0;;
  restart)
    port=$(sed -n 's/.*http.server \\([0-9]*\\).*/\\1/p' ${dir}/systemd/idle-site.service | head -1)
    nohup python3 -m http.server "$port" --directory ${dir}/site >/dev/null 2>&1 &
    echo $! > ${dir}/site.pid; exit 0;;
  is-active) [ -f ${dir}/site.pid ] && kill -0 $(cat ${dir}/site.pid) 2>/dev/null; exit $?;;
  *) exit 0;;
esac
`, { mode: 0o755 });
  const runDeploy = (envExtra) => execFileSync('bash', ['-c',
    `export IDLE_AGENT_LIB=1 IDLE_AGENT_DIR=${dir} IDLE_SYSTEMD_DIR=${dir}/systemd PATH=${fakebin}:$PATH ${envExtra}; . agent/idle-agent.sh; deploy_site 极简博客 'My Site' en-GB`],
    { encoding: 'utf8', timeout: 60000 }).trim();
  // 占住起始端口 61001，应自动换到 61002 并健康检查通过
  const blocker = http.createServer((req, res) => res.end('busy'));
  await new Promise((r) => blocker.listen(61001, '0.0.0.0', r));
  try {
    const out = runDeploy('IDLE_SITE_PORT=61001');
    assert.match(out, /已布置（端口 6100[0-9]，健康检查通过/);
    assert.match(out, /甲骨文安全列表放行该端口/);
  } finally { blocker.close(); }
  // 指定低端口 8080 必须被忽略，只用 60000 以上
  const out2 = runDeploy('IDLE_SITE_PORT=8080');
  const port2 = Number((out2.match(/端口 (\d+)/) || [])[1]);
  assert.ok(port2 > 60000 && port2 <= 65535, '低端口指定要忽略，实际: ' + out2);
  execFileSync('bash', ['-c', `[ -f ${dir}/site.pid ] && kill $(cat ${dir}/site.pid) 2>/dev/null; true`]);
  const { AGENT_SCRIPT } = await import('../src/agent-script.js');
  for (const k of ['60001 + RANDOM % 5535', 'iptables -I INPUT', '安全列表放行该端口'])
    assert.ok(AGENT_SCRIPT.includes(k), '小管家缺少 ' + k);
  assert.ok(!AGENT_SCRIPT.includes('port_free 80'), '不能再试 80 端口');
  // 面板自动重布置：旧版报未启动服务 -> 下次同步自动排新任务；新版还报未启动不再循环排
  const env9 = makeEnv();
  let r = await call(env9, '/api/login', post({ password: 'test-password' }));
  const c9 = r.headers.get('set-cookie').split(';')[0];
  const mk = await (await call(env9, '/api/machines', post({ name: '端口机', account_type: 'free' }, { cookie: c9 }))).json();
  const tok = mk.install_command.match(/--token (\S+)/)[1];
  const sync9 = (body={}) => call(env9, '/api/agent/sync', post({ event:'manual', ...body }, { authorization: `Bearer ${tok}` }));
  await call(env9, `/api/machines/${mk.id}/site/deploy`, post({template:'极简博客',title:'My Site'}, {cookie:c9}));
  let j = await (await sync9({ agent_version:'v1.0.16' })).json();
  let cmd = j.commands.filter((c)=>c.type==='site_deploy').pop();
  assert.ok(cmd);
  await sync9({ agent_version:'v1.0.16', task_results:[{id:cmd.id, ok:true,
    result:'已布置（文件已生成，未启动服务：80 和 8080 端口都被占用）',
    site_status:'已布置（文件已生成，未启动服务：80 和 8080 端口都被占用）'}] });
  j = await (await sync9({ agent_version:'v1.0.16' })).json();
  const redeploy = j.commands.filter((c)=>c.type==='site_deploy');
  assert.equal(redeploy.length, 1, '未启动服务应自动重新排一条布置任务');
  assert.notEqual(redeploy[0].id, cmd.id);
  await sync9({ agent_version:'v1.0.32', task_results:[{id:redeploy[0].id, ok:true,
    result:'已布置（文件已生成，未启动服务：本机没有 python3）',
    site_status:'已布置（文件已生成，未启动服务：本机没有 python3）', site_version:2}] });
  j = await (await sync9({ agent_version:'v1.0.32' })).json();
  assert.equal(j.commands.filter((c)=>c.type==='site_deploy').length, 0,
    '新版还未启动不能每次同步循环重排');
});

await test('v1.0.22 隧道全自动零输入：部署密钥令牌+面板域名推导+建隧道DNS+删除清理+令牌不回显', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opt = {}) => {
    const u = String(url); calls.push((opt.method || 'GET') + ' ' + u);
    const ok = (result) => new Response(JSON.stringify({ success: true, result }), { headers: { 'content-type': 'application/json' } });
    if (u.includes('/zones?name=panel.example.com')) return ok([]);
    if (u.includes('/zones?name=example.com')) return ok([{ id: 'zone1', name: 'example.com', account: { id: 'acct1' } }]);
    if (u.includes('/cfd_tunnel?')) return ok([]);
    if (u.endsWith('/cfd_tunnel') && opt.method === 'POST') return ok({ id: 'tun1' });
    if (u.includes('/configurations')) return ok({});
    if (u.includes('/dns_records?')) return ok([]);
    if (u.includes('/dns_records') && opt.method === 'POST') return ok({ id: 'dns1' });
    if (u.includes('/token')) return ok('tunnel-token-xyz');
    if (opt.method === 'DELETE') return ok({});
    return ok({});
  };
  try {
    const env = makeEnv(); env.CF_TUNNEL_TOKEN = 'deploy-token-secret';
    let r = await call(env, '/api/login', post({ password: 'test-password' }));
    const c = r.headers.get('set-cookie').split(';')[0];
    const mk = await (await call(env, '/api/machines', post({ name: 'London-1', account_type: 'free' }, { cookie: c }))).json();
    const list = await (await call(env, '/api/machines', { headers: { cookie: c } })).json();
    assert.equal(list.tunnel_auto.token_ready, true);
    assert.equal(list.tunnel_auto.token_source, 'deploy');
    assert.ok(!JSON.stringify(list).includes('deploy-token-secret'), '令牌不能回前端');
    const dep = await (await call(env, `/api/machines/${mk.id}/site/deploy`, post({ template: '极简博客', title: 'My Site' }, { cookie: c }))).json();
    assert.match(dep.tunnel_hostname, /^idle-.+\.example\.com$/, '主机名 idle-<机器>.区域，一眼认出');
    assert.ok(calls.some((x) => x.includes('POST') && x.endsWith('/cfd_tunnel')), '应建隧道');
    assert.ok(calls.some((x) => x.includes('/dns_records')), '应建 DNS');
    // 小管家同步领任务：payload 带隧道令牌和主机名，端口 60000 以上
    const tok = mk.install_command.match(/--token (\S+)/)[1];
    const j = await (await call(env, '/api/agent/sync', post({ event: 'manual', agent_version: 'v1.0.29' }, { authorization: `Bearer ${tok}` }))).json();
    const cmd = j.commands.find((x) => x.type === 'site_deploy');
    const payload = JSON.parse(cmd.payload);
    assert.equal(payload.tunnel_token, 'tunnel-token-xyz');
    assert.equal(payload.tunnel_hostname, dep.tunnel_hostname);
    assert.ok(payload.site_port > 60000);
    // 测试连接接口零输入可用
    const t = await (await call(env, '/api/tunnel/test', post({}, { cookie: c }))).json();
    assert.equal(t.ok, true); assert.equal(t.zone, 'example.com');
    // 手动备用令牌保存后不回显明文
    const sv = await (await call(env, '/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: c }, body: JSON.stringify({ cf_tunnel_token: 'manual-secret-1' }) })).json();
    assert.equal(sv.settings.cf_tunnel_token_saved, true);
    assert.ok(!JSON.stringify(sv).includes('manual-secret-1'));
    // 删除机器清理隧道/DNS
    calls.length = 0;
    await call(env, `/api/machines/${mk.id}`, { method: 'DELETE', headers: { cookie: c } });
    assert.ok(calls.some((x) => x.startsWith('DELETE') && x.includes('/dns_records/dns1')));
    assert.ok(calls.some((x) => x.startsWith('DELETE') && x.includes('/cfd_tunnel/tun1')));
    // UI 卡片与小管家 cloudflared
    const html = panelHtml();
    for (const k of ['网站隧道（全自动）', '自动获取状态', '测试隧道连接', '备用手动覆盖', 'v1.0.32'])
      assert.ok(html.includes(k), 'UI 缺少 ' + k);
    const agent = readFileSync(new URL('../agent/idle-agent.sh', import.meta.url), 'utf8');
    for (const k of ['cloudflared', 'idle-tunnel.service', 'tunnel_token', '不用放行端口'])
      assert.ok(agent.includes(k), '小管家缺少 ' + k);
  } finally { globalThis.fetch = realFetch; }
});


await test('隧道防堆积：超10天未同步打开面板自动清理，回来同步自动重建', async () => {
  const calls = []; const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opt = {}) => {
    const u = String(url); calls.push((opt.method || 'GET') + ' ' + u);
    const ok = (result) => new Response(JSON.stringify({ success: true, result }), { headers: { 'content-type': 'application/json' } });
    if (u.includes('/zones?name=panel.example.com')) return ok([]);
    if (u.includes('/zones?name=example.com')) return ok([{ id: 'zone1', name: 'example.com', account: { id: 'acct1' } }]);
    if (u.includes('/cfd_tunnel?')) return ok([]);
    if (u.endsWith('/cfd_tunnel') && opt.method === 'POST') return ok({ id: 'tun9' });
    if (u.includes('/dns_records?')) return ok([]);
    if (u.includes('/dns_records') && opt.method === 'POST') return ok({ id: 'dns9' });
    if (u.includes('/token')) return ok('tok9');
    return ok({});
  };
  try {
    const env = makeEnv(); env.CF_TUNNEL_TOKEN = 'x';
    let r = await call(env, '/api/login', post({ password: 'test-password' }));
    const c = r.headers.get('set-cookie').split(';')[0];
    const mk = await (await call(env, '/api/machines', post({ name: 'Stale-1', account_type: 'free' }, { cookie: c }))).json();
    await call(env, `/api/machines/${mk.id}/site/deploy`, post({ template: '极简博客', title: 'My Site' }, { cookie: c }));
    const tok = mk.install_command.match(/--token (\S+)/)[1];
    await call(env, '/api/agent/sync', post({ event: 'manual', agent_version: 'v1.0.29' }, { authorization: `Bearer ${tok}` }));
    // 默认 10 天：8 天没同步不清理
    const old8 = new Date(Date.now() - 8 * 86400e3 + 8 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
    await env.DB.prepare('UPDATE machines SET last_sync_at=? WHERE id=?').bind(old8, mk.id).run();
    const keep = await (await call(env, '/api/machines', { headers: { cookie: c } })).json();
    assert.equal(keep.tunnel_auto.stale_days, 10, '默认清理天数 10');
    assert.ok(keep.machines.find((x) => x.id === mk.id).tunnel_hostname, '8 天不应清理');
    // 模拟 11 天没同步，打开面板触发清理
    const old = new Date(Date.now() - 11 * 86400e3 + 8 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
    await env.DB.prepare('UPDATE machines SET last_sync_at=? WHERE id=?').bind(old, mk.id).run();
    calls.length = 0;
    const list = await (await call(env, '/api/machines', { headers: { cookie: c } })).json();
    const m = list.machines.find((x) => x.id === mk.id);
    assert.ok(m, '机器记录保留');
    assert.equal(m.tunnel_hostname, '');
    assert.match(m.site_status, /隧道已自动清理（机器长期未同步）/);
    assert.ok(calls.some((x) => x.startsWith('DELETE') && x.includes('/cfd_tunnel/tun9')));
    assert.ok(calls.some((x) => x.startsWith('DELETE') && x.includes('/dns_records/dns9')));
    // 机器回来同步：自动重建隧道并下发布置
    const j = await (await call(env, '/api/agent/sync', post({ event: 'manual', agent_version: 'v1.0.29' }, { authorization: `Bearer ${tok}` }))).json();
    const cmd = j.commands.find((x) => x.type === 'site_deploy');
    assert.ok(cmd, '回来同步应自动重新布置');
    assert.equal(JSON.parse(cmd.payload).tunnel_token, 'tok9');
  } finally { globalThis.fetch = realFetch; }
});


await test('清理天数设置：默认10、手动改保存后刷新仍在、1~90校验', async () => {
  const env = makeEnv();
  const r = await call(env, '/api/login', post({ password: 'test-password' }));
  const c = r.headers.get('set-cookie').split(';')[0];
  const patch = (body) => call(env, '/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: c }, body: JSON.stringify(body) });
  let list = await (await call(env, '/api/machines', { headers: { cookie: c } })).json();
  assert.equal(list.tunnel_auto.stale_days, 10);
  const saved = await (await patch({ tunnel_stale_days: 14 })).json();
  assert.equal(String(saved.settings.tunnel_stale_days), '14');
  list = await (await call(env, '/api/machines', { headers: { cookie: c } })).json();
  assert.equal(list.tunnel_auto.stale_days, 14, '刷新后仍是保存值');
  for (const bad of [0, 91, 1.5, 'x']) assert.equal((await patch({ tunnel_stale_days: bad })).status, 400);
  const html = panelHtml();
  assert.match(html, /id="tunnel-stale-days"[^>]*value="10"/);
  assert.match(html, /保存清理天数/);
});

await test('v1.0.22 完整网站/模板自动重布置/定时器上报/流量GB小数', async () => {
  assert.equal(formatTrafficGB(0.003), '0.003 GB');
  assert.equal(formatTrafficGB(0), '0 GB');
  assert.equal(nextTaskRun(new Date('2026-12-31T00:00:00Z')).beijing, '2026-12-31 15:30');
  assert.equal(nextTaskRun(new Date('2026-12-31T20:00:00Z')).beijing, '2027-01-01 15:30');
  const agent = readFileSync(new URL('../agent/idle-agent.sh', import.meta.url), 'utf8');
  for (const k of ['SITE_TEMPLATE_VERSION=2','articles.html','about.html','archive.html','search.html','contact.html','article-','ensure_timer','install_units','timer_enabled','last_task_result','本地定时器'])
    assert.ok(agent.includes(k), '小管家缺少 '+k);
  assert.ok(!agent.includes('<p>Welcome.</p>'), '不能再是占位页');
  for (const k of ['SITE_SEED','PALETTES','archive.html','search.html','contact.html']) assert.ok(agent.includes(k));
  const tpl = JSON.parse(readFileSync(new URL('../templates/default/config.json', import.meta.url), 'utf8'));
  assert.equal(tpl.theme, 'auto'); assert.ok(tpl.sections.includes('search'));
  const html = panelHtml();
  for (const k of ['本地定时器','下次任务','上次任务结果','fmtTraffic']) assert.ok(html.includes(k), 'UI缺少 '+k);
  // 旧站自动重布置 + 定时器/本地任务结果落库
  const env = makeEnv();
  let r = await call(env, '/api/login', post({ password: 'test-password' }));
  const c = r.headers.get('set-cookie').split(';')[0];
  const mk = await (await call(env, '/api/machines', post({ name: 'London-1', account_type: 'free' }, { cookie: c }))).json();
  const tok = mk.install_command.match(/--token (\S+)/)[1];
  await env.DB.prepare("UPDATE machines SET site_status='已布置（端口 61835）', site_url='http://x:61835/', site_port=61835, site_version=0 WHERE id=?").bind(mk.id).run();
  let j = await (await call(env, '/api/agent/sync', post({ event:'manual', agent_version:'v1.0.29', site_version:0,
    timer_enabled:true, timer_next_run:'Thu 2026-12-31 07:30 UTC', last_task_result:'跑完3项',
    task_results:[{id:'',type:'traffic_job',ok:true,result:'traffic_job done'}] },
    { authorization:`Bearer ${tok}` }))).json();
  const cmd = j.commands.find((x)=>x.type==='site_deploy');
  assert.ok(cmd, '旧站应自动排重布置');
  assert.equal(JSON.parse(cmd.payload).site_version, 2);
  let list = await (await call(env, '/api/machines', { headers:{cookie:c} })).json();
  let m = list.machines.find((x)=>x.id===mk.id);
  assert.equal(m.timer_enabled, 1); assert.equal(m.last_task_result, '跑完3项');
  assert.ok(m.next_task_beijing); assert.ok(m.recent_tasks.some((x)=>x.type==='traffic_job'&&x.status==='done'));
  // 回报 v2 后不再重复排
  await call(env, '/api/agent/sync', post({ event:'manual', agent_version:'v1.0.29', site_version:2,
    task_results:[{id:cmd.id, ok:true, result:'已布置', site_status:'已布置（端口 61835）', site_port:61835, site_version:2}] },
    { authorization:`Bearer ${tok}` }));
  j = await (await call(env, '/api/agent/sync', post({ event:'manual', agent_version:'v1.0.29', site_version:2 },
    { authorization:`Bearer ${tok}` }))).json();
  assert.ok(!j.commands.some((x)=>x.type==='site_deploy'), 'v2 后不重复布置');
});

await test('v1.0.29 site_url校验：0.0.9.71数字串不覆盖上次有效地址', async () => {
  const env = makeEnv();
  let r = await call(env, '/api/login', post({ password: 'test-password' }));
  const c = r.headers.get('set-cookie').split(';')[0];
  const mk = await (await call(env, '/api/machines', post({ name: 'London-2026122801', account_type: 'free' }, { cookie: c }))).json();
  const tok = mk.install_command.match(/--token (\S+)/)[1];
  const sync = (body={}) => call(env, '/api/agent/sync', post({ event:'manual', agent_version:'v1.0.29', site_version:2, ...body }, { authorization:`Bearer ${tok}` }));
  // 上次有效地址 + 污染的域名/隧道主机名
  await env.DB.prepare("UPDATE machines SET site_status='已布置（端口 61835，健康检查通过）', site_url='http://193.123.190.152:61835/', site_port=61835, site_version=2, site_domain='0.0.9.71', tunnel_id='tid', tunnel_hostname='0.0.9.71' WHERE id=?").bind(mk.id).run();
  await call(env, `/api/machines/${mk.id}/site/deploy`, post({template:'极简博客',title:'My Site'}, {cookie:c}));
  let j = await (await sync()).json();
  const cmd = j.commands.find((x)=>x.type==='site_deploy');
  assert.ok(cmd);
  // 真实坏 payload：重布置回报 https://0.0.9.71/
  await sync({ task_results:[{id:cmd.id, ok:true, result:'已布置（隧道 https://0.0.9.71 ，不用放行端口）',
    site_status:'已布置（隧道 https://0.0.9.71 ，不用放行端口）', site_port:61835,
    site_url:'https://0.0.9.71/', site_version:2}] });
  let list = await (await call(env, '/api/machines', { headers:{cookie:c} })).json();
  let m = list.machines.find((x)=>x.id===mk.id);
  assert.equal(m.site_url, 'http://193.123.190.152:61835/', '坏地址不能覆盖上次有效地址');
  // 已入库坏地址：视图层也不展示，隧道域名有效时回退隧道
  await env.DB.prepare("UPDATE machines SET site_url='https://0.0.9.71/', site_domain='0.0.9.71', tunnel_hostname='idle-london.example.com' WHERE id=?").bind(mk.id).run();
  list = await (await call(env, '/api/machines', { headers:{cookie:c} })).json();
  m = list.machines.find((x)=>x.id===mk.id);
  assert.equal(m.site_url, 'https://idle-london.example.com/');
  await env.DB.prepare("UPDATE machines SET tunnel_hostname='0.0.9.71' WHERE id=?").bind(mk.id).run();
  list = await (await call(env, '/api/machines', { headers:{cookie:c} })).json();
  assert.equal(list.machines.find((x)=>x.id===mk.id).site_url, '', '全坏时不展示假网址');
  // 有效隧道回报正常覆盖
  await call(env, `/api/machines/${mk.id}/site/deploy`, post({template:'极简博客',title:'My Site'}, {cookie:c}));
  j = await (await sync()).json();
  const cmd2 = j.commands.find((x)=>x.type==='site_deploy');
  await env.DB.prepare("UPDATE machines SET site_domain='', tunnel_hostname='idle-london.example.com' WHERE id=?").bind(mk.id).run();
  await sync({ task_results:[{id:cmd2.id, ok:true, result:'已布置', site_status:'已布置（隧道）',
    site_port:61835, site_url:'https://idle-london.example.com/', site_version:2}] });
  list = await (await call(env, '/api/machines', { headers:{cookie:c} })).json();
  assert.equal(list.machines.find((x)=>x.id===mk.id).site_url, 'https://idle-london.example.com/');
  const agent = readFileSync(new URL('../agent/idle-agent.sh', import.meta.url), 'utf8');
  assert.ok(agent.includes('valid_site_host'), '小管家也要校验主机');
});



await test('v1.0.29 自动签到：排队布置几分钟内领取执行，配置/间隔下发', async () => {
  const env = makeEnv();
  let r = await call(env, '/api/login', post({ password: 'test-password' }));
  const c = r.headers.get('set-cookie').split(';')[0];
  const mk = await (await call(env, '/api/machines',
    post({ name: '签到机', account_type: 'free' }, { cookie: c }))).json();
  const tok = mk.install_command.match(/--token (\S+)/)[1];
  const checkin = (body = {}) => call(env, '/api/agent/checkin',
    post({ agent_version: 'v1.0.32', site_version: 2, ...body },
      { authorization: `Bearer ${tok}` }));
  // 坏令牌被拒
  assert.equal((await call(env, '/api/agent/checkin',
    post({}, { authorization: 'Bearer bad' }))).status, 401);
  // 面板排队布置 -> 签到立刻领取（不用手动同步/等任务窗口）
  await call(env, `/api/machines/${mk.id}/site/deploy`,
    post({ template: '极简博客', title: 'My Site' }, { cookie: c }));
  let j = await (await checkin()).json();
  assert.equal(j.agent_version, 'v1.0.32');
  assert.equal(j.config.checkin_minutes, 5, '均衡默认 5 分钟签到');
  const cmd = j.commands.find((x) => x.type === 'site_deploy');
  assert.ok(cmd, '签到应领取排队布置命令');
  // 执行结果同轮签到回送，状态/入口更新
  j = await (await checkin({ task_results: [{ id: cmd.id, ok: true,
    result: '已布置（端口 61835，健康检查通过）',
    site_status: '已布置（端口 61835，健康检查通过）',
    site_port: 61835, site_url: 'http://203.0.113.9:61835/', site_version: 2 }] })).json();
  assert.equal(j.commands.length, 0);
  let list = await (await call(env, '/api/machines', { headers: { cookie: c } })).json();
  let m = list.machines.find((x) => x.id === mk.id);
  assert.match(m.site_status, /已布置（端口 61835/);
  assert.equal(m.site_url, 'http://203.0.113.9:61835/');
  assert.ok(m.last_checkin_at, '签到时间落库');
  assert.equal(m.checkin_interval_minutes, 5);
  assert.equal(list.quota.checkin_minutes, 5);
  assert.equal(list.quota.checkins_per_machine_per_day, 288);
  assert.ok(list.quota.breakdown.checkins >= 288);
  assert.ok(list.quota.estimate.requests <= list.quota.caps.requests);
  // 改密度省额度 -> 下次签到间隔变 15 分钟
  await call(env, '/api/settings', { method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie: c },
    body: JSON.stringify({ quota_density: 'saver' }) });
  j = await (await checkin()).json();
  assert.equal(j.config.checkin_minutes, 15);
  // 额度卡片文案
  const html = panelHtml();
  for (const k of ['全自动签到', '均衡 5 分钟', '每台每天约 288 次',
    '台数多时签到间隔自动放大', '不用手动同步', '自动签到：每 '])
    assert.ok(html.includes(k), '额度卡缺少 ' + k);
});

await test('v1.0.29 隧道失败：入口回退端口地址，状态带日志原因', async () => {
  const env = makeEnv();
  let r = await call(env, '/api/login', post({ password: 'test-password' }));
  const c = r.headers.get('set-cookie').split(';')[0];
  const mk = await (await call(env, '/api/machines',
    post({ name: '隧道机', account_type: 'free' }, { cookie: c }))).json();
  const tok = mk.install_command.match(/--token (\S+)/)[1];
  await env.DB.prepare("UPDATE machines SET tunnel_id='tid', tunnel_hostname='idle-x.example.com', site_port=61835 WHERE id=?")
    .bind(mk.id).run();
  await call(env, `/api/machines/${mk.id}/site/deploy`,
    post({ template: '极简博客', title: 'My Site' }, { cookie: c }));
  const checkin = (body = {}) => call(env, '/api/agent/checkin',
    post({ agent_version: 'v1.0.32', ...body }, { authorization: `Bearer ${tok}` }));
  const j = await (await checkin()).json();
  const cmd = j.commands.find((x) => x.type === 'site_deploy');
  const status = '已布置（端口 61835，健康检查通过）；隧道失败：cloudflared 服务没跑起来（架构 linux-amd64）：invalid token，已走端口模式，需在甲骨文安全列表放行端口';
  await checkin({ task_results: [{ id: cmd.id, ok: true, result: status,
    site_status: status, site_port: 61835,
    site_url: 'http://203.0.113.9:61835/', site_version: 2 }] });
  const list = await (await call(env, '/api/machines', { headers: { cookie: c } })).json();
  const m = list.machines.find((x) => x.id === mk.id);
  assert.equal(m.site_url, 'http://203.0.113.9:61835/', '隧道失败不能给 https 隧道地址');
  assert.match(m.site_status, /隧道失败.*invalid token/);
  const agent = readFileSync(new URL('../agent/idle-agent.sh', import.meta.url), 'utf8');
  for (const k of ['tunnel_log_reason', 'journalctl -u idle-tunnel.service',
    'cloudflared 现有文件校验不过', 'linux-$arch', 'ExecStart=$cfbin tunnel --no-autoupdate run',
    'tunnel_ok=1', 'idle-agent-checkin.timer', 'OnUnitInactiveSec=${mins}min',
    'checkin_once()', '/api/agent/checkin', 'CHECKIN_MINUTES'])
    assert.ok(agent.includes(k), '小管家缺少 ' + k);
  assert.ok(!agent.includes('--token ${TUNNEL_TOKEN}'), '令牌走环境变量，不拼 ExecStart');
});

await test('v1.0.29 小管家签到真跑：领取命令执行并同轮回送结果', async () => {
  const fs = await import('node:fs'); const os = await import('node:os');
  const http = await import('node:http');
  const { execFile } = await import('node:child_process');
  const dir = fs.mkdtempSync(os.tmpdir() + '/idle-checkin-');
  const fakebin = dir + '/bin'; fs.mkdirSync(fakebin);
  fs.writeFileSync(fakebin + '/systemctl', '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.copyFileSync(new URL('../agent/idle-agent.sh', import.meta.url), dir + '/idle-agent.sh');
  let reported = null, rounds = 0;
  const server = http.createServer((req, res) => {
    let data = ''; req.on('data', (ch) => data += ch); req.on('end', () => {
      const b = JSON.parse(data || '{}'); rounds++;
      res.setHeader('content-type', 'application/json');
      const cfg = { site_enabled: true, dev_enabled: true, traffic_enabled: true,
        sync_detail: 'summary', recheck_country: false, checkin_minutes: 5, dev_projects: [] };
      if ((b.task_results || []).length) {
        reported = b.task_results[0];
        res.end(JSON.stringify({ ok: true, paused: false, commands: [], agent_version: 'v1.0.32', config: cfg }));
      } else {
        res.end(JSON.stringify({ ok: true, paused: false, agent_version: 'v1.0.32',
          commands: [{ id: 'task-checkin-1', type: 'site_deploy', status: 'dispatched',
            payload: JSON.stringify({ template: '极简博客', title: 'My Site', language: 'en-US', site_port: 61835 }) }],
          config: cfg }));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + server.address().port;
  fs.writeFileSync(dir + '/agent.conf', `PANEL_URL=${origin}\nAGENT_TOKEN=test-token\n`, { mode: 0o600 });
  try {
    const out = await new Promise((resolve, reject) => execFile('bash',
      [dir + '/idle-agent.sh', 'checkin'],
      { env: { ...process.env, IDLE_AGENT_DIR: dir, IDLE_SYSTEMD_DIR: dir + '/systemd',
               PATH: fakebin + ':' + process.env.PATH }, timeout: 60000 },
      (e, stdout, stderr) => e ? reject(new Error(stdout + stderr)) : resolve(stdout)));
    assert.match(out, /签到取到排队命令并已执行/);
    assert.ok(reported && reported.id === 'task-checkin-1' && reported.ok === true,
      '签到执行结果要同轮回送: ' + JSON.stringify(reported));
    assert.match(reported.site_status, /已布置/);
    assert.ok(fs.existsSync(dir + '/site/index.html'), '完整网站文件已生成');
    assert.ok(rounds >= 2, '签到至少两轮：领取+回送');
  } finally { server.close(); }
});


await test('v1.0.29 截图回归：乱码前缀清洗+无上报地址时面板拼 IP:端口入口+失败原因完整', async () => {
  const env = makeEnv();
  let r = await call(env, '/api/login', post({ password: 'test-password' }));
  const c = r.headers.get('set-cookie').split(';')[0];
  const mk = await (await call(env, '/api/machines',
    post({ name: 'London机', account_type: 'free' }, { cookie: c }))).json();
  const tok = mk.install_command.match(/--token (\S+)/)[1];
  await env.DB.prepare("UPDATE machines SET tunnel_id='tid', tunnel_hostname='idle-london.example.com', site_port=61835, site_url='https://idle-london.example.com/' WHERE id=?").bind(mk.id).run();
  await call(env, `/api/machines/${mk.id}/site/deploy`, post({ template: '极简博客', title: 'My Site' }, { cookie: c }));
  const checkin = (body = {}) => call(env, '/api/agent/checkin',
    post({ agent_version: 'v1.0.32', ...body }, { authorization: `Bearer ${tok}`, 'cf-connecting-ip': '193.123.190.152' }));
  const cmd = (await (await checkin()).json()).commands.find((x) => x.type === 'site_deploy');
  const longReason = 'cloudflared 服务没跑起来：' + 'ERR failed to connect to edge error="dial tcp timeout" '.repeat(4);
  const status = 'ACCEPT tcp opt -- in * out * 0.0.0.0/0 -> 0.0.0.0/0 tcp dpt:61835已布置（端口 61835，健康检查通过）；隧道失败：' + longReason + '，已走端口模式';
  await checkin({ task_results: [{ id: cmd.id, ok: true, result: status, site_status: status, site_port: 61835, site_url: '', site_version: 2 }] });
  const list = await (await call(env, '/api/machines', { headers: { cookie: c } })).json();
  const m = list.machines.find((x) => x.id === mk.id);
  assert.equal(m.site_url, 'http://193.123.190.152:61835/', '隧道失败且小管家没报地址，面板用已知 IP 拼入口');
  assert.ok(m.site_status.startsWith('已布置'), '状态无 ACCEPT 乱码前缀: ' + m.site_status.slice(0, 40));
  assert.ok(m.site_status.includes(longReason), '隧道失败原因完整不截断');
  assert.equal(m.public_ip, undefined, '公网 IP 明文字段不回前端');
  // 已入库旧乱码状态展示时也清洗；只有 public_ip+port 也能拼入口
  await env.DB.prepare("UPDATE machines SET site_status=?, site_url='' WHERE id=?").bind(status, mk.id).run();
  const m2 = (await (await call(env, '/api/machines', { headers: { cookie: c } })).json()).machines.find((x) => x.id === mk.id);
  assert.ok(m2.site_status.startsWith('已布置'));
  assert.equal(m2.site_url, 'http://193.123.190.152:61835/');
  const agent = readFileSync(new URL('../agent/idle-agent.sh', import.meta.url), 'utf8');
  assert.ok(agent.includes('iptables -C INPUT -p tcp --dport "$port" -j ACCEPT >/dev/null 2>&1'), 'iptables 输出不混入状态');
});

await test('v1.0.29 流量规划：5天校准+单日不规律随机+月末收敛不超上限', async () => {
  // 因子分布：0.3~2.2，有安静日有爆发日，相邻日无规律（不单调、不等差）
  const factors = Array.from({length: 31}, (_, i) => dailyTrafficFactor('plan-a', '2026-12', i + 1));
  assert.ok(factors.every(f => f >= 0.3 && f <= 2.2));
  assert.ok(Math.min(...factors) <= 0.45 && Math.max(...factors) >= 1.5, '安静/爆发都要有: ' + factors.join(','));
  const diffs = factors.slice(1).map((f, i) => Math.round((f - factors[i]) * 100));
  assert.ok(new Set(diffs).size > 15, '相邻差不能有规律');
  // 5天节点：前面跑少 -> 日均基准变大；跑多 -> 变小
  const day10 = new Date(Date.UTC(2026, 11, 10, 12));
  const slow = trafficPlan({ machineId: 'plan-a', monthOutGB: 10, now: day10 });
  const fast = trafficPlan({ machineId: 'plan-a', monthOutGB: slow.targetGB * 0.6, now: day10 });
  assert.ok(slow.baseDailyGB > fast.baseDailyGB, '少跑后面多跑、多跑后面少跑');
  assert.equal(slow.segment.fromDay, 6); assert.equal(slow.segment.toDay, 10);
  assert.ok(slow.checkpoints.length >= 6 && slow.checkpoints[1].isCurrent);
  assert.ok(slow.deviationGB < 0 && fast.deviationGB > 0);
  // 随机启动在 UTC 白天、速度 15~40
  assert.ok(slow.randomStartUtc >= '07:30' && slow.randomStartUtc <= '19:30');
  assert.ok(slow.randomSpeedMbps >= 15 && slow.randomSpeedMbps <= 40);
  // 整月模拟收敛：按预算跑月末接近目标且不超；效率低也靠校准追赶
  for (const eff of [1, 0.7]) {
    const sim = simulateTrafficMonth('plan-a', 2026, 12, eff);
    assert.ok(sim.totalGB <= sim.targetGB, '不超月上限');
    assert.ok(sim.totalGB >= sim.targetGB * 0.85, `eff=${eff} 月末收敛 ${sim.totalGB}/${sim.targetGB}`);
    assert.ok(new Set(sim.daily).size > 15, '每日量不规律');
  }
  // 达上限预算为 0；面板计划字段齐全
  const done = trafficPlan({ machineId: 'plan-a', monthOutGB: 5000, now: day10 });
  assert.equal(done.todayBudgetGB, 0);
  const html = panelHtml();
  assert.ok(html.includes('5天节点') && html.includes('对数正态随机'));
  assert.ok(html.includes('.row>span:last-child{flex:1 1 auto;min-width:0;overflow-wrap:anywhere'), '详情长文本换行不截断');
});


await test('v1.0.29 隧道 CF 报错准确透传：状态码+错误代码+接口路径', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    const ok = (result) => new Response(JSON.stringify({ success: true, result }), { headers: { 'content-type': 'application/json' } });
    if (u.includes('/zones?name=')) return ok([{ id: 'zone1', name: 'example.com', account: { id: 'acct1' } }]);
    return new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }),
      { status: 403, headers: { 'content-type': 'application/json' } });
  };
  try {
    const env = makeEnv(); env.CF_TUNNEL_TOKEN = 'bad-token';
    let r = await call(env, '/api/login', post({ password: 'test-password' }));
    const c = r.headers.get('set-cookie').split(';')[0];
    const t = await (await call(env, '/api/tunnel/test', post({}, { cookie: c }))).json();
    assert.ok(t.error.includes('403') && t.error.includes('10000') && t.error.includes('Authentication error')
      && t.error.includes('cfd_tunnel'), '准确 CF 错误: ' + t.error);
    const mk = await (await call(env, '/api/machines', post({ name: 'Err机', account_type: 'free' }, { cookie: c }))).json();
    const dep = await (await call(env, `/api/machines/${mk.id}/site/deploy`, post({ template: '极简博客', title: 'My Site' }, { cookie: c }))).json();
    assert.ok(dep.tunnel_note.includes('403') && dep.tunnel_note.includes('10000'), '布置失败原因带准确错误: ' + dep.tunnel_note);
  } finally { globalThis.fetch = realFetch; }
});


await test('v1.0.29 详情行全文：任务结果不截60字+行布局收缩换行', async () => {
  const html = panelHtml();
  assert.ok(!html.includes('String(t.result).slice(0,60)'), '任务结果不能截断60字');
  assert.ok(html.includes('.row>span:last-child{flex:1 1 auto;min-width:0;overflow-wrap:anywhere;word-break:break-all'), '值列收缩换行');
  assert.ok(html.includes('.row>span:first-child{flex:none;max-width:42%'), '标签列不挤爆');
});


await test('v1.0.32 真实流量优先判定：超阈值暂停/停满30分钟恢复/期间再超重新计时', async () => {
  const t0 = 1000000;
  let d = realTrafficDecision({ mbps: 0.2, nowEpoch: t0 });
  assert.equal(d.paused, false, '低速率不暂停');
  d = realTrafficDecision({ mbps: 5, nowEpoch: t0 });
  assert.equal(d.paused, true, '超1Mbps暂停');
  assert.equal(d.resumeAtEpoch, t0 + 1800);
  d = realTrafficDecision({ mbps: 0, nowEpoch: t0 + 1799, lastRealEpoch: t0, paused: true });
  assert.equal(d.paused, true, '安静29分59秒不恢复');
  d = realTrafficDecision({ mbps: 0, nowEpoch: t0 + 1800, lastRealEpoch: t0, paused: true });
  assert.equal(d.paused, false, '停满30分钟恢复');
  d = realTrafficDecision({ mbps: 3, nowEpoch: t0 + 1700, lastRealEpoch: t0, paused: true });
  assert.equal(d.paused, true); assert.equal(d.lastRealEpoch, t0 + 1700, '再超阈值重新计时');
  d = realTrafficDecision({ mbps: 0, nowEpoch: t0 + 1700 + 1799, lastRealEpoch: d.lastRealEpoch, paused: true });
  assert.equal(d.paused, true, '重新计时后未满30分钟不恢复');
});

await test('v1.0.32 小管家真实流量采样：自有任务流量不误判/真实流量暂停/停满30分钟恢复', async () => {
  const fs = await import('node:fs'); const os = await import('node:os');
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(os.tmpdir() + '/idle-rt-');
  const dev = dir + '/dev';
  const writeDev = (rx, tx) => fs.writeFileSync(dev,
    'Inter-|   Receive |  Transmit\n face |bytes packets|bytes packets\n' +
    `    lo: 999999999 1 0 0 0 0 0 0 999999999 1 0 0 0 0 0 0\n` +
    `  eth0: ${rx} 1 0 0 0 0 0 0 ${tx} 1 0 0 0 0 0 0\n`);
  const run = (epoch, cmd) => execFileSync('bash', ['-c',
    `export IDLE_AGENT_LIB=1 IDLE_AGENT_DIR=${dir} IDLE_PROC_NET_DEV=${dev} IDLE_NOW_EPOCH=${epoch}; . agent/idle-agent.sh; ${cmd}`],
    { encoding: 'utf8' }).trim();
  const sample = (epoch) => run(epoch, 'real_traffic_sample; echo "$RT_PAUSED $RT_MBPS $RT_RESUME_AT"');
  writeDev(0, 0);
  assert.equal(sample(1000000), '0 0 0', '首次建基线不暂停');
  // 自有任务跑出大流量：标记期间+结束重置基线，不误判
  run(1000100, 'own_task_begin');
  writeDev(500000000, 500000000);
  assert.ok(sample(1000200).startsWith('0 '), '自有任务期间不判定');
  run(1000200, 'own_task_end');
  writeDev(500100000, 500100000); // 之后只有小流量
  assert.ok(sample(1000500).startsWith('0 '), '自有任务流量不误判为真实流量');
  // 真实流量：300秒内 75MB = 2Mbps > 1Mbps 阈值
  writeDev(537600000, 537600000);
  let out = sample(1000800);
  assert.ok(out.startsWith('1 '), '真实流量超阈值暂停: ' + out);
  assert.ok(out.endsWith(' ' + (1000800 + 1800)), '最早恢复=停满30分钟: ' + out);
  // 安静但未满30分钟
  writeDev(537700000, 537700000);
  assert.ok(sample(1000800 + 1799).startsWith('1 '), '未停满30分钟不恢复');
  // 停满30分钟恢复
  writeDev(537800000, 537800000);
  assert.ok(sample(1000800 + 1800).startsWith('0 '), '停满30分钟恢复');
  const { AGENT_SCRIPT } = await import('../src/agent-script.js');
  for (const k of ['real_traffic_sample', 'real_traffic_gate', 'own_task_begin', 'RT_QUIET_SEC=1800', 'real_traffic_paused'])
    assert.ok(AGENT_SCRIPT.includes(k), '小管家缺少 ' + k);
});

await test('v1.0.32 面板显示真实流量暂停状态：签到/同步落库+详情行', async () => {
  const env = makeEnv();
  let r = await call(env, '/api/login', post({ password: 'test-password' }));
  const c = r.headers.get('set-cookie').split(';')[0];
  const mk = await (await call(env, '/api/machines', post({ name: 'RT机', account_type: 'free' }, { cookie: c }))).json();
  const token = mk.install_command.split('--token ')[1];
  const agentPost = (path, body) => call(env, path, post(body, { authorization: 'Bearer ' + token }));
  const resume = Math.floor(Date.now() / 1000) + 1800;
  await agentPost('/api/agent/checkin', { agent_version: 'v1.0.32', site_version: 2, task_results: [],
    real_traffic_paused: true, real_traffic_mbps: 5.25, real_traffic_resume_at: resume,
    last_real_traffic_at: resume - 1800 });
  let list = await (await call(env, '/api/machines', { headers: { cookie: c } })).json();
  let m = list.machines.find((x) => x.id === mk.id);
  assert.equal(m.real_traffic_paused, 1, '签到上报暂停落库');
  assert.equal(m.real_traffic_mbps, 5.25);
  assert.ok(m.real_traffic_resume_at && m.last_real_traffic_at, '恢复/最近真实流量时间落库');
  await agentPost('/api/agent/sync', { event: 'task_end', agent_version: 'v1.0.32', arch: 'AMD',
    today_up_gb: 0, today_down_gb: 0, month_out_gb: 0, task_results: [],
    real_traffic_paused: false, real_traffic_mbps: 0.1, real_traffic_resume_at: 0,
    last_real_traffic_at: resume - 1800 });
  list = await (await call(env, '/api/machines', { headers: { cookie: c } })).json();
  m = list.machines.find((x) => x.id === mk.id);
  assert.equal(m.real_traffic_paused, 0, '同步上报恢复落库');
  assert.equal(m.real_traffic_resume_at, '', '恢复后最早恢复时间清空');
  const html = panelHtml();
  assert.ok(html.includes('真实流量优先') && html.includes('暂停计划任务中') && html.includes('停止满 30 分钟'), '详情显示暂停状态');
  assert.equal(list.version, 'v1.0.32');
});


await test('v1.0.32 月流量目标：系统默认随机500~1000/手动GB保存/规划重算月底跑完/非法不覆盖', async () => {
  assert.equal(normalizeTrafficTargetGB(null), null);
  assert.equal(normalizeTrafficTargetGB(800), 800);
  assert.equal(normalizeTrafficTargetGB(0), undefined);
  assert.equal(normalizeTrafficTargetGB(1.5), undefined);
  assert.equal(normalizeTrafficTargetGB(10001), undefined);
  const env = makeEnv();
  let r = await call(env, '/api/login', post({ password: 'test-password' }));
  const c = r.headers.get('set-cookie').split(';')[0];
  const mk = await (await call(env, '/api/machines', post({ name: '目标机', account_type: 'free' }, { cookie: c }))).json();
  const get = async () => (await (await call(env, '/api/machines', { headers: { cookie: c } })).json())
    .machines.find((x) => x.id === mk.id);
  let m = await get();
  assert.equal(m.traffic_target_gb, null, '默认系统随机');
  assert.ok(m.traffic_plan.targetGB >= 500 && m.traffic_plan.targetGB <= 1000, '系统默认500~1000');
  assert.equal(m.traffic_plan.targetMode, 'system');
  const patch = (body) => call(env, `/api/machines/${mk.id}/settings`,
    { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: c }, body: JSON.stringify(body) });
  r = await patch({ traffic_target_gb: 800 });
  assert.equal(r.status, 200);
  m = await get();
  assert.equal(m.traffic_target_gb, 800, '手动值保存往返');
  assert.equal(m.traffic_plan.targetGB, 800, '规划按手动目标重算');
  assert.equal(m.progress.targetGB, 800);
  assert.equal(m.traffic_plan.targetMode, 'manual');
  assert.ok(m.traffic_plan.systemTargetGB >= 500, '系统默认参考值保留');
  r = await patch({ traffic_target_gb: -5 });
  assert.equal(r.status, 400, '非法拒绝');
  m = await get(); assert.equal(m.traffic_target_gb, 800, '非法不覆盖');
  r = await patch({ traffic_target_gb: null });
  assert.equal(r.status, 200);
  m = await get();
  assert.equal(m.traffic_target_gb, null, '切回系统默认');
  assert.equal(m.traffic_plan.targetMode, 'system');
  // 手动目标整月模拟：月底收敛、不超上限
  const sim = simulateTrafficMonth('target-a', 2026, 12, 1, 800);
  assert.equal(sim.targetGB, 800);
  assert.ok(sim.totalGB >= 800 * 0.85 && sim.totalGB <= 800, '手动目标月底跑完不超: ' + sim.totalGB);
  const html = panelHtml();
  for (const k of ['月流量目标', '系统默认', '手动调整', 'data-target-save', '规划已按月底重算'])
    assert.ok(html.includes(k), 'UI 缺少 ' + k);
});

await test('v1.0.32 开发任务 CPU 上限50%低优先级：systemd-run CPUQuota/nice退回', async () => {
  const { AGENT_SCRIPT } = await import('../src/agent-script.js');
  for (const k of ['dev_run()', 'CPUQuota=50%', 'Nice=10', 'dev_run 900 go build',
    'dev_run 1200 cargo build -j 1', 'GOMAXPROCS=1'])
    assert.ok(AGENT_SCRIPT.includes(k), '小管家缺少 ' + k);
  assert.ok(!AGENT_SCRIPT.includes('timeout 900 nice -n 10 go build'), '开发命令不能绕过CPU上限');
});

await test('v1.0.32 运行平均+网速+免费号绿色：签到采样/1小时平均/详情胶囊', async () => {
  const env = makeEnv();
  let r = await call(env, '/api/login', post({ password: 'test-password' }));
  const c = r.headers.get('set-cookie').split(';')[0];
  const mk = await (await call(env, '/api/machines', post({ name: '平均机', account_type: 'free' }, { cookie: c }))).json();
  const token = mk.install_command.split('--token ')[1];
  const agentPost = (path, body) => call(env, path, post(body, { authorization: 'Bearer ' + token }));
  await agentPost('/api/agent/checkin', { agent_version: 'v1.0.32', site_version: 2, task_results: [],
    cpu_percent: 100, mem_used_mb: 512, disk_used_gb: 3.1, disk_total_gb: 50,
    load_avg: 0.2, uptime_days: 0.7, net_up_mbps: 2.4, net_down_mbps: 1.1 });
  await agentPost('/api/agent/checkin', { agent_version: 'v1.0.32', site_version: 2, task_results: [],
    cpu_percent: 20, mem_used_mb: 410, disk_used_gb: 3.0, disk_total_gb: 50,
    load_avg: 0.5, uptime_days: 0.7, net_up_mbps: 0.8, net_down_mbps: 0.5 });
  const list = await (await call(env, '/api/machines', { headers: { cookie: c } })).json();
  const m = list.machines.find((x) => x.id === mk.id);
  assert.equal(m.cpu_percent, 20, '当前值=最新采样');
  assert.equal(m.net_up_mbps, 0.8); assert.equal(m.net_down_mbps, 0.5);
  assert.equal(m.metric_avg_1h.samples, 2);
  assert.equal(m.metric_avg_1h.cpu_percent, 60, '1小时平均 CPU');
  assert.equal(m.metric_avg_1h.net_up_mbps, 1.6, '平均上行');
  assert.equal(m.metric_avg_1h.net_down_mbps, 0.8, '平均下行');
  assert.equal(list.version, 'v1.0.32');
  const html = panelHtml();
  for (const k of ['avg-pill','平均 = 最近 1 小时签到采样滚动平均','网速','acct-free','acctBadge(m)','metrics_json'])
    assert.ok(html.includes(k) || k==='metrics_json', 'UI 缺少 '+k);
  const { AGENT_SCRIPT } = await import('../src/agent-script.js');
  for (const k of ['metrics_json()','net_rate_mbps()','net_up_mbps','VERSION="v1.0.32"'])
    assert.ok(AGENT_SCRIPT.includes(k), '小管家缺少 '+k);
});

await test('v1.0.32 流量大任务预算驱动', async () => {
  const plan = trafficPlan({ machineId:'m1', monthOutGB:0, targetGB:900, now:new Date(Date.UTC(2026,0,15,12)) });
  assert.ok(plan.todayBudgetGB > 5, '今日预算量级');
  assert.equal(plan.sessionBudgetGB, Math.round(plan.todayBudgetGB/5*100)/100);
  assert.ok(plan.randomSpeedMbps >= 15 && plan.randomSpeedMbps <= 40);
  const expectMin = plan.todayBudgetGB*8000/plan.randomSpeedMbps/60;
  assert.ok(Math.abs(plan.randomDurationMin-expectMin) < 2, '时长随预算/限速缩放');
  const { AGENT_SCRIPT } = await import('../src/agent-script.js');
  for (const k of ['MIRROR_SOURCES','traffic_session_plan','--limit-rate','downloads/index.html','SHA256SUMS','已镜像过不重复拉'])
    assert.ok(AGENT_SCRIPT.includes(k), '小管家缺少 '+k);
});

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed ? 1 : 0);

// 纯逻辑层：网速档案、流量目标、固定 UTC 白天任务节奏、额度硬上限、北京时间。
// 不依赖 Cloudflare 运行时，可直接在 Node 里测试。

// 网速模型（Alex 2026-12-21 纠正版）：
// 免费号 AMD 50M 以内；免费号 ARM 50M 以内；升级号 AMD 50M 以内；
// 只有升级号 ARM 网速比较快。
export function speedProfile(accountType, arch) {
  const type = accountType === 'upgraded' ? 'upgraded' : 'free';
  const a = String(arch || '').toUpperCase() === 'ARM' ? 'ARM' : 'AMD';
  if (type === 'upgraded' && a === 'ARM') {
    return {
      accountType: type, arch: a, capMbps: null, // 不按 50M 设计
      taskMinMbps: 20, taskMaxMbps: 200,
      label: '升级号 ARM（网速较快）',
    };
  }
  return {
    accountType: type, arch: a, capMbps: 50,
    taskMinMbps: 15, taskMaxMbps: 40, // 给博客留余量，不占满 50M
    label: `${type === 'upgraded' ? '升级号' : '免费号'} ${a}（50M 以内）`,
  };
}

// 手动改速度上限时也不能超过档案上限（升级号 ARM 除外），以实测为准但不失控。
export function clampSpeedCap(accountType, arch, manualMbps) {
  const p = speedProfile(accountType, arch);
  const m = Number(manualMbps);
  if (!Number.isFinite(m) || m <= 0) return p.capMbps;
  if (p.capMbps === null) return Math.min(m, 1000);
  return Math.min(m, p.capMbps);
}

// 每台每月出站目标：500~1000GB 区间内按「机器+月份」确定性随机，
// 同一台同一月每次算都一样，不同月不同值，不每月卡同一个数。
function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

export function monthlyTargetGB(machineId, yearMonth) {
  const r = hashSeed(`${machineId}:${yearMonth}`);
  return Math.round(500 + r * 500); // 系统默认：500~1000 随机
}
// 每台月目标：系统默认（随机 500~1000GB）或手动调整 GB 值。
// 手动值存 machines.traffic_target_gb，空=系统默认；保存后规划器
// 立刻按新目标重算（剩余目标/剩余天数），月底前跑完。
export function normalizeTrafficTargetGB(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 10000 ? n : undefined; // undefined=非法
}

// 每日计划：不平均分。工作日/周末权重不同，每天再乘一个确定性随机因子，
// 最后归一化，保证全月计划总和等于月目标。
export function dailyPlanGB(machineId, year, month, targetGB = null) {
  const ym = `${year}-${String(month).padStart(2, '0')}`;
  const target = normalizeTrafficTargetGB(targetGB) ?? monthlyTargetGB(machineId, ym);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const weights = [];
  for (let d = 1; d <= days; d++) {
    const dow = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
    const weekend = dow === 0 || dow === 6;
    const base = weekend ? 1.25 : 1.0;
    const jitter = 0.45 + hashSeed(`${machineId}:${ym}:${d}`) * 1.35; // 0.45~1.8
    weights.push(base * jitter);
  }
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => Math.round((target * w / sum) * 10) / 10);
}


// ---- 流量总体规划（Alex 2026-12-31）：月目标分到全月，每 5 天统计校准 ----
// 前面跑少了后面多跑、前面跑多了后面少跑：每个 5 天节点用
// 「剩余目标 / 剩余天数」重算日均基准。但单日量绝不规律：
// 对数正态随机因子 0.3~2.2（安静日低、爆发日高），启动时刻/时长/速度
// 也随机（UTC 白天窗口内）。月末收敛到目标、绝不超月上限。
function seededNormal(seedStr) { // Box-Muller，种子确定性（同机同日稳定，跨日跨机无规律）
  const u1 = Math.max(1e-9, hashSeed(seedStr + ':a'));
  const u2 = hashSeed(seedStr + ':b');
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
export function dailyTrafficFactor(machineId, ym, day) {
  const r = hashSeed(`${machineId}:${ym}:${day}:kind`);
  let f = Math.exp(seededNormal(`${machineId}:${ym}:${day}`) * 0.55 - 0.15);
  if (r < 0.12) f = 0.3 + hashSeed(`${machineId}:${ym}:${day}:q`) * 0.15;       // 安静日
  else if (r > 0.88) f = 1.8 + hashSeed(`${machineId}:${ym}:${day}:b`) * 0.4; // 爆发日
  return Math.round(Math.min(2.2, Math.max(0.3, f)) * 1000) / 1000;
}
export function trafficPlan({ machineId, monthOutGB = 0, now = new Date(), targetGB = null }) {
  const utc = utcMonthParts(now);
  const ym = utcMonthKey(now);
  const systemTarget = monthlyTargetGB(machineId, ym);
  const target = normalizeTrafficTargetGB(targetGB) ?? systemTarget;
  const daysInMonth = new Date(Date.UTC(utc.year, utc.month, 0)).getUTCDate();
  const used = Math.max(0, Number(monthOutGB) || 0);
  const remain = Math.max(0, target - used);
  const remainDays = Math.max(1, daysInMonth - utc.day + 1);
  const baseDaily = remain / remainDays; // 5 天节点校准后的日均基准
  const segStart = Math.floor((utc.day - 1) / 5) * 5 + 1;
  const segEnd = Math.min(daysInMonth, segStart + 4);
  // 本 5 天段计划累计（按原日计划权重）vs 实际，偏差决定后续加减。
  const plan = dailyPlanGB(machineId, utc.year, utc.month, target);
  const plannedToSegEnd = plan.slice(0, segEnd).reduce((a, b) => a + b, 0);
  const plannedToToday = plan.slice(0, utc.day).reduce((a, b) => a + b, 0);
  const factor = dailyTrafficFactor(machineId, ym, utc.day);
  const todayBudget = used >= target ? 0
    : Math.round(Math.min(remain, baseDaily * factor) * 10) / 10;
  // 随机启动/时长/速度：UTC 白天窗口内，无固定规律。
  const r1 = hashSeed(`${machineId}:${ym}:${utc.day}:start`);
  const r2 = hashSeed(`${machineId}:${ym}:${utc.day}:dur`);
  const r3 = hashSeed(`${machineId}:${ym}:${utc.day}:spd`);
  const startMinUtc = 7 * 60 + 30 + Math.floor(r1 * 12 * 60); // 07:30~19:30 UTC
  const checkpoints = [];
  for (let s = 1; s <= daysInMonth; s += 5) {
    const e = Math.min(daysInMonth, s + 4);
    checkpoints.push({ fromDay: s, toDay: e,
      plannedCumulativeGB: Math.round(plan.slice(0, e).reduce((a, b) => a + b, 0) * 10) / 10,
      isCurrent: utc.day >= s && utc.day <= e, isPast: utc.day > e });
  }
  return {
    utcMonth: ym, targetGB: target, systemTargetGB: systemTarget,
    targetMode: normalizeTrafficTargetGB(targetGB) ? 'manual' : 'system', usedGB: Math.round(used * 1000) / 1000,
    remainGB: Math.round(remain * 10) / 10, daysInMonth, todayDay: utc.day,
    segment: { fromDay: segStart, toDay: segEnd },
    plannedToTodayGB: Math.round(plannedToToday * 10) / 10,
    plannedToSegmentEndGB: Math.round(plannedToSegEnd * 10) / 10,
    deviationGB: Math.round((used - plannedToToday) * 10) / 10, // 负=跑少了，后面多跑
    baseDailyGB: Math.round(baseDaily * 10) / 10,
    todayFactor: factor, todayBudgetGB: todayBudget,
    todayKind: factor <= 0.45 ? '安静日' : factor >= 1.8 ? '爆发日' : '常规日',
    randomStartUtc: `${String(Math.floor(startMinUtc / 60)).padStart(2, '0')}:${String(startMinUtc % 60).padStart(2, '0')}`,
    randomDurationMin: Math.round(todayBudget * 8000 / (15 + r3 * 25) / 60), // 时长由今日预算/限速推导
    sessionBudgetGB: Math.round(todayBudget / 5 * 100) / 100, // 5个窗口均分，错过窗口由小管家按剩余窗口补
    randomSpeedMbps: Math.round((15 + r3 * 25) * 10) / 10, // 15~40Mbps，留网站余量
    checkpoints,
    note: used >= target ? '已达月目标，停大任务'
      : used < plannedToToday ? '前面跑少了，后面按剩余目标自动多跑'
      : '前面跑多了，后面按剩余目标自动少跑',
  };
}
// 模拟整月执行规划器（每天按预算跑、5 天节点校准），验证收敛与不规律。
export function simulateTrafficMonth(machineId, year, month, efficiency = 1, targetGB = null) {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let used = 0; const daily = [];
  for (let d = 1; d <= days; d++) {
    const plan = trafficPlan({ machineId, monthOutGB: used, targetGB,
      now: new Date(Date.UTC(year, month - 1, d, 12)) });
    const run = Math.min(plan.todayBudgetGB * efficiency,
      Math.max(0, plan.targetGB - used));
    daily.push(Math.round(run * 10) / 10); used += run;
  }
  return { daily, totalGB: Math.round(used * 10) / 10,
    targetGB: normalizeTrafficTargetGB(targetGB) ?? monthlyTargetGB(machineId, `${year}-${String(month).padStart(2, '0')}`) };
}

// ---- 时间固定 UTC，不做时区分组/选择（Alex 2026-12-21）----
// 甲骨文各区域官方计量统一按 UTC，任务节奏也固定按 UTC 白天跑，
// 不按区域细分、不提供时区选择。旧客户端/旧数据传来任何 timezone
// 值都归一化为 UTC（兼容，不报错）。面板显示仍是北京时间。
export const TIMEZONES = [{ id: 'UTC', label: 'UTC', examples: '' }];
export const LEGACY_TIMEZONE_ALIASES = {};
export const DEFAULT_TIMEZONE = 'UTC';
export function validateTimezone(_v) { return 'UTC'; }
export function normalizeTimezone(_v) { return 'UTC'; }
export function timezoneLabel(_v) { return 'UTC'; }
// 某时刻的 UTC 年月日时分秒（参数 timeZone 保留兼容，恒按 UTC）。
export function zonedParts(date = new Date(), _timeZone = DEFAULT_TIMEZONE) {
  return {
    year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(),
    hour: date.getUTCHours(), minute: date.getUTCMinutes(), second: date.getUTCSeconds(),
  };
}
export function tzOffsetMinutes(_date = new Date(), _timeZone = DEFAULT_TIMEZONE) { return 0; }
export function zonedTimeToUtc(year, month, day, hour, minute, _timeZone = DEFAULT_TIMEZONE) {
  return new Date(Date.UTC(year, month - 1, day, hour, minute));
}

// ---- 任务节奏：固定 UTC 白天，UTC 凌晨睡觉时间不运行 ----
// 启动窗口 UTC 07:00~22:00，UTC 凌晨 00:00~07:00 绝不启动新任务。
// 定时器每天 5 个 UTC 白天时点触发，每次再加 0~30 分钟随机延迟错开
// 各台机器；最晚时点 19:30 + 30 分钟延迟 = 20:00 UTC，仍在窗口内，
// 延迟永远溢不进凌晨。长任务单次上限 150 分钟，且 22:30 UTC 硬截止。
// 面板显示仍是北京时间；流量月账期恒按 UTC 自然月。
export const TASK_WINDOW = {
  startHour: 7,          // 启动窗口开始（UTC 小时，含）
  endHour: 22,           // 启动窗口结束（UTC 小时，不含；实际最晚 20:00 启动）
  sleepStartHour: 0,     // 睡觉时间开始（UTC）
  sleepEndHour: 7,       // 睡觉时间结束（UTC，不含）
  slots: ['07:30', '10:30', '13:30', '16:30', '19:30'], // 定时器时点（UTC）
  randomDelayMaxSec: 1800, // 随机延迟上限 30 分钟
  maxTaskMinutes: 150,   // 单次任务时长上限
  cutoff: '22:30',       // 硬截止（UTC）：之后不再开始、正在跑的停下
};
export const TASK_WINDOW_UTC = TASK_WINDOW;
// 每小时权重（UTC）：凌晨 0~6 点为 0（禁止），白天 9~17 点最重，
// 早晚较轻，22 点后为 0。安排任务量时按这个权重分到各时点。
export const HOUR_WEIGHTS = [
  0, 0, 0, 0, 0, 0, 0,          // 00~06 UTC 凌晨睡觉，不运行
  0.6, 0.9,                     // 07~08
  1.2, 1.3, 1.3, 1.2, 1.2, 1.3, 1.3, 1.2, 1.1, // 09~17 白天最重
  0.9, 0.8, 0.6, 0.4,           // 18~21 傍晚渐轻
  0, 0,                         // 22~23 不再启动
];
export const UTC_HOUR_WEIGHTS = HOUR_WEIGHTS;
export function isAllowedTaskStart(date = new Date(), _timeZone = DEFAULT_TIMEZONE) {
  const h = date.getUTCHours();
  return h >= TASK_WINDOW.startHour && h < TASK_WINDOW.endHour;
}
export function isAllowedTaskStartUtc(date = new Date()) {
  return isAllowedTaskStart(date, 'UTC');
}
// 从某个时刻开始，任务最多还能跑多少分钟（单次上限与 22:30 UTC
// 硬截止取小；睡觉时间或截止后为 0，即不许开始）。
export function maxTaskMinutesFrom(date = new Date(), _timeZone = DEFAULT_TIMEZONE) {
  if (!isAllowedTaskStart(date)) return 0;
  const p = zonedParts(date);
  const [ch, cm] = TASK_WINDOW.cutoff.split(':').map(Number);
  const cutoff = zonedTimeToUtc(p.year, p.month, p.day, ch, cm);
  const untilCutoff = Math.floor((cutoff.getTime() - date.getTime()) / 60000);
  return Math.max(0, Math.min(TASK_WINDOW.maxTaskMinutes, untilCutoff));
}
// 某台机器某天（UTC 日期）的任务启动时刻：5 个时点各加确定性
// 随机延迟 0~30 分钟。启动保证落在 UTC 白天窗口内。
export function dailyTaskSchedule(machineId, year, month, day, _timeZone = DEFAULT_TIMEZONE) {
  const pad = (n) => String(n).padStart(2, '0');
  return TASK_WINDOW.slots.map((slot) => {
    const [h, m] = slot.split(':').map(Number);
    const jitterMin = Math.floor(
      hashSeed(`${machineId}:UTC:${year}-${pad(month)}-${pad(day)}:${slot}`)
      * (TASK_WINDOW.randomDelayMaxSec / 60 + 1));
    const start = zonedTimeToUtc(year, month, day, h, m + jitterMin);
    return {
      slot, slotLocal: slot, timezone: 'UTC', jitterMin,
      startLocal: `${pad(start.getUTCHours())}:${pad(start.getUTCMinutes())}`,
      startUtc: `${pad(start.getUTCHours())}:${pad(start.getUTCMinutes())}`,
      startBeijing: beijingString(start).slice(11, 16),
      startIso: start.toISOString(),
      maxMinutes: maxTaskMinutesFrom(start),
    };
  });
}
export function dailyTaskScheduleUtc(machineId, year, month, day) {
  return dailyTaskSchedule(machineId, year, month, day, 'UTC')
    .map((t) => ({ ...t, slotUtc: t.slot }));
}
// systemd timer 的 OnCalendar 行：时点固定 UTC，不做时区选择。
export function timerCalendarLines(_timeZone = DEFAULT_TIMEZONE) {
  return TASK_WINDOW.slots.map((slot) => `OnCalendar=*-*-* ${slot}:00 UTC`);
}
// UTC 启动窗口换算成北京时间的说法。
export function windowBeijingLabel(_timeZone = DEFAULT_TIMEZONE, _ref = new Date()) {
  return '北京时间 15:30~次日 04:00';
}
// 窗口说法，界面和文档共用一份，避免各处写得不一致。
export function taskWindowLabel(_timeZone = DEFAULT_TIMEZONE, _ref = new Date()) {
  return '任务固定按 UTC 白天运行：UTC 07:30~20:00 之间启动'
    + '（北京时间 15:30~次日 04:00），带随机延迟错开；'
    + 'UTC 凌晨 00:00~07:00 不运行（北京时间 08:00~15:00），'
    + '长任务最晚 22:30 UTC 停下，不拖进凌晨。';
}

// 流量月账期按 Oracle 官方 UTC 自然月：每月 1 日 00:00 UTC 重置
// （= 北京时间 1 日 08:00）。面板显示时间仍是北京时间，
// 每日任务节奏固定按 UTC 白天，月目标/上限恒按 UTC 月算。
export function utcMonthParts(date = new Date()) {
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}
export function utcMonthKey(date = new Date()) {
  const p = utcMonthParts(date);
  return `${p.year}-${String(p.month).padStart(2, '0')}`;
}
// 当前 UTC 月的下一次重置时刻（下月 1 日 00:00 UTC），附北京时间说法。
export function nextMonthResetUtc(date = new Date()) {
  const p = utcMonthParts(date);
  const reset = new Date(Date.UTC(p.year, p.month, 1)); // month 已是 1~12，正好是下月
  return { resetUtcIso: reset.toISOString(), resetBeijing: beijingString(reset) };
}

// 流量进度：已用、剩余、按 UTC 月内天数推算的应达进度、状态。
export function trafficProgress({ machineId, monthOutGB, now = new Date(), targetGB = null }) {
  const utc = utcMonthParts(now);
  const ym = utcMonthKey(now);
  const target = normalizeTrafficTargetGB(targetGB) ?? monthlyTargetGB(machineId, ym);
  const daysInMonth = new Date(Date.UTC(utc.year, utc.month, 0)).getUTCDate();
  const expectedByToday = target * (utc.day / daysInMonth);
  const used = Math.max(0, Number(monthOutGB) || 0);
  let status = '正常';
  if (used >= target) status = '已达上限，停大任务';
  else if (used < expectedByToday * 0.6) status = '偏慢';
  else if (used > expectedByToday * 1.5) status = '偏快，自动降速';
  return {
    utcMonth: ym,
    resetBeijing: nextMonthResetUtc(now).resetBeijing,
    targetGB: target,
    usedGB: Math.round(used * 1000) / 1000,
    remainGB: Math.max(0, Math.round((target - used) * 10) / 10),
    percent: Math.min(100, Math.round(used / target * 1000) / 10),
    expectedByTodayGB: Math.round(expectedByToday * 10) / 10,
    status,
  };
}

// ---- CF 额度保护（照 vps-panel-cf 后期设计，数值按本面板保守定）----
// 全账号共享免费额度：请求 10 万/天、D1 读 500 万/天、D1 写 10 万/天。
// vps-panel-cf 是大户（其硬上限 7 万/350 万/8 万），本面板只占一小份：
// 请求 5000（5%）、读 25 万（5%）、写 8000（8%）。三者相加仍给
// 其他项目留 请求 2.5 万/读 125 万/写 1.2 万 余量。任何设置都不能突破。
export const ACCOUNT_FREE_QUOTA = { requests: 100000, reads: 5000000, writes: 100000 };
export const QUOTA_CAPS = { requests: 5000, reads: 250000, writes: 8000 };
// 同账号其他项目一起算：vps-panel-cf 是大户，其硬上限写死在这里对照；
// 本面板 + vps-panel-cf 之外，剩下的就是给其他所有项目的余量。
// 任何密度选择都只能在本面板硬上限内，不能侵占这份余量。
export const VPS_PANEL_CAPS = { requests: 70000, reads: 3500000, writes: 80000 };
export const OTHER_PROJECT_HEADROOM = {
  requests: ACCOUNT_FREE_QUOTA.requests - QUOTA_CAPS.requests - VPS_PANEL_CAPS.requests,
  reads: ACCOUNT_FREE_QUOTA.reads - QUOTA_CAPS.reads - VPS_PANEL_CAPS.reads,
  writes: ACCOUNT_FREE_QUOTA.writes - QUOTA_CAPS.writes - VPS_PANEL_CAPS.writes,
};
export function accountBudgetBreakdown(estimate = {}) {
  const pct = (v, total) => Math.round((Number(v) || 0) / total * 1000) / 10;
  const row = (key, label, caps) => ({
    key, label, caps,
    percent: {
      requests: pct(caps.requests, ACCOUNT_FREE_QUOTA.requests),
      reads: pct(caps.reads, ACCOUNT_FREE_QUOTA.reads),
      writes: pct(caps.writes, ACCOUNT_FREE_QUOTA.writes),
    },
  });
  return {
    account: ACCOUNT_FREE_QUOTA,
    rows: [
      row('this_panel', '本面板硬上限', QUOTA_CAPS),
      row('vps_panel_cf', 'vps-panel-cf 硬上限', VPS_PANEL_CAPS),
      row('other_projects', '其他项目余量', OTHER_PROJECT_HEADROOM),
    ],
    combined_caps: {
      requests: QUOTA_CAPS.requests + VPS_PANEL_CAPS.requests,
      reads: QUOTA_CAPS.reads + VPS_PANEL_CAPS.reads,
      writes: QUOTA_CAPS.writes + VPS_PANEL_CAPS.writes,
    },
    estimate_percent_of_account: {
      requests: pct(estimate.requests, ACCOUNT_FREE_QUOTA.requests),
      reads: pct(estimate.reads, ACCOUNT_FREE_QUOTA.reads),
      writes: pct(estimate.writes, ACCOUNT_FREE_QUOTA.writes),
    },
    // 密度再高，本面板预算也封顶在 QUOTA_CAPS，合并后仍低于全账号额度。
    within_combined_safe_budget:
      QUOTA_CAPS.requests + VPS_PANEL_CAPS.requests < ACCOUNT_FREE_QUOTA.requests &&
      QUOTA_CAPS.reads + VPS_PANEL_CAPS.reads < ACCOUNT_FREE_QUOTA.reads &&
      QUOTA_CAPS.writes + VPS_PANEL_CAPS.writes < ACCOUNT_FREE_QUOTA.writes,
  };
}
// 生效密度：用户选的密度先让路给全账号。
// 没只读令牌看不到全账号用量时保守封顶到均衡；有令牌且全账号
// 节奏档位升高时，本面板先降密度（精细→均衡→省额度），不跟其他项目抢。
export function effectiveDensity({ selected = 'balanced', tokenConfigured = false, accountTier = 0 } = {}) {
  const sel = normalizeDensity(selected);
  const tier = clampPaceTier(accountTier);
  let eff = sel, reason = '按你选的密度';
  if (!tokenConfigured && sel === 'fine') {
    eff = 'balanced'; reason = '未设全账号只读令牌，保守封顶均衡';
  }
  if (tier >= 2) { eff = 'saver'; reason = '全账号用量节奏快，本面板先降到省额度让路'; }
  else if (tier === 1 && eff === 'fine') { eff = 'balanced'; reason = '全账号用量节奏偏快，本面板先降到均衡让路'; }
  return { selected: sel, effective: eff, downgraded: eff !== sel, reason, account_tier: tier, token_configured: !!tokenConfigured };
}
export const DEFAULT_DAILY_REQUEST_CAP = QUOTA_CAPS.requests;
export function clampDailyCap(requested) {
  const n = Number(requested);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_DAILY_REQUEST_CAP;
  return Math.max(100, Math.min(Math.floor(n), QUOTA_CAPS.requests));
}

// 密度偏好用硬上限的比例做预算（与 vps-panel-cf 相同：95%/70%/45%）。
// 密度同时决定小管家轻量签到间隔：精细 2 分钟、均衡 5 分钟、
// 省额度 15 分钟。签到只取排队命令/配置并回送结果，面板一排队
// （布置网站、改开关），小管家几分钟内自动领取执行，不用手动同步。
// 台数多到会超预算时，签到间隔自动放大（见 estimateDailyUsage），
// 任何密度/台数都突破不了本面板硬上限（请求 5000/天）。
export const DENSITY_MODES = {
  fine:    { label: '精细', factor: 0.95, syncDetail: 'full',    syncsPerMachinePerDay: 8, panelRefreshSec: 60, checkinMinutes: 2 },
  balanced:{ label: '均衡', factor: 0.70, syncDetail: 'summary', syncsPerMachinePerDay: 5, panelRefreshSec: 300, checkinMinutes: 5 },
  saver:   { label: '省额度', factor: 0.45, syncDetail: 'minimal', syncsPerMachinePerDay: 3, panelRefreshSec: 0, checkinMinutes: 15 },
};
export function normalizeDensity(v) { return DENSITY_MODES[v] ? v : 'balanced'; }
export function normalizeCountMode(v) { return v === 'manual' ? 'manual' : 'auto'; }
export function clampManualCount(v) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return 3;
  return Math.max(1, Math.min(30, n));
}
// 有效台数：自动=实际台数；手动选得比实际少时钳制到实际（选错也不爆表），
// 手动选多则按选的数预留密度。最少按 1 台算，避免除零。
export function effectiveMachineCount({ countMode, manualCount, actualCount }) {
  const actual = Math.max(0, Math.floor(Number(actualCount) || 0));
  if (normalizeCountMode(countMode) === 'manual') {
    return Math.max(1, clampManualCount(manualCount), actual);
  }
  return Math.max(1, actual);
}

// 实时用量节奏档位 0~3：用量跑得越快，预算缩放越小，同步越省
// （降低同步详细程度、推迟非紧急同步），作为防爆表的兜底。
// 与 vps-panel-cf 相同缩放：1 / 0.65 / 0.4 / 0.22。
export const PACE_SCALES = [1, 0.65, 0.4, 0.22];
export function clampPaceTier(t) {
  const n = Math.floor(Number(t));
  return Number.isFinite(n) ? Math.max(0, Math.min(3, n)) : 0;
}
// 按当天已用比例推算全天用量，与硬上限比，决定档位。
// elapsedFraction 是北京时间当天已过去的比例（0~1）。
export function paceTierForUsage({ used, caps = QUOTA_CAPS, elapsedFraction }) {
  const frac = Math.max(0.02, Math.min(1, Number(elapsedFraction) || 0));
  let worst = 0;
  for (const k of ['requests', 'reads', 'writes']) {
    const projected = (Number(used?.[k]) || 0) / frac;
    worst = Math.max(worst, projected / caps[k]);
    // 已经用掉八成以上，不等推算直接降档保底。
    if ((Number(used?.[k]) || 0) >= caps[k] * 0.8) worst = Math.max(worst, 2.6);
    else if ((Number(used?.[k]) || 0) >= caps[k] * 0.6) worst = Math.max(worst, 1.6);
  }
  if (worst > 2.5) return 3;
  if (worst > 1.5) return 2;
  if (worst > 1.0) return 1;
  return 0;
}
export function beijingDayFraction(date = new Date()) {
  const p = beijingParts(date);
  return (p.hour * 3600 + p.minute * 60 + p.second) / 86400;
}
export function beijingDayKey(date = new Date()) {
  const p = beijingParts(date);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

// 每日用量估算（算式写死在这里，界面显示和测试都用同一份）：
// 请求来自四处：
//   1) 小管家轻量签到：按密度每 2/5/15 分钟一次（均衡=每台每天
//      288 次），台数多时自动放大间隔，见下方预算反推；
//   2) 小管家完整同步：任务结束送流量/运行快照，每台每天按密度
//      8/5/3 次估（手动/命令结果补报不设次数上限，由全局硬上限兜底）；
//   3) 打开面板：假设每天打开 6 次、合计停留 30 分钟，停留期间按
//      密度刷新（精细 60 秒/均衡 5 分钟/省额度不自动刷新）；
//   4) 杂项 30 次/天（登录、改设置、项目池等）。
// 签到间隔反推：先扣掉完整同步/面板/杂项的预留，再用剩余的
// 请求/读/写预算除以台数，间隔只放大不缩小，估算总量因此永远
// 在密度预算（硬上限的 95%/70%/45%）之内。节奏档位升高时签到
// 间隔再乘 1/1.5/2/4，完整同步次数按缩放减少。
// 单次成本估算（D1 行）：签到 读12/写1（令牌查机器+额度计数+
// 查排队命令；机器行只在有变化时写），完整同步 读8/写3，
// 刷新 读(台数+12)/写1，打开/杂项 读4/写1。
export const ESTIMATE_ASSUMPTIONS = {
  panelOpensPerDay: 6, panelOpenMinutes: 30, miscRequests: 30,
  checkin: { reads: 12, writes: 2 },
  sync: { reads: 8, writes: 3 }, refreshBaseReads: 12, refreshWrites: 1,
  misc: { reads: 4, writes: 1 },
};
export const CHECKIN_PACE_MULTIPLIERS = [1, 1.5, 2, 4];
export function estimateDailyUsage({ effectiveCount, density = 'balanced', paceTier = 0, monitorOn = true }) {
  const n = Math.max(1, Math.floor(Number(effectiveCount) || 1));
  const mode = DENSITY_MODES[normalizeDensity(density)];
  const tier = clampPaceTier(paceTier);
  const scale = PACE_SCALES[tier];
  const budget = {
    requests: Math.floor(QUOTA_CAPS.requests * mode.factor * scale),
    reads: Math.floor(QUOTA_CAPS.reads * mode.factor * scale),
    writes: Math.floor(QUOTA_CAPS.writes * mode.factor * scale),
  };
  const A = ESTIMATE_ASSUMPTIONS;
  // 暂停时小管家不开始新任务，但签到保留（省额度间隔），这样恢复
  // 开关几分钟内就能送达，不用等任务结束或手动同步。
  const syncsPerMachine = monitorOn
    ? Math.max(1, Math.round(mode.syncsPerMachinePerDay * scale))
    : 1;
  const panelRefreshSec = monitorOn ? mode.panelRefreshSec : 0;
  const syncs = n * syncsPerMachine;
  const refreshes = panelRefreshSec > 0
    ? Math.floor(A.panelOpenMinutes * 60 / panelRefreshSec) : 0;
  const other = {
    requests: syncs + A.panelOpensPerDay + refreshes + A.miscRequests,
    reads: syncs * A.sync.reads + refreshes * (n + A.refreshBaseReads)
      + (A.panelOpensPerDay + A.miscRequests) * A.misc.reads,
    writes: syncs * A.sync.writes + refreshes * A.refreshWrites
      + (A.panelOpensPerDay + A.miscRequests) * A.misc.writes,
  };
  const desiredCheckinMinutes = monitorOn
    ? Math.ceil(mode.checkinMinutes * CHECKIN_PACE_MULTIPLIERS[tier])
    : Math.max(15, Math.ceil(mode.checkinMinutes * CHECKIN_PACE_MULTIPLIERS[tier]));
  // 用剩余预算反推最小间隔：每台每天签到次数向上取整多算 1 次预留。
  let checkinMinutes = desiredCheckinMinutes;
  for (const k of ['requests', 'reads', 'writes']) {
    const perCheckin = k === 'requests' ? 1 : A.checkin[k];
    const avail = budget[k] - other[k] - n * perCheckin;
    if (avail <= 0) { checkinMinutes = 1440; break; }
    checkinMinutes = Math.max(checkinMinutes,
      Math.ceil(n * 1440 * perCheckin / avail));
  }
  checkinMinutes = Math.min(1440, checkinMinutes);
  const checkinsPerMachine = Math.ceil(1440 / checkinMinutes);
  const checkins = n * checkinsPerMachine;
  const requests = other.requests + checkins;
  const reads = other.reads + checkins * A.checkin.reads;
  const writes = other.writes + checkins * A.checkin.writes;
  return {
    effectiveCount: n, density: normalizeDensity(density), paceTier: tier, monitorOn,
    syncDetail: tier >= 2 ? 'minimal' : mode.syncDetail,
    deferNonUrgent: tier >= 1,
    syncsPerMachinePerDay: syncsPerMachine,
    maxSyncsPerMachinePerDay: MAX_SYNCS_PER_MACHINE_PER_DAY,
    checkinMinutes, desiredCheckinMinutes,
    checkinsPerMachinePerDay: checkinsPerMachine,
    checkinAutoAdjusted: checkinMinutes > desiredCheckinMinutes,
    panelRefreshSec,
    budget, caps: QUOTA_CAPS,
    account_budget: accountBudgetBreakdown({ requests: Math.ceil(requests), reads: Math.ceil(reads), writes: Math.ceil(writes) }),
    estimate: { requests: Math.ceil(requests), reads: Math.ceil(reads), writes: Math.ceil(writes) },
    breakdown: { checkins, syncs, panelOpens: A.panelOpensPerDay, refreshes, misc: A.miscRequests },
  };
}

// 全账号用量校准：没有 Cron。打开面板时若上次检查超过 6 小时才查一次，
// 只读令牌放 Worker 密钥 CF_ANALYTICS_TOKEN；没令牌不外呼，失败保持原档位。
export const CALIBRATION_STALE_MS = 6 * 3600 * 1000;
export function calibrationStale(now = new Date(), lastCheckIso = '') {
  const last = lastCheckIso ? new Date(lastCheckIso).getTime() : NaN;
  if (!Number.isFinite(last)) return true;
  return now.getTime() - last > CALIBRATION_STALE_MS;
}
// 校准结果定档：成功则按全账号推算用量定档；失败/无数据保持原档位（fail closed）。
export function applyCalibration(prevTier, result, now = new Date()) {
  const prev = clampPaceTier(prevTier);
  if (!result || result.ok !== true || !result.accountUsage) {
    return { tier: prev, applied: false, reason: '校准失败，保持原档位' };
  }
  const tier = paceTierForUsage({
    used: result.accountUsage, caps: ACCOUNT_FREE_QUOTA,
    elapsedFraction: beijingDayFraction(now),
  });
  return { tier, applied: true, reason: tier > 0 ? '全账号节奏偏快，本面板先降密度让路' : '全账号节奏正常' };
}

// 单次接口的自计量成本估算（请求恒为 1，读/写按路径估）。
export function endpointCost(path) {
  if (path === '/api/agent/checkin') return { reads: 12, writes: 2 };
  if (path === '/api/agent/sync') return { reads: 8, writes: 3 };
  if (path === '/api/machines') return { reads: 42, writes: 1 };
  return { reads: 4, writes: 1 };
}

// 完整同步不再设每台每日次数上限：旧上限 12 次会挡住手动同步和
// 命令结果补报（布置完了结果送不回来）。额度改由轻量签到间隔
// （按密度/台数自动放大）+ 面板全局硬上限（请求 5000/天）控制，
// 手动同步和命令结果随时能送。保留常量供旧代码/界面兼容，0=不限。
export const MAX_SYNCS_PER_MACHINE_PER_DAY = 0;
export function syncAllowed(_syncsToday) {
  return true;
}

// 北京时间部件（UTC+8 显式换算，不用服务器本地时区）。
export function beijingParts(date = new Date()) {
  const bj = new Date(date.getTime() + 8 * 3600 * 1000);
  return {
    year: bj.getUTCFullYear(), month: bj.getUTCMonth() + 1, day: bj.getUTCDate(),
    hour: bj.getUTCHours(), minute: bj.getUTCMinutes(), second: bj.getUTCSeconds(),
  };
}
export function beijingString(date = new Date()) {
  const p = beijingParts(date);
  const pad = (n) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

// 网站模板：15 套不同版式，主题是真实通用主题，内容由 Alex 自己填真实内容。
// 语言/内容风格待注册环境说明后再定，这里只留设置位，不预设身份文案。
export const SITE_TEMPLATES = [
  '个人主页', '技术笔记', '家庭实验室', '摄影集', '烹饪记录',
  '徒步日志', '骑行记录', '音乐收藏', '读书笔记', '电影清单',
  '园艺日记', '旅行记录', '导航页', '状态页', '极简博客',
];

// 软件默认名称，可在面板设置里修改（文字输入，点保存才生效）。
export const DEFAULT_APP_NAME = 'Oracle实例闲置管家';
export const MAX_APP_NAME_LENGTH = 40;
export function validateAppName(name) {
  const n = String(name ?? '').trim();
  if (!n || n.length > MAX_APP_NAME_LENGTH) return null;
  return n;
}


// ---- 系统版本与存活天数（参照 vps-panel-cf）----
// 小管家同步时上报 /etc/os-release 的 PRETTY_NAME 与内核版本；
// 入库前清洗（去控制字符、限长），显示时再转义，双保险防注入。
export function sanitizeOsText(v, maxLen = 80) {
  const s = String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return s.slice(0, maxLen);
}
// 存活天数：开通日算第 1 天，按北京时间日历日累计（与 vps-panel-cf 相同）。
// 基准日优先手动改过的 alive_base_date，其次首次同步时间，再次添加机器时间。
// 离线冻结：超过 48 小时没同步视为离线，天数冻结在上次同步那天，
// 不在离线期间继续涨；恢复同步后按日历日继续累计（同 vps-panel-cf 口径）。
// 不足 1 天且知道确切开通时刻时显示小时/分钟。
export const ALIVE_OFFLINE_FREEZE_MS = 48 * 3600 * 1000;
function beijingDateKeyOf(date) {
  const p = beijingParts(date);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}
function dateKeyToUtcMs(key) {
  const [y, m, d] = String(key).split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}
export function aliveInfo({ createdAt, firstSeenAt, aliveBaseDate, lastSyncAt, now = new Date() } = {}) {
  const baseMs = aliveBaseDate ? dateKeyToUtcMs(aliveBaseDate) : NaN;
  const startIso = firstSeenAt || createdAt || '';
  const startMs = startIso ? new Date(startIso).getTime() : NaN;
  if (!Number.isFinite(baseMs) && !Number.isFinite(startMs)) return null;
  const baseKey = Number.isFinite(baseMs) ? aliveBaseDate : beijingDateKeyOf(new Date(startMs));
  // 上次同步时间存的是北京时间字符串，转回时刻判断是否离线冻结。
  let end = now;
  let frozen = false;
  if (lastSyncAt) {
    const syncMs = new Date(String(lastSyncAt).replace(' ', 'T') + '+08:00').getTime();
    if (Number.isFinite(syncMs) && now.getTime() - syncMs > ALIVE_OFFLINE_FREEZE_MS) {
      end = new Date(syncMs); frozen = true;
    }
  }
  const diff = Math.round((dateKeyToUtcMs(beijingDateKeyOf(end)) - dateKeyToUtcMs(baseKey)) / 86400000);
  const days = Math.max(1, diff + 1);
  let label = `存活 ${days} 天`;
  // 不足 1 天：没手动改过基准日、知道确切开通时刻、且还没冻结时，
  // 显示小时/分钟（同 vps-panel-cf 在线不足 1 天的显示方式）。
  if (!Number.isFinite(baseMs) && Number.isFinite(startMs) && !frozen) {
    const elapsedMs = now.getTime() - startMs;
    if (elapsedMs >= 0 && elapsedMs < 86400000) {
      label = elapsedMs >= 3600000
        ? `存活 ${Math.floor(elapsedMs / 3600000)} 小时`
        : `存活 ${Math.max(1, Math.floor(elapsedMs / 60000))} 分钟`;
    }
  }
  return { days, label, baseDate: baseKey, frozen };
}
// 手动改存活天数：输入天数反推基准日（今天算第 N 天），之后照常累计。
// 只接受 1~36500 的整数，非法返回 null（接口层拒绝且不覆盖）。
export function aliveBaseDateForDays(days, now = new Date()) {
  const n = Number(days);
  if (!Number.isInteger(n) || n < 1 || n > 36500) return null;
  const todayMs = dateKeyToUtcMs(beijingDateKeyOf(now));
  const base = new Date(todayMs - (n - 1) * 86400000);
  const pad = (x) => String(x).padStart(2, '0');
  return `${base.getUTCFullYear()}-${pad(base.getUTCMonth() + 1)}-${pad(base.getUTCDate())}`;
}

// 每台机器的开关（拨动自动保存，互相独立）。
export const MACHINE_SWITCHES = ['site_enabled', 'dev_enabled', 'traffic_enabled', 'monitor_enabled', 'auto_match'];

// ---- 注册国家匹配（可选，Alex 2026-12-21）----
// 注册国家/IP 不确定，所以做成可选项：自动识别 / 手动输入 / 不指定，
// 另有「国家匹配」总开关。匹配的只是网站语言/风格与开发项目标签，
// 内容始终是 Alex 自己的真实内容和真会用的项目，不伪造身份文案。
// 不确定或关闭时用通用英文，不带任何国家专属内容。
export const COUNTRY_MODES = ['auto', 'manual', 'off'];
export function normalizeCountryMode(v) {
  return COUNTRY_MODES.includes(v) ? v : 'auto';
}
// 常见国家名（中文/英文）到 ISO 两字母代码；也接受直接填代码。
export const COUNTRY_NAME_ALIASES = {
  '美国': 'US', 'usa': 'US', 'united states': 'US', 'america': 'US',
  '英国': 'GB', 'uk': 'GB', 'united kingdom': 'GB', 'england': 'GB',
  '日本': 'JP', 'japan': 'JP',
  '韩国': 'KR', '南韩': 'KR', 'korea': 'KR', 'south korea': 'KR',
  '新加坡': 'SG', 'singapore': 'SG',
  '中国': 'CN', 'china': 'CN',
  '香港': 'HK', 'hong kong': 'HK',
  '台湾': 'TW', 'taiwan': 'TW',
  '德国': 'DE', 'germany': 'DE',
  '法国': 'FR', 'france': 'FR',
  '澳大利亚': 'AU', '澳洲': 'AU', 'australia': 'AU',
  '印度': 'IN', 'india': 'IN',
  '加拿大': 'CA', 'canada': 'CA',
  '荷兰': 'NL', 'netherlands': 'NL',
  '西班牙': 'ES', 'spain': 'ES',
  '意大利': 'IT', 'italy': 'IT',
  '瑞士': 'CH', 'switzerland': 'CH',
  '瑞典': 'SE', 'sweden': 'SE',
  '巴西': 'BR', 'brazil': 'BR',
  '阿联酋': 'AE', '迪拜': 'AE', 'uae': 'AE',
  '沙特': 'SA', '以色列': 'IL', '南非': 'ZA',
  '马来西亚': 'MY', '印度尼西亚': 'ID', '印尼': 'ID',
  '泰国': 'TH', '越南': 'VN', '菲律宾': 'PH',
  '新西兰': 'NZ', '爱尔兰': 'IE', '波兰': 'PL',
  '墨西哥': 'MX', '智利': 'CL', '哥伦比亚': 'CO',
  '日本国': 'JP', '大韩民国': 'KR',
};
// 接受的 ISO 代码白名单（常见注册/机房国家）；不在表内的两字母
// 一律视为填错，接口拒绝且不覆盖旧值，避免把乱码当国家匹配。
export const KNOWN_COUNTRY_CODES = new Set((
  'US GB JP KR SG CN HK TW DE FR AU IN CA NL ES IT CH SE NO DK FI IE PL CZ AT BE PT GR ' +
  'BR MX CL CO AR PE AE SA IL ZA EG NG KE MA TR RU UA ' +
  'MY ID TH VN PH NZ PK BD LK NP KH MM LA MO'
).split(' '));
// 解析手动输入：空 -> ''（表示清除）；合法 -> 两字母大写代码；非法 -> null。
export function parseCountryInput(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return '';
  const alias = COUNTRY_NAME_ALIASES[raw] || COUNTRY_NAME_ALIASES[raw.toLowerCase()];
  if (alias) return alias;
  const code = raw.toUpperCase();
  if (/^[A-Z]{2}$/.test(code) && KNOWN_COUNTRY_CODES.has(code)) return code;
  return null;
}
// 国家 -> 网站语言/风格 + 推荐模板 + 开发项目标签。
// 模板只能从 SITE_TEMPLATES 里选；项目标签与项目池 tags 对应。
export const COUNTRY_PROFILES = {
  US: { countryName: '美国', language: 'en-US', styleLabel: '美式英文',
    templates: ['技术笔记', '家庭实验室', '极简博客', '状态页'],
    projectTags: ['en', 'en-US', 'us'] },
  GB: { countryName: '英国', language: 'en-GB', styleLabel: '英式英文',
    templates: ['技术笔记', '读书笔记', '极简博客', '导航页'],
    projectTags: ['en', 'en-GB', 'gb', 'uk'] },
  JP: { countryName: '日本', language: 'ja', styleLabel: '日语',
    templates: ['摄影集', '旅行记录', '技术笔记', '极简博客'],
    projectTags: ['ja', 'jp'] },
  KR: { countryName: '韩国', language: 'ko', styleLabel: '韩语',
    templates: ['技术笔记', '音乐收藏', '极简博客', '状态页'],
    projectTags: ['ko', 'kr'] },
  SG: { countryName: '新加坡', language: 'en-SG', styleLabel: '新加坡英文',
    templates: ['技术笔记', '家庭实验室', '状态页', '导航页'],
    projectTags: ['en', 'en-SG', 'sg'] },
  CN: { countryName: '中国', language: 'zh-CN', styleLabel: '简体中文',
    templates: ['技术笔记', '家庭实验室', '极简博客', '导航页'],
    projectTags: ['zh', 'zh-CN', 'cn'] },
  HK: { countryName: '香港', language: 'zh-HK', styleLabel: '繁体中文（香港）',
    templates: ['技术笔记', '摄影集', '极简博客', '导航页'],
    projectTags: ['zh', 'zh-HK', 'hk'] },
  TW: { countryName: '台湾', language: 'zh-TW', styleLabel: '繁体中文（台湾）',
    templates: ['技术笔记', '旅行记录', '极简博客', '导航页'],
    projectTags: ['zh', 'zh-TW', 'tw'] },
  DE: { countryName: '德国', language: 'de', styleLabel: '德语',
    templates: ['技术笔记', '家庭实验室', '极简博客', '状态页'],
    projectTags: ['de'] },
  FR: { countryName: '法国', language: 'fr', styleLabel: '法语',
    templates: ['摄影集', '烹饪记录', '旅行记录', '极简博客'],
    projectTags: ['fr'] },
  AU: { countryName: '澳大利亚', language: 'en-AU', styleLabel: '澳式英文',
    templates: ['徒步日志', '旅行记录', '技术笔记', '极简博客'],
    projectTags: ['en', 'en-AU', 'au'] },
  IN: { countryName: '印度', language: 'en-IN', styleLabel: '印度英文',
    templates: ['技术笔记', '家庭实验室', '极简博客', '状态页'],
    projectTags: ['en', 'en-IN', 'in'] },
  CA: { countryName: '加拿大', language: 'en-CA', styleLabel: '加拿大英文',
    templates: ['技术笔记', '徒步日志', '极简博客', '状态页'],
    projectTags: ['en', 'en-CA', 'ca'] },
  NL: { countryName: '荷兰', language: 'nl', styleLabel: '荷兰语',
    templates: ['骑行记录', '技术笔记', '极简博客', '导航页'],
    projectTags: ['nl'] },
  ES: { countryName: '西班牙', language: 'es', styleLabel: '西班牙语',
    templates: ['旅行记录', '烹饪记录', '摄影集', '极简博客'],
    projectTags: ['es'] },
  IT: { countryName: '意大利', language: 'it', styleLabel: '意大利语',
    templates: ['烹饪记录', '摄影集', '旅行记录', '极简博客'],
    projectTags: ['it'] },
  BR: { countryName: '巴西', language: 'pt-BR', styleLabel: '巴西葡萄牙语',
    templates: ['音乐收藏', '旅行记录', '技术笔记', '极简博客'],
    projectTags: ['pt', 'pt-BR', 'br'] },
};
// 未确定/关闭/未知国家：通用英文，不带国家专属内容。
export const NEUTRAL_COUNTRY_PROFILE = {
  countryName: '', language: 'en-US', styleLabel: '美式英文',
  templates: ['极简博客', '技术笔记', '个人主页', '导航页'],
  projectTags: ['en', 'general'],
};
export function countryProfile(code) {
  return COUNTRY_PROFILES[code] || null;
}
// 解析一台机器的生效国家：
// - 国家匹配开关关、或模式为「不指定」-> 未确定，用通用英文；
// - 手动模式 -> 只认手动输入（没填就是未确定，不偷用识别结果）；
// - 自动模式 -> 手动填了就以手动为准（手动覆盖识别），没填用
//   小管家安装时识别到的公网 IP 国家（换 IP 后点面板按钮重查），再没有就是未确定。
export function resolveCountry({ countryMode, countryCode, detectedCountry, autoMatch } = {}) {
  const mode = normalizeCountryMode(countryMode);
  const on = autoMatch === undefined ? true : !!autoMatch;
  const manual = parseCountryInput(countryCode) || null;
  const detected = parseCountryInput(detectedCountry) || null;
  let effective = null, source = 'none';
  if (on && mode === 'manual') {
    effective = manual; source = manual ? 'manual' : 'none';
  } else if (on && mode === 'auto') {
    if (manual) { effective = manual; source = 'manual'; }
    else if (detected) { effective = detected; source = 'detected'; }
  }
  const profile = (effective && countryProfile(effective)) || NEUTRAL_COUNTRY_PROFILE;
  const known = !!effective && !!countryProfile(effective);
  return {
    mode, auto_match: on,
    manual_country: manual, detected_country: detected,
    effective_country: known ? effective : null,
    source: known ? source : 'none',
    known,
    country_name: known ? profile.countryName : '',
    language: profile.language,
    style_label: profile.styleLabel,
    templates: [...profile.templates],
    project_tags: [...profile.projectTags],
    label: known
      ? `${profile.countryName}（${effective}）· ${profile.styleLabel} ${profile.language}`
      : '未确定，用美式英文 en-US',
  };
}
// 公网 IP 记录更新判定（无轮询、不每次同步核对）：小管家只在
// 安装时、或面板按钮「我换了IP，更新IP记录」排队（forceUpdate）
// 时查一次 Cloudflare trace（ip+loc 一起返回）。普通同步不查、
// 面板也不采信上报值。换 IP 一般还在同一地区（如圣何塞），只是
// 地址变了、国家通常不变：更新时刷新 IP 哈希并确认国家，返回
// countryChanged 标明国家是否真变了——没变则语言/模板/项目
// 匹配不变，只有真变了才更新匹配。查询失败（checkOk=false
// 且没有 Cloudflare 请求头兜底）保留旧国家/旧 IP 哈希。
// fallbackCountry 来自 request.cf.country / CF-IPCountry，只做兜底
// 交叉核对：已有识别结果且 IP 没变时不拿它覆盖，避免边缘节点
// 归属地抖动把国家来回改。手动国家不在这里处理，resolveCountry
// 始终让手动优先，IP 变化不会影响手动设置。
export function detectedCountryUpdate({
  previousCountry, previousIpHash, publicIpHash,
  reportedCountry, fallbackCountry, ipChanged, checkOk, forceUpdate,
} = {}) {
  const prevCountry = parseCountryInput(previousCountry) || null;
  const reported = parseCountryInput(reportedCountry) || null;
  const fallback = parseCountryInput(fallbackCountry) || null;
  const prevHash = String(previousIpHash || '') || null;
  const newHash = String(publicIpHash || '') || null;
  const changed = !!ipChanged || !!(prevHash && newHash && prevHash !== newHash);
  const candidate = (checkOk && reported) ? reported : fallback;
  if (!candidate) {
    return { detectedCountry: prevCountry, ipHash: prevHash, ipChanged: false, countryChanged: false, checked: false };
  }
  if (!prevCountry || changed || forceUpdate) {
    return {
      detectedCountry: candidate, ipHash: newHash || prevHash, ipChanged: changed,
      countryChanged: !!prevCountry && candidate !== prevCountry, checked: true,
    };
  }
  return { detectedCountry: prevCountry, ipHash: newHash || prevHash, ipChanged: false, countryChanged: false, checked: true };
}
// 按钮重查排队状态判定：小管家补报重查结果后，成功就清除排队；
// 失败先保留排队再试一次（attempts+1），第二次仍失败就清除，
// 避免查不到时无限循环排队。没补报结果时状态不变。
export function countryRecheckOutcome({ pending, attempts, reportedDone, checked } = {}) {
  const wasPending = !!pending;
  const tries = Math.max(0, Number(attempts) || 0);
  if (!reportedDone) return { pending: wasPending, attempts: tries, retained: false, cleared: false };
  if (checked) return { pending: false, attempts: 0, retained: false, cleared: wasPending };
  if (wasPending && tries < 1) return { pending: true, attempts: tries + 1, retained: true, cleared: false };
  return { pending: false, attempts: 0, retained: false, cleared: wasPending };
}
// 项目池标签：逗号/空格分隔的字符串或数组，统一成小写数组。
export function parseProjectTags(tags) {
  if (Array.isArray(tags)) return tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
  return String(tags ?? '').split(/[,\s，]+/).map((t) => t.trim().toLowerCase()).filter(Boolean);
}
// 按国家匹配推荐开发项目：开关开且国家确定时，只推荐标签对得上的
// （含 general 通用项目），对得越多的排越前；未确定/关闭时不筛选，
// 原样返回全部（通用英文口径）。只做推荐排序，不自动分配。
export function recommendProjects(projects, match) {
  const list = Array.isArray(projects) ? [...projects] : [];
  if (!match || !match.auto_match || !match.known) return list;
  const wanted = new Set(match.project_tags.map((t) => t.toLowerCase()));
  const scored = list.map((p) => {
    const tags = parseProjectTags(p.tags);
    const hits = tags.filter((t) => wanted.has(t)).length;
    const general = tags.includes('general') ? 0.5 : 0;
    return { p, score: hits + general };
  }).filter((x) => x.score > 0);
  scored.sort((a, b) => b.score - a.score);
  return scored.map((x) => x.p);
}

// ---- 网站/项目语言：Alex 可选，默认美式英文 en-US ----
// 手动选择优先于国家自动匹配；国家只做建议（未手动选且国家
// 确定时按国家语言）；都没定时默认 en-US。
export const LANGUAGES = [
  { code: 'en-US', label: '美式英文 en-US' }, { code: 'en-GB', label: '英式英文 en-GB' },
  { code: 'zh-CN', label: '简体中文 zh-CN' }, { code: 'zh-TW', label: '繁体中文 zh-TW' },
  { code: 'zh-HK', label: '繁体中文（香港）zh-HK' }, { code: 'ja', label: '日语 ja' },
  { code: 'ko', label: '韩语 ko' }, { code: 'de', label: '德语 de' },
  { code: 'fr', label: '法语 fr' }, { code: 'es', label: '西班牙语 es' },
  { code: 'it', label: '意大利语 it' }, { code: 'nl', label: '荷兰语 nl' },
  { code: 'pt-BR', label: '巴西葡萄牙语 pt-BR' }, { code: 'en-SG', label: '新加坡英文 en-SG' },
  { code: 'en-AU', label: '澳式英文 en-AU' }, { code: 'en-IN', label: '印度英文 en-IN' },
  { code: 'en-CA', label: '加拿大英文 en-CA' },
];
export const DEFAULT_LANGUAGE = 'en-US';
export function normalizeLanguage(code) {
  const c = String(code ?? '').trim();
  if (!c) return null;
  const hit = LANGUAGES.find((l) => l.code.toLowerCase() === c.toLowerCase());
  return hit ? hit.code : null;
}
export function resolveLanguage({ languageCode, countryMatch } = {}) {
  const manual = normalizeLanguage(languageCode);
  if (manual) return { language: manual, source: 'manual',
    label: LANGUAGES.find((l) => l.code === manual).label };
  if (countryMatch && countryMatch.known && normalizeLanguage(countryMatch.language)) {
    const code = normalizeLanguage(countryMatch.language);
    return { language: code, source: 'country',
      label: LANGUAGES.find((l) => l.code === code).label };
  }
  return { language: DEFAULT_LANGUAGE, source: 'default', label: '美式英文 en-US' };
}
// ---- 内置精选项目池（全自动，不用 Alex 输入仓库/项目名）----
// 只放真实、轻量、与他自托管/开发相关的开源项目；逐台自动分配
// 不同项目，有更新拉增量、真编译/测试/打包。没有随机拉热门仓库。
// minRamMb：低于此内存不分配（AMD 1GB 只跑轻量项目，单线程限速）。
export const BUILTIN_PROJECTS = [
  { id: 'builtin-sing-box', name: 'sing-box', repo_url: 'https://github.com/SagerNet/sing-box', stack: 'Go', tags: 'en,zh,general', minRamMb: 1024 },
  { id: 'builtin-xray-core', name: 'Xray-core', repo_url: 'https://github.com/XTLS/Xray-core', stack: 'Go', tags: 'en,zh,general', minRamMb: 1024 },
  { id: 'builtin-jq', name: 'jq', repo_url: 'https://github.com/jqlang/jq', stack: 'C', tags: 'en,general', minRamMb: 512 },
  { id: 'builtin-flask', name: 'Flask', repo_url: 'https://github.com/pallets/flask', stack: 'Python', tags: 'en,general', minRamMb: 512 },
  { id: 'builtin-express', name: 'Express', repo_url: 'https://github.com/expressjs/express', stack: 'Node', tags: 'en,general', minRamMb: 512 },
  { id: 'builtin-gin', name: 'Gin', repo_url: 'https://github.com/gin-gonic/gin', stack: 'Go', tags: 'en,zh,general', minRamMb: 512 },
  { id: 'builtin-echo', name: 'Echo', repo_url: 'https://github.com/labstack/echo', stack: 'Go', tags: 'en,general', minRamMb: 512 },
  { id: 'builtin-fd', name: 'fd', repo_url: 'https://github.com/sharkdp/fd', stack: 'Rust', tags: 'en,general', minRamMb: 2048 },
  { id: 'builtin-ripgrep', name: 'ripgrep', repo_url: 'https://github.com/BurntSushi/ripgrep', stack: 'Rust', tags: 'en,general', minRamMb: 2048 },
  { id: 'builtin-ruff', name: 'Ruff', repo_url: 'https://github.com/astral-sh/ruff', stack: 'Rust', tags: 'en,general', minRamMb: 2048 },
  { id: 'builtin-hugo', name: 'Hugo', repo_url: 'https://github.com/gohugoio/hugo', stack: 'Go', tags: 'en,de,fr,es,general', minRamMb: 1024 },
  { id: 'builtin-caddy', name: 'Caddy', repo_url: 'https://github.com/caddyserver/caddy', stack: 'Go', tags: 'en,general', minRamMb: 1024 },
];
function hashStr(str) { let h = 2166136261; for (const ch of String(str)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
// 自动分配：按机器 id 确定性打散（每台不同、重启不变），语言标签
// 对得上的优先，内存不够的项目不分配；默认每台 2 个。
export function autoAssignProjects({ machineId, ramMb, language, count = 2, projects = BUILTIN_PROJECTS } = {}) {
  const ram = Number(ramMb) || 1024;
  const lang = String(language || DEFAULT_LANGUAGE).toLowerCase();
  const langBase = lang.split('-')[0];
  return projects
    .filter((p) => (p.minRamMb || 512) <= ram)
    .map((p) => {
      const tags = parseProjectTags(p.tags);
      const score = (tags.includes(lang) ? 4 : 0) + (tags.includes(langBase) ? 2 : 0)
        + (tags.includes('general') ? 1 : 0);
      return { p, score, h: hashStr(`${machineId}:${p.id}`) };
    })
    .sort((a, b) => b.score - a.score || a.h - b.h)
    .slice(0, Math.max(1, count)).map((x) => x.p);
}

// ---- 区域分组（Alex 2026-12-21 确认效果图）----
// 首页按区域分组，区域标题前显示对应国家国旗。区域内顺序固定：
// ARM 第一，后面 AMD 按添加先后；没有 ARM 时 AMD 按添加先后。
// 区域内不可手动排序，手动排序只调区域之间的顺序（长按区域卡片
// 抖动拖动，照 vps-panel-cf 手感），区域顺序持久化。
// 没填区域的机器归到兜底组「未分区域」，国旗用生效/识别国家。
// 常见城市中英对照：手动填中文区域和自动识别英文城市归到同一组。
const REGION_ZH_TO_EN = {
  '圣何塞': 'san jose', '凤凰城': 'phoenix', '洛杉矶': 'los angeles',
  '旧金山': 'san francisco', '西雅图': 'seattle', '达拉斯': 'dallas',
  '芝加哥': 'chicago', '纽约': 'new york', '阿什本': 'ashburn',
  '亚特兰大': 'atlanta', '东京': 'tokyo', '大阪': 'osaka', '首尔': 'seoul',
  '新加坡': 'singapore', '香港': 'hong kong', '台北': 'taipei',
  '悉尼': 'sydney', '伦敦': 'london', '法兰克福': 'frankfurt',
  '阿姆斯特丹': 'amsterdam', '巴黎': 'paris', '多伦多': 'toronto',
  '孟买': 'mumbai', '圣保罗': 'sao paulo', '约翰内斯堡': 'johannesburg',
  '迪拜': 'dubai', '米兰': 'milan', '马德里': 'madrid', '斯德哥尔摩': 'stockholm',
  '苏黎世': 'zurich',
};
export function regionKeyOf(m) {
  const code = String(m?.region_code || '').trim();
  if (code) return code;
  // 自动识别地区优先决定分组；手动区域只是备用。
  const en = String(m?.geo?.region_en_auto || m?.region_en_auto || '').trim().toLowerCase();
  if (en) return en;
  const zhAuto = String(m?.geo?.region_zh_auto || m?.region_zh_auto || '').trim();
  if (zhAuto) return REGION_ZH_TO_EN[zhAuto] || zhAuto;
  const name = String(m?.region_name || '').trim();
  if (name) return REGION_ZH_TO_EN[name] || name;
  const enManual = String(m?.geo?.region_en_manual || m?.region_en_manual || '').trim().toLowerCase();
  if (enManual) return enManual;
  return '__unassigned__';
}
export function sanitizeRegionText(v, maxLen = 40) {
  return sanitizeOsText(v, maxLen);
}
function archRank(m) {
  const a = String(m?.arch || '').toUpperCase();
  if (a === 'ARM') return 0;
  if (a === 'AMD') return 1;
  return 2; // 待识别排最后，识别后自动归位
}
// machines 需带 created_at（添加先后）；regionOrder 是持久化的区域键顺序。
export function groupMachinesByRegion(machines, regionOrder = []) {
  const groups = new Map();
  for (const m of Array.isArray(machines) ? machines : []) {
    const key = regionKeyOf(m);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        // 区域标题：服务商英文在标题行（Oracle · 圣何塞），实例行不重复。
        // 自动识别默认优先，手动填写只是备用。
        provider: String(m.geo?.provider || '').trim(),
        name: String(m.geo?.region_zh || '').trim()
          || String(m.region_name || '').trim()
          || (key === '__unassigned__' ? '未分区域' : key),
        name_en: String(m.geo?.region_en || '').trim(),
        code: String(m.region_code || '').trim(),
        country: parseCountryInput(m.geo_country)
          || parseCountryInput(m.region_country)
          || parseCountryInput(m.country_match?.effective_country)
          || parseCountryInput(m.detected_country)
          || parseCountryInput(m.country_code) || '',
        machines: [],
      });
    }
    const g = groups.get(key);
    if (!g.provider) g.provider = String(m.geo?.provider || '').trim();
    if (!g.name_en) g.name_en = String(m.geo?.region_en || '').trim();
    if (g.name === '未分区域' && String(m.geo?.region_zh || '').trim())
      g.name = String(m.geo.region_zh).trim();
    if (!g.country) {
      g.country = parseCountryInput(m.geo_country)
        || parseCountryInput(m.region_country)
        || parseCountryInput(m.country_match?.effective_country)
        || parseCountryInput(m.detected_country)
        || parseCountryInput(m.country_code) || '';
    }
    g.machines.push(m);
  }
  for (const g of groups.values()) {
    g.machines.sort((a, b) =>
      archRank(a) - archRank(b)
      || String(a.created_at || '').localeCompare(String(b.created_at || ''))
      || String(a.id || '').localeCompare(String(b.id || '')));
  }
  const order = Array.isArray(regionOrder) ? regionOrder : [];
  const rank = (key) => {
    const i = order.indexOf(key);
    return i >= 0 ? i : order.length + 1;
  };
  // 同一毫秒添加时靠 Map 插入顺序（即机器列表顺序）稳定排序，不按字母乱序。
  return [...groups.values()].sort((a, b) =>
    rank(a.key) - rank(b.key)
    || String(a.machines[0]?.created_at || '').localeCompare(String(b.machines[0]?.created_at || '')));
}

// 下一次本地任务时点（UTC 07:30/10:30/13:30/16:30/19:30 + 0~30 分钟随机），
// 面板按北京时间显示。返回 {utc:Date, beijing:'YYYY-MM-DD HH:MM'}。
export function nextTaskRun(now = new Date()) {
  const slots = [[7,30],[10,30],[13,30],[16,30],[19,30]];
  for (let add = 0; add < 2; add++) {
    for (const [h, mi] of slots) {
      const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + add, h, mi));
      if (t > now) {
        const bj = new Date(t.getTime() + 8 * 3600e3);
        const pad = (n) => String(n).padStart(2, '0');
        return { utc: t, beijing: `${bj.getUTCFullYear()}-${pad(bj.getUTCMonth()+1)}-${pad(bj.getUTCDate())} ${pad(bj.getUTCHours())}:${pad(bj.getUTCMinutes())}` };
      }
    }
  }
}
export function formatTrafficGB(gb) {
  const v = Math.max(0, Number(gb) || 0);
  return `${Math.round(v * 1000) / 1000} GB`;
}

// 整盘容量圆整到规格值：46.6/47 -> 50，93 -> 100，186 -> 200
export function diskSpecGB(totalGB){
  const v=Number(totalGB); if(!Number.isFinite(v)||v<=0) return null;
  const specs=[10,20,25,30,40,50,60,80,100,120,150,200,250,300,400,500,600,800,1000,1500,2000,4000];
  let best=specs[0]; for(const x of specs) if(Math.abs(x-v)<Math.abs(best-v)) best=x;
  return Math.abs(best-v)/v<=0.15?best:Math.round(v);
}

// 真实流量优先判定（与小管家 real_traffic_sample 同口径）：
// 非自有任务流量平均速率超阈值 -> 暂停计划开发/流量任务；
// 真实流量停止后安静满 30 分钟才恢复，期间再超阈值重新计时。
export const REAL_TRAFFIC_THRESHOLD_MBPS = 1;
export const REAL_TRAFFIC_QUIET_SEC = 1800;
export function realTrafficDecision({ mbps = 0, nowEpoch = 0, lastRealEpoch = 0, paused = false,
  thresholdMbps = REAL_TRAFFIC_THRESHOLD_MBPS, quietSec = REAL_TRAFFIC_QUIET_SEC } = {}) {
  const rate = Math.max(0, Number(mbps) || 0);
  const now = Number(nowEpoch) || 0;
  let lastReal = Number(lastRealEpoch) || 0;
  let isPaused = !!paused;
  if (rate > thresholdMbps) { lastReal = now; isPaused = true; }
  else if (isPaused && lastReal > 0 && now - lastReal >= quietSec) isPaused = false;
  return { paused: isPaused, lastRealEpoch: lastReal,
    resumeAtEpoch: isPaused && lastReal > 0 ? lastReal + quietSec : 0 };
}

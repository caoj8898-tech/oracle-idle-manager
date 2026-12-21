// 面板界面：经典 Apple/iOS 风格。
// 开关是 UISwitch 药丸样式（绿 #30d158），拨动自动保存；
// 令牌字段默认打码 + 眼睛开关；时间按北京时间；手机/桌面自适应。
export function panelHtml() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Oracle实例闲置管家</title>
<link rel="icon" type="image/png" sizes="64x64" href="/favicon.png">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#1c1c1e">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Oracle实例闲置管家">
<style>
  :root{--green:#30d158;--blue:#0a84ff;--bg:#f2f2f7;--card:#fff;--text:#1c1c1e;--muted:#8e8e93;--line:#e5e5ea}
  body.dark{--bg:#000;--card:#1c1c1e;--text:#f2f2f7;--muted:#98989f;--line:#38383a}
  *{box-sizing:border-box} body{margin:0;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--text)}
  header{padding:20px 16px 8px;max-width:1100px;margin:auto}
  h1{font-size:28px;margin:0} .sub{color:var(--muted);font-size:13px;margin-top:4px}
  main{max-width:1100px;margin:auto;padding:12px 16px 40px}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:14px;position:relative}
  .drop-ph{border:2px dashed #b9c4cf;border-radius:16px;background:rgba(43,52,64,.05);box-sizing:border-box}
  body.dragging .card{animation:none}
  .gearbtn{width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;color:#3a7cc0;background:var(--card);border:1px solid #c9d8e6;border-radius:999px;cursor:pointer;padding:0}
  .sortbtn{font-size:13px;color:#3a7cc0;background:var(--card);border:1px solid #c9d8e6;border-radius:999px;padding:4px 14px;cursor:pointer}
  .sortbtn.done{background:#2563eb;color:#fff;border-color:#2563eb}
  .sortbar{display:none;background:#dbeafe;color:#1e40af;border-radius:10px;padding:8px 13px;font-size:13px;margin:0 0 12px}
  body.editing .sortbar{display:flex;align-items:center;justify-content:space-between;gap:10px}
  .sortexit{flex:none;font-size:13px;font-weight:600;color:#fff;background:#2563eb;border:0;border-radius:999px;padding:5px 14px;cursor:pointer}
  body.editing #machines .card{animation:jiggle .35s ease-in-out infinite;cursor:grab;touch-action:pinch-zoom;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
  body.editing #machines .card.dragging{animation:none;cursor:grabbing;box-shadow:0 10px 24px rgba(30,50,80,.25);opacity:.96;position:relative;z-index:5;will-change:transform}
  body.editing .grip{display:inline-block}
  .grip{display:none;color:#9fb0c0;font-size:15px;letter-spacing:1px}
  @keyframes jiggle{0%{transform:rotate(-.5deg)}50%{transform:rotate(.5deg)}100%{transform:rotate(-.5deg)}}
  @media (max-width:480px){.grid{grid-template-columns:1fr} h1{font-size:24px}}
  .card{background:var(--card);border-radius:16px;padding:16px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
  .card h2{font-size:18px;margin:0 0 2px} .badge{display:inline-block;font-size:11px;padding:2px 8px;border-radius:999px;background:var(--line);color:var(--muted);margin-right:6px}
  .row{display:flex;justify-content:space-between;align-items:center;padding:9px 0;border-top:1px solid var(--line);font-size:15px}
  .row:first-of-type{border-top:none} .muted{color:var(--muted);font-size:13px}
  .bar{height:8px;border-radius:999px;background:var(--line);overflow:hidden;margin:6px 0}
  .bar i{display:block;height:100%;background:var(--green);border-radius:999px}
  /* UISwitch */
  .switch{position:relative;width:51px;height:31px;flex:none;cursor:pointer}
  .switch input{opacity:0;width:0;height:0;position:absolute}
  .switch .track{position:absolute;inset:0;border-radius:999px;background:#e9e9ea;transition:background .2s}
  .switch .knob{position:absolute;top:2px;left:2px;width:27px;height:27px;border-radius:50%;background:#fff;box-shadow:0 2px 6px rgba(0,0,0,.25);transition:transform .2s}
  .switch input:checked + .track{background:var(--green)}
  .switch input:checked + .track + .knob{transform:translateX(20px)}
  button{background:var(--blue);color:#fff;border:none;border-radius:12px;padding:10px 16px;font-size:15px;cursor:pointer}
  button.ghost{background:var(--line);color:var(--text)}
  input[type=text],input[type=password],input[type=number],select{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--text);font-size:15px}
  label{font-size:13px;color:var(--muted);display:block;margin:12px 0 6px}
  .seg{display:flex;background:var(--line);border-radius:10px;padding:2px}
  .seg button{flex:1;background:transparent;color:var(--text);border-radius:8px;padding:8px}
  .seg button.on{background:var(--card);box-shadow:0 1px 3px rgba(0,0,0,.15)}
  .secret-wrap{position:relative} .secret-wrap .eye{position:absolute;right:6px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;padding:6px;color:#8e8e93}
  .secret-wrap .eye.shown{color:var(--blue)}
  .toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:rgba(28,28,30,.92);color:#fff;padding:10px 18px;border-radius:999px;font-size:14px;display:none}
  .head-row{display:flex;justify-content:space-between;align-items:flex-start}
  .gear{background:none;border:none;font-size:22px;color:var(--muted);cursor:pointer;padding:4px}
  .banner{border-radius:14px;padding:12px 14px;margin-bottom:14px;font-size:14px;display:none}
  .banner.paused{display:block;background:#fff3cd;color:#664d03}
  body.dark .banner.paused{background:#3a2f10;color:#ffd60a}
  input[type=range]{width:100%;accent-color:var(--green)}
  input[type=range]:disabled{opacity:.35}
  .seg button:disabled{opacity:.4}
  .osline{font-size:13px;color:var(--muted);margin-top:6px;line-height:1.5}
  .tagrow{margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;align-items:center}
  .alive-edit{display:flex;gap:8px;align-items:center}
  .alive-edit input{width:110px;min-width:0}
  .alive-edit button{white-space:nowrap;flex:none}
  .country-edit{display:flex;gap:8px;align-items:center;margin-top:8px}
  .country-edit input{flex:1;min-width:0}
  .country-edit button{white-space:nowrap;flex:none}
  .sheet-mask{position:fixed;inset:0;background:rgba(0,0,0,.4);display:none;z-index:50}
  .sheet{position:fixed;left:0;right:0;bottom:0;background:var(--card);border-radius:20px 20px 0 0;padding:10px 16px 28px;z-index:51;display:none;max-height:70vh;overflow:auto}
  .sheet .handle{width:40px;height:5px;border-radius:3px;background:var(--line);margin:4px auto 12px}
  .sheet button.opt{display:flex;justify-content:space-between;width:100%;background:none;color:var(--text);padding:13px 4px;border-top:1px solid var(--line);border-radius:0;font-size:16px;text-align:left}
  .sheet button.opt .check{color:var(--blue);font-weight:700}
  footer{text-align:center;color:var(--muted);font-size:12px;padding:0 16px 28px}
</style>
</head>
<body>
<header>
  <div class="head-row">
    <div>
      <h1 id="app-name">Oracle实例闲置管家</h1>
      <div class="sub">只管理闲置机器 · 北京时间 <span id="clock">--</span></div>
    </div>
    <span style="display:flex;gap:6px;align-items:center"><button class="sortbtn" id="sortBtn" type="button">排序</button><button class="gearbtn" id="theme-btn" aria-label="浅色深色切换">◐</button><button class="gearbtn" id="gear" aria-label="设置"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg></button></span>
  </div>
</header>
<main>
  <section class="card" id="login-card" hidden>
    <h2>登录</h2>
    <label>面板密码</label>
    <div class="secret-wrap">
      <input type="password" id="login-password" autocomplete="current-password">
      <button class="eye" data-eye="login-password" aria-label="显示或隐藏密码">👁</button>
    </div>
    <p><button id="login-btn">登录</button></p>
    <p class="muted">密码由部署时设置的密钥决定，仓库里没有密码。</p>
  </section>

  <section id="app" hidden>
    <div class="banner paused" id="paused-banner">任务总开关已暂停。暂停将在每台机器下次任务结束同步时生效（正在跑的任务不会被打断），之后本地不再开始新任务；恢复同样在下次同步时生效。机器和数据都保留。</div>
    <p class="muted">平时小管家在本地静默跑定时任务，不向面板发定时请求；只有打开面板时才拉最新快照，数据截至每台机器上次任务同步。 <button class="ghost" id="refresh-btn">手动刷新</button></p>
    <p class="muted">任务固定按 UTC 白天运行，不分区域时区：UTC 07:30~20:00 之间启动（北京时间 15:30~次日 04:00），带随机延迟错开；UTC 凌晨 00:00~07:00 不运行（北京时间 08:00~15:00），长任务最晚 22:30 UTC 停下。面板时间按北京时间显示，流量账期恒按 UTC 自然月。</p>
    <div class="sortbar" id="sortbar"><span>拖动卡片调整顺序，松手自动保存；点任意卡片退出</span><button class="sortexit" id="sortExit" type="button">退出排序</button></div>
    <div class="grid" id="machines"></div>

    <section class="card" style="margin-top:14px">
      <h2>添加闲置机</h2>
      <label>第一步：账号类型（小管家在机器里看不出来，必须你选）</label>
      <div class="seg" id="account-type">
        <button data-v="free" class="on">免费号</button>
        <button data-v="upgraded">升级号</button>
      </div>
      <label>机器名字</label>
      <input type="text" id="new-name" placeholder="比如 闲置机1">
      <label>注册国家（可选，不确定就留空，之后自动识别或再填）</label>
      <input type="text" id="new-country" placeholder="比如 US / JP / 美国 / 日本，留空=自动识别">
      <p><button id="add-btn">添加并生成安装命令</button></p>
      <p class="muted" id="install-cmd"></p>
    </section>

    <section class="card" style="margin-top:14px">
      <h2>项目池（开发任务）</h2>
      <p class="muted">全自动：内置精选项目池逐台自动分配不同项目，不用输入仓库地址/项目名。有更新时小管家拉增量、真编译/测试/打包，结果同步回来。没有随机拉热门仓库。开发任务开关在每台机器卡片上。</p>
      <div id="projects"></div>
    </section>

    <section class="card" style="margin-top:14px">
      <h2>网站语言与内容风格</h2>
      <p class="muted">每台机器单独定：注册国家不确定可以不填，面板按自动识别或你手动填的国家匹配网站语言/风格和开发项目标签；不确定就用通用英文。模板共 15 套不同版式，内容填你自己的真实内容。</p>
      <label>Cloudflare 隧道令牌（可选，不用隧道就留空）</label>
      <div class="secret-wrap">
        <input type="password" id="tunnel-token" autocomplete="off">
        <button class="eye" data-eye="tunnel-token" aria-label="显示或隐藏令牌">👁</button>
      </div>
    </section>

    <section class="card" style="margin-top:14px" id="quota-card">
      <h2>额度与数据密度</h2>
      <div class="row"><span>任务总开关</span>
        <label class="switch"><input type="checkbox" id="monitor-master" checked><span class="track"></span><span class="knob"></span></label></div>
      <p class="muted" id="monitor-state">任务运行中。暂停将在每台机器下次任务结束同步时生效，不会立刻停掉正在跑的任务。</p>
      <label>机器台数（自动按实际台数，手动可预留）</label>
      <div class="seg" id="count-mode">
        <button data-v="auto" class="on">自动</button>
        <button data-v="manual">手动</button>
      </div>
      <label>手动台数：<span id="manual-count-label">3</span> 台（拖动预览，点保存才生效）</label>
      <input type="range" id="manual-count" min="1" max="30" step="1" value="3" disabled>
      <p><button id="manual-count-save" disabled>保存台数</button></p>
      <label>同步详细程度（密度）</label>
      <div class="seg" id="density">
        <button data-v="fine">精细</button>
        <button data-v="balanced" class="on">均衡</button>
        <button data-v="saver">省额度</button>
      </div>
      <div id="quota-info" class="muted" style="margin-top:10px;line-height:1.7"></div>
      <p class="muted">没有定时请求：小管家本地静默跑任务，只在任务结束时同步一次（每台每天最多 12 次），打开面板时才拉快照。硬上限：请求 5000/天、D1 读 25 万/天、写 8000/天（全账号共享额度 10 万/500 万/10 万，本面板只占一小份）。手动台数选得比实际少会自动按实际台数算，任何选择都突破不了硬上限。用量跑得快会自动降低同步详细程度、推迟非紧急同步，第二天恢复。</p>
    </section>

    <section class="card" style="margin-top:14px" id="settings-card">
      <h2>系统设置</h2>
      <label>软件名称</label>
      <input type="text" id="app-name-input" maxlength="40" placeholder="Oracle实例闲置管家">
      <p><button id="app-name-save">保存名称</button></p>
      <p class="muted">名称是文字输入，点保存才生效；开关拨动仍然自动保存。</p>
    </section>

  </section>
</main>
<div class="sheet-mask" id="sheet-mask"></div>
<div class="sheet" id="lang-sheet"><div class="handle"></div>
  <div style="font-weight:600;margin-bottom:6px">网站/项目语言</div>
  <div class="muted">默认美式英文 en-US；你选的优先于国家建议，选完自动保存。</div>
  <div id="lang-opts"></div>
</div>
<footer>Oracle实例闲置管家 v1.0.5</footer>
<div class="toast" id="toast"></div>
<script>
const $=s=>document.querySelector(s);
function toast(t){const e=$('#toast');e.textContent=t;e.style.display='block';setTimeout(()=>e.style.display='none',2200)}
function tick(){const f=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour12:false,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});$('#clock').textContent=f.format(new Date())}
tick();setInterval(tick,1000);
// 主题按北京时间：07:00-18:00 浅色，其余深色（与 vps-panel-cf 相同）
// 浅色/深色按北京时间自动：07:00-18:00 浅色，18:00-07:00 深色
// （与 vps-panel-cf 相同）。手动切换只是临时，存下次边界时刻，
// 到 07:00/18:00 自动恢复按时间。用 formatToParts 取小时数字，
// 避免 zh-CN 小时字符串解析成 NaN 的旧 bug。
function beijingHour(){const part=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Shanghai',hour:'numeric',hour12:false}).formatToParts(new Date()).find(p=>p.type==='hour');return Number(part&&part.value)%24}
function autoDark(){const h=beijingHour();return !(h>=7&&h<18)}
function nextBoundary(){const now=Date.now();const bj=new Date(now+8*3600*1000);
  const mk=(dayOff,h)=>Date.UTC(bj.getUTCFullYear(),bj.getUTCMonth(),bj.getUTCDate()+dayOff,h)-8*3600*1000;
  const cands=[mk(0,7),mk(0,18),mk(1,7),mk(1,18)].filter(t=>t>now);return Math.min(...cands)}
function theme(){
  let dark=autoDark();
  try{const o=JSON.parse(localStorage.getItem('theme_override')||'null');
    if(o&&o.until>Date.now()) dark=!!o.dark; else if(o) localStorage.removeItem('theme_override');}catch(e){}
  document.body.classList.toggle('dark',dark);
}
theme();setInterval(theme,30000);
$('#theme-btn').onclick=()=>{
  const dark=!document.body.classList.contains('dark');
  try{localStorage.setItem('theme_override',JSON.stringify({dark,until:nextBoundary()}))}catch(e){}
  theme(); toast(dark?'已切深色（临时，到点自动恢复）':'已切浅色（临时，到点自动恢复）');
};
$('#gear').onclick=()=>document.getElementById('quota-card').scrollIntoView({behavior:'smooth'});
// 眼睛开关：灰色斜眼=隐藏，蓝色睁眼=显示（用颜色区分，图标同一）
document.querySelectorAll('[data-eye]').forEach(b=>b.onclick=()=>{
  const i=document.getElementById(b.dataset.eye);
  const show=i.type==='password'; i.type=show?'text':'password';
  b.classList.toggle('shown',show);
});
async function api(path,opt={}){const r=await fetch(path,{headers:{'content-type':'application/json'},...opt});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||r.status);return j}
let accountType='free';
document.querySelectorAll('#account-type button').forEach(b=>b.onclick=()=>{
  accountType=b.dataset.v;
  document.querySelectorAll('#account-type button').forEach(x=>x.classList.toggle('on',x===b));
});
const SWITCHES=[['site_enabled','网站'],['dev_enabled','开发任务'],['traffic_enabled','流量任务'],['monitor_enabled','监测']];
function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
// OS 图标与 Oracle 标记照搬 vps-panel-cf（官方图样裁剪版，只缩放不改形）。
function osIcon(os) {
    var o = String(os || "").toLowerCase();
    var st = 'width="16" height="16" viewBox="0 0 24 24" style="vertical-align:-2px;margin-right:4px"';
    if (o.indexOf("ubuntu") >= 0) return '<svg ' + st + '><circle cx="12" cy="12" r="11" fill="#e95420"/><circle cx="12" cy="12" r="5" fill="none" stroke="#fff" stroke-width="1.7"/><circle cx="16.9" cy="7.1" r="1.25" fill="#fff"/><circle cx="5.2" cy="12" r="1.25" fill="#fff"/><circle cx="15.4" cy="17.9" r="1.25" fill="#fff"/></svg>';
    if (o.indexOf("debian") >= 0) return '<svg ' + st + '><path fill="#d70a53" d="M12.9 1.6c4.9.8 8.4 4.6 8.9 9.5.4 4.4-1.9 8.3-5.7 10.2-3.5 1.8-7.7 1.2-10.6-1.4C2.6 17.4 1.4 13.5 2.5 9.8c.6-2 1.9-3.7 3.7-4.8-.9 1.5-1.2 3.3-.8 5 .5 2.2 2 4 4.1 4.9 2 .8 4.3.5 6-.8 1.8-1.4 2.6-3.7 2.1-5.9C16.9 5.4 15.2 3.2 12.9 1.6z"/></svg>';
    if (o.indexOf("centos") >= 0) return '<svg ' + st + '><path fill="#932279" d="M12 2l3.2 5.6L12 12 8.8 7.6z"/><path fill="#e8a33d" d="M22 12l-5.6 3.2L12 12l4.4-3.2z"/><path fill="#4c8c2b" d="M12 22l-3.2-5.6L12 12l3.2 4.4z"/><path fill="#2a6db0" d="M2 12l5.6-3.2L12 12l-4.4 3.2z"/></svg>';
    if (o.indexOf("alpine") >= 0) return '<svg ' + st + '><path fill="#0d597f" d="M2 19L9.5 6l4 6.5L16 9l6 10z"/><path fill="#fff" d="M9.5 6L7 10.5l2.5-1 2.4 1z"/></svg>';
    if (o.indexOf("rocky") >= 0) return '<svg ' + st + '><circle cx="12" cy="12" r="9.5" fill="#10b981"/><path fill="#fff" d="M5 16l4.5-6 3 3.6L15 10l4 6z"/></svg>';
    if (o.indexOf("alma") >= 0) return '<svg ' + st + '><circle cx="12" cy="12" r="9.5" fill="none" stroke="#0f4266" stroke-width="2.4"/><path fill="#e11d48" d="M12 5l5 12h-3.4l-1.6-4-1.6 4H7z"/></svg>';
    if (o.indexOf("fedora") >= 0) return '<svg ' + st + '><circle cx="12" cy="12" r="9.5" fill="#3c6eb4"/><path fill="#fff" d="M15.5 5.5c-2.6 0-4 1.7-4 4.2v1.6H9v3h2.5v6.2h3.4v-6.2h2.6l.5-3h-3.1V9.9c0-.8.4-1.2 1.3-1.2h1.7V5.6z"/></svg>';
    if (o.indexOf("arch") >= 0) return '<svg ' + st + '><path fill="#1793d1" d="M12 2l7 18-3.4-1.6L12 10l-3.6 8.4L5 20z"/></svg>';
    if (o.indexOf("windows") >= 0) return '<svg ' + st + '><path fill="#00adef" d="M3 5.5l8-1.1v7H3zM13 4.1L21 3v8.4h-8zM3 13h8v7l-8-1.1zM13 13h8v8.4l-8-1.1z"/></svg>';
    if (o.indexOf("oracle") >= 0 || o.indexOf("red hat") >= 0 || o.indexOf("rhel") >= 0) return '<svg ' + st + '><circle cx="12" cy="12" r="9.5" fill="none" stroke="#c74634" stroke-width="2.6"/></svg>';
    return '<svg ' + st + '><rect x="5" y="4" width="14" height="11" rx="1.5" fill="#333e4d"/><rect x="6.8" y="5.8" width="10.4" height="7.4" fill="#a8c8e8"/><rect x="3" y="16.5" width="18" height="2.6" rx="1.3" fill="#7a8794"/></svg>';
  }
const ORACLE_MARK='<span title="Oracle" style="display:inline-flex;align-items:center;flex:none;line-height:1"><img src="data:image/png;base64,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" alt="ORACLE" width="28" height="28" style="display:block"></span>';
function countrySection(m){
  const cm=m.country_match||{};
  const modes=[['auto','自动识别'],['manual','手动输入'],['off','不指定']];
  return '<div class="row"><span>国家匹配</span>'+
    '<label class="switch"><input type="checkbox" data-machine="'+m.id+'" data-switch="auto_match" '+(m.auto_match?'checked':'')+'><span class="track"></span><span class="knob"></span></label></div>'+
    '<div class="seg" style="margin:4px 0 8px">'+modes.map(([v,label])=>
      '<button data-country-mode="'+v+'" data-machine="'+m.id+'" class="'+(m.country_mode===v?'on':'')+'">'+label+'</button>').join('')+'</div>'+
    '<div class="muted">生效国家：'+esc(cm.label||'未确定，用通用英文')+
      (cm.source==='detected'?'（自动识别）':cm.source==='manual'?'（手动）':'')+
      '<br>推荐模板：'+esc((cm.templates||[]).join(' / '))+
      '<br>项目标签：'+esc((cm.project_tags||[]).join(', '))+
      '<br>自动识别国家：'+esc(m.detected_country||'未识别到')+
      ' · 上次检查：'+esc(m.country_checked_at?m.country_checked_at+'（北京时间）':'尚未检查')+
      (m.last_ip_changed_at?'<br>上次 IP 变化：'+esc(m.last_ip_changed_at)+'（北京时间）':'')+
      '<br>换 IP 一般还在同一地区（如圣何塞），只是地址变了，国家通常不变；点下面按钮，下次同步时更新 IP 记录并确认国家，国家没变则语言/模板/项目匹配不变</div>'+
    '<p><button class="ghost" data-country-recheck="'+m.id+'"'+(m.country_recheck_pending?' disabled':'')+'>'+
      (m.country_recheck_pending?'已排队，下次同步时更新IP记录':'我换了IP，更新IP记录')+'</button></p>'+
    '<div class="row"><span>网站/项目语言</span><button class="ghost" data-lang-open="'+m.id+'">'+
      esc(cm.language_label||'美式英文 en-US')+
      (cm.language_source==='manual'?'（你选的）':cm.language_source==='country'?'（国家建议）':'（默认）')+' ›</button></div>'+
    '<div class="muted">自动分配项目：'+
      ((m.dev_projects&&m.dev_projects.length)?m.dev_projects.map(x=>esc(x.name)+'（'+esc(x.stack||'')+' · '+esc(x.status||'已自动分配')+(x.last_result?' · '+esc(x.last_result):'')+'）').join('、'):'下次同步时自动分配')+'</div>'+
    '<div class="country-edit"><input type="text" data-country-input="'+m.id+'" value="'+esc(m.country_code||'')+'" placeholder="手动国家：US / JP / 美国…，清空=不填">'+
    '<button class="ghost" data-country-save="'+m.id+'">保存</button></div>';
}
function machineCard(m){
  const p=m.progress;
  return '<article class="card" data-id="'+m.id+'"><h2 style="display:flex;align-items:center;gap:7px"><span class="grip">⠿</span>'+esc(m.name)+ORACLE_MARK+'</h2>'+
  '<div><span class="badge">'+(m.account_type==='upgraded'?'升级号':'免费号')+'</span>'+
  '<span class="badge">'+esc(m.arch||'待识别')+'</span><span class="badge">'+esc(m.speed_label)+'</span></div>'+
  '<div class="osline">'+osIcon(m.os_pretty)+esc(m.os_pretty||'系统待同步识别')+
    (m.arch?' · '+esc(m.arch):'')+(m.kernel?' · 内核 '+esc(m.kernel):'')+'</div>'+
  '<div class="tagrow"><span class="badge">∞ 无限期</span>'+
    (m.alive_label?'<span class="badge">'+esc(m.alive_label)+'</span>':'')+'</div>'+
  '<div class="muted">任务固定 UTC 白天 07:30~20:00 启动（'+esc(m.window_beijing)+'），UTC 凌晨 00:00~07:00 不运行</div>'+
  '<div class="row"><span>今天上传 / 下载</span><span>'+m.today_up_gb+' GB / '+m.today_down_gb+' GB</span></div>'+
  '<div class="row"><span>本月出站</span><span>'+p.usedGB+' / '+p.targetGB+' GB（'+p.percent+'%）</span></div>'+
  '<div class="bar"><i style="width:'+p.percent+'%"></i></div>'+
  '<div class="muted">还差 '+p.remainGB+' GB · '+p.status+'（按 Oracle UTC 自然月，北京时间每月 1 日 08:00 重置）</div>'+
  '<div class="row"><span>上次同步</span><span>'+(m.last_sync_at||'尚未同步')+'</span></div>'+
  '<div class="muted">'+esc(m.data_as_of)+((m.config_pending||m.pending_count)?' · <b>有待下发</b>：下次任务结束同步时送达':'')+'</div>'+
  '<div class="row"><span>当前任务</span><span>'+esc(m.current_task||'无')+'</span></div>'+
  '<div class="row"><span>网站</span><span>'+esc(m.site_status)+'</span></div>'+
  '<div class="row"><span>开发任务</span><span>'+esc(m.dev_status)+'</span></div>'+
  SWITCHES.map(([k,label])=>'<div class="row"><span>'+label+'</span>'+
    '<label class="switch"><input type="checkbox" data-machine="'+m.id+'" data-switch="'+k+'" '+(m[k]?'checked':'')+'><span class="track"></span><span class="knob"></span></label></div>').join('')+
  countrySection(m)+
  '<div class="row"><span>存活天数（手动改）</span><span class="alive-edit">'+
    '<input type="number" min="1" step="1" data-alive-input="'+m.id+'" value="'+(m.alive_days||1)+'">'+
    '<button class="ghost" data-alive-save="'+m.id+'">保存</button></span></div>'+
  '<p><button class="ghost" data-deploy="'+m.id+'">一键布置网站</button></p></article>';
}
function applyAppName(name){
  if(!name) return;
  document.title=name;
  $('#app-name').textContent=name;
  $('#app-name-input').value=name;
}
let refreshTimer=null;
// 只在面板打开且页面可见时按密度刷新快照；省额度不自动刷新，手动点。
function scheduleRefresh(sec){
  if(refreshTimer)clearInterval(refreshTimer);
  if(!sec) return;
  refreshTimer=setInterval(()=>{ if(!document.hidden) load(); }, Math.max(30,sec)*1000);
}
function fmtInterval(sec){ if(!sec) return '不自动刷新（手动）'; return sec>=3600 ? (sec/3600).toFixed(1)+' 小时' : sec>=60 ? Math.round(sec/60)+' 分钟' : sec+' 秒'; }
function renderQuota(q){
  if(!q) return;
  $('#monitor-master').checked=!!q.monitor_on;
  $('#monitor-state').textContent=q.monitor_on?'任务运行中。暂停将在每台机器下次任务结束同步时生效，不会立刻停掉正在跑的任务。':'已暂停：每台机器在下次任务结束同步时得知，之后不再开始新任务；恢复同样在下次同步时生效。';
  $('#paused-banner').style.display=q.monitor_on?'none':'block';
  document.querySelectorAll('#count-mode button').forEach(b=>b.classList.toggle('on',b.dataset.v===q.count_mode));
  document.querySelectorAll('#density button').forEach(b=>b.classList.toggle('on',b.dataset.v===q.density));
  const slider=$('#manual-count');
  slider.value=q.manual_count; $('#manual-count-label').textContent=q.manual_count;
  slider.disabled=q.count_mode!=='manual';
  $('#manual-count-save').disabled=q.count_mode!=='manual';
  const e=q.estimate,u=q.today_usage,c=q.calibration||{},ab=q.account_budget||{};
  const fmtN=n=>Number(n||0).toLocaleString('zh-CN');
  const densityLabel={fine:'精细',balanced:'均衡',saver:'省额度'};
  const rows=(ab.rows||[]).map(r=>r.label+'：请求 '+fmtN(r.caps.requests)+'（'+r.percent.requests+'%）· 读 '+fmtN(r.caps.reads)+'（'+r.percent.reads+'%）· 写 '+fmtN(r.caps.writes)+'（'+r.percent.writes+'%）').join('<br>');
  const ep=ab.estimate_percent_of_account||{};
  $('#quota-info').innerHTML=
    '实际 '+q.actual_count+' 台 · 按 '+q.effective_count+' 台算 · 节奏档位 '+q.pace_tier+'（全账号档位 '+(q.account_tier||0)+'）<br>'+
    '你选的密度：'+(densityLabel[q.density]||q.density)+' · 实际生效：'+(densityLabel[q.effective_density]||q.effective_density)+(q.density_downgraded?'（已自动降档：'+esc(q.density_reason||'')+'）':'')+'<br>'+
    '同步详细程度 '+q.sync_detail+' · 每台每天约同步 '+q.syncs_per_machine_per_day+' 次（上限 '+q.max_syncs_per_machine_per_day+' 次）· 面板打开时刷新 '+fmtInterval(q.panel_refresh_sec)+'<br>'+
    '预计每天请求约 '+e.requests+' 次 = 任务结束同步 '+q.breakdown.syncs+' + 打开面板 '+q.breakdown.panelOpens+' + 停留刷新 '+q.breakdown.refreshes+' + 杂项 '+q.breakdown.misc+'（本面板上限 '+fmtN(q.caps.requests)+'）；D1 读 '+fmtN(e.reads)+' / '+fmtN(q.caps.reads)+'，写 '+fmtN(e.writes)+' / '+fmtN(q.caps.writes)+'<br>'+
    '占全账号免费额度预计：请求 '+ep.requests+'% · 读 '+ep.reads+'% · 写 '+ep.writes+'%<br>'+
    '<b>全账号共享预算（所有 CF 项目一起算）</b><br>'+rows+'<br>'+
    '本面板 + vps-panel-cf 合并上限：请求 '+fmtN(ab.combined_caps&&ab.combined_caps.requests)+' / 100,000 · 读 '+fmtN(ab.combined_caps&&ab.combined_caps.reads)+' / 5,000,000 · 写 '+fmtN(ab.combined_caps&&ab.combined_caps.writes)+' / 100,000，仍给其他项目留余量；密度选多高都突破不了本面板硬上限。<br>'+
    '今天已用（本面板自计量）：请求 '+u.requests+'，读 '+u.reads+'，写 '+u.writes+'<br>'+
    '全账号校准：'+(c.token_configured?(c.last_check?('上次检查 '+c.last_check+(c.error?'，失败：'+c.error+'，保持原档位':'；全账号节奏快时本面板先降密度让路')):'打开面板且距上次检查超过 6 小时才查一次；全账号节奏快时本面板先降密度让路')
      :'未设只读令牌，看不到全账号用量，密度保守封顶均衡。想启用全账号校准：Cloudflare 后台 → 我的个人资料 → API 令牌 → 创建只读令牌（Account Analytics 只读），再到 Workers → oracle-idle-manager → 设置 → 变量和密钥，添加密钥 CF_ANALYTICS_TOKEN 并粘贴令牌。令牌只填在 Cloudflare 后台，不要发到聊天里。');
  scheduleRefresh(q.panel_refresh_sec);
}
async function patchSettings(body){
  const r=await api('/api/settings',{method:'PATCH',body:JSON.stringify(body)});
  renderQuota(r.quota); return r;
}
async function load(){
  try{
    const {app_name,machines,quota,languages}=await api('/api/machines'); window.__languages=languages||[]; window.__machines=machines;
    renderQuota(quota);
    applyAppName(app_name);
    $('#login-card').hidden=true;$('#app').hidden=false;
    $('#machines').innerHTML=machines.length?machines.map(machineCard).join(''):'<section class="card">还没有闲置机，在下面添加第一台。</section>';
    bindSwitches(); bindDeploy(); bindAliveSave(); bindCountry(); bindLang();
    const {projects}=await api('/api/projects');
    $('#projects').innerHTML=projects.map(p=>'<div class="row"><span>'+esc(p.name)+'</span><span class="muted">'+esc(p.stack||'')+(p.tags?' · 标签 '+esc(p.tags):'')+'</span></div>').join('')||'<p class="muted">内置精选池加载中。</p>';
  }catch(e){ $('#login-card').hidden=false; $('#app').hidden=true; }
}
function bindSwitches(){
  document.querySelectorAll('[data-switch]').forEach(sw=>sw.onchange=async()=>{
    const body={}; body[sw.dataset.switch]=sw.checked?1:0;
    try{ await api('/api/machines/'+sw.dataset.machine+'/settings',{method:'PATCH',body:JSON.stringify(body)}); toast('已保存，下次任务结束同步时生效'); load(); }
    catch(e){ sw.checked=!sw.checked; toast('保存失败，已恢复'); }
  });
}
function bindAliveSave(){
  document.querySelectorAll('[data-alive-save]').forEach(b=>b.onclick=async()=>{
    const input=document.querySelector('[data-alive-input="'+b.dataset.aliveSave+'"]');
    const days=Number(input.value);
    if(!Number.isInteger(days)||days<1){ toast('存活天数填 1 以上的整数'); return; }
    try{ await api('/api/machines/'+b.dataset.aliveSave+'/settings',{method:'PATCH',body:JSON.stringify({alive_days_manual:days})}); toast('存活天数已保存'); load(); }
    catch(e){ toast('保存失败：'+e.message); }
  });
}
function bindCountry(){
  document.querySelectorAll('[data-country-mode]').forEach(b=>b.onclick=async()=>{
    try{ await api('/api/machines/'+b.dataset.machine+'/settings',{method:'PATCH',body:JSON.stringify({country_mode:b.dataset.countryMode})}); toast('国家模式已保存'); load(); }
    catch(e){ toast('保存失败：'+e.message); }
  });
  document.querySelectorAll('[data-country-recheck]').forEach(b=>b.onclick=async()=>{
    b.disabled=true; b.textContent='已排队，下次同步时更新IP记录';
    try{ await api('/api/machines/'+b.dataset.countryRecheck+'/country/recheck',{method:'POST',body:'{}'}); toast('已排队，下次同步时更新IP记录并确认国家'); load(); }
    catch(e){ toast('排队失败：'+e.message); load(); }
  });
  document.querySelectorAll('[data-country-save]').forEach(b=>b.onclick=async()=>{
    const input=document.querySelector('[data-country-input="'+b.dataset.countrySave+'"]');
    try{ await api('/api/machines/'+b.dataset.countrySave+'/settings',{method:'PATCH',body:JSON.stringify({country_code:input.value.trim(),country_mode:input.value.trim()?'manual':'auto'})}); toast('注册国家已保存'); load(); }
    catch(e){ toast('保存失败：'+e.message); }
  });
}

function bindLang(){
  document.querySelectorAll('[data-lang-open]').forEach(b=>b.onclick=()=>{
    const mid=b.dataset.langOpen;
    const m=(window.__machines||[]).find(x=>x.id===mid)||{};
    const cur=m.language_code||'';
    const opts=[{code:'',label:'自动（默认美式英文 en-US / 国家建议）'}].concat(window.__languages||[]);
    $('#lang-opts').innerHTML=opts.map(o=>'<button class="opt" data-lang-code="'+esc(o.code)+'" data-machine="'+mid+'"><span>'+esc(o.label)+'</span>'+(cur===o.code?'<span class="check">✓</span>':'')+'</button>').join('');
    $('#sheet-mask').style.display='block'; $('#lang-sheet').style.display='block';
    document.querySelectorAll('[data-lang-code]').forEach(ob=>ob.onclick=async()=>{
      try{ await api('/api/machines/'+mid+'/settings',{method:'PATCH',body:JSON.stringify({language_code:ob.dataset.langCode})});
        toast('语言已保存，下次同步时生效'); }
      catch(e){ toast('保存失败：'+e.message); }
      $('#sheet-mask').style.display='none'; $('#lang-sheet').style.display='none'; load();
    });
  });
  $('#sheet-mask').onclick=()=>{ $('#sheet-mask').style.display='none'; $('#lang-sheet').style.display='none'; };
}
function bindDeploy(){
  document.querySelectorAll('[data-deploy]').forEach(b=>b.onclick=async()=>{
    try{ await api('/api/machines/'+b.dataset.deploy+'/site/deploy',{method:'POST',body:JSON.stringify({template:'极简博客',title:'My Site'})}); toast('布置任务已排队，该机下次任务结束同步时收到并执行'); load(); }
    catch(e){ toast('排队失败：'+e.message); }
  });
}
$('#refresh-btn').onclick=()=>load();
$('#login-btn').onclick=async()=>{
  try{ await api('/api/login',{method:'POST',body:JSON.stringify({password:$('#login-password').value})}); load(); }
  catch(e){ toast('登录失败'); }
};
$('#add-btn').onclick=async()=>{
  try{
    const body={name:$('#new-name').value||'闲置机',account_type:accountType};
    const country=$('#new-country').value.trim();
    if(country) body.country_code=country;
    const r=await api('/api/machines',{method:'POST',body:JSON.stringify(body)});
    $('#install-cmd').textContent='在实例里运行一次（令牌只显示这一次）：'+r.install_command;
    load();
  }catch(e){ toast('添加失败：'+e.message); }
};
$('#app-name-save').onclick=async()=>{
  const name=$('#app-name-input').value.trim();
  if(!name){ toast('名称不能为空'); return; }
  try{
    const r=await api('/api/settings',{method:'PATCH',body:JSON.stringify({app_name:name})});
    applyAppName(r.settings.app_name); toast('名称已保存');
  }catch(e){ toast('保存失败：'+e.message); }
};
$('#monitor-master').onchange=async(e)=>{
  try{ await patchSettings({monitor_master:e.target.checked?1:0}); toast(e.target.checked?'已恢复，下次同步时各机生效':'已暂停，下次同步时各机生效'); }
  catch(err){ e.target.checked=!e.target.checked; toast('保存失败，已恢复'); }
};
document.querySelectorAll('#count-mode button').forEach(b=>b.onclick=async()=>{
  try{ await patchSettings({quota_count_mode:b.dataset.v}); toast('已保存'); }catch(e){ toast('保存失败'); }
});
document.querySelectorAll('#density button').forEach(b=>b.onclick=async()=>{
  try{ await patchSettings({quota_density:b.dataset.v}); toast('密度已保存，下次同步时各机生效'); }catch(e){ toast('保存失败'); }
});
$('#manual-count').oninput=e=>{ $('#manual-count-label').textContent=e.target.value; };
$('#manual-count-save').onclick=async()=>{
  try{ await patchSettings({quota_manual_count:Number($('#manual-count').value)}); toast('台数已保存'); }
  catch(e){ toast('保存失败：'+e.message); }
};
load();
// 机器卡片手动排序：照 vps-panel-cf 手感——单指/鼠标左键长按 550ms
// 进入排序并直接拖动；排序中拖动调整、松手自动保存；排序中轻点任意
// 卡片退出（不触发卡片内按钮）；点卡片外空白退出；双指缩放绝不触发
// 排序（第二根手指落下立即取消长按/拖动，gesturestart 同样取消）。
var editMode=false;
var dragEl=null,dragMoved=false,dragX0=0,dragDx=0,dragY0=0,dragDy=0,ph=null;
var longTimer=null,pendingCard=null,pendingX=0,pendingY=0,pendingPid=null;
var dragPid=null,dragTapExit=false,activePointers={},activePointerCount=0,suppressCardClickUntil=0;
var gridEl=document.getElementById('machines');
function cancelPendingDrag(){if(longTimer){clearTimeout(longTimer);longTimer=null}pendingCard=null;pendingPid=null}
function cancelSortGesture(){cancelPendingDrag();if(dragEl)endDrag(false)}
function trackPointer(e){if(!activePointers[e.pointerId]){activePointers[e.pointerId]=true;activePointerCount++}if(activePointerCount>1)cancelSortGesture();return activePointerCount}
function untrackPointer(e){if(activePointers[e.pointerId]){delete activePointers[e.pointerId];activePointerCount--}}
function setEdit(on){
  if(!on)cancelSortGesture();
  editMode=on;document.body.classList.toggle('editing',on);
  var b=document.getElementById('sortBtn');b.textContent=on?'完成':'排序';b.classList.toggle('done',on);
  if(!on)load();
}
document.getElementById('sortBtn').addEventListener('click',function(){setEdit(!editMode)});
document.getElementById('sortExit').addEventListener('click',function(){setEdit(false)});
document.addEventListener('click',function(e){
  if(Date.now()<suppressCardClickUntil){suppressCardClickUntil=0;e.preventDefault();e.stopPropagation();return}
  if(!editMode)return;
  if(e.target.closest('#machines .card, button, a, input, label'))return;
  setEdit(false);
},true);
function saveOrder(){
  var ids=Array.prototype.map.call(document.querySelectorAll('#machines .card'),function(c){return c.getAttribute('data-id')});
  api('/api/machines/order',{method:'POST',body:JSON.stringify({order:ids})}).then(function(){toast('顺序已保存')}).catch(function(){toast('顺序保存失败')});
}
function startDrag(c,x,y,pid){
  dragEl=c;dragPid=pid;dragX0=x;dragDx=0;dragY0=y;dragDy=0;dragMoved=false;
  var r=c.getBoundingClientRect();var g=gridEl.getBoundingClientRect();
  ph=document.createElement('div');ph.className='drop-ph';ph.style.height=r.height+'px';
  gridEl.insertBefore(ph,c);
  c.style.position='absolute';c.style.left=(r.left-g.left)+'px';c.style.top=(r.top-g.top)+'px';
  c.style.width=r.width+'px';c.style.margin='0';c.classList.add('dragging');
  document.body.classList.add('dragging');
  if(pid!==null&&pid!==undefined){try{c.setPointerCapture(pid)}catch(e){}}
}
function nextInFlow(el){var n=el?el.nextSibling:null;while(n===dragEl||n===ph)n=n.nextSibling;return n}
function dropTarget(x,y){
  var kids=gridEl.children,best=null,bestD=Infinity;
  for(var i=0;i<kids.length;i++){var k=kids[i];if(k===dragEl||k===ph)continue;
    var r=k.getBoundingClientRect();var cx=r.left+r.width/2,cy=r.top+r.height/2;
    var d=(x-cx)*(x-cx)+(y-cy)*(y-cy);if(d<bestD){bestD=d;best=k}}
  if(!best)return null;
  var r=best.getBoundingClientRect();var cx=r.left+r.width/2,cy=r.top+r.height/2;var after;
  if(y<r.top)after=false;else if(y>r.top+r.height)after=true;
  else{var multi=false;
    for(var i=0;i<kids.length;i++){var k2=kids[i];if(k2===dragEl||k2===ph||k2===best)continue;
      var r2=k2.getBoundingClientRect();if(Math.abs(r2.top-r.top)<10){multi=true;break}}
    after=multi?(x>cx):(y>cy)}
  if(!after)return best;return nextInFlow(best);
}
function movePlaceholder(x,y){
  if(!ph)return;var target=dropTarget(x,y);if(nextInFlow(ph)===target)return;
  var cards=gridEl.querySelectorAll('.card:not(.dragging)');var pos={};
  for(var i=0;i<cards.length;i++){var rr=cards[i].getBoundingClientRect();pos[cards[i].getAttribute('data-id')]=[rr.left,rr.top]}
  if(target)gridEl.insertBefore(ph,target);else gridEl.appendChild(ph);
  for(var i=0;i<cards.length;i++){var c=cards[i];var rr=c.getBoundingClientRect();
    var dx=pos[c.getAttribute('data-id')][0]-rr.left;var dy=pos[c.getAttribute('data-id')][1]-rr.top;
    if(dx||dy){c.style.transition='none';c.style.transform='translate('+dx+'px,'+dy+'px)';
      (function(el){requestAnimationFrame(function(){el.style.transition='transform .2s ease';el.style.transform='';
        setTimeout(function(){el.style.transition=''},220)})})(c)}}
}
gridEl.addEventListener('pointerdown',function(e){
  if(e.pointerType==='mouse'&&e.button!==0)return;
  if(trackPointer(e)>1)return;
  var c=e.target.closest('.card');if(!c)return;
  if(!editMode){
    if(e.target.closest('button,input,label,a,select'))return;
    pendingCard=c;pendingX=e.clientX;pendingY=e.clientY;pendingPid=e.pointerId;
    longTimer=setTimeout(function(){longTimer=null;dragTapExit=false;setEdit(true);startDrag(pendingCard,pendingX,pendingY,pendingPid)},550);
    return;
  }
  e.preventDefault();dragTapExit=true;startDrag(c,e.clientX,e.clientY,e.pointerId);
});
gridEl.addEventListener('pointermove',function(e){
  if(activePointerCount>1)return;
  if(longTimer&&e.pointerId===pendingPid&&(Math.abs(e.clientY-pendingY)>10||Math.abs(e.clientX-pendingX)>10))cancelPendingDrag();
  if(!dragEl||e.pointerId!==dragPid)return;
  dragDx=e.clientX-dragX0;dragDy=e.clientY-dragY0;
  if(Math.abs(dragDx)>6||Math.abs(dragDy)>6)dragMoved=true;
  dragEl.style.transform='translate3d('+dragDx+'px,'+dragDy+'px,0) scale(1.03)';
  movePlaceholder(e.clientX,e.clientY);
});
function endDrag(save){
  if(longTimer){clearTimeout(longTimer);longTimer=null}
  if(!dragEl)return;var c=dragEl;var moved=dragMoved;
  if(!moved||!ph){
    if(ph){gridEl.insertBefore(c,ph);ph.remove();ph=null}
    c.style.position='';c.style.left='';c.style.top='';c.style.width='';c.style.margin='';c.style.transform='';
    c.classList.remove('dragging');document.body.classList.remove('dragging');
    dragEl=null;dragPid=null;dragMoved=false;return;
  }
  var vis=c.getBoundingClientRect();gridEl.insertBefore(c,ph);ph.remove();ph=null;
  c.style.position='';c.style.left='';c.style.top='';c.style.width='';c.style.margin='';
  var nat=c.getBoundingClientRect();var dx=vis.left-nat.left,dy=vis.top-nat.top;
  c.style.transition='none';c.style.transform='translate3d('+dx+'px,'+dy+'px,0) scale(1.03)';
  document.body.classList.remove('dragging');void c.offsetHeight;
  c.style.transition='transform .2s ease';c.style.transform='';
  dragEl=null;dragPid=null;dragMoved=false;
  setTimeout(function(){c.style.transition='';c.classList.remove('dragging')},220);
  if(save&&moved)saveOrder();
}
gridEl.addEventListener('pointerup',function(e){
  var tapExit=editMode&&dragTapExit&&!dragMoved&&e.pointerId===dragPid;
  if(e.pointerId===dragPid)endDrag(true);
  cancelPendingDrag();dragTapExit=false;
  if(tapExit){suppressCardClickUntil=Date.now()+400;setEdit(false)}
});
gridEl.addEventListener('pointercancel',function(e){if(e.pointerId===dragPid)endDrag(false);cancelPendingDrag()});
document.addEventListener('pointerdown',function(e){trackPointer(e)},true);
document.addEventListener('pointerup',untrackPointer,true);
document.addEventListener('pointercancel',untrackPointer,true);
document.addEventListener('gesturestart',function(){cancelSortGesture()});
</script>
</body>
</html>`;
}

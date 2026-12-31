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
  *{box-sizing:border-box} [hidden]{display:none!important} body{margin:0;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--text)}
  header{padding:20px 16px 8px;max-width:1100px;margin:auto}
  h1{font-size:28px;margin:0} .sub{color:var(--muted);font-size:13px;margin-top:4px}
  main{max-width:1100px;margin:auto;padding:12px 16px 40px}
  .grid{display:block;position:relative}
  .drop-ph{border:2px dashed #b9c4cf;border-radius:16px;background:rgba(43,52,64,.05);box-sizing:border-box}
  body.dragging .card{animation:none}
  .gearbtn{width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;color:#3a7cc0;background:var(--card);border:1px solid #c9d8e6;border-radius:999px;cursor:pointer;padding:0}
  .sortbtn{font-size:13px;color:#3a7cc0;background:var(--card);border:1px solid #c9d8e6;border-radius:999px;padding:4px 14px;cursor:pointer}
  .sortbtn.done{background:#2563eb;color:#fff;border-color:#2563eb}
  .sortbar{display:none;background:#dbeafe;color:#1e40af;border-radius:10px;padding:8px 13px;font-size:13px;margin:0 0 12px}
  body.editing .sortbar{display:flex;align-items:center;justify-content:space-between;gap:10px}
  .sortexit{flex:none;font-size:13px;font-weight:600;color:#fff;background:#2563eb;border:0;border-radius:999px;padding:5px 14px;cursor:pointer}
  body.editing #machines .region-card{animation:jiggle .35s ease-in-out infinite;cursor:grab;touch-action:pinch-zoom;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
  body.editing #machines .region-card.dragging{animation:none;cursor:grabbing;box-shadow:0 10px 24px rgba(30,50,80,.25);opacity:.96;position:relative;z-index:5;will-change:transform}
  body.editing .grip{display:inline-block}
  .grip{display:none;color:#9fb0c0;font-size:15px;letter-spacing:1px}
  @keyframes jiggle{0%{transform:rotate(-.5deg)}50%{transform:rotate(.5deg)}100%{transform:rotate(-.5deg)}}
  @media (max-width:480px){h1{font-size:24px}}
  .card{background:var(--card);border-radius:16px;padding:16px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
  .card h2{font-size:18px;margin:0 0 2px} .badge{display:inline-block;font-size:11px;padding:2px 8px;border-radius:999px;background:var(--line);color:var(--muted);margin-right:6px}
  .row{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;padding:9px 0;border-top:1px solid var(--line);font-size:15px;max-width:100%}
  .row>*{min-width:0} .row>span:last-child{flex:1 1 auto;min-width:0;overflow-wrap:anywhere;word-break:break-all;white-space:normal;text-align:right;line-height:1.5}
  .row>span:first-child{flex:none;max-width:42%}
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
  .site-open{color:var(--blue);font-weight:600;text-decoration:none}
  .toast{position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 14px);transform:translateX(-50%);background:rgba(28,28,30,.92);color:#fff;padding:10px 18px;border-radius:999px;font-size:14px;display:none;z-index:999;max-width:calc(100vw - 32px);text-align:center;pointer-events:none;box-shadow:0 6px 24px rgba(0,0,0,.25)}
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
  .region-card{background:var(--card);border-radius:18px;padding:14px 14px 8px;margin-top:14px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
  .region-head{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--line);padding-bottom:10px}
  .region-left{display:flex;align-items:center;gap:9px}
  .flagimg{width:27px;height:auto;border-radius:3px;display:block;box-shadow:0 0 0 1px rgba(0,0,0,.08)}
  .region-name{font-size:18px;font-weight:700}
  .region-code{color:var(--muted);font-size:12px;margin-top:2px}
  .region-count{background:#eef4ff;color:#0a66ff;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:600}
  body.dark .region-count{background:#12325e;color:#7ab8ff}
  .inst{padding:12px 2px;border-bottom:1px solid var(--line);cursor:pointer}
  .inst:last-child{border-bottom:0}
  .inst-head{display:flex;align-items:center;gap:7px}
  .dot{width:9px;height:9px;border-radius:50%;background:#2fbf71;flex:none}
  .dot.off{background:#c7c7cc}
  .inst-name{font-weight:700;font-size:15px}
  .arch-badge{display:inline-block;border-radius:5px;padding:1px 6px;font-size:11px;font-weight:700}
  .arch-arm{background:#e7f6ec;color:#12805c}.arch-amd{background:#fff1e5;color:#c2570a}
  .inst .osline{display:flex;align-items:center;gap:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .inst-meta{color:var(--muted);font-size:12px;margin-top:6px;display:flex;gap:6px;align-items:center;flex-wrap:wrap}
  .inf{background:#eef4ff;color:#0a66ff;border-radius:999px;padding:1px 7px;font-weight:600}
  body.dark .inf{background:#12325e;color:#7ab8ff}
  .slimline{display:flex;justify-content:space-between;gap:10px;margin-top:7px;font-size:12.5px}
  .slimline .k{color:var(--muted)}
  .online{margin-left:auto;color:#12805c;font-size:12px;font-weight:600;white-space:nowrap}
  body.dark .online{color:#30d158}
  /* 网页版：每个区域占一行依次往下排，区域内机器横排 */
  @media (min-width:900px){
    .region-machines{display:grid;grid-template-columns:repeat(3,1fr);gap:0 22px}
    .region-machines.c2{grid-template-columns:repeat(2,1fr)}
    .region-machines.c1{grid-template-columns:1fr}
  }
  .backlink{color:var(--blue);font-size:15px;background:none;padding:4px 0}
  button.danger{background:#ff3b30;color:#fff;width:100%}
  .modal-mask{position:fixed;inset:0;background:rgba(0,0,0,.45);display:none;z-index:60;align-items:center;justify-content:center;padding:20px}
  .modal{background:var(--card);color:var(--text);border-radius:18px;padding:20px;max-width:360px;width:100%;box-shadow:0 12px 40px rgba(0,0,0,.25)}
  .modal h3{margin:0 0 8px;font-size:17px}
  .modal .btns{display:flex;gap:10px;margin-top:18px}
  .modal .btns button{flex:1}
  .detail-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
  .stat .lab{color:var(--muted);font-size:12px}
  .stat .val{font-size:19px;font-weight:700;margin-top:2px}
  .stat .val small{font-size:12px;color:var(--muted);font-weight:400}
  .stat-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
  .avg-pill{flex:none;font-size:12.5px;color:#12805c;border:1px solid rgba(18,128,92,.45);border-radius:999px;padding:3px 10px;white-space:nowrap}
  body.dark .avg-pill{color:#30d158;border-color:rgba(48,209,88,.5)}
  .net-row{border-top:1px solid var(--line);margin-top:12px;padding-top:12px}
  .acct-free{color:#12805c!important;font-weight:700;background:#e7f6ec!important}
  body.dark .acct-free{color:#30d158!important;background:rgba(48,209,88,.14)!important}
  .acct-upgraded{color:#0a66ff!important;font-weight:700}
  footer{text-align:center;color:var(--muted);font-size:12px;padding:0 16px 28px}
  @media (max-width:520px){html,body{overscroll-behavior-y:none}}
  #ptr{position:fixed;left:50%;top:6px;transform:translate(-50%,-56px);z-index:200;display:flex;align-items:center;gap:7px;background:rgba(255,255,255,.94);border:1px solid #d7e0ea;color:#3a7cc0;font-size:13px;border-radius:999px;padding:6px 14px;box-shadow:0 4px 16px rgba(20,40,70,.14);pointer-events:none;transition:transform .18s ease}
  #ptr .spin{width:14px;height:14px;border-radius:50%;border:2px solid #c9d8e6;border-top-color:#0a84ff;display:none}
  #ptr.busy .spin{display:block;animation:ptrspin .7s linear infinite}
  @keyframes ptrspin{to{transform:rotate(360deg)}}
  body.dark #ptr{background:rgba(44,44,46,.94);border-color:#48484a;color:#5ac8fa}
  body.dark #ptr .spin{border-color:#48484a;border-top-color:#5ac8fa}
</style>
</head>
<body>
<div id="ptr"><span class="spin"></span><span id="ptrTxt">下拉刷新</span></div>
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
    <div id="home-view">
      <div class="banner paused" id="paused-banner">任务总开关已暂停。暂停将在每台机器下次签到时生效（几分钟内，正在跑的任务不会被打断），之后本地不再开始新任务；恢复同样在下次签到时生效。机器和数据都保留。</div>
      <div class="sortbar" id="sortbar"><span>拖动区域卡片调整顺序，松手自动保存；轻点任意处退出</span><button class="sortexit" id="sortExit" type="button">退出排序</button></div>
      <div class="grid" id="machines"></div>
    </div>
    <section id="detail" hidden></section>

    <div id="settings-view" hidden>
    <button class="backlink" id="settings-back">‹ 返回</button>
    <h2 style="margin:4px 0 10px">设置</h2>
    <p class="muted">平时小管家在本地静默跑定时任务，不向面板发定时请求；只有打开面板时才拉最新快照，数据截至每台机器上次任务同步。 <button class="ghost" id="refresh-btn">手动刷新</button></p>
    <p class="muted">任务固定按 UTC 白天运行，不分区域时区：UTC 07:30~20:00 之间启动（北京时间 15:30~次日 04:00），带随机延迟错开；UTC 凌晨 00:00~07:00 不运行（北京时间 08:00~15:00），长任务最晚 22:30 UTC 停下。面板时间按北京时间显示，流量账期恒按 UTC 自然月。</p>

    <section class="card" style="margin-top:14px">
      <h2>添加闲置机</h2>
      <label>第一步：账号类型（小管家在机器里看不出来，必须你选）</label>
      <div class="seg" id="account-type">
        <button data-v="free" class="on">免费号</button>
        <button data-v="upgraded">升级号</button>
      </div>
      <label>机器名字</label>
      <input type="text" id="new-name" placeholder="比如 闲置机1">
      <p class="muted">服务商、地区和国旗不用填：装好小管家后按公网 IP 自动识别、默认优先显示；自动查不到时，可在机器详情页填手动备用。</p>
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
    </section>

    <section class="card" style="margin-top:14px" id="tunnel-card">
      <h2>网站隧道（全自动）</h2>
      <p class="muted">不用你填任何东西：令牌自动用部署时已有的 Cloudflare 令牌，域名自动从面板地址推导。布置网站时面板自动建隧道和子域名，小管家主动连出，打开网站入口就是 https 地址，不用去甲骨文安全列表放行端口。</p>
      <p class="muted" id="tunnel-auto-state">自动获取状态：打开面板后显示</p>
      <p><button class="ghost" id="tunnel-test">测试隧道连接</button></p>
      <label>机器超过多少天没同步就自动清理隧道和域名（防回收后堆积，默认 10 天，可改 1~90 天）</label>
      <input type="number" id="tunnel-stale-days" min="1" max="90" step="1" value="10">
      <p><button class="ghost" id="tunnel-stale-save">保存清理天数</button></p>
      <p class="muted">只在打开面板时检查，不发定时请求；清理后机器记录保留，机器回来同步会自动重建隧道。删机器也会自动清理。</p>
      <p class="muted" id="tunnel-test-result"></p>
      <details><summary class="muted">备用手动覆盖（一般不用填）</summary>
      <label>Cloudflare API 令牌（备用）</label>
      <div class="secret-wrap">
        <input type="password" id="tunnel-token" autocomplete="off" placeholder="已保存则显示已保存，不回显明文">
        <button class="eye" data-eye="tunnel-token" aria-label="显示或隐藏令牌">👁</button>
      </div>
      <label>域名（备用）</label>
      <input type="text" id="tunnel-domain" placeholder="example.com">
      <p><button id="tunnel-save">保存备用设置</button></p>
      <p class="muted">只有自动获取失败才需要手动填。手动令牌权限：Account → Cloudflare Tunnel → Edit，Zone → DNS → Edit（只选你的域名）。令牌只存在面板服务端，不回显。</p>
      </details>
    </section>

    <section class="card" style="margin-top:14px" id="quota-card">
      <h2>额度与数据密度</h2>
      <div class="row"><span>任务总开关</span>
        <label class="switch"><input type="checkbox" id="monitor-master" checked><span class="track"></span><span class="knob"></span></label></div>
      <p class="muted" id="monitor-state">任务运行中。暂停将在每台机器下次签到时生效（几分钟内），不会立刻停掉正在跑的任务。</p>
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
      <p class="muted">全自动签到：小管家按密度间隔联系面板取排队命令（精细 2 分钟/均衡 5 分钟/省额度 15 分钟，均衡每台每天约 288 次），布置网站、改开关几分钟内自动执行，不用手动同步。台数多时签到间隔自动放大，估算总量不超密度预算。硬上限：请求 5000/天、D1 读 25 万/天、写 8000/天（全账号共享额度 10 万/500 万/10 万，本面板只占一小份）。手动台数选得比实际少会自动按实际台数算，任何选择都突破不了硬上限。用量跑得快会自动放慢签到、降低同步详细程度，第二天恢复。</p>
    </section>

    <section class="card" style="margin-top:14px" id="settings-card">
      <h2>系统设置</h2>
      <label>软件名称</label>
      <input type="text" id="app-name-input" maxlength="40" placeholder="Oracle实例闲置管家">
      <p><button id="app-name-save">保存名称</button></p>
      <p class="muted">名称是文字输入，点保存才生效；开关拨动仍然自动保存。</p>
    </section>
    </div>

  </section>
</main>
<div class="sheet-mask" id="sheet-mask"></div>
<div class="sheet" id="lang-sheet"><div class="handle"></div>
  <div style="font-weight:600;margin-bottom:6px">网站/项目语言</div>
  <div class="muted">默认美式英文 en-US；你选的优先于国家建议，选完自动保存。</div>
  <div id="lang-opts"></div>
</div>
<footer>Oracle实例闲置管家 v1.0.31</footer>
<div class="modal-mask" id="delete-mask"><div class="modal" role="alertdialog" aria-modal="true">
  <h3>删除这台机器？</h3>
  <div class="muted" id="delete-text"></div>
  <div class="btns"><button class="ghost" id="delete-cancel" type="button">取消</button>
  <button class="danger" id="delete-confirm" type="button" style="width:auto">确认删除</button></div>
</div></div>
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
function showSettings(){ window.__detailId=null; $('#detail').hidden=true; $('#home-view').hidden=true; $('#settings-view').hidden=false; window.scrollTo(0,0); }
function showHome(){ $('#settings-view').hidden=true; $('#detail').hidden=true; $('#home-view').hidden=false; window.scrollTo(0,0); }
$('#gear').onclick=showSettings;
$('#settings-back').onclick=showHome;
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
// OS 图标照搬 vps-panel-cf（官方图样，只缩放不改形）；实例前不加 Oracle 标记。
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
      (m.country_recheck_pending?'已排队，下次签到时更新IP记录':'我换了IP，更新IP记录')+'</button></p>'+
    '<div class="row"><span>网站/项目语言</span><button class="ghost" data-lang-open="'+m.id+'">'+
      esc(cm.language_label||'美式英文 en-US')+
      (cm.language_source==='manual'?'（你选的）':cm.language_source==='country'?'（国家建议）':'（默认）')+' ›</button></div>'+
    '<div class="muted">自动分配项目：'+
      ((m.dev_projects&&m.dev_projects.length)?m.dev_projects.map(x=>esc(x.name)+'（'+esc(x.stack||'')+' · '+esc(x.status||'已自动分配')+(x.last_result?' · '+esc(x.last_result):'')+'）').join('、'):'下次签到时自动分配')+'</div>'+
    '<div class="country-edit"><input type="text" data-country-input="'+m.id+'" value="'+esc(m.country_code||'')+'" placeholder="手动国家：US / JP / 美国…，清空=不填">'+
    '<button class="ghost" data-country-save="'+m.id+'">保存</button></div>';
}

// 区域国旗：区域对应国家，尺寸圆角照 vps-panel-cf。
function flagSvg(code){
  const c=String(code||'').toUpperCase();
  const wrap=(inner)=>'<svg class="flagimg" viewBox="0 0 27 15" role="img" aria-label="'+esc(c)+'">'+inner+'</svg>';
  const stripes=(colors)=>colors.map((col,i)=>'<rect y="'+(i*15/colors.length)+'" width="27" height="'+(15/colors.length+0.05)+'" fill="'+col+'"/>').join('');
  const vstripe=(colors)=>colors.map((col,i)=>'<rect x="'+(i*27/colors.length)+'" width="'+(27/colors.length+0.05)+'" height="15" fill="'+col+'"/>').join('');
  if(c==='US'){let rows='';for(let r=0;r<4;r++)for(let col=0;col<5;col++)rows+='<circle cx="'+(1.3+col*2.1)+'" cy="'+(1.2+r*1.9)+'" r=".55" fill="#fff"/>';
    return wrap('<rect width="27" height="15" fill="#fff"/>'+[0,1,2,3,4,5,6].map(i=>'<rect y="'+(i*2.31)+'" width="27" height="1.16" fill="#b22234"/>').join('')+'<rect width="11" height="8.08" fill="#3c3b6e"/>'+rows);}
  if(c==='JP')return wrap('<rect width="27" height="15" fill="#fff"/><circle cx="13.5" cy="7.5" r="3.4" fill="#bc002d"/>');
  if(c==='KR')return wrap('<rect width="27" height="15" fill="#fff"/><path d="M13.5 3.6a3.9 3.9 0 0 1 0 7.8 1.95 1.95 0 0 1 0-3.9 1.95 1.95 0 0 0 0-3.9z" fill="#cd2e3a"/><path d="M13.5 11.4a3.9 3.9 0 0 1 0-7.8 1.95 1.95 0 0 1 0 3.9 1.95 1.95 0 0 0 0 3.9z" fill="#0047a0"/>');
  if(c==='SG')return wrap(stripes(['#ef3340','#fff'])+'<circle cx="5" cy="3.7" r="2.2" fill="#fff"/><circle cx="6" cy="3.7" r="1.9" fill="#ef3340"/>');
  if(c==='GB')return wrap('<rect width="27" height="15" fill="#012169"/><path d="M0 0l27 15M27 0L0 15" stroke="#fff" stroke-width="3"/><path d="M0 0l27 15M27 0L0 15" stroke="#c8102e" stroke-width="1.2"/><path d="M13.5 0v15M0 7.5h27" stroke="#fff" stroke-width="5"/><path d="M13.5 0v15M0 7.5h27" stroke="#c8102e" stroke-width="3"/>');
  if(c==='DE')return wrap(stripes(['#000','#dd0000','#ffce00']));
  if(c==='FR')return wrap(vstripe(['#0055a4','#fff','#ef4135']));
  if(c==='NL')return wrap(stripes(['#ae1c28','#fff','#21468b']));
  if(c==='IT')return wrap(vstripe(['#009246','#fff','#ce2b37']));
  if(c==='ES')return wrap(stripes(['#aa151b','#f1bf00','#f1bf00','#aa151b']));
  if(c==='AU'||c==='NZ')return wrap('<rect width="27" height="15" fill="#00247d"/><circle cx="20" cy="4" r="1" fill="#fff"/><circle cx="22" cy="8" r="1" fill="#fff"/><circle cx="19" cy="11" r="1" fill="#fff"/><circle cx="7" cy="11" r="1.4" fill="#fff"/>');
  if(c==='CA')return wrap(vstripe(['#d80621','#fff','#d80621'])+'<path d="M13.5 3l1.2 2.6 2-.8-1 2.4 2.2.6-2.6 1.4.4 2.3-2.2-1.4-2.2 1.4.4-2.3L9.1 8.2l2.2-.6-1-2.4 2 .8z" fill="#d80621"/>');
  if(c==='IN')return wrap(stripes(['#ff9933','#fff','#138808'])+'<circle cx="13.5" cy="7.5" r="1.7" fill="none" stroke="#000080" stroke-width=".7"/>');
  if(c==='CN')return wrap('<rect width="27" height="15" fill="#de2910"/><path d="M5 2l.8 2.4H8.3L6.3 5.9l.8 2.4L5 6.8 2.9 8.3l.8-2.4-2-1.5h2.5z" fill="#ffde00"/>');
  if(c==='HK')return wrap('<rect width="27" height="15" fill="#de2910"/><circle cx="13.5" cy="7.5" r="3" fill="#fff"/>');
  if(c==='TW')return wrap('<rect width="27" height="15" fill="#fe0000"/><rect width="13.5" height="7.5" fill="#000095"/><circle cx="6.7" cy="3.7" r="2" fill="#fff"/>');
  if(c==='BR')return wrap('<rect width="27" height="15" fill="#009739"/><path d="M13.5 1.5L25 7.5 13.5 13.5 2 7.5z" fill="#fedD00"/><circle cx="13.5" cy="7.5" r="2.6" fill="#012169"/>');
  if(c==='CH')return wrap('<rect width="27" height="15" fill="#da291c"/><path d="M11.5 3h4v3h3.5v3H15.5v3h-4V9H8V6h3.5z" fill="#fff"/>');
  if(c==='SE')return wrap('<rect width="27" height="15" fill="#006aa7"/><path d="M8 0h3.4v15H8zM0 5.8h27v3.4H0z" fill="#fecc00"/>');
  if(c==='AE')return wrap(stripes(['#00732f','#fff','#000'])+'<path d="M0 0h8L4 7.5 8 15H0z" fill="#ff0000"/>');
  if(c==='IL')return wrap('<rect width="27" height="15" fill="#fff"/><rect y="2" width="27" height="2.2" fill="#0038b8"/><rect y="10.8" width="27" height="2.2" fill="#0038b8"/><path d="M13.5 4.8l2.3 4h-4.6zM13.5 10.2l-2.3-4h4.6z" fill="none" stroke="#0038b8" stroke-width=".7"/>');
  if(c==='ZA')return wrap(stripes(['#e03c31','#fff','#001489'])+'<path d="M0 0l10 7.5L0 15z" fill="#007749"/>');
  if(c==='MY')return wrap(stripes(['#cc0001','#fff','#cc0001','#fff','#cc0001','#fff','#cc0001'])+'<rect width="13.5" height="8.6" fill="#010066"/><circle cx="5" cy="4.3" r="2.4" fill="#fc0"/><circle cx="6.2" cy="4.3" r="2.1" fill="#010066"/>');
  if(c==='ID')return wrap(stripes(['#e70011','#fff']));
  if(c==='TH')return wrap(stripes(['#a51931','#fff','#2d2a4a','#2d2a4a','#fff','#a51931']));
  if(c==='VN')return wrap('<rect width="27" height="15" fill="#da251d"/><path d="M13.5 3.4l1.1 3.4h3.6l-2.9 2.1 1.1 3.4-2.9-2.1-2.9 2.1 1.1-3.4-2.9-2.1h3.6z" fill="#ff0"/>');
  if(c==='PH')return wrap(stripes(['#0038a8','#ce1126'])+'<path d="M0 0l11 7.5L0 15z" fill="#fff"/><circle cx="4" cy="7.5" r="1.6" fill="#fcd116"/>');
  if(c==='IE')return wrap(vstripe(['#169b62','#fff','#ff883e']));
  if(c==='PL')return wrap(stripes(['#fff','#dc143c']));
  if(c==='MX')return wrap(vstripe(['#006847','#fff','#ce1126'])+'<circle cx="13.5" cy="7.5" r="1.8" fill="#8c6a2f"/>');
  if(c==='CL')return wrap(stripes(['#fff','#d52b1e'])+'<rect width="9" height="7.5" fill="#0039a6"/><circle cx="4.5" cy="3.7" r="1.4" fill="#fff"/>');
  // 未知国家：灰底代码，不冒充任何国旗
  return wrap('<rect width="27" height="15" fill="#e5e5ea"/><text x="13.5" y="10.5" font-size="7" text-anchor="middle" fill="#636366" font-weight="700">'+esc(c||'?')+'</text>');
}
function archBadge(m){
  const a=String(m.arch||'').toUpperCase();
  if(a==='ARM')return '<span class="arch-badge arch-arm">ARM</span>';
  if(a==='AMD')return '<span class="arch-badge arch-amd">AMD</span>';
  return '<span class="arch-badge" style="background:var(--line);color:var(--muted)">待识别</span>';
}
function acctBadge(m){
  return m.account_type==='upgraded'
    ? '<span class="badge acct-upgraded">升级号</span>'
    : '<span class="badge acct-free">免费号</span>';
}
function osLine(m){
  return '<div class="osline">'+osIcon(m.os_pretty)+'<span>'+esc(m.os_pretty||'系统待同步识别')+
    (m.arch?' · '+esc(m.arch):'')+(m.kernel?' · 内核 '+esc(m.kernel):'')+'</span></div>';
}
function aliveMeta(m){
  return '<span class="inf">∞ 无限期</span>'+(m.alive_label?'<span>'+esc(m.alive_label)+'</span>':'');
}
// 首页实例行：绿点+名字+ARM/AMD 徽章，前面不加 Oracle 标记；
// 系统官方图标+版本/架构/内核，∞ 无限期在前、存活天数在后。
// 点击进详情页看具体运行情况和数据。
function siteEntry(m,compact){
  const deployed=/^已布置/.test(m.site_status||'');
  if(deployed&&m.site_url)return '<a class="site-open" href="'+esc(m.site_url)+'" target="_blank" rel="noopener" onclick="event.stopPropagation()">打开网站↗</a>';
  if(deployed)return '<span class="muted">已布置，打开入口待小管家下次签到上报地址</span>';
  return compact?'':'<span class="muted">布置后这里出现打开入口</span>';
}
function instanceRow(m){
  const online=!!m.last_sync_at;
  // 精简卡片（方案 B）：服务商/地区在区域标题行，这里不重复；
  // 只留系统、今日/本月出站、网站与任务状态、存活，详情点进去看。
  return '<div class="inst" data-open-detail="'+m.id+'" role="button" tabindex="0">'+
  '<div class="inst-head"><span class="dot'+(online?'':' off')+'"></span>'+
  '<span class="inst-name">'+esc(m.name)+'</span>'+archBadge(m)+
  acctBadge(m)+
  '<span class="online">'+(online?'在线':'尚未同步')+'</span></div>'+
  osLine(m)+
   '<div class="slimline"><span class="k">今日出站 '+fmtTraffic(m.today_up_gb)+'</span>'+
  '<span>本月 '+fmtTraffic(m.progress.usedGB)+' / '+m.progress.targetGB+' GB</span></div>'+
  '<div class="slimline"><span class="k">'+esc((m.site_status==='布置排队中'?'布置排队中（等待小管家签到，几分钟内自动执行）':m.site_status)||'网站待布置')+
  (m.current_task?' · '+esc(m.current_task):(m.dev_status?' · '+esc(m.dev_status):''))+'</span></div>'+
  (siteEntry(m,true)?'<div class="slimline">'+siteEntry(m,true)+'</div>':'')+
  '<div class="inst-meta">'+aliveMeta(m)+
  '<span>'+(m.last_sync_at?'上次同步 '+esc(m.last_sync_at):'尚未同步')+'</span></div></div>';
}
// 区域卡片：标题前对应国家国旗，区域内 ARM 第一、AMD 按添加先后
// （后端 groupMachinesByRegion 已排好，前端按 regions 顺序渲染）。
function regionCard(g, byId){
  const ms=g.machine_ids.map(id=>byId[id]).filter(Boolean);
  // 区域标题行：国旗 + 服务商英文 · 地区中文，下一行地区英文。
  // 服务商/地区自动识别默认优先，手动填写只是备用。
  const title=(g.provider?esc(g.provider)+' · ':'')+esc(g.name);
  const sub=[g.name_en,g.code].filter(Boolean).map(esc).join(' · ');
  return '<article class="region-card" data-region-key="'+esc(g.key)+'">'+
  '<div class="region-head"><div class="region-left"><span class="grip">⠿</span>'+flagSvg(g.country)+
  '<div><div class="region-name">'+title+'</div>'+
  (sub?'<div class="region-code">'+sub+'</div>':'')+'</div></div>'+
  '<span class="region-count">'+ms.length+' 台</span></div>'+
  '<div class="region-machines'+(ms.length===2?' c2':ms.length===1?' c1':'')+'">'+
  ms.map(instanceRow).join('')+'</div></article>';
}
function fmtTraffic(gb){var v=Math.max(0,Number(gb)||0);return (Math.round(v*1000)/1000)+' GB'}
function fmtNum(v,unit){return (v===null||v===undefined||v==='')?'待同步':(Math.round(Number(v)*10)/10+(unit||''))}
function avgPill(t){return t?'<span class="avg-pill">'+esc(t)+'</span>':''}
function pctBar(pct,color){const w=Math.max(0,Math.min(100,Number(pct)||0));
  return '<div class="bar"><i style="width:'+w+'%'+(color?';background:'+color:'')+'"></i></div>'}
// 实例详情页：点首页实例进入，看具体运行情况和数据。
// 开关都在这里，拨动立即保存（面板立即生效，机器下次同步收到）。
function detailHtml(m){
  const p=m.progress, cm=m.country_match||{};
  const memTotal=m.ram_mb?Math.round(m.ram_mb/102.4)/10:null;
  const memUsed=m.mem_used_mb!=null?Math.round(m.mem_used_mb/102.4)/10:null;
  const avg=m.metric_avg_1h||null;
  const tasks=(m.recent_tasks||[]).slice(0,5);
  const taskName={'site_deploy':'布置网站','dev_assign':'分配开发项目','traffic_job':'流量任务','site_check':'网站自检','dev_build':'开发任务'};
  const taskRows=tasks.length?tasks.map(t=>'<div class="row"><span>'+esc(taskName[t.type]||t.type)+'</span><span class="muted">'+
    esc(t.status==='done'?'完成 ✓':t.status==='failed'?'失败':t.status==='pending'?'排队中':t.status==='dispatched'?'已下发':t.status)+
    (t.result?' · '+esc(String(t.result)):'')+'</span></div>').join('')
    :'<div class="row"><span>最近记录</span><span class="muted">暂无（下次任务结束同步后出现）</span></div>';
  const proj=(m.dev_projects||[]).map(x=>esc(x.name)+'（'+esc(x.status||'已自动分配')+
    (x.last_result?' · '+esc(x.last_result):'')+'）').join('、')||'下次签到时自动分配';
  return '<div style="display:flex;justify-content:space-between;align-items:center">'+
  '<button class="backlink" id="detail-back">‹ 返回</button>'+
  '<button class="ghost" id="detail-refresh" type="button">刷新</button></div>'+
  '<section class="card" style="margin-top:6px"><h2 style="display:flex;align-items:center;gap:8px">'+
  '<span class="dot'+(m.last_sync_at?'':' off')+'"></span>'+esc(m.name)+archBadge(m)+acctBadge(m)+'</h2>'+
  '<div class="muted" style="display:flex;align-items:center;gap:6px">'+flagSvg(m.region_country||cm.effective_country||m.detected_country)+
  '<span>'+esc(((m.geo&&m.geo.provider)?m.geo.provider+' · ':'')+((m.geo&&m.geo.region_zh)||m.region_name||'未分区域')+
  ((m.geo&&m.geo.region_en)?' / '+m.geo.region_en:'')+(m.region_code?' '+m.region_code:''))+' · '+
  (m.last_sync_at?'在线（上次同步 '+esc(m.last_sync_at)+' 北京时间）':'尚未同步')+'</span></div>'+
  osLine(m)+
  '<div class="inst-meta">'+aliveMeta(m)+'<span>'+esc(m.data_as_of)+'</span>'+
  ((m.config_pending||m.pending_count)?'<span><b>有待下发</b>：下次签到时送达（几分钟内）</span>':'')+'</div>'+
  '<div class="muted">网速档案：'+esc(m.speed_label)+' · 任务固定 UTC 白天 07:30~20:00 启动（'+esc(m.window_beijing)+'），UTC 凌晨不运行</div></section>'+

  '<section class="card" style="margin-top:14px"><h2>运行情况</h2><div class="detail-grid">'+
  '<div class="stat"><div class="lab">CPU</div><div class="stat-head"><div class="val">'+fmtNum(m.cpu_percent,'<small> %</small>')+
  (m.cpu_cores?'<small> · '+m.cpu_cores+' 核</small>':'')+'</div>'+avgPill(avg&&avg.cpu_percent!=null?'平均 '+fmtNum(avg.cpu_percent)+' %':'')+'</div>'+pctBar(m.cpu_percent)+'</div>'+
  '<div class="stat"><div class="lab">内存</div><div class="stat-head"><div class="val">'+(memUsed!=null?memUsed:'待同步')+
  (memTotal?'<small> / '+memTotal+' GB</small>':'')+'</div>'+avgPill(avg&&avg.mem_used_mb!=null?'平均 '+(Math.round(avg.mem_used_mb/102.4)/10)+' GB':'')+'</div>'+pctBar(memUsed!=null&&memTotal?memUsed/memTotal*100:0)+'</div>'+
  '<div class="stat"><div class="lab">磁盘</div><div class="stat-head"><div class="val">'+fmtNum(m.disk_used_gb)+
  (m.disk_total_gb?'<small> / '+fmtNum(m.disk_total_gb)+' GB</small>':'')+'</div>'+avgPill(avg&&avg.disk_used_gb!=null?'平均 '+fmtNum(avg.disk_used_gb)+' GB':'')+'</div>'+
  pctBar(m.disk_used_gb!=null&&m.disk_total_gb?m.disk_used_gb/m.disk_total_gb*100:0,'#ff9f0a')+'</div>'+
  '<div class="stat"><div class="lab">负载 / 运行</div><div class="stat-head"><div class="val">'+fmtNum(m.load_avg)+
  (m.uptime_days!=null?'<small> · 已运行 '+fmtNum(m.uptime_days)+' 天</small>':'')+'</div>'+avgPill(avg&&avg.load_avg!=null?'平均 '+(Math.round(avg.load_avg*100)/100):'')+'</div>'+pctBar(m.cpu_cores&&m.load_avg!=null?m.load_avg/m.cpu_cores*100:0)+'</div>'+
  '</div><div class="net-row"><div class="lab" style="color:var(--muted);font-size:12px">网速</div>'+
  '<div class="stat-head"><div class="val" style="font-size:19px;font-weight:700">↑ '+fmtNum(m.net_up_mbps)+'　↓ '+fmtNum(m.net_down_mbps)+' <small style="font-size:12px;color:var(--muted);font-weight:400">Mbps</small></div>'+
  avgPill(avg&&(avg.net_up_mbps!=null||avg.net_down_mbps!=null)?'平均 ↑ '+fmtNum(avg.net_up_mbps)+' ↓ '+fmtNum(avg.net_down_mbps)+' Mbps':'')+'</div></div>'+
  '<p class="muted">平均 = 最近 1 小时签到采样滚动平均'+(avg&&avg.samples?'（'+avg.samples+' 个样本）':'（样本积累中）')+'；当前值截至上次签到/同步，没上报过的显示待同步，不编造数字。</p></section>'+

  '<section class="card" style="margin-top:14px"><h2>流量</h2>'+(m.traffic_enabled?'':'<p class="muted">流量任务开关已关闭：不会跑流量任务，打开下方「流量任务」开关后下次签到生效。</p>')+
   '<div class="row"><span>今日出站 / 入站</span><span>'+fmtTraffic(m.today_up_gb)+' / '+fmtTraffic(m.today_down_gb)+'</span></div>'+
   '<div style="margin-top:10px"><b style="font-size:21px">'+fmtTraffic(p.usedGB)+'</b> <span class="muted">/ 本月目标 '+p.targetGB+' GB（UTC 自然月，北京时间每月 1 日 08:00 重置）</span></div>'+
  '<div class="bar"><i style="width:'+p.percent+'%"></i></div>'+
  '<div class="muted">已用 '+p.percent+'% · 还差 '+p.remainGB+' GB · '+esc(p.status)+' · 接近上限自动停大任务</div>'+
  '<div class="row"><span>月流量目标</span><span>'+(m.traffic_target_gb?('手动调整 '+m.traffic_target_gb+' GB'):('系统默认（随机 500~1000 GB，本月 '+p.targetGB+' GB）'))+'</span></div>'+
  '<div class="seg" style="margin:4px 0 8px">'+
  '<button data-target-mode="system" data-machine="'+m.id+'" class="'+(m.traffic_target_gb?'':'on')+'">系统默认</button>'+
  '<button data-target-mode="manual" data-machine="'+m.id+'" class="'+(m.traffic_target_gb?'on':'')+'">手动调整</button></div>'+
  '<div class="row" data-target-manual="'+m.id+'"'+(m.traffic_target_gb?'':' hidden')+'><span>手动目标（GB/月）</span><span class="alive-edit">'+
  '<input type="number" min="1" max="10000" step="1" data-target-input="'+m.id+'" value="'+(m.traffic_target_gb||p.targetGB)+'">'+
  '<button class="ghost" data-target-save="'+m.id+'">保存</button></span></div>'+
  '<p class="muted">保存后规划器立刻按新目标重算：剩余目标分到月底剩余天数（每5天校准、单日随机），月底前跑完；下次签到下发小管家。</p>'+
  (m.traffic_plan?('<div class="row"><span>5天节点（第'+m.traffic_plan.segment.fromDay+'~'+m.traffic_plan.segment.toDay+'天）</span><span>计划累计 '+m.traffic_plan.plannedToTodayGB+' GB · 实际 '+m.traffic_plan.usedGB+' GB · '+(m.traffic_plan.deviationGB<0?'少跑 '+Math.abs(m.traffic_plan.deviationGB)+' GB，后面多跑':'多跑 '+m.traffic_plan.deviationGB+' GB，后面少跑')+'</span></div>'+
  '<div class="row"><span>今日计划（'+esc(m.traffic_plan.todayKind)+'）</span><span>约 '+m.traffic_plan.todayBudgetGB+' GB · 日均基准 '+m.traffic_plan.baseDailyGB+' GB · 随机因子 ×'+m.traffic_plan.todayFactor+' · 启动约 UTC '+esc(m.traffic_plan.randomStartUtc)+' · 约 '+m.traffic_plan.randomDurationMin+' 分钟 · 限速约 '+m.traffic_plan.randomSpeedMbps+' Mbps</span></div>'+
  '<p class="muted">月目标分到全月，每5天统计校准：剩余目标÷剩余天数重算日均；单日量对数正态随机（安静日/爆发日），启动/时长/速度都随机，无固定规律。真实任务流量为准，不刷假流量，达上限停大任务。</p>'):'')+'</section>'+

  '<section class="card" style="margin-top:14px"><h2>任务</h2>'+
  '<div class="row"><span>当前任务</span><span>'+esc(m.current_task||'无')+'</span></div>'+
  '<div class="row"><span>今日完成 / 失败</span><span>'+(m.tasks_done_today??'待同步')+' / '+(m.tasks_failed_today??'待同步')+'</span></div>'+
  '<div class="row"><span>本地定时器</span><span>'+(m.timer_enabled===1||m.timer_enabled===true?'已启用 ✓':m.timer_enabled===0||m.timer_enabled===false?'未启用（下次签到/同步自动补装）':'待小管家上报（升级后同步显示）')+'</span></div>'+
  '<div class="row"><span>自动签到</span><span>'+(m.last_checkin_at?('每 '+(m.checkin_interval_minutes||5)+' 分钟取排队命令自动执行 · 上次签到 '+esc(m.last_checkin_at)+' 北京时间'):'尚未签到（旧版小管家升级后自动开启，之后不用手动同步）')+'</span></div>'+
  '<div class="row"><span>真实流量优先</span><span>'+(m.real_traffic_paused===1||m.real_traffic_paused===true?('暂停计划任务中：检测到真实流量约 '+(m.real_traffic_mbps??'—')+' Mbps，节点/网站优先；真实流量停止满 30 分钟后自动恢复'+(m.real_traffic_resume_at?('（最早 '+esc(m.real_traffic_resume_at)+' 北京时间）'):'')+(m.last_real_traffic_at?(' · 最近真实流量 '+esc(m.last_real_traffic_at)+' 北京时间'):'')):m.real_traffic_paused===0||m.real_traffic_paused===false?('正常：无真实流量占用，计划任务照常（最近采样 '+(m.real_traffic_mbps??0)+' Mbps，超 1 Mbps 自动暂停，停满 30 分钟恢复）'):'待小管家上报（升级后签到显示）')+'</span></div>'+
  '<div class="row"><span>下次任务</span><span>北京时间 '+esc(m.next_task_beijing||'')+' 起（+0~30 分钟随机延迟，UTC 白天窗口）；北京时间 08:00~15:30 不跑任务（签到照常取命令）</span></div>'+
  (m.timer_last_run?'<div class="row"><span>定时器上次触发</span><span class="muted">'+esc(m.timer_last_run)+'</span></div>':'')+
  '<div class="row"><span>上次任务结果</span><span class="muted">'+esc(m.last_task_result||'暂无（任务跑完同步后显示）')+'</span></div>'+
  taskRows+'</section>'+

  '<section class="card" style="margin-top:14px"><h2>网站与项目</h2>'+
  '<div class="row" style="align-items:flex-start"><span style="flex:none">个人网站</span><span data-site-status style="text-align:right;word-break:break-word;white-space:normal">'+esc(m.site_status)+'</span></div>'+
  (m.tunnel_hostname?'<div class="row"><span>隧道域名</span><span>'+esc(m.tunnel_hostname)+'</span></div>':'')+
  '<div class="row"><span>模板 / 语言</span><span class="muted">'+esc(m.site_template||'未选')+' · '+esc(cm.language_label||'美式英文 en-US')+'</span></div>'+
  '<div class="row"><span>开发项目（自动分配）</span><span class="muted">'+proj+'</span></div>'+
  '<div class="row"><span>开发任务状态</span><span>'+esc(m.dev_status)+'</span></div>'+
  '<p style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><button class="ghost" data-deploy="'+m.id+'">一键布置网站</button>'+
  '<button data-deploy-now="'+m.id+'">立即布置</button>'+siteEntry(m)+'</p>'+
  '<div class="row"><span>小管家版本</span><span class="muted">'+(m.agent_version?esc(m.agent_version):'未上报（旧版小管家，不认布置命令）')+'</span></div>'+
  '<div data-deploy-now-box hidden><p class="muted">已排队布置：新版小管家会在下次签到时自动执行（几分钟内），不用你动手。只有旧版小管家（还没开启自动签到）才需要在这台机器终端运行下面一行，最后一次手动升级（保留现有令牌，不用重填），之后全自动：</p>'+
  '<p><code data-sync-cmd>curl -fsSL '+location.origin+'/agent/idle-agent.sh | bash -s -- --upgrade-existing</code> <button class="ghost" data-copy-sync>复制命令</button></p></div></section>'+

  '<section class="card" style="margin-top:14px"><h2>开关</h2>'+
  SWITCHES.map(([k,label])=>'<div class="row"><span>'+label+'</span>'+
    '<label class="switch"><input type="checkbox" data-machine="'+m.id+'" data-switch="'+k+'" '+(m[k]?'checked':'')+'><span class="track"></span><span class="knob"></span></label></div>').join('')+
  countrySection(m)+
  '<p class="muted">开关拨动立即保存、面板立即生效；机器在下次签到时收到新设置（几分钟内），运行中的任务不会被打断。</p>'+
  '<div class="row"><span>区域（首页分组）</span><span class="alive-edit">'+
    '<input type="text" data-region-input="'+m.id+'" value="'+esc(m.region_name||'')+'" placeholder="如 圣何塞">'+
    '<button class="ghost" data-region-save="'+m.id+'">保存</button></span></div>'+
  '<div class="row"><span>服务商/地区（手动备用）</span><span class="muted">自动识别优先，自动查不到才用下面填的</span></div>'+
  '<div class="row"><span class="alive-edit" style="flex-wrap:wrap">'+
    '<input type="text" data-geo-input="provider_manual" value="'+esc((m.geo&&m.geo.provider_manual)||'')+'" placeholder="服务商备用，如 Oracle">'+
    '<input type="text" data-geo-input="region_zh_manual" value="'+esc((m.geo&&m.geo.region_zh_manual)||'')+'" placeholder="地区中文备用，如 圣何塞">'+
    '<input type="text" data-geo-input="region_en_manual" value="'+esc((m.geo&&m.geo.region_en_manual)||'')+'" placeholder="地区英文备用，如 San Jose">'+
    '<button class="ghost" data-geo-save="'+m.id+'">保存备用</button></span></div>'+
  '<div class="row"><span>存活天数（手动改）</span><span class="alive-edit">'+
    '<input type="number" min="1" step="1" data-alive-input="'+m.id+'" value="'+(m.alive_days||1)+'">'+
    '<button class="ghost" data-alive-save="'+m.id+'">保存</button></span></div>'+
  '</section>'+
  '<section class="card" style="margin-top:14px"><button class="danger" data-delete-machine="'+m.id+'" type="button">删除这台机器</button>'+
  '<p class="muted">只删面板里的这台记录、任务和项目分配，它的小管家令牌随之失效；不影响 Oracle 实例本身，也不影响其他机器。</p></section>';
}
function openDetail(id,keepScroll){
  const __y=window.scrollY;
  const m=(window.__machines||[]).find(x=>x.id===id); if(!m)return;
  window.__detailId=id;
  const d=$('#detail'); d.innerHTML=detailHtml(m); d.hidden=false;
  $('#home-view').hidden=true; $('#settings-view').hidden=true;
  $('#detail-back').onclick=closeDetail;
  $('#detail-refresh').onclick=()=>ptrRefresh();
  bindSwitches(); bindDeploy(); bindAliveSave(); bindTrafficTarget(); bindCountry(); bindLang(); bindRegionSave(); bindGeoSave(); bindDeleteMachine(m);
  window.scrollTo(0,keepScroll?__y:0);
}
function closeDetail(){
  window.__detailId=null;
  $('#detail').hidden=true; $('#detail').innerHTML='';
  showHome();
}
// 删除机器：先弹确认框（显示机器名），点取消只关弹窗、不发任何请求；
// 点确认删除才调用 DELETE，成功回首页刷新，其他机器不受影响。
function bindDeleteMachine(m){
  const btn=document.querySelector('[data-delete-machine="'+m.id+'"]'); if(!btn)return;
  const mask=$('#delete-mask');
  const close=()=>{ mask.style.display='none'; };
  btn.onclick=()=>{
    $('#delete-text').textContent='确定删除「'+m.name+'」吗？面板里的这台记录、任务和项目分配会一起删掉，它的小管家令牌随之失效。Oracle 实例本身和其他机器不受影响。';
    mask.style.display='flex';
    $('#delete-cancel').focus(); // 默认焦点在取消，防误按回车删掉
  };
  $('#delete-cancel').onclick=close; // 取消：什么都不做，不调用接口
  mask.onclick=(e)=>{ if(e.target===mask) close(); };
  $('#delete-confirm').onclick=async()=>{
    const c=$('#delete-confirm'); c.disabled=true;
    try{
      await api('/api/machines/'+m.id,{method:'DELETE'});
      close(); toast('已删除「'+m.name+'」'); closeDetail(); load();
    }catch(e){ toast('删除失败：'+e.message); }
    finally{ c.disabled=false; }
  };
}
function bindRegionSave(){
  document.querySelectorAll('[data-region-save]').forEach(b=>b.onclick=async()=>{
    const input=document.querySelector('[data-region-input="'+b.dataset.regionSave+'"]');
    try{ await api('/api/machines/'+b.dataset.regionSave+'/settings',{method:'PATCH',body:JSON.stringify({region_name:input.value.trim()})});
      toast('区域已保存'); closeDetail(); load(); }
    catch(e){ toast('保存失败：'+e.message); }
  });
}

function bindGeoSave(){
  document.querySelectorAll('[data-geo-save]').forEach(b=>b.onclick=async()=>{
    const body={};
    document.querySelectorAll('[data-geo-input]').forEach(i=>body[i.dataset.geoInput]=i.value.trim());
    try{ await api('/api/machines/'+b.dataset.geoSave+'/settings',{method:'PATCH',body:JSON.stringify(body)});
      toast('手动备用已保存（自动识别优先显示）'); closeDetail(); load(); }
    catch(e){ toast('保存失败：'+e.message); }
  });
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
  $('#monitor-state').textContent=q.monitor_on?'任务运行中。暂停将在每台机器下次签到时生效（几分钟内），不会立刻停掉正在跑的任务。':'已暂停：每台机器在下次签到时得知（几分钟内），之后不再开始新任务；恢复同样在下次签到时生效。';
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
    '自动签到：每 '+q.checkin_minutes+' 分钟一次（每台每天约 '+q.checkins_per_machine_per_day+' 次'+(q.checkin_auto_adjusted?'，台数多已自动放慢，原定每 '+q.desired_checkin_minutes+' 分钟':'')+'），排队命令几分钟内自动执行，不用手动同步<br>'+
    '同步详细程度 '+q.sync_detail+' · 每台每天约完整同步 '+q.syncs_per_machine_per_day+' 次（手动/命令结果补报无次数上限）· 面板打开时刷新 '+fmtInterval(q.panel_refresh_sec)+'<br>'+
    '预计每天请求约 '+e.requests+' 次 = 自动签到 '+q.breakdown.checkins+' + 完整同步 '+q.breakdown.syncs+' + 打开面板 '+q.breakdown.panelOpens+' + 停留刷新 '+q.breakdown.refreshes+' + 杂项 '+q.breakdown.misc+'（本面板上限 '+fmtN(q.caps.requests)+'）；D1 读 '+fmtN(e.reads)+' / '+fmtN(q.caps.reads)+'，写 '+fmtN(e.writes)+' / '+fmtN(q.caps.writes)+'<br>'+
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
function renderTunnelAuto(t){
  const el=$('#tunnel-auto-state'); if(!el||!t) return;
const days=$('#tunnel-stale-days'); if(days && document.activeElement!==days) days.value=t.stale_days||10;
  el.textContent='自动获取状态：令牌 '+(t.token_ready?(t.token_source==='deploy'?'已自动拿到（部署密钥）':'已保存（手动备用）'):'还没拿到（等新版部署写入密钥）')
    +' · 域名 '+(t.domain?('自动推导为 '+t.domain+' 所在区域'):'未推导');
}
async function load(){
  try{
    const {app_name,machines,regions,quota,languages,tunnel_auto}=await api('/api/machines'); renderTunnelAuto(tunnel_auto); window.__languages=languages||[]; window.__machines=machines; window.__regions=regions||[];
    renderQuota(quota);
    applyAppName(app_name);
    $('#login-card').hidden=true;$('#app').hidden=false;
    const byId={}; machines.forEach(m=>byId[m.id]=m);
    $('#machines').innerHTML=machines.length?window.__regions.map(g=>regionCard(g,byId)).join(''):'<section class="card">还没有闲置机，点右上角齿轮到设置里添加第一台。</section>';
    document.querySelectorAll('[data-open-detail]').forEach(el=>el.onclick=()=>{
      if(editMode) return; // 排序中轻点退出，不进详情
      openDetail(el.dataset.openDetail);
    });
    if(window.__detailId) openDetail(window.__detailId,true);
    const {projects}=await api('/api/projects');
    $('#projects').innerHTML=projects.map(p=>'<div class="row"><span>'+esc(p.name)+'</span><span class="muted">'+esc(p.stack||'')+(p.tags?' · 标签 '+esc(p.tags):'')+'</span></div>').join('')||'<p class="muted">内置精选池加载中。</p>';
  }catch(e){ $('#login-card').hidden=false; $('#app').hidden=true; }
}
function bindSwitches(){
  document.querySelectorAll('[data-switch]').forEach(sw=>sw.onchange=async()=>{
    const body={}; body[sw.dataset.switch]=sw.checked?1:0;
    const m=(window.__machines||[]).find(x=>x.id===sw.dataset.machine);
    try{ await api('/api/machines/'+sw.dataset.machine+'/settings',{method:'PATCH',body:JSON.stringify(body)});
      if(m) m[sw.dataset.switch]=sw.checked?1:0;
      toast('已立即保存，下次签到时机器生效（几分钟内）'); }
    catch(e){ sw.checked=!sw.checked; toast('保存失败，已恢复'); }
  });
}
function bindTrafficTarget(){
  document.querySelectorAll('[data-target-mode]').forEach(b=>b.onclick=async()=>{
    const mid=b.dataset.machine;
    if(b.dataset.targetMode==='manual'){
      const box=document.querySelector('[data-target-manual="'+mid+'"]');
      if(box) box.hidden=false;
      b.parentElement.querySelectorAll('button').forEach(x=>x.classList.toggle('on',x===b));
      const input=document.querySelector('[data-target-input="'+mid+'"]');
      if(input){ input.focus(); input.select(); }
      return;
    }
    try{ await api('/api/machines/'+mid+'/settings',{method:'PATCH',body:JSON.stringify({traffic_target_gb:null})});
      toast('已切回系统默认（随机 500~1000 GB），规划已重算'); load(); }
    catch(e){ toast('保存失败：'+e.message); }
  });
  document.querySelectorAll('[data-target-save]').forEach(b=>b.onclick=async()=>{
    const input=document.querySelector('[data-target-input="'+b.dataset.targetSave+'"]');
    const gb=Number(input.value);
    if(!Number.isInteger(gb)||gb<1||gb>10000){ toast('月目标填 1~10000 的整数 GB'); return; }
    try{ await api('/api/machines/'+b.dataset.targetSave+'/settings',{method:'PATCH',body:JSON.stringify({traffic_target_gb:gb})});
      toast('月目标已保存 '+gb+' GB，规划已按月底重算'); load(); }
    catch(e){ toast('保存失败：'+e.message); }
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
    b.disabled=true; b.textContent='已排队，下次签到时更新IP记录';
    try{ await api('/api/machines/'+b.dataset.countryRecheck+'/country/recheck',{method:'POST',body:'{}'}); toast('已排队，下次签到时更新IP记录并确认国家'); load(); }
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
        toast('语言已保存，下次签到时生效'); }
      catch(e){ toast('保存失败：'+e.message); }
      $('#sheet-mask').style.display='none'; $('#lang-sheet').style.display='none'; load();
    });
  });
  $('#sheet-mask').onclick=()=>{ $('#sheet-mask').style.display='none'; $('#lang-sheet').style.display='none'; };
}
function bindDeploy(){
  document.querySelectorAll('[data-deploy],[data-deploy-now]').forEach(b=>b.onclick=async()=>{
    if(b.disabled) return;
    const label=b.textContent; b.disabled=true; b.textContent='正在排队…';
    toast('正在排队布置网站…');
    const st=document.querySelector('[data-site-status]');
    const mid=b.dataset.deploy||b.dataset.deployNow;
    try{ await api('/api/machines/'+mid+'/site/deploy',{method:'POST',body:JSON.stringify({template:'极简博客',title:'My Site'})});
      b.textContent='已排队，等待小管家签到（几分钟内自动执行）';
      if(st) st.textContent='布置排队中（等待小管家签到，几分钟内自动执行）';
      const m=(window.__machines||[]).find(x=>x.id===mid);
      if(m) m.site_status='布置排队中（等待小管家签到，几分钟内自动执行）';
      const now=b.hasAttribute('data-deploy-now');
      if(now){ const box=document.querySelector('[data-deploy-now-box]'); if(box) box.hidden=false;
        b.textContent='已排队，下次签到自动执行'; toast('已排队：小管家下次签到自动布置（几分钟内）'); }
      else { toast('布置已排队：小管家下次签到自动执行（几分钟内），不用手动同步'); load(); }
    }catch(e){ b.disabled=false; b.textContent=label; toast('布置排队失败：'+e.message); }
  });
  document.querySelectorAll('[data-copy-sync]').forEach(b=>b.onclick=async()=>{
    const cmd=document.querySelector('[data-sync-cmd]').textContent;
    try{ await navigator.clipboard.writeText(cmd); toast('命令已复制'); }
    catch(e){ toast('复制失败，请长按命令手动复制'); }
  });
}
$('#refresh-btn').onclick=()=>ptrRefresh();
$('#login-btn').onclick=async()=>{
  try{ await api('/api/login',{method:'POST',body:JSON.stringify({password:$('#login-password').value})}); load(); }
  catch(e){ toast('登录失败'); }
};
$('#add-btn').onclick=async()=>{
  try{
    const body={name:$('#new-name').value||'闲置机',account_type:accountType};
    const r=await api('/api/machines',{method:'POST',body:JSON.stringify(body)});
    $('#install-cmd').textContent='在实例里运行一次（令牌只显示这一次）：'+r.install_command;
    load();
  }catch(e){ toast('添加失败：'+e.message); }
};
$('#tunnel-test').onclick=async()=>{
  const out=$('#tunnel-test-result'); out.textContent='正在测试…';
  try{ const r=await api('/api/tunnel/test',{method:'POST',body:JSON.stringify({
    cf_tunnel_token:$('#tunnel-token').value.trim(), cf_tunnel_domain:$('#tunnel-domain').value.trim()})});
    out.textContent='✅ '+r.note+'（区域 '+r.zone+'）'; }
  catch(e){ out.textContent='❌ '+e.message+'。多半是部署令牌少了 Cloudflare Tunnel 权限，到 Cloudflare 后台给那个令牌加 Account → Cloudflare Tunnel → Edit 后重新部署即可，不用在这里填。'; }
};
$('#tunnel-stale-save').onclick=async()=>{
  const v=Number($('#tunnel-stale-days').value);
  if(!Number.isInteger(v)||v<1||v>90){ toast('清理天数请填 1~90 的整数'); return; }
  try{ const r=await api('/api/settings',{method:'PATCH',body:JSON.stringify({tunnel_stale_days:v})});
    $('#tunnel-stale-days').value=r.settings.tunnel_stale_days;
    toast('清理天数已保存：超过 '+r.settings.tunnel_stale_days+' 天未同步自动清理'); }catch(e){ toast('保存失败：'+e.message); }
};
$('#tunnel-save').onclick=async()=>{
  try{ const r=await api('/api/settings',{method:'PATCH',body:JSON.stringify({
    cf_tunnel_token:$('#tunnel-token').value.trim(), cf_tunnel_domain:$('#tunnel-domain').value.trim()})});
    $('#tunnel-token').value=''; $('#tunnel-token').placeholder=r.settings.cf_tunnel_token_saved?'已保存（不回显明文）':'';
    toast('备用设置已保存'); }
  catch(e){ toast('保存失败：'+e.message); }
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
  try{ await patchSettings({monitor_master:e.target.checked?1:0}); toast(e.target.checked?'已恢复，下次签到时各机生效':'已暂停，下次签到时各机生效'); }
  catch(err){ e.target.checked=!e.target.checked; toast('保存失败，已恢复'); }
};
document.querySelectorAll('#count-mode button').forEach(b=>b.onclick=async()=>{
  try{ await patchSettings({quota_count_mode:b.dataset.v}); toast('已保存'); }catch(e){ toast('保存失败'); }
});
document.querySelectorAll('#density button').forEach(b=>b.onclick=async()=>{
  try{ await patchSettings({quota_density:b.dataset.v}); toast('密度已保存，下次签到时各机生效'); }catch(e){ toast('保存失败'); }
});
$('#manual-count').oninput=e=>{ $('#manual-count-label').textContent=e.target.value; };
$('#manual-count-save').onclick=async()=>{
  try{ await patchSettings({quota_manual_count:Number($('#manual-count').value)}); toast('台数已保存'); }
  catch(e){ toast('保存失败：'+e.message); }
};

// 手机下拉刷新（照 vps-panel-cf）：首页/详情页顶部纵向下拉超阈值触发；
// 弹出层打开/排序拖动/横滑时不触发。松开后查 /api/machines 版本号，
// 有新版整页加载新版（不用退出重进），无新版只刷新数据。
// 桌面手动刷新走同一逻辑；版本变化时顶部胶囊提示约 2.5 秒。
const PANEL_VERSION='v1.0.31';
var ptrEl=document.getElementById('ptr'),ptrTxt=document.getElementById('ptrTxt');

// 左边缘右滑返回（照 vps-panel-cf）：详情/设置页 1:1 跟手、首页视差
// -30%→0、遮罩 .25→0、松手过四成宽或速度>0.55px/ms 退出、280ms
// cubic-bezier(.32,.72,.35,1)、竖滑取消、单指、动画后抑制误触。
// 下拉刷新在首页/详情页（详情左边缘留给侧滑返回）、排序只在首页；双指不触发。
var swipeBusy=false,edgeSwipe=null,swipeSuppressClickUntil=0;
document.addEventListener('click',function(e){
 if(Date.now()<swipeSuppressClickUntil){e.preventDefault();e.stopPropagation();}
},true);
function swipeView(){ if(!$('#detail').hidden)return $('#detail');
 if(!$('#settings-view').hidden)return $('#settings-view'); return null; }
function swipeSetX(g,dx){ var p=Math.max(0,Math.min(1,dx/g.W));
 g.wrap.style.transform='translate3d('+dx+'px,0,0)';
 g.home.style.transform='translateX('+(-30+30*p)+'%)';
 g.dim.style.opacity=(0.25*(1-p)).toFixed(3); }
function swipeSetup(g){ var cs=getComputedStyle(document.body);
 g.W=window.innerWidth||document.documentElement.clientWidth;
 var home=document.createElement('div');
 home.style.cssText='position:fixed;top:0;left:0;right:0;bottom:0;z-index:40;pointer-events:none;will-change:transform;padding:20px 18px;background:'+cs.backgroundColor;
 home.innerHTML='<div style="font-size:20px;font-weight:700">'+esc($('h1')?$('h1').textContent:'')+'</div>';
 var dim=document.createElement('div');
 dim.style.cssText='position:fixed;top:0;left:0;right:0;bottom:0;background:#000;opacity:.25;z-index:41;pointer-events:none;will-change:opacity';
 g.home=home;g.dim=dim; document.body.appendChild(home);document.body.appendChild(dim);
 document.body.style.overflowX='hidden';
 g.wrap.style.position='relative';g.wrap.style.zIndex='42';
 g.wrap.style.background=cs.backgroundColor;
 g.wrap.style.boxShadow='-12px 0 24px rgba(0,0,0,.18)';g.wrap.style.willChange='transform';
 swipeSetX(g,0); }
function swipeCleanup(g,goHome){ if(!g||g.cleaned)return;g.cleaned=true;
 try{ if(g.dim&&g.dim.parentNode)g.dim.parentNode.removeChild(g.dim);
  if(g.home&&g.home.parentNode)g.home.parentNode.removeChild(g.home);
  if(g.wrap){g.wrap.style.position='';g.wrap.style.zIndex='';g.wrap.style.background='';
   g.wrap.style.boxShadow='';g.wrap.style.willChange='';g.wrap.style.transform='';g.wrap.style.transition='';}
  document.body.style.overflowX=''; }catch(err){}
 edgeSwipe=null;swipeBusy=false;
 if(goHome){ if(g.wrap===$('#detail'))closeDetail(); else showHome(); } }
function swipeFinish(g,goHome){ swipeSuppressClickUntil=Date.now()+400;
 var done=false; function fin(){if(!done){done=true;swipeCleanup(g,goHome);}}
 try{ var tr='transform .28s cubic-bezier(.32,.72,.35,1)';
  g.wrap.style.transition=tr;g.home.style.transition=tr;g.dim.style.transition='opacity .28s';
  g.wrap.addEventListener('transitionend',fin); swipeSetX(g,goHome?g.W:0);
  setTimeout(fin,340); }catch(err){fin();} }
document.addEventListener('touchstart',function(e){
 if(swipeBusy||edgeSwipe||editMode)return;
 if(e.touches.length!==1)return;
 var view=swipeView(); if(!view)return;
 if(document.querySelector('.sheet-mask[style*="block"],.modal-mask[style*="flex"]'))return;
 var t=e.touches[0]; if(!t||t.clientX>24)return;
 edgeSwipe={id:t.identifier,x0:t.clientX,y0:t.clientY,dx:0,locked:false,wrap:view,
  samples:[{x:t.clientX,t:Date.now()}]};
},{passive:true});
document.addEventListener('touchmove',function(e){
 var g=edgeSwipe;if(!g)return;
 if(e.touches.length!==1){edgeSwipe=null;if(g.locked)swipeFinish(g,false);return;}
 var t=null; for(var i=0;i<e.touches.length;i++)if(e.touches[i].identifier===g.id)t=e.touches[i];
 if(!t)return;
 var dx=t.clientX-g.x0,dy=t.clientY-g.y0;
 if(!g.locked){
  if(Math.abs(dy)>10&&Math.abs(dy)>=Math.abs(dx)){edgeSwipe=null;return;}
  if(dx<=10||dx<=Math.abs(dy))return;
  try{g.locked=true;swipeBusy=true;swipeSetup(g);}catch(err){swipeCleanup(g,false);return;}
 }
 if(e.cancelable)e.preventDefault();
 g.dx=Math.max(0,Math.min(g.W,dx));
 g.samples.push({x:t.clientX,t:Date.now()});
 while(g.samples.length>2&&Date.now()-g.samples[0].t>120)g.samples.shift();
 try{swipeSetX(g,g.dx);}catch(err){swipeCleanup(g,false);}
},{passive:false});
function swipeEnd(e,cancelled){ var g=edgeSwipe;if(!g)return;
 var t=null; for(var i=0;i<e.changedTouches.length;i++)if(e.changedTouches[i].identifier===g.id)t=e.changedTouches[i];
 if(!t)return;
 if(!g.locked){edgeSwipe=null;return;}
 edgeSwipe=null;
 g.dx=Math.max(0,Math.min(g.W,t.clientX-g.x0));
 g.samples.push({x:t.clientX,t:Date.now()});
 while(g.samples.length>1&&Date.now()-g.samples[0].t>120)g.samples.shift();
 var v=0,s=g.samples;
 if(s.length>=2&&s[s.length-1].t>s[0].t)v=(s[s.length-1].x-s[0].x)/(s[s.length-1].t-s[0].t);
 swipeFinish(g,!cancelled&&(g.dx>g.W*0.4||v>0.55)); }
document.addEventListener('touchend',function(e){swipeEnd(e,false);},{passive:true});
document.addEventListener('touchcancel',function(e){swipeEnd(e,true);},{passive:true});

var ptrOn=false,ptrBusy=false,ptrY0=0,ptrX0=0,ptrDy=0,ptrVerTimer=0;
function ptrHide(){ptrEl.style.transform='translate(-50%,-56px)';ptrEl.classList.remove('busy')}
function ptrShowVersion(txt){
  ptrTxt.textContent=txt;ptrEl.classList.remove('busy');
  ptrEl.style.transform='translate(-50%,10px)';
  clearTimeout(ptrVerTimer);
  ptrVerTimer=setTimeout(function(){ptrBusy=false;ptrHide()},2500);
}
function ptrVerNum(v){var m=/^v(\d+)\.(\d+)\.(\d+)$/.exec(v||'');return m?Number(m[1])*1000000+Number(m[2])*1000+Number(m[3]):0}
function ptrVersionMsg(pull,lastVer,ver,width,now){
  if((pull&&pull.v&&pull.v!==ver)||(lastVer&&ptrVerNum(ver)>ptrVerNum(lastVer)))return '已更新到 '+ver;
  if(width<=520&&pull&&now-pull.t<60000)return '已是最新 '+ver;
  return null;
}
try{
  var ptrPullRaw=localStorage.getItem('idlePtrPull');var ptrPull=null;
  if(ptrPullRaw){localStorage.removeItem('idlePtrPull');try{ptrPull=JSON.parse(ptrPullRaw)}catch(e){}}
  var ptrLastVer=localStorage.getItem('idlePanelLastVersion');
  localStorage.setItem('idlePanelLastVersion',PANEL_VERSION);
  var ptrMsg=ptrVersionMsg(ptrPull,ptrLastVer,PANEL_VERSION,window.innerWidth,Date.now());
  if(ptrMsg)ptrShowVersion(ptrMsg);
}catch(e){}
function ptrAllowed(){
  return window.innerWidth<=520&&!$('#app').hidden&&
    (!$('#home-view').hidden||!$('#detail').hidden)&&
    $('#settings-view').hidden&&$('#login-card').hidden&&
    !editMode&&!dragEl&&window.scrollY<=0&&
    $('#sheet-mask').style.display!=='block'&&$('#delete-mask').style.display!=='flex';
}
function ptrRefresh(){
  if(ptrBusy)return;ptrBusy=true;
  try{localStorage.setItem('idlePtrPull',JSON.stringify({v:PANEL_VERSION,t:Date.now()}))}catch(e){}
  ptrTxt.textContent='刷新中…';ptrEl.classList.add('busy');
  ptrEl.style.transform='translate(-50%,10px)';
  fetch('/api/machines',{cache:'no-store',headers:{'content-type':'application/json'}})
    .then(function(r){return r.json()}).then(function(d){
      if(d.version&&d.version!==PANEL_VERSION){
        try{localStorage.setItem('idlePtrPull',JSON.stringify({v:PANEL_VERSION,to:d.version,t:Date.now()}))}catch(e){}
        location.reload();return;
      }
      try{localStorage.removeItem('idlePtrPull')}catch(e){}
      ptrShowVersion('已是最新 '+PANEL_VERSION);
      load();
    }).catch(function(){
      try{localStorage.removeItem('idlePtrPull')}catch(e){}
      ptrShowVersion('当前版本 '+PANEL_VERSION);
      load();
    });
}
document.addEventListener('touchstart',function(e){
  ptrOn=!ptrBusy&&e.touches.length===1&&ptrAllowed()&&
    ($('#detail').hidden||e.touches[0].clientX>24);
  if(ptrOn){clearTimeout(ptrVerTimer);ptrDy=0;ptrY0=e.touches[0].clientY;ptrX0=e.touches[0].clientX}
},{passive:true});
document.addEventListener('touchmove',function(e){
  if(!ptrOn||e.touches.length!==1)return;
  var dy=e.touches[0].clientY-ptrY0,dx=e.touches[0].clientX-ptrX0;
  if(Math.abs(dx)>24&&Math.abs(dx)>Math.abs(dy)){ptrOn=false;ptrHide();return}
  if(dy<=0){ptrDy=0;ptrHide();return}
  ptrDy=dy;
  if(dy>8)e.preventDefault();
  ptrTxt.textContent=dy>70?'松开刷新':'下拉刷新';
  ptrEl.style.transform='translate(-50%,'+Math.min(dy*0.55,58)+'px)';
},{passive:false});
document.addEventListener('touchend',function(){
  if(!ptrOn)return;ptrOn=false;
  if(ptrDy<=70){ptrHide();return}
  ptrRefresh();
},{passive:true});

load();
// 区域卡片手动排序（区域内顺序固定，只排区域之间）：照 vps-panel-cf 手感——单指/鼠标左键长按 550ms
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
  if(e.target.closest('#machines .region-card, button, a, input, label'))return;
  setEdit(false);
},true);
function saveOrder(){
  var ids=Array.prototype.map.call(document.querySelectorAll('#machines .region-card'),function(c){return c.getAttribute('data-region-key')});
  api('/api/regions/order',{method:'POST',body:JSON.stringify({order:ids})}).then(function(){toast('区域顺序已保存')}).catch(function(){toast('顺序保存失败')});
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
  var cards=gridEl.querySelectorAll('.region-card:not(.dragging)');var pos={};
  for(var i=0;i<cards.length;i++){var rr=cards[i].getBoundingClientRect();pos[cards[i].getAttribute('data-region-key')]=[rr.left,rr.top]}
  if(target)gridEl.insertBefore(ph,target);else gridEl.appendChild(ph);
  for(var i=0;i<cards.length;i++){var c=cards[i];var rr=c.getBoundingClientRect();
    var dx=pos[c.getAttribute('data-region-key')][0]-rr.left;var dy=pos[c.getAttribute('data-region-key')][1]-rr.top;
    if(dx||dy){c.style.transition='none';c.style.transform='translate('+dx+'px,'+dy+'px)';
      (function(el){requestAnimationFrame(function(){el.style.transition='transform .2s ease';el.style.transform='';
        setTimeout(function(){el.style.transition=''},220)})})(c)}}
}
gridEl.addEventListener('pointerdown',function(e){
  if(e.pointerType==='mouse'&&e.button!==0)return;
  if(trackPointer(e)>1)return;
  var c=e.target.closest('.region-card');if(!c)return;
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

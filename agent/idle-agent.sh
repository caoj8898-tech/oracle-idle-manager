#!/usr/bin/env bash
# Oracle实例闲置管家 — 实例小管家（骨架）
# 事件驱动、本地静默运行：本地定时器按计划跑任务，平时不联系面板，
# 没有心跳、没有定时请求。只在三种时候同步一次：
#   1) 安装注册时；2) 本地任务结束/失败后；3) 手动运行 sync。
# 一次同步双向完成：送上任务结果和流量计数，取回最新配置和排队命令。
# 同步失败或超过每日上限（每台每天最多 12 次）时，结果留在本地队列
# 合并攒着，下一次同步一起带上。
# 不刷假流量、不来回传文件凑数、不随机克隆热门仓库。
set -u

VERSION="v1.0.19"
INSTALL_DIR="${IDLE_AGENT_DIR:-/opt/idle-agent}"
SITE_DIR="$INSTALL_DIR/site"
CONF="$INSTALL_DIR/agent.conf"
CACHE="$INSTALL_DIR/config.cache"      # 上次同步拿到的配置，本地任务照它跑
QUEUE="$INSTALL_DIR/result-queue.jsonl"
DEV_PROJECTS_FILE="$INSTALL_DIR/dev-projects.txt" # 面板自动分配的项目 name|repo_url
DEV_DIR="$INSTALL_DIR/dev" # 没送出去的任务结果，合并攒批
SYNC_STATE="$INSTALL_DIR/sync-state"   # 北京时间日期 + 今天已同步次数
COUNTRY_FILE="$INSTALL_DIR/detected-country" # 旧版国家缓存（兼容读取）
IP_STATE_FILE="$INSTALL_DIR/public-ip-state" # 上次公网 IP + 识别国家 + 检查时间
NET_STATE_FILE="$INSTALL_DIR/net-counters.state" # 网卡流量差分基线/今日/本月累计（字节）
PROC_NET_DEV="${IDLE_PROC_NET_DEV:-/proc/net/dev}"
SYSTEMD_DIR="${IDLE_SYSTEMD_DIR:-/etc/systemd/system}"
PANEL_URL=""
AGENT_TOKEN=""
MAX_SYNCS_PER_DAY=12

# ---------- 配置 ----------
load_conf() {
  if [ -f "$CONF" ]; then
    # shellcheck disable=SC1090
    . "$CONF"
  fi
}
save_conf() {
  mkdir -p "$INSTALL_DIR"
  umask 077
  printf 'PANEL_URL=%s\nAGENT_TOKEN=%s\n' "$PANEL_URL" "$AGENT_TOKEN" > "$CONF"
  chmod 600 "$CONF"
}
mask_token() {
  if [ -n "$AGENT_TOKEN" ]; then echo "********"; else echo "未配置"; fi
}
# 缓存配置默认值：网站/开发/流量默认开（面板开关可关，下次同步生效）。
PAUSED=0; SITE_ENABLED=1; DEV_ENABLED=1; TRAFFIC_ENABLED=1; SYNC_DETAIL="summary"; RECHECK_COUNTRY=0
load_cache() {
  if [ -f "$CACHE" ]; then
    # shellcheck disable=SC1090
    . "$CACHE"
  fi
  # 旧缓存里可能有 TIMEZONE=... 一行，读进来也忽略：时间固定 UTC。
}

# ---------- 时间（固定 UTC，不做时区分组/选择）----------
# 甲骨文各区域官方计量统一按 UTC：流量月账期按 UTC 自然月，
# 1 日 00:00 UTC 重置（= 北京时间 1 日 08:00）。每日任务节奏也
# 固定按 UTC 白天：UTC 07:30~20:00 之间启动，UTC 凌晨 00:00~07:00
# 不运行。显示用北京时间。不假设实例本地时区，全部显式指定。
utc_month_key() { TZ=UTC date '+%Y-%m'; }
utc_now() { TZ=UTC date '+%Y-%m-%d %H:%M:%S'; }
utc_hour() { TZ=UTC date '+%H' | sed 's/^0//'; }
# 任务启动窗口（UTC 白天）：07:00~22:00 才能开始新任务，
# UTC 凌晨 00:00~07:00 睡觉时间绝不启动；22:30 UTC 硬截止，
# 长任务单次上限 150 分钟，到截止还没跑完就停下剩余任务。
MAX_TASK_MINUTES=150
in_task_window() { h="$(utc_hour)"; [ "${h:-0}" -ge 7 ] && [ "${h:-0}" -lt 22 ]; }
past_cutoff() { [ "$(TZ=UTC date '+%H%M')" -ge 2230 ]; }
beijing_now() { TZ=Asia/Shanghai date '+%Y-%m-%d %H:%M:%S'; }
beijing_day_key() { TZ=Asia/Shanghai date '+%Y-%m-%d'; }

# ---------- 本机识别 ----------
detect_arch() {
  case "$(uname -m)" in
    aarch64|arm64) echo "ARM" ;;
    *) echo "AMD" ;;
  esac
}
detect_cpu() { nproc 2>/dev/null || echo 1; }
detect_ram_mb() { awk '/MemTotal/{printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0; }
# 系统版本：/etc/os-release 的 PRETTY_NAME（如 Ubuntu 24.04.1 LTS），
# 同步时上报给面板显示；内核版本一并上报。读不到就报空，面板保留旧值。
detect_os_pretty() {
  sed -n 's/^PRETTY_NAME=//p' /etc/os-release 2>/dev/null | head -n 1 | tr -d '"'
}
detect_kernel() { uname -r 2>/dev/null || echo ""; }
# JSON 字符串转义（系统名里可能有引号/反斜杠，不能拼坏同步请求）。
json_escape() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }

# 公网 IP 国家：只在安装时识别一次，普通任务结束同步不查 IP。
# 换 IP 后 Alex 点面板按钮排队，下次同步回送 recheck_country
# 标记，小管家才查一次 Cloudflare trace（ip 和 loc 一起返回）
# 并补报结果；菜单里也可手动更新。换 IP 一般还在同一地区
# （如圣何塞），只是地址变了、国家通常不变：更新 IP 记录并
# 确认国家即可，国家没变则语言/模板/项目匹配不变。查询失败保留旧缓存、不挡
# 同步和任务，面板保留排队再试一次，第二次失败就清除。
CACHED_PUBLIC_IP=""; CACHED_COUNTRY=""; CACHED_CHECKED_AT=""
PUBLIC_IP=""; DETECTED_COUNTRY=""; IP_CHANGED=0; COUNTRY_CHECK_OK=0
load_ip_cache() {
  CACHED_PUBLIC_IP=""; CACHED_COUNTRY=""; CACHED_CHECKED_AT=""
  if [ -f "$IP_STATE_FILE" ]; then
    read -r CACHED_PUBLIC_IP CACHED_COUNTRY CACHED_CHECKED_AT < "$IP_STATE_FILE" || true
  elif [ -s "$COUNTRY_FILE" ]; then
    # 旧版只缓存了国家、没存 IP：下次检查按首次记录 IP 处理。
    CACHED_COUNTRY="$(cat "$COUNTRY_FILE" 2>/dev/null)"
  fi
  case "$CACHED_COUNTRY" in [A-Z][A-Z]) ;; *) CACHED_COUNTRY="" ;; esac
}
save_ip_cache() { # save_ip_cache IP 国家
  mkdir -p "$INSTALL_DIR"
  printf '%s %s %s\n' "$1" "$2" "$(beijing_now | tr ' ' '_')" > "$IP_STATE_FILE"
  printf '%s' "$2" > "$COUNTRY_FILE"
}
check_public_ip_country() {
  load_ip_cache
  PUBLIC_IP=""; DETECTED_COUNTRY="$CACHED_COUNTRY"; IP_CHANGED=0; COUNTRY_CHECK_OK=0
  local trace ip loc
  trace="$(curl -fsS --max-time 5 https://www.cloudflare.com/cdn-cgi/trace 2>/dev/null)" || trace=""
  ip="$(printf '%s\n' "$trace" | sed -n 's/^ip=//p' | head -n 1 | tr -d '\r')"
  loc="$(printf '%s\n' "$trace" | sed -n 's/^loc=//p' | head -n 1 | tr -d '\r')"
  # 查不到/格式不对：保留旧缓存，这次不报 IP，
  # 面板还能用请求自带的 Cloudflare 信息兜底核对。
  case "$ip" in *[!0-9a-fA-F:.]*|'') return 0 ;; esac
  case "$loc" in [A-Z][A-Z]) ;; *) return 0 ;; esac
  [ "$loc" = "XX" ] && return 0
  COUNTRY_CHECK_OK=1
  PUBLIC_IP="$ip"
  if [ -n "$CACHED_PUBLIC_IP" ] && [ "$ip" = "$CACHED_PUBLIC_IP" ]; then
    # IP 没变：这次是安装或按钮重查才查的，用新 loc 更新国家
    # （IP 国家库可能已变），ip_changed 保持 0。
    DETECTED_COUNTRY="$loc"
    save_ip_cache "$ip" "$loc"
    return 0
  fi
  # 首次记录或 IP 变了：用这次 loc 更新国家。
  [ -n "$CACHED_PUBLIC_IP" ] && IP_CHANGED=1
  DETECTED_COUNTRY="$loc"
  save_ip_cache "$ip" "$loc"
}

# 网卡真实流量：读 /proc/net/dev 非 lo 接口累计字节，持久化基线做差分。
# 状态文件: UTC日 UTC月 上次rx 上次tx 今日rx 今日tx 本月rx 本月tx（字节）
# 首次运行只建基线报 0；重启计数归零时差分=当前计数；UTC 日/月切换重置对应累计。
net_counters() { # 输出 "rx tx" 字节
  awk -F'[: ]+' 'NR>2 && $2!="lo" {rx+=$3; tx+=$11} END{printf "%.0f %.0f", rx, tx}' "$PROC_NET_DEV" 2>/dev/null
}
net_totals_gb() { # 输出 "今日出站GB 今日入站GB 本月出站GB"
  mkdir -p "$INSTALL_DIR"
  local day month rx tx sday smonth lrx ltx drx dtx mrx mtx
  day="${IDLE_UTC_DAY:-$(TZ=UTC date '+%Y-%m-%d')}"; month="${IDLE_UTC_MONTH:-$(utc_month_key)}"
  read -r rx tx <<EOF
$(net_counters)
EOF
  rx="${rx:-0}"; tx="${tx:-0}"
  sday=""; smonth=""; lrx=""; ltx=""; drx=0; dtx=0; mrx=0; mtx=0
  [ -f "$NET_STATE_FILE" ] && read -r sday smonth lrx ltx drx dtx mrx mtx < "$NET_STATE_FILE" || true
  if [ -n "$lrx" ]; then
    local inc_rx inc_tx
    if [ "$rx" -ge "$lrx" ] 2>/dev/null; then inc_rx=$((rx-lrx)); else inc_rx=$rx; fi
    if [ "$tx" -ge "$ltx" ] 2>/dev/null; then inc_tx=$((tx-ltx)); else inc_tx=$tx; fi
    [ "$sday" = "$day" ] || { drx=0; dtx=0; }
    [ "$smonth" = "$month" ] || { mrx=0; mtx=0; }
    drx=$((drx+inc_rx)); dtx=$((dtx+inc_tx)); mrx=$((mrx+inc_rx)); mtx=$((mtx+inc_tx))
  fi
  printf '%s %s %s %s %s %s %s %s\n' "$day" "$month" "$rx" "$tx" "$drx" "$dtx" "$mrx" "$mtx" > "$NET_STATE_FILE"
  awk -v a="$dtx" -v b="$drx" -v c="$mtx" 'BEGIN{printf "%.3f %.3f %.3f", a/1e9, b/1e9, c/1e9}'
}
# 流量任务（真实工作，不刷假流量）：校验开发产物与网站文件，打包成
# 本机缓存包并校验可读；真正的网络流量来自开发拉取/编译、网站对外
# 服务和同步本身，网卡差分如实上报，不来回传文件凑数。
run_traffic_job() {
  mkdir -p "$INSTALL_DIR/cache"
  local n=0 f
  for f in "$DEV_DIR"/*.tar.gz; do
    [ -f "$f" ] || continue
    tar -tzf "$f" >/dev/null 2>&1 && n=$((n+1)) || echo "产物校验失败：$f"
  done
  if [ -s "$SITE_DIR/index.html" ] || [ "$n" -gt 0 ]; then
    tar -czf "$INSTALL_DIR/cache/artifacts.tar.gz" -C "$INSTALL_DIR" \
      $( [ -s "$SITE_DIR/index.html" ] && echo site ) \
      $( [ "$n" -gt 0 ] && echo dev ) 2>/dev/null || true
  fi
  local sz=0; [ -f "$INSTALL_DIR/cache/artifacts.tar.gz" ] && sz=$(wc -c < "$INSTALL_DIR/cache/artifacts.tar.gz")
  echo "流量任务完成：校验开发产物 $n 个，缓存包 $sz 字节；流量以网卡真实计数上报"
}

# 详情页运行情况（同步时上报快照，面板显示上次同步数据）：
# CPU 占用（/proc/stat 两次采样）、已用内存、磁盘、负载、运行天数。
# 读不到就报空字符串，面板保留旧值/显示待同步，不编造。
detect_cpu_percent() {
  local a b
  a=$(awk '/^cpu /{print $2+$3+$4+$5+$6+$7+$8, $5}' /proc/stat 2>/dev/null)
  read -t 1 _ < /dev/null 2>/dev/null || true
  b=$(awk '/^cpu /{print $2+$3+$4+$5+$6+$7+$8, $5}' /proc/stat 2>/dev/null)
  awk -v a="$a" -v b="$b" 'BEGIN{split(a,x," ");split(b,y," ");t=y[1]-x[1];i=y[2]-x[2];
    if(t>0) printf "%.1f", (t-i)/t*100}'
}
detect_mem_used_mb() {
  awk '/MemTotal/{t=$2} /MemAvailable/{a=$2} END{if(t&&a) printf "%d", (t-a)/1024}' /proc/meminfo 2>/dev/null
}
detect_disk_gb() { # 输出 "已用 总量"（GB，根分区）
  df -k / 2>/dev/null | awk 'NR==2{printf "%.1f %.1f", $3/1048576, $2/1048576}'
}
detect_load_avg() { awk '{print $1}' /proc/loadavg 2>/dev/null; }
detect_uptime_days() { awk '{printf "%.1f", $1/86400}' /proc/uptime 2>/dev/null; }

# ---------- 同步（唯一的网络出口）----------
syncs_today() {
  local day count
  day="$(beijing_day_key)"
  if [ -f "$SYNC_STATE" ]; then
    read -r saved_day count < "$SYNC_STATE" || true
    if [ "${saved_day:-}" = "$day" ]; then echo "${count:-0}"; return; fi
  fi
  echo 0
}
record_sync() {
  mkdir -p "$INSTALL_DIR"
  printf '%s %s\n' "$(beijing_day_key)" "$(( $(syncs_today) + 1 ))" > "$SYNC_STATE"
}
queue_result() { # queue_result JSON一行
  mkdir -p "$INSTALL_DIR"
  printf '%s\n' "$1" >> "$QUEUE"
}
queued_results_json() {
  if [ -s "$QUEUE" ]; then paste -sd, "$QUEUE"; else echo ""; fi
}

# sync_once 事件名(install/task_end/manual) [recheck]
# 普通同步不查 IP；只有安装、菜单手动重查（第二个参数 recheck）、
# 或上次同步回送了 recheck_country 标记时，才在同步前查一次。
# 同步回送 recheck_country 时查完立即补报一次（只补报一轮，
# 失败时面板保留排队，下一次普通同步再试，不在这里循环）。
# 成功：清空本地队列、更新缓存配置、执行面板回送的排队命令（骨架只记录）。
# 失败/超上限：结果留在队列，下一次同步合并带上，本地任务照常跑。
sync_once() {
  local event="${1:-manual}" want_recheck="${2:-}"
  load_conf
  [ -n "$PANEL_URL" ] && [ -n "$AGENT_TOKEN" ] || { echo "还没配置面板地址和令牌，先运行安装。"; return 1; }
  if [ "$(syncs_today)" -ge "$MAX_SYNCS_PER_DAY" ]; then
    echo "今天同步已达上限 ${MAX_SYNCS_PER_DAY} 次，结果先攒在本地队列，明天一起送。"
    return 1
  fi
  local arch cpu ram up down month results body resp os_pretty kernel
  local cpu_pct mem_used disk_used disk_total load_avg uptime_days
  arch="$(detect_arch)"; cpu="$(detect_cpu)"; ram="$(detect_ram_mb)"
  os_pretty="$(json_escape "$(detect_os_pretty)")"; kernel="$(json_escape "$(detect_kernel)")"
  read -r up down month <<EOF
$(net_totals_gb)
EOF
  cpu_pct="$(detect_cpu_percent)"; mem_used="$(detect_mem_used_mb)"
  read -r disk_used disk_total <<EOF
$(detect_disk_gb)
EOF
  load_avg="$(detect_load_avg)"; uptime_days="$(detect_uptime_days)"
  load_cache
  local recheck_done=0
  PUBLIC_IP=""; IP_CHANGED=0; COUNTRY_CHECK_OK=0
  load_ip_cache; DETECTED_COUNTRY="$CACHED_COUNTRY"
  if [ "$event" = "install" ] || [ "$want_recheck" = "recheck" ] || [ "$RECHECK_COUNTRY" = "1" ]; then check_public_ip_country; recheck_done=1; fi
  results="$(queued_results_json)"
  body="{\"event\":\"$event\",\"agent_version\":\"$VERSION\",\"arch\":\"$arch\",\"cpu_cores\":$cpu,\"ram_mb\":$ram,\"os_pretty\":\"$os_pretty\",\"kernel\":\"$kernel\",\"detected_country\":\"$DETECTED_COUNTRY\",\"public_ip\":\"$PUBLIC_IP\",\"ip_changed\":$([ "$IP_CHANGED" = 1 ] && echo true || echo false),\"country_check_ok\":$([ "$COUNTRY_CHECK_OK" = 1 ] && echo true || echo false),\"country_recheck_done\":$([ "$recheck_done" = 1 ] && echo true || echo false),\"today_up_gb\":$up,\"today_down_gb\":$down,\"month_out_gb\":$month,\"cpu_percent\":${cpu_pct:-null},\"mem_used_mb\":${mem_used:-null},\"disk_used_gb\":${disk_used:-null},\"disk_total_gb\":${disk_total:-null},\"load_avg\":${load_avg:-null},\"uptime_days\":${uptime_days:-null},\"utc_month\":\"$(utc_month_key)\",\"task_results\":[$results]}"
  resp="$(curl -fsS -X POST -H "Authorization: Bearer $AGENT_TOKEN" \
    -H 'content-type: application/json' -d "$body" "$PANEL_URL/api/agent/sync")" || {
    echo "同步失败，结果保留在本地队列，本地任务不受影响。"
    return 1
  }
  record_sync
  : > "$QUEUE" 2>/dev/null || true
  apply_config "$resp"
  echo "同步完成（$event，北京时间 $(beijing_now)，今天第 $(syncs_today) 次）。"
  case "$resp" in
    *'"paused":true'*) echo "面板已暂停：本地不再开始新任务，恢复后在下一次同步时自动继续。" ;;
  esac
  maybe_self_upgrade "$resp" || true
  if execute_commands "$resp"; then
    echo "排队命令已执行，现在补报一次结果给面板。"
    sync_once manual || true
    return 0
  fi
  # 面板排队了重查且这次还没查：现在查一次并补报结果。
  # 这次已经查过还排队，说明查询失败、面板保留再试一次，
  # 等下一次普通同步，不在这里循环补报。
  if [ "$recheck_done" = "0" ]; then
    case "$resp" in
      *'"recheck_country":true'*)
        echo "面板已排队更新 IP 记录，现在查一次公网 IP 并补报（同地区换 IP 国家通常不变）。"
        sync_once manual recheck || true
        ;;
    esac
  fi
}


# ---------- 网站布置（真实执行，不再只记录命令）----------
html_escape() { printf '%s' "$1" | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g; s/"/\&quot;/g'; }
port_free() { # port_free 端口
  if command -v python3 >/dev/null 2>&1; then
    python3 -c 'import socket,sys; s=socket.socket();
try: s.bind(("0.0.0.0",int(sys.argv[1])))
except OSError: sys.exit(1)' "$1" 2>/dev/null
  elif command -v ss >/dev/null 2>&1; then ! ss -ltn 2>/dev/null | grep -q ":$1 "
  else return 1; fi
}
# deploy_site 模板 标题 语言 -> 输出状态文字，成功返回0
SITE_PORT=""
deploy_site() {
  SITE_PORT=""
  local template="${1:-极简博客}" title="${2:-My Site}" lang="${3:-en-US}"
  mkdir -p "$SITE_DIR" 2>/dev/null || { echo "布置失败：无法创建网站目录 $SITE_DIR"; return 1; }
  local etitle etemplate
  etitle="$(html_escape "$title")"; etemplate="$(html_escape "$template")"
  cat > "$SITE_DIR/index.html" <<EOF
<!DOCTYPE html>
<html lang="$(html_escape "$lang")"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>$etitle</title>
<style>body{font-family:-apple-system,'Segoe UI',sans-serif;margin:0;color:#1d1d1f;background:#f5f5f7}
main{max-width:720px;margin:0 auto;padding:64px 24px}h1{font-size:40px}
.card{background:#fff;border-radius:18px;padding:28px;box-shadow:0 4px 24px rgba(0,0,0,.06)}
.meta{color:#6e6e73}</style></head>
<body><main><div class="card"><h1>$etitle</h1>
<p class="meta">$etemplate</p><p>Welcome.</p></div></main></body></html>
EOF
  [ -s "$SITE_DIR/index.html" ] || { echo "布置失败：网站文件写入失败"; return 1; }
  # 轻量静态服务：网站端口只用 60000 以上（60000 以下留给节点，
  # 绝不用 80/8080 等低端口）。从随机起点在 60001~65535 里顺序
  # 找空闲端口，启动后健康检查；起不来就换下一个继续试。
  # 无 systemd/python3 时只落文件并说明。
  if ! command -v python3 >/dev/null 2>&1; then
    echo "已布置（文件已生成，未启动服务：本机没有 python3）"; return 0; fi
  if ! command -v systemctl >/dev/null 2>&1 || [ "$(id -u)" != "0" ]; then
    echo "已布置（文件已生成，未启动服务：无 systemd 或非 root 运行）"; return 0; fi
  local py; py="$(command -v python3)"
  mkdir -p "$SYSTEMD_DIR" 2>/dev/null || true
  # 先停掉自己旧的网站服务，免得它占着的端口被当成别人占用；
  # 只停 idle-site，不碰机器上其它服务/节点。
  systemctl stop idle-site.service >/dev/null 2>&1 || true
  local start tries=0 port
  start=$((60001 + RANDOM % 5535))
  # 测试可指定端口，但同样只接受 60000 以上，低端口一律忽略。
  case "${IDLE_SITE_PORT:-}" in
    ''|*[!0-9]*) ;;
    *) [ "$IDLE_SITE_PORT" -gt 60000 ] && [ "$IDLE_SITE_PORT" -le 65535 ] && start="$IDLE_SITE_PORT" ;;
  esac
  # 面板给的隧道转发端口优先（同样只接受 60000 以上）。
  case "${4:-}" in
    ''|*[!0-9]*) ;;
    *) [ "$4" -gt 60000 ] && [ "$4" -le 65535 ] && start="$4" ;;
  esac
  port="$start"
  while [ "$tries" -lt 200 ]; do
    tries=$((tries + 1))
    if port_free "$port"; then
      cat > "$SYSTEMD_DIR/idle-site.service" <<EOF
[Unit]
Description=Oracle idle manager static site
After=network.target
[Service]
ExecStart=$py -m http.server $port --directory $SITE_DIR
Restart=on-failure
[Install]
WantedBy=multi-user.target
EOF
      systemctl daemon-reload 2>/dev/null || true
      systemctl enable idle-site.service >/dev/null 2>&1 || true
      if systemctl restart idle-site.service >/dev/null 2>&1; then
        # 本机防火墙放行这个端口（甲骨文镜像自带 iptables 拦截）；
        # 云端安全列表还要 Alex 在甲骨文控制台放行同一端口。
        if command -v iptables >/dev/null 2>&1; then
          iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null \
            || iptables -I INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null || true
        fi
        SITE_PORT="$port"
        if curl -fsS --max-time 3 --retry 5 --retry-delay 1 --retry-connrefused "http://127.0.0.1:$port/" >/dev/null 2>&1; then
          echo "已布置（端口 $port，健康检查通过；请在甲骨文安全列表放行该端口才能公网打开）"; return 0; fi
        # 服务在跑但本机没响应：保留这个端口如实上报，不乱换。
        if systemctl is-active --quiet idle-site.service 2>/dev/null; then
          echo "已布置（文件已生成，服务已启动但健康检查未通过：127.0.0.1:$port 无响应）"; return 0; fi
      fi
      systemctl stop idle-site.service >/dev/null 2>&1 || true
    fi
    port=$((port + 1)); [ "$port" -gt 65535 ] && port=60001
  done
  echo "已布置（文件已生成，未启动服务：60001~65535 里没找到能启动的空闲端口）"; return 0
}
# Cloudflare 隧道：cloudflared 主动连出，不用放行入站端口。
# 令牌存 600 权限环境文件，不写进 systemd 单元明文展示。
start_tunnel() { # start_tunnel 隧道令牌 主机名 本地端口 -> 状态文字
  local token="$1" host="$2" port="$3" arch cfbin="$INSTALL_DIR/cloudflared"
  [ -n "$token" ] && [ -n "$host" ] && [ -n "$port" ] || { echo "隧道未配置"; return 1; }
  if [ ! -x "$cfbin" ]; then
    case "$(uname -m)" in aarch64|arm64) arch=arm64 ;; *) arch=amd64 ;; esac
    curl -fsSL --max-time 120 -o "$cfbin.tmp" \
      "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$arch" 2>/dev/null \
      && chmod +x "$cfbin.tmp" && mv "$cfbin.tmp" "$cfbin" \
      || { rm -f "$cfbin.tmp"; echo "隧道失败：cloudflared 下载失败"; return 1; }
  fi
  umask 077; printf 'TUNNEL_TOKEN=%s\n' "$token" > "$INSTALL_DIR/tunnel.env"; chmod 600 "$INSTALL_DIR/tunnel.env"
  cat > "$SYSTEMD_DIR/idle-tunnel.service" <<EOF
[Unit]
Description=Oracle idle manager Cloudflare tunnel
After=network.target idle-site.service
[Service]
EnvironmentFile=$INSTALL_DIR/tunnel.env
ExecStart=$cfbin tunnel --no-autoupdate run --token \${TUNNEL_TOKEN}
Restart=on-failure
RestartSec=5
[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload 2>/dev/null || true
  systemctl enable idle-tunnel.service >/dev/null 2>&1 || true
  systemctl restart idle-tunnel.service >/dev/null 2>&1 || { echo "隧道失败：cloudflared 服务启动失败"; return 1; }
  if curl -fsS --max-time 5 --retry 8 --retry-delay 3 --retry-all-errors "https://$host/" >/dev/null 2>&1; then
    echo "已布置（隧道 https://$host ，不用放行端口）"; return 0; fi
  if systemctl is-active --quiet idle-tunnel.service 2>/dev/null; then
    echo "已布置（隧道服务已启动，https://$host 暂未响应，稍等再打开）"; return 0; fi
  echo "隧道失败：cloudflared 服务没跑起来"; return 1
}
# 解析同步回送的 commands，逐条执行 site_deploy，结果进队列待补报
execute_commands() { # execute_commands 响应JSON -> 有结果进队列返回0
  local resp="$1" lines
  case "$resp" in *'"commands"'*'"site_deploy"'*) ;; *) return 1 ;; esac
  if command -v python3 >/dev/null 2>&1; then
    lines="$(printf '%s' "$resp" | python3 -c '
import json,sys
try: d=json.load(sys.stdin)
except Exception: sys.exit(0)
for c in d.get("commands") or []:
    if c.get("type")!="site_deploy": continue
    try: p=json.loads(c.get("payload") or "{}")
    except Exception: p={}
    print("\t".join([str(c.get("id","")),str(p.get("template","")),str(p.get("title","")),str(p.get("language","en-US")),str(p.get("site_port","")),str(p.get("tunnel_token","")),str(p.get("tunnel_hostname","")),str(p.get("tunnel_note",""))]))
' 2>/dev/null)"
  else
    lines="$(printf '%s' "$resp" | grep -o '"id":"[^"]*"' | head -1 | sed 's/"id":"//;s/"$//')	极简博客	My Site	en-US"
  fi
  [ -n "$lines" ] || return 1
  local id template title lang status ok sport_pref ttoken thost tnote
  while IFS="$(printf '\t')" read -r id template title lang sport_pref ttoken thost tnote; do
    [ -n "$id" ] || continue
    echo "执行网站布置：模板 ${template:-极简博客}，标题 ${title:-My Site}，语言 ${lang:-en-US}"
    if status="$(deploy_site "$template" "$title" "$lang" "$sport_pref")"; then ok=true; else ok=false; fi
    local sport0; sport0="$(printf '%s' "$status" | sed -n 's/.*端口 \([0-9]*\).*/\1/p' | head -1)"
    if [ "$ok" = "true" ] && [ -n "$ttoken" ] && [ -n "$sport0" ]; then
      local tstatus
      if tstatus="$(start_tunnel "$ttoken" "$thost" "$sport0")"; then status="$tstatus"
      else status="$status；$tstatus，已走端口模式，需在甲骨文安全列表放行端口"; fi
    elif [ -n "$tnote" ]; then status="$status；$tnote"; fi
    local sport surl; sport="$(printf '%s' "$status" | sed -n 's/.*端口 \([0-9]*\).*/\1/p' | head -1)"
    load_ip_cache
    surl=""; if [ -n "$thost" ]; then surl="https://$thost/"; elif [ -n "$sport" ] && [ -n "${PUBLIC_IP:-$CACHED_PUBLIC_IP}" ]; then
      if [ "$sport" = "80" ]; then surl="http://${PUBLIC_IP:-$CACHED_PUBLIC_IP}/"; else surl="http://${PUBLIC_IP:-$CACHED_PUBLIC_IP}:$sport/"; fi; fi
    queue_result "{\"id\":\"$(json_escape "$id")\",\"ok\":$ok,\"result\":\"$(json_escape "$status")\",\"site_status\":\"$(json_escape "$status")\",\"site_port\":${sport:-null},\"site_url\":\"$(json_escape "$surl")\"}"
    echo "$status"
  done <<EOF
$lines
EOF
  return 0
}
# 面板版本比本机新：下载新版小管家校验后替换并重新同步一次（防循环标记）
maybe_self_upgrade() { # maybe_self_upgrade 响应JSON
  [ -n "${IDLE_AGENT_UPGRADED:-}" ] && return 1
  local remote
  remote="$(printf '%s' "$1" | sed -n 's/.*"agent_version":"\([^"]*\)".*/\1/p' | head -1)"
  [ -n "$remote" ] && [ "$remote" != "$VERSION" ] || return 1
  load_conf; [ -n "$PANEL_URL" ] || return 1
  local tmp="$INSTALL_DIR/idle-agent.sh.new"
  curl -fsSL --max-time 30 "$PANEL_URL/agent/idle-agent.sh" -o "$tmp" 2>/dev/null || { echo "小管家自动升级失败：下载新版脚本失败，先用当前版本执行命令。"; return 1; }
  bash -n "$tmp" 2>/dev/null && grep -q "VERSION=\"$remote\"" "$tmp" || { rm -f "$tmp"; echo "小管家自动升级失败：新版脚本校验不过，先用当前版本执行命令。"; return 1; }
  cp "$INSTALL_DIR/idle-agent.sh" "$INSTALL_DIR/idle-agent.sh.bak" 2>/dev/null || true
  mv "$tmp" "$INSTALL_DIR/idle-agent.sh"; chmod +x "$INSTALL_DIR/idle-agent.sh"
  echo "小管家已自动升级 $VERSION -> $remote，重新同步一次执行排队命令。"
  IDLE_AGENT_UPGRADED=1 exec "$INSTALL_DIR/idle-agent.sh" sync
}

# 把面板回送的配置存进缓存，本地定时任务照缓存跑，不用问面板。
apply_config() {
  local resp="$1" paused site dev traffic detail recheck
  load_cache
  case "$resp" in *'"paused":true'*) paused=1 ;; *) paused=0 ;; esac
  case "$resp" in *'"site_enabled":true'*) site=1 ;; *) site=0 ;; esac
  case "$resp" in *'"dev_enabled":true'*) dev=1 ;; *) dev=0 ;; esac
  case "$resp" in *'"traffic_enabled":true'*) traffic=1 ;; *) traffic=0 ;; esac
  detail="$(printf '%s' "$resp" | sed -n 's/.*"sync_detail":"\([a-z]*\)".*/\1/p')"
  case "$resp" in *'"recheck_country":true'*) recheck=1 ;; *) recheck=0 ;; esac
  # 面板回送的 timezone 一律忽略：时间固定 UTC，不做选择。
  mkdir -p "$INSTALL_DIR"
  printf 'PAUSED=%s\nSITE_ENABLED=%s\nDEV_ENABLED=%s\nTRAFFIC_ENABLED=%s\nSYNC_DETAIL=%s\nRECHECK_COUNTRY=%s\n' \
    "$paused" "$site" "$dev" "$traffic" "${detail:-summary}" "$recheck" > "$CACHE"
  # 自动分配的开发项目（内置精选池，面板下发，不用手动输入）：
  # 从同步回送 JSON 里提取 name|repo_url 存本地，定时任务照它跑。
  printf '%s' "$resp" | grep -o '"name":"[^"]*","repo_url":"[^"]*"' \
    | sed 's/"name":"//; s/","repo_url":"/|/; s/"$//' > "$DEV_PROJECTS_FILE.tmp" 2>/dev/null || true
  [ -s "$DEV_PROJECTS_FILE.tmp" ] && mv "$DEV_PROJECTS_FILE.tmp" "$DEV_PROJECTS_FILE" || rm -f "$DEV_PROJECTS_FILE.tmp"
}

# ---------- 本地定时任务（静默运行，不联系面板）----------
# 由 systemd timer 在本地触发（见 install_units），节奏按 UTC 白天，
# 带随机延迟错开各台机器。任务只认已知类型，绝不执行任意命令；
# 正式布置/编译/备份逻辑在下一版实现，骨架只记录结果进队列。

# 开发任务全自动：面板自动分配的精选项目，增量拉取（浅克隆/快进）、
# 真编译/测试、打包并算校验，结果进队列同步回面板。单线程、低优先级，
# AMD 1GB 也不爆内存；工具链没装就如实记录跳过，不假装成功。
run_dev_projects() {
  [ -s "$DEV_PROJECTS_FILE" ] || { echo "还没拿到自动分配项目，下次同步后开始"; return 0; }
  command -v git >/dev/null 2>&1 || { echo "未装 git，开发任务跳过"; return 1; }
  mkdir -p "$DEV_DIR"
  local ok=0 fail=0 name url dir
  while IFS='|' read -r name url; do
    [ -n "$name" ] && [ -n "$url" ] || continue
    case "$url" in https://github.com/*) ;; *) echo "跳过非 GitHub 地址 $name"; continue;; esac
    dir="$DEV_DIR/$name"
    if [ -d "$dir/.git" ]; then
      git -C "$dir" pull --ff-only --depth 1 >/dev/null 2>&1 || { echo "$name 增量拉取失败"; fail=$((fail+1)); continue; }
    else
      git clone --depth 1 "$url" "$dir" >/dev/null 2>&1 || { echo "$name 克隆失败"; fail=$((fail+1)); continue; }
    fi
    local built="拉取完成"
    if [ -f "$dir/go.mod" ] && command -v go >/dev/null 2>&1; then
      (cd "$dir" && GOFLAGS=-mod=mod GOMAXPROCS=1 timeout 900 nice -n 10 go build ./... ) >/dev/null 2>&1 && built="Go 编译成功" || built="Go 编译失败"
    elif [ -f "$dir/package.json" ] && command -v npm >/dev/null 2>&1; then
      (cd "$dir" && timeout 900 nice -n 10 npm test --silent) >/dev/null 2>&1 && built="Node 测试成功" || built="Node 测试失败/无测试"
    elif [ -f "$dir/pyproject.toml" ] || [ -f "$dir/setup.py" ]; then
      (cd "$dir" && timeout 600 nice -n 10 python3 -m compileall -q .) >/dev/null 2>&1 && built="Python 编译检查成功" || built="Python 编译检查失败"
    elif [ -f "$dir/Cargo.toml" ] && command -v cargo >/dev/null 2>&1; then
      (cd "$dir" && timeout 1200 nice -n 10 cargo build -j 1) >/dev/null 2>&1 && built="Rust 编译成功" || built="Rust 编译失败"
    elif [ -f "$dir/Makefile" ]; then
      (cd "$dir" && timeout 900 nice -n 10 make -j1) >/dev/null 2>&1 && built="Make 编译成功" || built="Make 编译失败"
    fi
    tar -czf "$DEV_DIR/$name.tar.gz" -C "$DEV_DIR" "$name" 2>/dev/null \
      && echo "$name $built，已打包 $(sha256sum "$DEV_DIR/$name.tar.gz" 2>/dev/null | cut -c1-12)" \
      || echo "$name $built，打包失败"
    case "$built" in *失败*) fail=$((fail+1));; *) ok=$((ok+1));; esac
  done < "$DEV_PROJECTS_FILE"
  echo "开发任务完成：成功 $ok，失败 $fail"
  [ "$fail" -eq 0 ]
}
run_task() {
  local type="$1"
  case "$type" in
    site_check)
      if [ -s "$SITE_DIR/index.html" ]; then echo "网站自检：文件存在 $SITE_DIR/index.html"
      else echo "网站自检：还没布置（无 index.html）"; return 1; fi ;;
    dev_build)   run_dev_projects ;;
    traffic_job) run_traffic_job ;;
    *) echo "未知任务类型，拒绝执行：$type"; return 1 ;;
  esac
}

run_local_tasks() {
  load_cache
  # 定时触发时先过窗口检查：UTC 凌晨睡觉时间不开始任何任务
  # （比如机器半夜重启补触发、时钟漂移）。菜单里手动选 2 是
  # 你亲自点的，不拦。
  if [ "${1:-}" != "manual" ] && ! in_task_window; then
    echo "现在是 UTC $(utc_now)，不在白天任务窗口（UTC 07:00~22:00），本次不运行。"
    return 0
  fi
  load_conf
  if [ "$PAUSED" = "1" ]; then
    echo "面板已暂停（上次同步得知），本地不开始新任务。"
    return 0
  fi
  local ran=0 type
  for type in site_check dev_build traffic_job; do
    # 硬截止：22:30 UTC 后不再开始下一项，长任务不拖进凌晨
    # （单次任务上限 ${MAX_TASK_MINUTES} 分钟，正式执行逻辑用
    # timeout 强制，骨架任务瞬间完成，只做开始前检查）。
    if past_cutoff; then
      echo "已过 22:30 UTC 硬截止，剩余任务今天不再开始。"
      break
    fi
    case "$type" in
      site_check)  [ "$SITE_ENABLED" = "1" ] || continue ;;
      dev_build)   [ "$DEV_ENABLED" = "1" ] || continue ;;
      traffic_job) [ "$TRAFFIC_ENABLED" = "1" ] || continue ;;
    esac
    if run_task "$type"; then
      queue_result "{\"id\":\"\",\"ok\":true,\"result\":\"$type done $(beijing_now)\"}"
    else
      queue_result "{\"id\":\"\",\"ok\":false,\"result\":\"$type failed $(beijing_now)\"}"
    fi
    ran=$((ran + 1))
  done
  echo "本地任务跑完 $ran 项（UTC 月账期 $(utc_month_key)），现在同步一次送结果。"
  sync_once task_end || true
}

# 本地定时器：systemd timer 每天在 UTC 白天 5 个时点触发本地任务
# （UTC 07:30/10:30/13:30/16:30/19:30，OnCalendar 固定 UTC，
# 不分区域时区）。RandomizedDelaySec 最多再延迟 30 分钟错开各台，
# 最晚 20:00 UTC 启动，溢不进凌晨。不开 Persistent：错过的时点
# 不补跑，免得半夜开机补触发；run_local_tasks 里还有窗口检查兜底。
# 触发本身不产生网络请求，只有任务结束后的 sync_once 联系面板一次。
install_units() {
  mkdir -p "$SYSTEMD_DIR" 2>/dev/null || true
  command -v systemctl >/dev/null 2>&1 || { echo "没有 systemd，跳过定时器安装（可用 cron 调 run-local）。"; return 0; }
  cat > "$SYSTEMD_DIR/idle-agent.service" <<EOF
[Unit]
Description=Oracle idle agent local tasks
[Service]
Type=oneshot
ExecStart=$INSTALL_DIR/idle-agent.sh run-local
EOF
  cat > "$SYSTEMD_DIR/idle-agent.timer" <<EOF
[Unit]
Description=Run idle agent local tasks in UTC daytime only
[Timer]
OnCalendar=*-*-* 07:30:00 UTC
OnCalendar=*-*-* 10:30:00 UTC
OnCalendar=*-*-* 13:30:00 UTC
OnCalendar=*-*-* 16:30:00 UTC
OnCalendar=*-*-* 19:30:00 UTC
RandomizedDelaySec=1800
Persistent=false
[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload 2>/dev/null || true
  systemctl enable --now idle-agent.timer 2>/dev/null || true
  echo "本地定时器已安装：每天 UTC 白天 5 个时点跑本地任务（UTC 07:30~19:30，带随机延迟，UTC 凌晨不运行），平时静默。"
}

# ---------- 升级小管家（旧版救活入口）----------
# 旧版小管家（v1.0.11 之前）不认面板回送的 agent_version 和布置
# 命令，手动 sync 也不会布置，面板那边改什么都救不了它。救活办法
# 是在机器上跑面板「立即布置」给的那一行：从面板下载最新小管家，
# 用 --upgrade-existing 运行。它保留现有 agent.conf（面板地址+
# 令牌不用重填）、备份旧脚本、校验后替换、刷新定时器，然后立刻
# 同步一次——排队的布置任务就在这次同步里执行并回传结果。
upgrade_existing() {
  load_conf
  if [ -z "$PANEL_URL" ] || [ -z "$AGENT_TOKEN" ]; then
    echo "升级失败：没找到现有配置 $CONF（面板地址/令牌）。请回面板重新添加这台机器，运行新的安装命令。"
    return 1
  fi
  mkdir -p "$INSTALL_DIR"
  local tmp="$INSTALL_DIR/idle-agent.sh.new" remote
  echo "正在从面板下载最新小管家（保留现有令牌，不用重新填写）…"
  curl -fsSL --max-time 30 "$PANEL_URL/agent/idle-agent.sh" -o "$tmp" || {
    echo "升级失败：下载新版小管家失败，检查这台机器能不能访问面板地址后重试。"; return 1; }
  remote="$(sed -n 's/^VERSION="\([^"]*\)".*/\1/p' "$tmp" | head -1)"
  if ! bash -n "$tmp" 2>/dev/null || [ -z "$remote" ]; then
    rm -f "$tmp"; echo "升级失败：下载到的小管家脚本校验不过，已保留旧版。"; return 1
  fi
  [ -f "$INSTALL_DIR/idle-agent.sh" ] && cp "$INSTALL_DIR/idle-agent.sh" "$INSTALL_DIR/idle-agent.sh.bak" 2>/dev/null || true
  mv "$tmp" "$INSTALL_DIR/idle-agent.sh"; chmod +x "$INSTALL_DIR/idle-agent.sh"
  echo "小管家已升级到 $remote，现在立刻同步一次，排队的布置任务会直接执行。"
  IDLE_AGENT_UPGRADED=1 exec "$INSTALL_DIR/idle-agent.sh" sync
}
self_upgrade() { upgrade_existing; }

# ---------- 一键卸载 ----------
uninstall_all() {
  echo "将删除小管家程序、配置、本地队列和定时器（不影响网站文件和你的数据）。"
  printf '确认卸载？输入 yes 继续：'
  read -r ans
  [ "$ans" = "yes" ] || { echo "已取消"; return 0; }
  systemctl disable --now idle-agent.timer idle-site.service idle-tunnel.service 2>/dev/null || true
  rm -f "$SYSTEMD_DIR/idle-agent.service" "$SYSTEMD_DIR/idle-agent.timer" "$SYSTEMD_DIR/idle-site.service" "$SYSTEMD_DIR/idle-tunnel.service"
  systemctl daemon-reload 2>/dev/null || true
  rm -rf "$INSTALL_DIR"
  echo "已卸载。"
}

install_self() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --panel) PANEL_URL="$2"; shift 2 ;;
      --token) AGENT_TOKEN="$2"; shift 2 ;;
      *) shift ;;
    esac
  done
  save_conf
  # 两种装法都要落到同一个文件：本地文件运行时复制自己；
  # curl 管道运行时 $0 是 bash、没有文件可复制，改从面板下载同一份脚本。
  if [ "$0" != "bash" ] && [ -f "$0" ] && head -n 1 "$0" 2>/dev/null | grep -q 'bash'; then
    cp "$0" "$INSTALL_DIR/idle-agent.sh"
  else
    curl -fsSL "$PANEL_URL/agent/idle-agent.sh" -o "$INSTALL_DIR/idle-agent.sh"
  fi
  chmod +x "$INSTALL_DIR/idle-agent.sh"
  load_cache
  install_units
  echo "已安装小管家 $VERSION，面板：$PANEL_URL，令牌：$(mask_token)"
  echo "现在注册同步一次，确认面板能看到这台机器；之后本地静默跑任务，任务结束才同步。"
  sync_once install || true
}

show_status() {
  load_conf; load_cache
  echo "版本：$VERSION"
  echo "面板：${PANEL_URL:-未配置}"
  echo "令牌：$(mask_token)"
  echo "架构：$(detect_arch)  CPU：$(detect_cpu) 核  内存：$(detect_ram_mb) MB"
  echo "系统：$(detect_os_pretty)（内核 $(detect_kernel)）"
  load_ip_cache
  echo "公网 IP 国家：${CACHED_COUNTRY:-未识别到，面板按未确定处理}（上次检查 ${CACHED_CHECKED_AT:-未检查} 北京时间；普通同步不查 IP；换 IP 后点面板按钮或菜单更新 IP 记录）"
  echo "状态：$([ "$PAUSED" = "1" ] && echo '已暂停（面板总开关）' || echo '本地任务运行中')"
  echo "开关（上次同步的配置）：网站 $SITE_ENABLED / 开发 $DEV_ENABLED / 流量 $TRAFFIC_ENABLED"
  echo "今天已同步 $(syncs_today)/$MAX_SYNCS_PER_DAY 次；本地待送结果 $( [ -s "$QUEUE" ] && wc -l < "$QUEUE" || echo 0 ) 条"
  echo "北京时间：$(beijing_now)；UTC：$(utc_now)"
  echo "任务窗口：固定 UTC 白天 07:30~20:00 启动（北京时间 15:30~次日 04:00），UTC 凌晨 00:00~07:00 不运行"
  echo "流量账期 UTC 月：$(utc_month_key)（北京时间每月 1 日 08:00 重置）"
}

menu() {
  while true; do
    echo
    echo "==== Oracle实例闲置管家 小管家 $VERSION ===="
    show_status
    echo "1) 立即同步一次（送结果、取配置）"
    echo "2) 现在跑一次本地任务"
    echo "3) 我换了IP，更新IP记录"
    echo "4) 检查自动升级"
    echo "5) 一键卸载"
    echo "0) 退出"
    printf '请选择：'
    read -r choice
    case "$choice" in
      1) sync_once manual ;;
      2) run_local_tasks manual ;;
      3) sync_once manual recheck ;;
      4) self_upgrade ;;
      5) uninstall_all; break ;;
      0) break ;;
      *) echo "无效选择" ;;
    esac
  done
}

[ -n "${IDLE_AGENT_LIB:-}" ] && return 0 2>/dev/null
case "${1:-menu}" in
  --upgrade-existing) upgrade_existing ;;
  --panel|--token) install_self "$@" ;;
  sync) load_conf; sync_once manual ;;
  recheck-country) load_conf; sync_once manual recheck ;;
  run-local) run_local_tasks ;;
  status) show_status ;;
  upgrade) self_upgrade ;;
  uninstall) uninstall_all ;;
  menu) menu ;;
  *) echo "用法：$0 [menu|sync|recheck-country|run-local|status|upgrade|uninstall|--upgrade-existing]"; exit 1 ;;
esac

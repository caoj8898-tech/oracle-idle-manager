#!/usr/bin/env bash
# Oracle实例闲置管家 — 实例小管家
# 全自动运行，不用手动同步：
#   1) 轻量签到定时器按面板下发间隔（精细 2 分钟/均衡 5 分钟/
#      省额度 15 分钟，台数多自动放大）联系面板，取排队命令和
#      最新配置并立即执行、回送结果；
#   2) 本地任务定时器按 UTC 白天计划跑任务，结束完整同步一次
#      送流量计数和运行快照；3) 安装注册时同步一次。
# 同步/签到失败时结果留在本地队列，下一次签到一起带上。
# 不刷假流量、不来回传文件凑数、不随机克隆热门仓库。
set -u

VERSION="v1.0.32"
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
RT_STATE_FILE="$INSTALL_DIR/real-traffic.state"
METRIC_NET_STATE="$INSTALL_DIR/metric-net.state" # 网速采样基线 rx tx epoch 上次上行 上次下行 # 真实流量优先：上次采样基线/最近真实流量时间/暂停状态
OWN_TASK_FLAG="$INSTALL_DIR/own-task.running" # 自有开发/流量任务运行标记（其流量不算真实流量）
PROC_NET_DEV="${IDLE_PROC_NET_DEV:-/proc/net/dev}"
SYSTEMD_DIR="${IDLE_SYSTEMD_DIR:-/etc/systemd/system}"
PANEL_URL=""
AGENT_TOKEN=""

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
PAUSED=0; SITE_ENABLED=1; DEV_ENABLED=1; TRAFFIC_ENABLED=1; SYNC_DETAIL="summary"; RECHECK_COUNTRY=0; CHECKIN_MINUTES=5; TRAFFIC_TODAY_BUDGET_GB=0; TRAFFIC_MONTH_TARGET_GB=0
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
  case "$CACHED_PUBLIC_IP" in 0.*|10.*|127.*|192.168.*|*[!0-9.]*) CACHED_PUBLIC_IP="" ;; esac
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

# ---------- 真实流量优先（节点/网站有人用时让路）----------
# 每次签到按间隔采样网卡累计字节算平均速率；本地任务开始前再
# 短探一次即时速率。非自有任务流量超过阈值（默认 1 Mbps）就
# 判定有真实流量（节点转发/网站访问等），暂停计划的开发/流量
# 任务；真实流量停止后还要安静满 30 分钟才恢复，期间再超阈值
# 重新计时。自有任务流量靠标记区分：任务运行期间采样只更新
# 基线不判定，任务结束把基线重置到结束时刻计数，任务自己产生
# 的流量不会被误判成真实流量。网站自检/签到/同步不受影响。
RT_THRESHOLD_MBPS="${IDLE_REAL_TRAFFIC_MBPS:-1}"
RT_QUIET_SEC=1800
RT_PAUSED=0; RT_MBPS="0"; RT_LAST_REAL=0; RT_RESUME_AT=0
now_epoch() { echo "${IDLE_NOW_EPOCH:-$(date +%s)}"; }
rt_load_state() { # 输出: 上次rx 上次tx 上次采样epoch 最近真实epoch 暂停标记
  local a="" b="" c="" d="" e=""
  [ -f "$RT_STATE_FILE" ] && read -r a b c d e < "$RT_STATE_FILE" || true
  echo "${a:-0} ${b:-0} ${c:-0} ${d:-0} ${e:-0}"
}
rt_save_state() { # rt_save_state rx tx ts last_real paused
  mkdir -p "$INSTALL_DIR"
  printf '%s %s %s %s %s\n' "$1" "$2" "$3" "$4" "$5" > "$RT_STATE_FILE"
  RT_LAST_REAL="$4"; RT_PAUSED="$5"
  if [ "$5" = "1" ]; then RT_RESUME_AT=$(( $4 + RT_QUIET_SEC )); else RT_RESUME_AT=0; fi
}
# 采样一次并更新状态。判定口径与面板 logic.js realTrafficDecision 一致。
real_traffic_sample() {
  local rx tx now lrx ltx lts last_real paused inc dt
  read -r rx tx <<EOF
$(net_counters)
EOF
  rx="${rx:-0}"; tx="${tx:-0}"; now="$(now_epoch)"
  read -r lrx ltx lts last_real paused <<EOF
$(rt_load_state)
EOF
  RT_MBPS="0"
  if [ -f "$OWN_TASK_FLAG" ]; then
    # 自有任务在跑：只挪基线，不判定（任务流量不是真实流量）。
    rt_save_state "$rx" "$tx" "$now" "$last_real" "$paused"; return 0
  fi
  if [ "${lts:-0}" -gt 0 ] 2>/dev/null && [ "$now" -gt "$lts" ] 2>/dev/null; then
    dt=$((now - lts))
    if [ "$rx" -ge "$lrx" ] 2>/dev/null; then inc=$((rx - lrx)); else inc=$rx; fi
    if [ "$tx" -ge "$ltx" ] 2>/dev/null; then inc=$((inc + tx - ltx)); else inc=$((inc + tx)); fi
    RT_MBPS="$(awk -v b="$inc" -v dt="$dt" 'BEGIN{printf "%.3f", b*8/dt/1000000}')"
    if [ "$dt" -lt 60 ] && [ "${RT_FORCE_JUDGE:-0}" != "1" ]; then
      # 间隔太短（签到后紧跟同步等）速率噪声大：不判定、不挪基线，
      # 流量攒到下一次采样一起算；只检查安静满30分钟恢复。
      if [ "$paused" = "1" ] && [ "$last_real" -gt 0 ] 2>/dev/null \
         && [ $((now - last_real)) -ge "$RT_QUIET_SEC" ]; then paused=0; fi
      rt_save_state "$lrx" "$ltx" "$lts" "$last_real" "$paused"; return 0
    fi
    if awk -v m="$RT_MBPS" -v t="$RT_THRESHOLD_MBPS" 'BEGIN{exit !(m>t)}'; then
      last_real="$now"; paused=1
    elif [ "$paused" = "1" ] && [ $((now - last_real)) -ge "$RT_QUIET_SEC" ]; then
      paused=0
    fi
  elif [ "$paused" = "1" ] && [ "$last_real" -gt 0 ] 2>/dev/null \
       && [ $((now - last_real)) -ge "$RT_QUIET_SEC" ]; then
    paused=0
  fi
  rt_save_state "$rx" "$tx" "$now" "$last_real" "$paused"
}
# 本地任务开始前短探即时速率（默认 5 秒窗口）：签到间隔平均
# 可能漏掉刚开始的真实流量，探一次再决定跑不跑计划任务。
real_traffic_probe() {
  local probe="${IDLE_RT_PROBE_SEC:-5}"
  real_traffic_sample
  [ "$RT_PAUSED" = "1" ] && return 0
  case "$probe" in ''|*[!0-9]*) probe=5 ;; esac
  [ "$probe" -gt 0 ] || return 0
  sleep "$probe"
  RT_FORCE_JUDGE=1 real_traffic_sample
}
# 计划任务闸门：暂停中返回 1（不跑开发/流量任务）。
real_traffic_gate() {
  real_traffic_probe
  [ "$RT_PAUSED" != "1" ]
}
own_task_begin() { mkdir -p "$INSTALL_DIR"; : > "$OWN_TASK_FLAG"; }
own_task_end() {
  rm -f "$OWN_TASK_FLAG"
  # 基线重置到任务结束计数：任务流量不进真实流量判定。
  local rx tx lrx ltx lts last_real paused
  read -r rx tx <<EOF
$(net_counters)
EOF
  read -r lrx ltx lts last_real paused <<EOF
$(rt_load_state)
EOF
  rt_save_state "${rx:-0}" "${tx:-0}" "$(now_epoch)" "$last_real" "$paused"
}
rt_report_json() { # 同步/签到上报字段（面板详情显示暂停状态）
  echo "\"real_traffic_paused\":$([ "$RT_PAUSED" = "1" ] && echo true || echo false),\"real_traffic_mbps\":${RT_MBPS:-0},\"real_traffic_resume_at\":${RT_RESUME_AT:-0},\"last_real_traffic_at\":${RT_LAST_REAL:-0}"
}

# 流量任务（真实大任务，预算驱动）：镜像同步公开软件包/数据集到
# 本机缓存、校验完整性、生成分发索引供网站对外提供下载（产物分发
# 缓存），并校验开发产物/备份包。单次量 = 今日预算按剩余窗口分摊，
# 限速 15~40Mbps 随机，时长随预算缩放；真实流量优先闸门在
# run_local_tasks 已判定，CPU 经 dev_run 限 50%。不来回传同一文件：
# 每个源文件只同步一次、校验后留缓存，缓存超上限删最旧。
MIRROR_SOURCES="
linux-kernel|https://mirrors.edge.kernel.org/pub/linux/kernel/v6.x/linux-6.12.8.tar.xz
python-src|https://www.python.org/ftp/python/3.13.1/Python-3.13.1.tgz
node-src|https://nodejs.org/dist/v22.13.0/node-v22.13.0.tar.gz
go-src|https://go.dev/dl/go1.23.4.src.tar.gz
gcc-src|https://mirrors.edge.kernel.org/pub/gcc/releases/gcc-14.2.0/gcc-14.2.0.tar.xz
cifar10|https://www.cs.toronto.edu/~kriz/cifar-10-python.tar.gz
cifar100|https://www.cs.toronto.edu/~kriz/cifar-100-python.tar.gz
imdb|https://ai.stanford.edu/~amaas/data/sentiment/aclImdb_v1.tar.gz
osm-gb|https://download.geofabrik.de/europe/great-britain-latest.osm.pbf
osm-de|https://download.geofabrik.de/europe/germany-latest.osm.pbf
osm-fr|https://download.geofabrik.de/europe/france-latest.osm.pbf
osm-jp|https://download.geofabrik.de/asia/japan-latest.osm.pbf
ubuntu-iso|https://releases.ubuntu.com/24.04.1/ubuntu-24.04.1-live-server-amd64.iso
debian-iso|https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/debian-12.9.0-amd64-netinst.iso
"
traffic_session_plan() { # 输出: 本次目标字节 限速Mbps 预计分钟
  awk -v b="${TRAFFIC_TODAY_BUDGET_GB:-0}" -v done="${1:-0}" -v hour="$(TZ=UTC date '+%H' | sed 's/^0//')" \
      -v seed="$(TZ=UTC date '+%j%H')" 'BEGIN{
    wins=0; split("7 10 13 16 19",w," "); for(i in w) if(hour<=w[i]+1) wins++;
    if(wins<1) wins=1;
    remain=b*1e9-done; if(remain<0) remain=0;
    target=remain/wins;
    speed=15+((seed*37)%250)/10; # 15~40 随机
    mins=target*8/(speed*1e6)/60;
    printf "%d %.1f %d", target, speed, mins }'
}
run_traffic_job() {
  mkdir -p "$INSTALL_DIR/cache/mirror"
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
  # 今日已同步量（UTC 日），预算为 0（达月目标）只做校验不拉大文件
  local day state done=0
  day="$(TZ=UTC date '+%Y-%m-%d')"; state="$INSTALL_DIR/traffic-today.state"
  [ -f "$state" ] && read -r sday done < "$state" || true
  [ "${sday:-}" = "$day" ] || done=0
  local target speed mins
  read -r target speed mins <<EOF
$(traffic_session_plan "$done")
EOF
  local got=0 synced=0 rate
  rate="$(awk -v s="$speed" 'BEGIN{printf "%d", s*125000}')"
  if [ "${target:-0}" -gt 1048576 ] 2>/dev/null && command -v curl >/dev/null 2>&1; then
    local total_src offset i=0 name url file before after
    total_src="$(printf '%s\n' "$MIRROR_SOURCES" | grep -c '|')"
    offset=$(( $(TZ=UTC date '+%j') % total_src ))
    while IFS='|' read -r name url; do
      [ -n "$name" ] || continue
      i=$((i+1)); [ $(( (i+offset) % total_src )) -lt "$offset" ] && continue
      [ "$got" -ge "$target" ] && break
      file="$INSTALL_DIR/cache/mirror/$name-$(basename "$url")"
      [ -s "$file" ] && continue # 已镜像过不重复拉
      case "$name" in osm-*) ;; *) grep -qx "$name" "$INSTALL_DIR/cache/mirror/.manifest" 2>/dev/null && continue ;; esac
      before="$(net_counters | awk '{print $1}')"
      # 限速+时长上限（预计分钟+10 缓冲，单次不超 150 分钟硬截止内）
      dev_run $(( (mins+10)*60 > 9000 ? 9000 : (mins+10)*60 )) \
        curl -fsSL --limit-rate "$rate" --max-filesize "$((target-got+67108864))" \
        -o "$file.part" "$url" 2>/dev/null || true
      if [ -s "$file.part" ]; then
        mv "$file.part" "$file"; synced=$((synced+1))
        sha256sum "$file" >> "$INSTALL_DIR/cache/mirror/SHA256SUMS" 2>/dev/null || true
        echo "$name" >> "$INSTALL_DIR/cache/mirror/.manifest"
      else rm -f "$file.part"; fi
      after="$(net_counters | awk '{print $1}')"
      got=$(( got + after - before ))
    done <<EOF
$MIRROR_SOURCES
EOF
    done=$((done+got)); printf '%s %s\n' "$day" "$done" > "$state"
    # 缓存上限 8GB：删最旧，防 50G 盘爆
    while [ "$(du -sm "$INSTALL_DIR/cache/mirror" 2>/dev/null | awk '{print $1}')" -gt 8192 ] 2>/dev/null; do
      oldest="$(ls -t "$INSTALL_DIR/cache/mirror" | tail -1)"; [ -n "$oldest" ] || break
      rm -f "$INSTALL_DIR/cache/mirror/$oldest"
    done
    # 分发索引：网站 /downloads/ 对外提供缓存与产物下载（出站分发）
    if [ -d "$SITE_DIR" ]; then
      mkdir -p "$SITE_DIR/downloads"
      cp -f "$INSTALL_DIR/cache/artifacts.tar.gz" "$SITE_DIR/downloads/" 2>/dev/null || true
      { echo "<!doctype html><meta charset=utf-8><title>Downloads</title><h1>Package & dataset cache</h1><ul>";
        for f in "$INSTALL_DIR/cache/mirror"/*; do [ -f "$f" ] && echo "<li>$(basename "$f") $(wc -c < "$f") bytes</li>"; done;
        echo "</ul>"; } > "$SITE_DIR/downloads/index.html" 2>/dev/null || true
    fi
  fi
  local sz=0; [ -f "$INSTALL_DIR/cache/artifacts.tar.gz" ] && sz=$(wc -c < "$INSTALL_DIR/cache/artifacts.tar.gz")
  echo "流量任务完成：镜像同步 $synced 个源、本次入站约 $got 字节（目标 $target 字节，限速 ${speed}Mbps，预计约 ${mins} 分钟），校验开发产物 $n 个，缓存包 $sz 字节；今日预算 ${TRAFFIC_TODAY_BUDGET_GB:-0} GB / 月目标 ${TRAFFIC_MONTH_TARGET_GB:-0} GB，今日累计同步 $done 字节；出站靠网站分发下载，网卡真实计数上报"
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
detect_disk_gb() { # 输出 "已用 整盘总量"（GB）：已用取根分区，整盘取 lsblk 最大 disk 字节/1e9（规格值，如 50），读不到回退根分区总量
  used=$(df -k / 2>/dev/null | awk 'NR==2{printf "%.1f", $3/1048576}')
  total=$(lsblk -b -dn -o SIZE,TYPE 2>/dev/null | awk '$2=="disk" && $1>m{m=$1} END{if(m) printf "%.1f", m/1000000000}')
  [ -z "$total" ] && total=$(df -k / 2>/dev/null | awk 'NR==2{printf "%.1f", $2/1048576}')
  echo "$used $total"
}
detect_load_avg() { awk '{print $1}' /proc/loadavg 2>/dev/null; }
detect_uptime_days() { awk '{printf "%.1f", $1/86400}' /proc/uptime 2>/dev/null; }
net_rate_mbps() { # 输出 "上行Mbps 下行Mbps"：两次签到间网卡差分；间隔太短沿用上次
  mkdir -p "$INSTALL_DIR"
  local rx tx now lrx ltx lts lup ldown up down
  read -r rx tx <<EOF
$(net_counters)
EOF
  rx="${rx:-0}"; tx="${tx:-0}"; now="$(now_epoch)"
  lrx=0; ltx=0; lts=0; lup=0; ldown=0
  [ -f "$METRIC_NET_STATE" ] && read -r lrx ltx lts lup ldown < "$METRIC_NET_STATE" || true
  up="${lup:-0}"; down="${ldown:-0}"
  if [ "${lts:-0}" -gt 0 ] 2>/dev/null && [ $((now-lts)) -ge 20 ] 2>/dev/null; then
    local dt=$((now-lts)) drx dtx
    if [ "$rx" -ge "$lrx" ] 2>/dev/null; then drx=$((rx-lrx)); else drx=$rx; fi
    if [ "$tx" -ge "$ltx" ] 2>/dev/null; then dtx=$((tx-ltx)); else dtx=$tx; fi
    up="$(awk -v b="$dtx" -v dt="$dt" 'BEGIN{printf "%.3f", b*8/dt/1000000}')"
    down="$(awk -v b="$drx" -v dt="$dt" 'BEGIN{printf "%.3f", b*8/dt/1000000}')"
    printf '%s %s %s %s %s\n' "$rx" "$tx" "$now" "$up" "$down" > "$METRIC_NET_STATE"
  elif [ "${lts:-0}" -eq 0 ] 2>/dev/null; then
    printf '%s %s %s 0 0\n' "$rx" "$tx" "$now" > "$METRIC_NET_STATE"
  fi
  echo "$up $down"
}
metrics_json() { # 运行情况采样（签到/同步共用）：当前值，面板算最近1小时平均
  local cpu_pct mem_used disk_used disk_total load_avg uptime_days net_up net_down
  cpu_pct="$(detect_cpu_percent)"; mem_used="$(detect_mem_used_mb)"
  read -r disk_used disk_total <<EOF
$(detect_disk_gb)
EOF
  load_avg="$(detect_load_avg)"; uptime_days="$(detect_uptime_days)"
  read -r net_up net_down <<EOF
$(net_rate_mbps)
EOF
  echo "\"cpu_percent\":${cpu_pct:-null},\"mem_used_mb\":${mem_used:-null},\"disk_used_gb\":${disk_used:-null},\"disk_total_gb\":${disk_total:-null},\"load_avg\":${load_avg:-null},\"uptime_days\":${uptime_days:-null},\"net_up_mbps\":${net_up:-0},\"net_down_mbps\":${net_down:-0}"
}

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


# 定时器状态上报 + 每次同步/升级都确保定时器已安装启用。
# 旧版升级路径曾经只换脚本不装定时器，机器就一直不跑任务；
# 现在 sync 入口先 ensure_timer，缺了自动补装并 enable --now。
LAST_TASK_FILE="$INSTALL_DIR/last-task.txt"
timer_field() { # timer_field 属性名
  systemctl show idle-agent.timer -p "$1" --value 2>/dev/null | head -1
}
timer_enabled() {
  command -v systemctl >/dev/null 2>&1 || { echo null; return; }
  case "$(systemctl is-enabled idle-agent.timer 2>/dev/null)" in
    enabled|enabled-runtime) echo true ;; *) echo false ;;
  esac
}
ensure_timer() {
  [ "$(id -u)" = "0" ] || return 0
  command -v systemctl >/dev/null 2>&1 || return 0
  load_cache
  if [ "$(systemctl is-enabled idle-agent.timer 2>/dev/null)" != "enabled" ] \
     || [ ! -f "$SYSTEMD_DIR/idle-agent.timer" ] \
     || [ "$(systemctl is-enabled idle-agent-checkin.timer 2>/dev/null)" != "enabled" ] \
     || [ ! -f "$SYSTEMD_DIR/idle-agent-checkin.timer" ] \
     || ! grep -q "OnUnitInactiveSec=${CHECKIN_MINUTES:-5}min" "$SYSTEMD_DIR/idle-agent-checkin.timer" 2>/dev/null; then
    install_units >/dev/null 2>&1 || true
  fi
  systemctl enable --now idle-agent.timer idle-agent-checkin.timer >/dev/null 2>&1 || true
}
# 防签到/同步/本地任务同时跑互相踩队列：抢不到锁就跳过这一轮，
# 下一轮签到自然会处理。递归补报时已持锁，不重复抢。
acquire_lock() {
  [ -n "${IDLE_LOCK_HELD:-}" ] && return 0
  command -v flock >/dev/null 2>&1 || return 0
  mkdir -p "$INSTALL_DIR"
  exec 9>"$INSTALL_DIR/agent.lock" || return 0
  flock -n 9 || return 1
  IDLE_LOCK_HELD=1; export IDLE_LOCK_HELD
}
site_version_local() {
  local v=""; [ -f "$SITE_DIR/.site-version" ] && v="$(tr -dc '0-9' < "$SITE_DIR/.site-version")"
  echo "${v:-0}"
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
  acquire_lock || { echo "小管家正忙（签到/任务执行中），这次跳过，下一轮签到会自动处理。"; return 0; }
  ensure_timer
  load_conf
  [ -n "$PANEL_URL" ] && [ -n "$AGENT_TOKEN" ] || { echo "还没配置面板地址和令牌，先运行安装。"; return 1; }
  # 不再设每日同步上限：手动同步和命令结果补报随时能送，
  # 额度由签到间隔（按台数自动放大）+ 面板全局硬上限控制。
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
  local net_up net_down
  read -r net_up net_down <<EOF
$(net_rate_mbps)
EOF
  load_cache
  local recheck_done=0
  PUBLIC_IP=""; IP_CHANGED=0; COUNTRY_CHECK_OK=0
  load_ip_cache; DETECTED_COUNTRY="$CACHED_COUNTRY"
  if [ "$event" = "install" ] || [ "$want_recheck" = "recheck" ] || [ "$RECHECK_COUNTRY" = "1" ]; then check_public_ip_country; recheck_done=1; fi
  real_traffic_sample
  results="$(queued_results_json)"
  body="{\"event\":\"$event\",\"agent_version\":\"$VERSION\",\"arch\":\"$arch\",\"cpu_cores\":$cpu,\"ram_mb\":$ram,\"os_pretty\":\"$os_pretty\",\"kernel\":\"$kernel\",\"detected_country\":\"$DETECTED_COUNTRY\",\"public_ip\":\"$PUBLIC_IP\",\"ip_changed\":$([ "$IP_CHANGED" = 1 ] && echo true || echo false),\"country_check_ok\":$([ "$COUNTRY_CHECK_OK" = 1 ] && echo true || echo false),\"country_recheck_done\":$([ "$recheck_done" = 1 ] && echo true || echo false),\"today_up_gb\":$up,\"today_down_gb\":$down,\"month_out_gb\":$month,\"cpu_percent\":${cpu_pct:-null},\"mem_used_mb\":${mem_used:-null},\"disk_used_gb\":${disk_used:-null},\"disk_total_gb\":${disk_total:-null},\"load_avg\":${load_avg:-null},\"uptime_days\":${uptime_days:-null},\"net_up_mbps\":${net_up:-0},\"net_down_mbps\":${net_down:-0},\"utc_month\":\"$(utc_month_key)\",\"site_version\":$(site_version_local),\"timer_enabled\":$(timer_enabled),\"timer_next_run\":\"$(json_escape "$(timer_field NextElapseUSecRealtime)")\",\"timer_last_run\":\"$(json_escape "$(timer_field LastTriggerUSec)")\",\"last_task_result\":\"$(json_escape "$(cat "$LAST_TASK_FILE" 2>/dev/null)")\",$(rt_report_json),\"task_results\":[$results]}"
  resp="$(curl -fsS -X POST -H "Authorization: Bearer $AGENT_TOKEN" \
    -H 'content-type: application/json' -d "$body" "$PANEL_URL/api/agent/sync")" || {
    echo "同步失败，结果保留在本地队列，本地任务不受影响。"
    return 1
  }
  record_sync
  : > "$QUEUE" 2>/dev/null || true
  apply_config "$resp"
  echo "同步完成（$event，北京时间 $(beijing_now)，今天第 $(syncs_today) 次完整同步；之后签到定时器自动取命令，不用手动同步）。"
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


# 轻量签到：定时器按间隔调用，取排队命令/最新配置并立即执行，
# 结果同轮回送。面板排队布置/改开关后几分钟内自动生效，
# 不用手动同步，也不用等本地任务窗口。
checkin_once() {
  acquire_lock || return 0
  ensure_timer
  load_conf
  [ -n "$PANEL_URL" ] && [ -n "$AGENT_TOKEN" ] || return 0
  local round=0 results body resp
  while [ "$round" -lt 3 ]; do
    round=$((round + 1))
    real_traffic_sample
    results="$(queued_results_json)"
    body="{\"agent_version\":\"$VERSION\",\"site_version\":$(site_version_local),$(metrics_json),$(rt_report_json),\"task_results\":[$results]}"
    resp="$(curl -fsS --max-time 20 -X POST -H "Authorization: Bearer $AGENT_TOKEN" \
      -H 'content-type: application/json' -d "$body" "$PANEL_URL/api/agent/checkin")" || return 0
    : > "$QUEUE" 2>/dev/null || true
    mkdir -p "$INSTALL_DIR"; beijing_now > "$INSTALL_DIR/last-checkin"
    apply_config "$resp"
    maybe_self_upgrade "$resp" || true
    if execute_commands "$resp"; then
      echo "签到取到排队命令并已执行，现在回送结果。"
      continue
    fi
    load_cache
    if [ "$RECHECK_COUNTRY" = "1" ]; then
      echo "签到得知要更新 IP 记录，现在查一次并补报。"
      sync_once manual recheck || true
    fi
    return 0
  done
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
# 网站模板版本：面板据此判断旧站是否要自动重新布置。
SITE_TEMPLATE_VERSION=2
# 完整网站生成：首页/文章列表/文章详情/关于，导航+页脚，响应式。
# 语言感知：中文出中文内容，其它语言导航本地化、正文英文（默认 en-US）。
# 内容是通用技术笔记，不编造人物身份/经历。
generate_site() { # generate_site 模板 标题 语言
  SITE_TITLE="$2" SITE_TEMPLATE="$1" SITE_LANG="$3" SITE_DIR_OUT="$SITE_DIR" SITE_SEED="${SITE_SEED:-0}" \
  SITE_VER="$SITE_TEMPLATE_VERSION" python3 - <<'PYEOF'
import html, os
title=os.environ.get("SITE_TITLE") or "My Site"
template=os.environ.get("SITE_TEMPLATE") or ""
lang=os.environ.get("SITE_LANG") or "en-US"
out=os.environ["SITE_DIR_OUT"]; ver=os.environ.get("SITE_VER","2")
zh=lang.lower().startswith("zh")
NAV={"en":("Home","Articles","About"),"zh":("首页","文章","关于"),
"ja":("ホーム","記事","概要"),"ko":("홈","글","소개"),"de":("Start","Artikel","Über"),
"fr":("Accueil","Articles","À propos"),"es":("Inicio","Artículos","Acerca de")}
nav=NAV.get(lang[:2].lower(),NAV["en"])
if zh:
  hero_sub="关于自托管、备份与小服务器运维的笔记。"
  latest="最新文章"; read="阅读全文"; about_t="关于本站"
  about=["本站记录自托管服务、备份策略和小型服务器的日常运维经验。",
         "内容以实用为主：能复现的步骤、明确的检查清单，以及出问题时先看哪里。"]
  arts=[
   ("可靠备份的三个层次","备份不是复制一份文件就结束。真正可靠的备份要同时回答三个问题：数据放在哪里、多久验证一次、恢复需要多长时间。",
    ["第一层是本机快照，解决误删和改坏配置；第二层是异地副本，解决机器本身故障；第三层是定期恢复演练，确认备份真的能打开。",
     "每层都要有明确保留周期。没有演练过的备份只能算希望，不能算方案。恢复演练时记录耗时，下次扩容或换机器就有依据。"]),
   ("小服务器的日常监测清单","小服务器不需要复杂的监控平台，但几个关键指标必须定期看：磁盘、内存、负载、证书到期和备份结果。",
    ["磁盘满是最常见的静默故障。给磁盘使用率设提醒，日志做轮转，大文件定期清理。证书和域名到期提前一个月提醒，避免半夜被叫醒。",
     "监测的目的是在用户发现之前先知道。哪怕只是每天一封汇总，也比出事后翻日志强。"]),
   ("让静态网站保持快速","静态网站天然快，但图片过大、字体过多、脚本堆积一样会拖慢它。保持快速的方法很朴素。",
    ["图片先压缩再上传，尺寸按实际显示大小准备；字体只用系统字体或子集；能不用脚本就不用。页面越简单，维护越省心。",
     "上线前用手机网络打开一次，感受真实速度。实验室分数好看，不如真机打开顺畅。"])]

  arts += [
   ("加固小服务器，又不把自己锁在门外","多数加固教程都栽在同一步：没测试新会话就改 SSH 设置。顺序比任何单个设置都重要。",
    ["改访问规则时保留一个已登录会话，确认新登录能进再关旧的。优先密钥登录，密钥确认可用后再关密码登录；防火墙默认拒绝、按需放行。",
     "自动安全更新、日常非 root 账号、登录限速，基本覆盖小服务器的主要风险。"]),
   ("把无聊的事自动化","备份、续期、日志轮转、健康检查，都是人最容易忘的事。定时器加一小段脚本就能免费记住。",
    ["从一件开始：每晚备份并记录成功日志。再加每周恢复验证，然后是证书续期和磁盘告警。自动化要失败大声报、成功安静过。",
     "脚本保持小、幂等、可读。未来的维护者就是你自己。"]),
   ("看懂带宽和流量预算","月流量数字很抽象，换算一下就具体了：持续 1 Mbps 大约是每月 324 GB。知道换算，预算才有概念。",
    ["优化前先测每个服务的真实用量。静态文件、媒体和备份通常占大头，接口调用很少。压缩和缓存先砍最大的部分。",
     "在月预算一半和四分之三处设提醒，让意外以警告形式出现，而不是账单。"])]
  foot="自托管笔记 · 静态站点"
else:
  hero_sub="Notes on self-hosting, backups, and running small servers well."
  latest="Latest articles"; read="Read more"; about_t="About this site"
  about=["This site collects practical notes on self-hosted services, backup strategy, and day-to-day care of small servers.",
         "The focus is practical: reproducible steps, clear checklists, and where to look first when something breaks."]
  arts=[
   ("Three layers of a backup you can trust","A backup is not finished when a file is copied. A trustworthy backup answers three questions: where the data lives, how often it is verified, and how long a restore takes.",
    ["Layer one is a local snapshot for accidental deletions and bad config changes. Layer two is an off-site copy for when the machine itself fails. Layer three is a regular restore drill that proves the backup actually opens.",
     "Each layer needs a clear retention period. A backup that has never been restored is a hope, not a plan. Time every drill so future migrations have real numbers to work with."]),
   ("A daily checklist for small servers","A small server does not need a complex monitoring platform, but a few signals deserve regular attention: disk, memory, load, certificate expiry, and backup results.",
    ["A full disk is the most common silent failure. Alert on disk usage, rotate logs, and clean up large files on a schedule. Renew certificates and domains a month early instead of being woken up at night.",
     "The point of monitoring is to know before your visitors do. Even a single daily summary beats digging through logs after an outage."]),
   ("Keeping a static site fast","Static sites are fast by nature, but oversized images, too many fonts, and piled-up scripts will still slow one down. The fixes are refreshingly plain.",
    ["Compress images before uploading and size them for how they are actually displayed. Use system fonts or a subset. Skip scripts you do not need. The simpler the page, the easier it is to maintain.",
     "Before publishing, open the site once on a phone connection. A good lab score matters less than a page that feels instant on a real device."])]

  arts += [
   ("Hardening a small server without locking yourself out","Most hardening advice fails at the same step: changing SSH settings before testing a second session. Order matters more than any single setting.",
    ["Keep one working session open while you change access rules, and test a fresh login before closing it. Prefer key-based login, disable password login only after keys work, and keep the firewall default-deny with explicit exceptions.",
     "Automatic security updates, a non-root daily account, and fail2ban-style rate limiting cover most real-world risk for a small personal server."]),
   ("Automating the boring parts","Backups, renewals, log rotation, and health checks are exactly the jobs humans forget. A timer and a short script remember them for free.",
    ["Start with one job: a nightly backup with a success log. Add a weekly restore check. Then automate certificate renewal and disk-usage alerts. Each automation should report failure loudly and success quietly.",
     "Keep scripts small, idempotent, and readable. Future you is the maintainer."]),
   ("Understanding bandwidth and traffic budgets","Monthly traffic numbers look abstract until you convert them: a steady 1 Mbps is roughly 324 GB a month. Knowing the conversion makes budgets concrete.",
    ["Measure real usage per service before optimizing. Static files, media, and backups usually dominate; API calls rarely do. Compression and caching cut the biggest slices first.",
     "Set alerts at half and three-quarters of the monthly budget so surprises arrive as warnings, not bills."])]
  foot="Self-hosting notes · Static site"

# 每台机器自动变体：seed 选配色 + 文章顺序，不同机器不完全一样
try: seed=int(os.environ.get("SITE_SEED") or 0)
except Exception: seed=0
PALETTES=[("#0a84ff","#5e5ce6"),("#30d158","#0a84ff"),("#ff9f0a","#ff375f"),("#bf5af2","#ff6482")]
ACCENT,ACCENT2=PALETTES[seed%len(PALETTES)]
if arts: arts=arts[seed%len(arts):]+arts[:seed%len(arts)]

CATS=(["备份","监测","性能","安全","自动化","网络"] if zh else ["Backup","Monitoring","Performance","Security","Automation","Networking"])
TAGS=(["备份","恢复","清单","静态站","SSH","定时任务","带宽"] if zh else ["backup","restore","checklist","static-site","ssh","automation","bandwidth"])
labels={"search":"搜索" if zh else "Search","archive":"归档" if zh else "Archive","contact":"联系" if zh else "Contact",
"cats":"分类" if zh else "Categories","tags":"标签" if zh else "Tags","all":"全部文章" if zh else "All articles",
"search_ph":"搜索文章标题或关键词…" if zh else "Search titles or keywords…",
"contact_note":"本站是静态站点，不在服务器保存留言。填写后点按钮会打开你的邮件应用发送。" if zh else "This is a static site and stores nothing on the server. The button opens your mail app to send.",
"name":"你的名字" if zh else "Your name","email":"你的邮箱" if zh else "Your email","msg":"留言内容" if zh else "Message","send":"用邮件发送" if zh else "Send via email"}
T=html.escape(title)
CSS="""*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;color:#1d1d1f;background:#f5f5f7;line-height:1.65}
a{color:#0066cc;text-decoration:none}a:hover{text-decoration:underline}
header{position:sticky;top:0;background:rgba(251,251,253,.82);backdrop-filter:saturate(180%) blur(20px);border-bottom:1px solid rgba(0,0,0,.08);z-index:10}
.nav{max-width:980px;margin:0 auto;padding:14px 22px;display:flex;align-items:center;gap:28px}
.brand{font-weight:700;color:#1d1d1f;font-size:17px;margin-right:auto}
.nav a{color:#424245;font-size:15px}
main{max-width:980px;margin:0 auto;padding:0 22px 72px}
.hero{text-align:center;padding:84px 12px 56px}
.hero h1{font-size:clamp(36px,6vw,56px);line-height:1.12;margin:0 0 16px;letter-spacing:-.02em}
.hero p{font-size:clamp(17px,2.4vw,21px);color:#6e6e73;margin:0 auto;max-width:640px}
h2.sec{font-size:28px;margin:36px 0 18px;letter-spacing:-.01em}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px}
.card{background:#fff;border-radius:18px;padding:26px;box-shadow:0 4px 24px rgba(0,0,0,.05)}
.card h3{margin:0 0 10px;font-size:20px;line-height:1.35}
.card p{color:#515154;margin:0 0 14px}
article.body{max-width:720px;margin:0 auto;padding-top:56px}
article.body h1{font-size:clamp(30px,5vw,42px);line-height:1.2;letter-spacing:-.02em}
article.body p{font-size:17px;color:#333336}
footer{border-top:1px solid rgba(0,0,0,.08);color:#6e6e73;font-size:14px}
.foot{max-width:980px;margin:0 auto;padding:26px 22px;display:flex;gap:20px;flex-wrap:wrap}
.foot span{margin-right:auto}
.thumb{height:120px;border-radius:14px;margin:-6px -6px 16px;background:linear-gradient(135deg,#0a84ff,#5e5ce6)} .thumb.b{background:linear-gradient(135deg,#30d158,#0a84ff)} .thumb.c{background:linear-gradient(135deg,#ff9f0a,#ff375f)} .chip{display:inline-block;background:#eef2ff;color:#345;padding:3px 10px;border-radius:999px;font-size:13px;margin:2px} input,textarea{width:100%;padding:12px;border:1px solid #d2d2d7;border-radius:12px;font:inherit;margin:6px 0 14px} button{background:#0071e3;color:#fff;border:0;padding:12px 22px;border-radius:999px;font:inherit;cursor:pointer} .searchbox{max-width:640px;margin:0 auto} .layout{display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:28px;align-items:start} aside.side{position:sticky;top:76px;display:grid;gap:16px} .side .card{padding:20px} .side h3{font-size:16px} .side ul{list-style:none;padding:0;margin:0} .side li{padding:6px 0;border-bottom:1px solid #f0f0f2} article.body p{font-size:18px;line-height:1.75} @media(max-width:860px){.layout{grid-template-columns:1fr}aside.side{position:static}} @media(max-width:640px){.nav{gap:18px}.hero{padding:56px 4px 40px}}"""
def page(name,body):
  doc=f"""<!DOCTYPE html>
<html lang="{html.escape(lang)}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(name)} · {T}</title><style>{CSS}</style></head>
<body><header><nav class="nav"><a class="brand" href="/">{T}</a>
<a href="/">{nav[0]}</a><a href="/articles.html">{nav[1]}</a><a href="/archive.html">{labels["archive"]}</a><a href="/search.html">{labels["search"]}</a><a href="/about.html">{nav[2]}</a><a href="/contact.html">{labels["contact"]}</a></nav></header>
<main>{body}</main>
<footer><div class="foot"><span>{T} — {html.escape(foot)}</span>
<a href="/">{nav[0]}</a><a href="/articles.html">{nav[1]}</a><a href="/archive.html">{labels["archive"]}</a><a href="/search.html">{labels["search"]}</a><a href="/about.html">{nav[2]}</a><a href="/contact.html">{labels["contact"]}</a></div></footer>
</body></html>"""
  return doc
def cards(items=None):
  items=arts if items is None else items
  out=""
  for a in items:
    i=arts.index(a)
    out+=f'<div class="card"><div class="thumb {["","b","c"][i%3]}" role="img" aria-label="{html.escape(CATS[i%len(CATS)])}"></div><span class="chip">{html.escape(CATS[i%len(CATS)])}</span><h3><a href="/article-{i+1}.html">{html.escape(a[0])}</a></h3><p>{html.escape(a[1])}</p><a href="/article-{i+1}.html">{read} →</a></div>'
  return out
os.makedirs(out,exist_ok=True)
files={}
svg='<svg viewBox="0 0 720 180" style="width:100%;max-width:720px;height:auto" role="img" aria-label="illustration"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{ACCENT}"/><stop offset="1" stop-color="{ACCENT2}"/></linearGradient></defs><rect width="720" height="180" rx="24" fill="url(#g)"/><circle cx="150" cy="90" r="46" fill="rgba(255,255,255,.85)"/><rect x="250" y="52" width="360" height="18" rx="9" fill="rgba(255,255,255,.9)"/><rect x="250" y="86" width="280" height="14" rx="7" fill="rgba(255,255,255,.65)"/><rect x="250" y="114" width="200" height="14" rx="7" fill="rgba(255,255,255,.45)"/></svg>'
chips="".join(f'<a class="chip" href="/archive.html">{html.escape(c)}</a>' for c in CATS)
tagchips="".join(f'<a class="chip" href="/search.html?q={html.escape(t)}">#{html.escape(t)}</a>' for t in TAGS)
files["index.html"]=page(title,f'<section class="hero"><h1>{T}</h1><p>{html.escape(hero_sub)}</p><div style="margin-top:32px">{svg}</div></section><h2 class="sec">{labels["cats"]}</h2><p>{chips}</p><h2 class="sec">{latest}</h2><div class="grid">{cards()}</div><h2 class="sec">{labels["tags"]}</h2><p>{tagchips}</p>')
def sidebar():
  recent="".join(f'<li><a href="/article-{i+1}.html">{html.escape(a[0])}</a></li>' for i,a in enumerate(arts[:4]))
  cats="".join(f'<li><a href="/archive.html">{html.escape(c)}</a></li>' for c in CATS)
  tags="".join(f'<a class="chip" href="/search.html?q={html.escape(t)}">#{html.escape(t)}</a>' for t in TAGS)
  return f'<aside class="side"><div class="card"><h3>{latest}</h3><ul>{recent}</ul></div><div class="card"><h3>{labels["cats"]}</h3><ul>{cats}</ul></div><div class="card"><h3>{labels["tags"]}</h3><p>{tags}</p></div></aside>'
files["articles.html"]=page(nav[1],f'<h2 class="sec" style="padding-top:40px">{latest}</h2><div class="layout"><div class="grid">{cards()}</div>{sidebar()}</div>')
for i,a in enumerate(arts):
  paras="".join(f"<p>{html.escape(x)}</p>" for x in a[2])
  files[f"article-{i+1}.html"]=page(a[0],f'<article class="body"><h1>{html.escape(a[0])}</h1><p>{html.escape(a[1])}</p>{paras}<p><a href="/articles.html">← {nav[1]}</a></p></article>')
files["about.html"]=page(about_t,f'<article class="body"><h1>{about_t}</h1>'+"".join(f"<p>{html.escape(x)}</p>" for x in about)+"</article>")

# 归档（按分类）/ 搜索（本地 JS 索引）/ 联系（静态表单，邮件发送）
arch=""
for ci,c in enumerate(CATS):
  items=[a for i,a in enumerate(arts) if i%len(CATS)==ci]
  arch+=f'<h2 class="sec">{html.escape(c)}</h2><div class="grid">{cards(items)}</div>'
files["archive.html"]=page(labels["archive"],f'<h2 class="sec" style="padding-top:40px">{labels["archive"]} · {labels["all"]}</h2>'+arch)
import json as _json
index=[{"t":a[0],"d":a[1],"c":CATS[i%len(CATS)],"u":f"/article-{i+1}.html"} for i,a in enumerate(arts)]
files["search.html"]=page(labels["search"],f"""<div class="searchbox" style="padding-top:48px"><h2 class="sec">{labels["search"]}</h2>
<input id="q" type="search" placeholder="{labels["search_ph"]}" aria-label="{labels["search"]}">
<div id="results" class="grid"></div></div>
<script>var IDX={_json.dumps(index,ensure_ascii=False)};
function render(q){{q=(q||"").toLowerCase();var r=IDX.filter(function(x){{return !q||(x.t+" "+x.d+" "+x.c).toLowerCase().indexOf(q)>=0}});
document.getElementById("results").innerHTML=r.map(function(x){{return '<div class="card"><span class="chip">'+x.c+'</span><h3><a href="'+x.u+'">'+x.t+'</a></h3><p>'+x.d+'</p></div>'}}).join("")||"<p>—</p>"}}
var q0=new URLSearchParams(location.search).get("q")||"";document.getElementById("q").value=q0;render(q0);
document.getElementById("q").addEventListener("input",function(e){{render(e.target.value)}});</script>""")
files["contact.html"]=page(labels["contact"],f"""<article class="body"><h1>{labels["contact"]}</h1><p>{labels["contact_note"]}</p>
<form onsubmit="location.href='mailto:?subject='+encodeURIComponent(document.getElementById('n').value)+'&body='+encodeURIComponent(document.getElementById('m').value+'\\n\\n'+document.getElementById('e').value);return false">
<label>{labels["name"]}<input id="n" required></label>
<label>{labels["email"]}<input id="e" type="email" required></label>
<label>{labels["msg"]}<textarea id="m" rows="6" required></textarea></label>
<button type="submit">{labels["send"]}</button></form></article>""")
for name,doc in files.items():
  with open(os.path.join(out,name),"w",encoding="utf-8") as f: f.write(doc)
with open(os.path.join(out,".site-version"),"w") as f: f.write(ver+"\n")
PYEOF
}
# deploy_site 模板 标题 语言 -> 输出状态文字，成功返回0
SITE_PORT=""
deploy_site() {
  SITE_PORT=""
  local template="${1:-极简博客}" title="${2:-My Site}" lang="${3:-en-US}"
  mkdir -p "$SITE_DIR" 2>/dev/null || { echo "布置失败：无法创建网站目录 $SITE_DIR"; return 1; }
  if command -v python3 >/dev/null 2>&1; then
    generate_site "$template" "$title" "$lang" || { echo "布置失败：网站文件生成失败"; return 1; }
  else
    echo "布置失败：本机没有 python3，无法生成网站"; return 1
  fi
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
          iptables -C INPUT -p tcp --dport "$port" -j ACCEPT >/dev/null 2>&1 \
            || iptables -I INPUT -p tcp --dport "$port" -j ACCEPT >/dev/null 2>&1 || true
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
tunnel_log_reason() { # 从服务日志提炼一句原因（去掉令牌/长串，不外泄）
  local log line
  log="$(journalctl -u idle-tunnel.service -n 30 --no-pager -o cat 2>/dev/null | tail -n 30)"
  [ -n "$log" ] || log="$(systemctl status idle-tunnel.service --no-pager -l 2>/dev/null | tail -n 20)"
  line="$(printf '%s\n' "$log" | grep -iE 'error|failed|invalid|unauthorized|permission|exec format|no such file|connection refused|timeout|dns|certificate|token' | tail -n 1)"
  [ -n "$line" ] || line="$(printf '%s\n' "$log" | grep -v '^$' | tail -n 1)"
  printf '%s' "$line" | sed -E 's/[A-Za-z0-9+/=_-]{40,}/[已隐藏]/g' | cut -c1-300
}
start_tunnel() { # start_tunnel 隧道令牌 主机名 本地端口 -> 状态文字
  local token="$1" host="$2" port="$3" arch cfbin="$INSTALL_DIR/cloudflared"
  [ -n "$token" ] && [ -n "$host" ] && [ -n "$port" ] || { echo "隧道失败：令牌/主机名/端口缺失（令牌$([ -n "$token" ] && echo 有 || echo 无)，主机名 ${host:-无}，端口 ${port:-无}）"; return 1; }
  case "$(uname -m)" in aarch64|arm64) arch=arm64 ;; x86_64|amd64) arch=amd64 ;; *) echo "隧道失败：不支持的架构 $(uname -m)"; return 1 ;; esac
  # 已有二进制先验版本：下坏/下错架构的旧文件不能一直留着让服务起不来。
  if [ -x "$cfbin" ] && ! "$cfbin" --version >/dev/null 2>&1; then
    echo "cloudflared 现有文件校验不过（可能下坏或架构不对），重新下载 linux-$arch 版。"
    rm -f "$cfbin"
  fi
  if [ ! -x "$cfbin" ]; then
    curl -fsSL --max-time 120 -o "$cfbin.tmp" \
      "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$arch" 2>/dev/null \
      && chmod +x "$cfbin.tmp" && "$cfbin.tmp" --version >/dev/null 2>&1 && mv "$cfbin.tmp" "$cfbin" \
      || { rm -f "$cfbin.tmp"; echo "隧道失败：cloudflared 下载/校验失败（linux-$arch，检查机器能否访问 GitHub）"; return 1; }
  fi
  local cfver; cfver="$("$cfbin" --version 2>/dev/null | head -1 | cut -c1-60)"
  mkdir -p "$INSTALL_DIR"
  umask 077; printf 'TUNNEL_TOKEN=%s\n' "$token" > "$INSTALL_DIR/tunnel.env"; chmod 600 "$INSTALL_DIR/tunnel.env"
  printf '%s %s\n' "$host" "$port" > "$INSTALL_DIR/tunnel.state"
  cat > "$SYSTEMD_DIR/idle-tunnel.service" <<EOF
[Unit]
Description=Oracle idle manager Cloudflare tunnel
After=network-online.target idle-site.service
Wants=network-online.target
[Service]
EnvironmentFile=$INSTALL_DIR/tunnel.env
ExecStart=$cfbin tunnel --no-autoupdate run
Restart=on-failure
RestartSec=5
[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload 2>/dev/null || true
  systemctl enable idle-tunnel.service >/dev/null 2>&1 || true
  systemctl reset-failed idle-tunnel.service >/dev/null 2>&1 || true
  if ! systemctl restart idle-tunnel.service >/dev/null 2>&1; then
    echo "隧道失败：cloudflared 服务启动命令失败（$cfver）：$(tunnel_log_reason)"; return 1
  fi
  # 等服务稳定 + 公网 https 真响应，最多约 60 秒。
  local i=0
  while [ "$i" -lt 12 ]; do
    if curl -fsS --max-time 5 "https://$host/" >/dev/null 2>&1; then
      echo "已布置（隧道 https://$host ，不用放行端口）"; return 0
    fi
    # 服务重启/启动中（activating）不算失败，等满窗口再判，免得误报没跑起来。
    i=$((i + 1)); sleep 5
  done
  local st; st="$(systemctl is-active idle-tunnel.service 2>/dev/null || true)"
  if [ "$st" = "active" ] || [ "$st" = "activating" ]; then
    echo "已布置（隧道服务已启动（$st），https://$host 暂未响应，稍等再打开；日志：$(tunnel_log_reason)）"; return 0
  fi
  echo "隧道失败：cloudflared 服务没跑起来（$cfver，架构 linux-$arch）：$(tunnel_log_reason)"
  return 1
}

# 网站主机校验：域名顶级域必须是字母，或公网 IP（首段不能是 0/内网）。
# 0.0.9.71 这类数字串不能当网址上报。
valid_site_host() {
  case "$1" in
    *[!A-Za-z0-9.-]*|'') return 1 ;;
  esac
  if printf '%s' "$1" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$'; then
    local a b c d; IFS=. read -r a b c d <<EOF
$1
EOF
    [ "$a" -ge 1 ] && [ "$a" -le 223 ] && [ "$b" -le 255 ] && [ "$c" -le 255 ] && [ "$d" -le 255 ] \
      && [ "$a" -ne 10 ] && [ "$a" -ne 127 ] && ! { [ "$a" -eq 172 ] && [ "$b" -ge 16 ] && [ "$b" -le 31 ]; } \
      && ! { [ "$a" -eq 192 ] && [ "$b" -eq 168 ]; }
    return $?
  fi
  printf '%s' "$1" | grep -Eq '^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$'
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
    print("\t".join([str(c.get("id","")),str(p.get("template","")),str(p.get("title","")),str(p.get("language","en-US")),str(p.get("site_port","")),str(p.get("tunnel_token","")),str(p.get("tunnel_hostname","")),str(p.get("tunnel_note","")),str(p.get("site_seed","0"))]))
' 2>/dev/null)"
  else
    lines="$(printf '%s' "$resp" | grep -o '"id":"[^"]*"' | head -1 | sed 's/"id":"//;s/"$//')	极简博客	My Site	en-US"
  fi
  [ -n "$lines" ] || return 1
  local id template title lang status ok sport_pref ttoken thost tnote sseed
  while IFS="$(printf '\t')" read -r id template title lang sport_pref ttoken thost tnote sseed; do
    [ -n "$id" ] || continue
    echo "执行网站布置：模板 ${template:-极简博客}，标题 ${title:-My Site}，语言 ${lang:-en-US}"
    if status="$(SITE_SEED="${sseed:-0}" deploy_site "$template" "$title" "$lang" "$sport_pref" | tail -n 1)"; then ok=true; else ok=false; fi
    local sport0; sport0="$(printf '%s' "$status" | sed -n 's/.*端口 \([0-9]*\).*/\1/p' | head -1)"
    local tunnel_ok=0
    if [ "$ok" = "true" ] && [ -n "$ttoken" ] && [ -n "$sport0" ]; then
      local tstatus
      if tstatus="$(start_tunnel "$ttoken" "$thost" "$sport0" | tail -n 1)"; then status="$tstatus"; tunnel_ok=1
      else status="$status；$tstatus，已走端口模式，需在甲骨文安全列表放行端口"; fi
    elif [ -n "$tnote" ]; then status="$status；$tnote"; fi
    local sport surl; sport="$(printf '%s' "$status" | sed -n 's/.*端口 \([0-9]*\).*/\1/p' | head -1)"
    load_ip_cache
    surl=""; if [ "$tunnel_ok" = "1" ] && valid_site_host "$thost"; then surl="https://$thost/";
    elif [ -n "$sport" ] && valid_site_host "${PUBLIC_IP:-$CACHED_PUBLIC_IP}"; then
      if [ "$sport" = "80" ]; then surl="http://${PUBLIC_IP:-$CACHED_PUBLIC_IP}/"; else surl="http://${PUBLIC_IP:-$CACHED_PUBLIC_IP}:$sport/"; fi; fi
    queue_result "{\"id\":\"$(json_escape "$id")\",\"ok\":$ok,\"result\":\"$(json_escape "$status")\",\"site_status\":\"$(json_escape "$status")\",\"site_port\":${sport:-null},\"site_url\":\"$(json_escape "$surl")\",\"site_version\":$SITE_TEMPLATE_VERSION}"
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
  local resp="$1" paused site dev traffic detail recheck checkin old_checkin
  load_cache; old_checkin="${CHECKIN_MINUTES:-5}"
  case "$resp" in *'"paused":true'*) paused=1 ;; *) paused=0 ;; esac
  case "$resp" in *'"site_enabled":true'*) site=1 ;; *) site=0 ;; esac
  case "$resp" in *'"dev_enabled":true'*) dev=1 ;; *) dev=0 ;; esac
  case "$resp" in *'"traffic_enabled":true'*) traffic=1 ;; *) traffic=0 ;; esac
  detail="$(printf '%s' "$resp" | sed -n 's/.*"sync_detail":"\([a-z]*\)".*/\1/p')"
  case "$resp" in *'"recheck_country":true'*) recheck=1 ;; *) recheck=0 ;; esac
  checkin="$(printf '%s' "$resp" | sed -n 's/.*"checkin_minutes":\([0-9]*\).*/\1/p' | head -1)"
  case "$checkin" in ''|*[!0-9]*) checkin="$old_checkin" ;; esac
  [ "$checkin" -ge 1 ] 2>/dev/null && [ "$checkin" -le 1440 ] || checkin="$old_checkin"
  # 面板回送的 timezone 一律忽略：时间固定 UTC，不做选择。
  mkdir -p "$INSTALL_DIR"
  local tbudget ttarget
  tbudget="$(printf '%s' "$resp" | sed -n 's/.*"todayBudgetGB":\([0-9.]*\).*/\1/p' | head -1)"
  ttarget="$(printf '%s' "$resp" | sed -n 's/.*"targetGB":\([0-9]*\).*/\1/p' | head -1)"
  printf 'PAUSED=%s\nSITE_ENABLED=%s\nDEV_ENABLED=%s\nTRAFFIC_ENABLED=%s\nSYNC_DETAIL=%s\nRECHECK_COUNTRY=%s\nCHECKIN_MINUTES=%s\nTRAFFIC_TODAY_BUDGET_GB=%s\nTRAFFIC_MONTH_TARGET_GB=%s\n' \
    "$paused" "$site" "$dev" "$traffic" "${detail:-summary}" "$recheck" "$checkin" "${tbudget:-0}" "${ttarget:-0}" > "$CACHE"
  # 签到间隔变了（改密度/台数变化）：立刻改定时器，不用手动同步。
  if [ "$checkin" != "$old_checkin" ] && [ "$(id -u)" = "0" ] \
     && command -v systemctl >/dev/null 2>&1; then
    CHECKIN_MINUTES="$checkin" install_checkin_unit >/dev/null 2>&1 || true
    systemctl restart idle-agent-checkin.timer >/dev/null 2>&1 || true
  fi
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
# 开发任务 CPU 上限 50%（单核的一半）+ 低优先级：节点转发优先，
# 编译慢点没关系，不能抢节点 CPU。systemd-run 可用就用 cgroup
# CPUQuota 硬限，不可用退回 nice 低优先级（单线程已在各命令里限）。
dev_run() { # dev_run 超时秒 命令...
  local t="$1"; shift
  if command -v systemd-run >/dev/null 2>&1 && [ "$(id -u)" = "0" ]; then
    timeout "$t" systemd-run --scope -q -p CPUQuota=50% -p Nice=10 -- "$@" 2>/dev/null
  else
    timeout "$t" nice -n 10 "$@"
  fi
}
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
      dev_run 300 git -C "$dir" pull --ff-only --depth 1 >/dev/null 2>&1 || { echo "$name 增量拉取失败"; fail=$((fail+1)); continue; }
    else
      dev_run 600 git clone --depth 1 "$url" "$dir" >/dev/null 2>&1 || { echo "$name 克隆失败"; fail=$((fail+1)); continue; }
    fi
    local built="拉取完成"
    if [ -f "$dir/go.mod" ] && command -v go >/dev/null 2>&1; then
      (cd "$dir" && GOFLAGS=-mod=mod GOMAXPROCS=1 dev_run 900 go build ./... ) >/dev/null 2>&1 && built="Go 编译成功" || built="Go 编译失败"
    elif [ -f "$dir/package.json" ] && command -v npm >/dev/null 2>&1; then
      (cd "$dir" && dev_run 900 npm test --silent) >/dev/null 2>&1 && built="Node 测试成功" || built="Node 测试失败/无测试"
    elif [ -f "$dir/pyproject.toml" ] || [ -f "$dir/setup.py" ]; then
      (cd "$dir" && dev_run 600 python3 -m compileall -q .) >/dev/null 2>&1 && built="Python 编译检查成功" || built="Python 编译检查失败"
    elif [ -f "$dir/Cargo.toml" ] && command -v cargo >/dev/null 2>&1; then
      (cd "$dir" && dev_run 1200 cargo build -j 1) >/dev/null 2>&1 && built="Rust 编译成功" || built="Rust 编译失败"
    elif [ -f "$dir/Makefile" ]; then
      (cd "$dir" && dev_run 900 make -j1) >/dev/null 2>&1 && built="Make 编译成功" || built="Make 编译失败"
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
  local ran=0 type rt_checked=0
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
    # 真实流量优先：节点/网站有人用（非自有流量超阈值）时暂停
    # 计划的开发/流量任务，真实流量停满 30 分钟才恢复。网站
    # 自检不受影响。手动菜单跑任务是你亲自点的，不拦。
    if [ "$type" != "site_check" ] && [ "${1:-}" != "manual" ]; then
      if [ "$rt_checked" = "0" ]; then real_traffic_probe; rt_checked=1; fi
      if [ "$RT_PAUSED" = "1" ]; then
        echo "真实流量优先：检测到真实流量约 ${RT_MBPS} Mbps，暂停计划任务（$type），真实流量停止满 30 分钟后自动恢复。"
        queue_result "{\"id\":\"\",\"type\":\"$type\",\"ok\":true,\"result\":\"真实流量优先暂停 $type（真实流量约 ${RT_MBPS} Mbps，停满30分钟恢复） $(beijing_now)\"}"
        continue
      fi
    fi
    [ "$type" = "site_check" ] || own_task_begin
    if run_task "$type"; then
      queue_result "{\"id\":\"\",\"type\":\"$type\",\"ok\":true,\"result\":\"$type done $(beijing_now)\"}"
    else
      queue_result "{\"id\":\"\",\"type\":\"$type\",\"ok\":false,\"result\":\"$type failed $(beijing_now)\"}"
    fi
    [ "$type" = "site_check" ] || own_task_end
    ran=$((ran + 1))
  done
  mkdir -p "$INSTALL_DIR"; printf '%s 跑完 %s 项本地任务（网站自检/开发/流量）' "$(beijing_now)" "$ran" > "$LAST_TASK_FILE"
  echo "本地任务跑完 $ran 项（UTC 月账期 $(utc_month_key)），现在同步一次送结果。"
  sync_once task_end || true
}

# 本地定时器：任务 timer 每天在 UTC 白天 5 个时点触发本地任务；
# 签到 timer 按面板间隔取排队命令（全天运行，布置不用等任务窗口）。
# （UTC 07:30/10:30/13:30/16:30/19:30，OnCalendar 固定 UTC，
# 不分区域时区）。RandomizedDelaySec 最多再延迟 30 分钟错开各台，
# 最晚 20:00 UTC 启动，溢不进凌晨。不开 Persistent：错过的时点
# 不补跑，免得半夜开机补触发；run_local_tasks 里还有窗口检查兜底。
# 任务结束完整同步一次；签到只发一个轻量请求取命令/配置。
install_checkin_unit() {
  mkdir -p "$SYSTEMD_DIR" 2>/dev/null || true
  command -v systemctl >/dev/null 2>&1 || return 0
  load_cache
  local mins="${CHECKIN_MINUTES:-5}"
  case "$mins" in ''|*[!0-9]*) mins=5 ;; esac
  cat > "$SYSTEMD_DIR/idle-agent-checkin.service" <<EOF
[Unit]
Description=Oracle idle agent check-in (fetch queued commands)
After=network-online.target
[Service]
Type=oneshot
ExecStart=$INSTALL_DIR/idle-agent.sh checkin
EOF
  cat > "$SYSTEMD_DIR/idle-agent-checkin.timer" <<EOF
[Unit]
Description=Check in with panel every ${mins} minutes for queued commands
[Timer]
OnBootSec=2min
OnActiveSec=30s
OnUnitInactiveSec=${mins}min
RandomizedDelaySec=30
AccuracySec=30s
Persistent=true
[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload 2>/dev/null || true
  systemctl enable --now idle-agent-checkin.timer 2>/dev/null || true
}
install_units() {
  mkdir -p "$SYSTEMD_DIR" 2>/dev/null || true
  command -v systemctl >/dev/null 2>&1 || { echo "没有 systemd，跳过定时器安装（可用 cron 调 run-local 和 checkin）。"; return 0; }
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
  install_checkin_unit
  load_cache
  echo "定时器已安装：本地任务每天 UTC 白天 5 个时点跑（UTC 07:30~19:30，带随机延迟，UTC 凌晨不运行）；签到每 ${CHECKIN_MINUTES:-5} 分钟自动取排队命令并执行，不用手动同步。"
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
  systemctl disable --now idle-agent.timer idle-agent-checkin.timer idle-site.service idle-tunnel.service 2>/dev/null || true
  rm -f "$SYSTEMD_DIR/idle-agent.service" "$SYSTEMD_DIR/idle-agent.timer" "$SYSTEMD_DIR/idle-agent-checkin.service" "$SYSTEMD_DIR/idle-agent-checkin.timer" "$SYSTEMD_DIR/idle-site.service" "$SYSTEMD_DIR/idle-tunnel.service"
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
  echo "现在注册同步一次，确认面板能看到这台机器；之后签到定时器自动取命令执行，不用手动同步。"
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
  real_traffic_sample; echo "真实流量优先：$([ "$RT_PAUSED" = "1" ] && echo "暂停计划任务中（真实流量约 ${RT_MBPS} Mbps，停满30分钟恢复）" || echo "正常（最近采样 ${RT_MBPS} Mbps，阈值 ${RT_THRESHOLD_MBPS} Mbps）")"
  echo "开关（上次同步的配置）：网站 $SITE_ENABLED / 开发 $DEV_ENABLED / 流量 $TRAFFIC_ENABLED"
  echo "今天完整同步 $(syncs_today) 次（无次数上限）；自动签到每 ${CHECKIN_MINUTES:-5} 分钟一次，上次签到 $(cat "$INSTALL_DIR/last-checkin" 2>/dev/null || echo 未签到)；本地待送结果 $( [ -s "$QUEUE" ] && wc -l < "$QUEUE" || echo 0 ) 条"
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
  checkin) checkin_once ;;
  recheck-country) load_conf; sync_once manual recheck ;;
  run-local) run_local_tasks ;;
  status) show_status ;;
  upgrade) self_upgrade ;;
  uninstall) uninstall_all ;;
  menu) menu ;;
  *) echo "用法：$0 [menu|sync|checkin|recheck-country|run-local|status|upgrade|uninstall|--upgrade-existing]"; exit 1 ;;
esac

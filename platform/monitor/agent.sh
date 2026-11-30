#!/bin/sh
# The monitor agent (compose service `monitor-agent`, a plain BusyBox image). Two jobs, see docs/self-hosting.md:
#
# 1. When it starts, it writes the Gatus configuration into /etc/gatus/generated (a volume the `monitor` service
#    reads): the alert channels from .env (email through SMTP_URL, a phone push through ntfy), the service checks
#    from platform/monitor/services.yaml with alerts on the channels that are set up, the server checks below, and
#    the optional heartbeat to an outside dead man's switch.
# 2. Every MONITOR_INTERVAL_SECONDS it checks this server and pushes each result to Gatus, which shows it on the
#    status page and alerts when a check keeps failing:
#      Disk space   free space on Docker's disk and the backup folders
#      Memory       memory available to new programs (MemAvailable)
#      CPU load     the 15-minute load average per CPU core
#      Backups      age of the newest automatic database backup (and of its second copy)
#    If the agent itself stops, Gatus notices the missing pushes after 5 minutes and alerts too.
set -eu

conf=/etc/gatus/generated
gatus="${MONITOR_GATUS_URL:-http://monitor:8080}"
interval="${MONITOR_INTERVAL_SECONDS:-60}"
disk_min_pct="${MONITOR_DISK_MIN_FREE_PERCENT:-10}"
disk_min_gb="${MONITOR_DISK_MIN_FREE_GB:-5}"
mem_min_pct="${MONITOR_MEMORY_MIN_AVAILABLE_PERCENT:-10}"
load_max="${MONITOR_LOAD_PER_CORE:-2}"
backup_hours="${BACKUP_INTERVAL_HOURS:-24}"
started=$(date +%s)

log() { echo "[monitor-agent] $*"; }

# --- configuration ---------------------------------------------------------------------------------------------

# A YAML single-quoted scalar. Gatus also expands $VAR in its configuration, so a literal $ is written as $$.
yq() { printf "'%s'" "$(printf %s "$1" | sed "s/'/''/g; s/\\\$/\$\$/g")"; }

# Decodes %XX escapes (SMTP_URL writes @ in a user name as %40).
urldecode() { printf '%b' "$(printf %s "$1" | sed 's/%\([0-9A-Fa-f][0-9A-Fa-f]\)/\\x\1/g')"; }

# Encodes a query parameter value: everything but letters and digits as %XX.
urlencode() {
  printf %s "$1" | od -An -v -tx1 | tr -s ' \n' '\n\n' | while read -r h; do
    [ -n "$h" ] || continue
    case "$h" in
      3[0-9] | 4[1-9a-f] | 5[0-9a] | 6[1-9a-f] | 7[0-9a]) printf "\\x$h" ;;
      *) printf '%%%s' "$h" ;;
    esac
  done
}

# Each file is written next to its place and moved in, so Gatus never reads half a file. An unchanged file is left
# alone: Gatus reloads on every change, and a reload resends the reminders of alerts that are still open.
publish() {
  if cmp -s "$conf/.$1.tmp" "$conf/$1"; then rm -f "$conf/.$1.tmp"; else mv "$conf/.$1.tmp" "$conf/$1"; fi
}

alert_defaults() { # the same alert rules for every channel
  cat <<EOF
    default-alert:
      failure-threshold: 3
      success-threshold: 2
      send-on-resolved: true
      minimum-reminder-interval: ${MONITOR_REMINDER_INTERVAL:-6h}
EOF
}

write_alerting() {
  channels=""
  alert_types=""
  {
    echo "# Written by platform/monitor/agent.sh from .env when the monitor agent starts. Do not edit."
    echo "alerting:"

    # Email, through the same SMTP server as the app's own mail unless ALERT_SMTP_URL names another.
    smtp="${ALERT_SMTP_URL:-${SMTP_URL:-}}"
    to="${ALERT_EMAIL_TO:-${ADMIN_EMAILS:-}}"
    if [ -n "$smtp" ] && [ -n "$to" ]; then
      scheme="${smtp%%://*}"
      rest="${smtp#*://}"
      rest="${rest%%/*}"
      userinfo=""
      case "$rest" in *@*) userinfo="${rest%@*}"; rest="${rest##*@}" ;; esac
      host="${rest%%:*}"
      port=""
      case "$rest" in *:*) port="${rest##*:}" ;; esac
      [ -n "$port" ] || { [ "$scheme" = "smtps" ] && port=465 || port=587; }
      user=""
      pass=""
      if [ -n "$userinfo" ]; then
        user=$(urldecode "${userinfo%%:*}")
        case "$userinfo" in *:*) pass=$(urldecode "${userinfo#*:}") ;; esac
      fi
      from="${ALERT_EMAIL_FROM:-${MAIL_FROM:-LF Cert Trainer <no-reply@lfct.localhost>}}"
      echo "  email:"
      echo "    from: $(yq "$from")"
      [ -z "$user" ] || echo "    username: $(yq "$user")"
      [ -z "$pass" ] || echo "    password: $(yq "$pass")"
      echo "    host: $(yq "$host")"
      echo "    port: $port"
      echo "    to: $(yq "$to")"
      alert_defaults
      channels="email to $to via $host"
      alert_types="email"
    fi

    # A phone push through ntfy (https://ntfy.sh or your own server): install the app and subscribe to the topic.
    if [ -n "${ALERT_NTFY_TOPIC:-}" ]; then
      echo "  ntfy:"
      echo "    url: $(yq "${ALERT_NTFY_URL:-https://ntfy.sh}")"
      echo "    topic: $(yq "$ALERT_NTFY_TOPIC")"
      [ -z "${ALERT_NTFY_TOKEN:-}" ] || echo "    token: $(yq "$ALERT_NTFY_TOKEN")"
      echo "    priority: 4"
      alert_defaults
      channels="${channels:+$channels, }ntfy topic $ALERT_NTFY_TOPIC"
      alert_types="$alert_types ntfy"
    fi
  } > "$conf/.alerting.yaml.tmp"
  publish alerting.yaml
  [ -n "$channels" ] && log "Alerts go to: $channels" || log "No alert channel set up (SMTP_URL or ALERT_NTFY_TOPIC); the status page still works."
}

# Gatus turns group and name into the key of an endpoint: lower case, with spaces and a few signs as dashes.
key() { printf '%s_%s' "$1" "$2" | tr 'A-Z /,.#+&' 'a-z-------'; }

# The service checks, with an alert line for each channel that is set up (Gatus warns on every failure about
# alerts whose channel is missing).
write_services() {
  {
    echo "# Written by platform/monitor/agent.sh from platform/monitor/services.yaml. Do not edit."
    awk -v types=" $alert_types " '
      /^ *- type: (email|ntfy)$/ { t = $3; if (index(types, " " t " ") == 0) next }
      { print }
    ' /services.yaml
  } > "$conf/.services.yaml.tmp"
  publish services.yaml
}

alert_list() { for t in $alert_types; do echo "      - type: $t"; done; }

write_checks() {
  {
    echo "# Written by platform/monitor/agent.sh when the monitor agent starts. Do not edit."
    echo "external-endpoints:"
    for name in "Disk space" "Memory" "CPU load" "Backups"; do
      cat <<EOF
  - name: $name
    group: server
    token: $(yq "$token")
    heartbeat:
      interval: 5m
    alerts:
$(alert_list)
EOF
    done

    # A dead man's switch outside this server (for example a free healthchecks.io check): Gatus calls it every few
    # minutes, and that service alerts you when the calls stop, which is the one failure Gatus cannot report itself:
    # the whole server (or its power, or its internet) being down.
    if [ -n "${MONITOR_HEARTBEAT_URL:-}" ]; then
      cat <<EOF
endpoints:
  - name: Heartbeat
    group: monitor
    url: $(yq "$MONITOR_HEARTBEAT_URL")
    interval: ${MONITOR_HEARTBEAT_INTERVAL:-5m}
    conditions:
      - "[STATUS] < 300"
EOF
    fi
  } > "$conf/.checks.yaml.tmp"
  publish checks.yaml
}

# --- checks ----------------------------------------------------------------------------------------------------

problems=""
problem() { problems="${problems:+$problems; }$*"; }

check_disk() {
  problems=""
  seen=""
  for spec in "/:Docker's disk" "/backups:the backups folder" "/backups-copy:the second backup folder"; do
    path="${spec%%:*}"
    label="${spec#*:}"
    [ "$path" != "/backups-copy" ] || [ "${BACKUP_COPY:-}" = "on" ] || continue
    [ -d "$path" ] || continue
    line=$(df -Pk "$path" 2> /dev/null | tail -n 1) || continue
    # Several paths on one disk (same size; the device name differs for overlay and bind mounts): report it once.
    dev=$(echo "$line" | awk '{print $2}')
    case "$seen" in *"|$dev|"*) continue ;; esac
    seen="$seen|$dev|"
    set -- $line
    used="$3"
    avail="$4"
    total=$((used + avail))
    [ "$total" -gt 0 ] || continue
    pct=$((avail * 100 / total))
    gb=$((avail / 1048576))
    if [ "$pct" -lt "$disk_min_pct" ] || [ "$gb" -lt "$disk_min_gb" ]; then
      problem "only $gb GB ($pct%) free on $label"
    fi
  done
}

check_memory() {
  problems=""
  total=$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)
  avail=$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)
  [ -n "$total" ] && [ -n "$avail" ] && [ "$total" -gt 0 ] || return 0
  pct=$((avail * 100 / total))
  if [ "$pct" -lt "$mem_min_pct" ]; then
    problem "only $((avail / 1024)) MB ($pct%) of $((total / 1048576)) GB memory available"
  fi
}

check_load() {
  problems=""
  cores=$(awk '/^processor/ {n++} END {print n + 0}' /proc/cpuinfo)
  [ "$cores" -gt 0 ] || cores=1
  load=$(awk '{print $3}' /proc/loadavg)
  # Compare in hundredths: the shell has no decimals.
  load100=$(echo "$load" | awk '{printf "%d", $1 * 100}')
  if [ "$load100" -gt $((load_max * cores * 100)) ]; then
    problem "15-minute load is $load on $cores cores"
  fi
}

newest_age_hours() { # newest_age_hours <dir> : age of the newest automatic backup in hours, or nothing
  newest=$(ls -1t "$1"/auto-lfct-*.dump 2> /dev/null | head -n 1)
  [ -n "$newest" ] || return 0
  echo $((($(date +%s) - $(stat -c %Y "$newest")) / 3600))
}

check_backups() {
  problems=""
  [ "$backup_hours" != "0" ] || return 0
  # The backup service makes one when the stack starts: give it an hour before calling a missing backup a problem.
  fresh_start=$(($(date +%s) - started < 3600))
  allowed=$((backup_hours + 2))
  for spec in "/backups:" "/backups-copy:second copy: "; do
    dir="${spec%%:*}"
    label="${spec#*:}"
    [ "$dir" != "/backups-copy" ] || [ "${BACKUP_COPY:-}" = "on" ] || continue
    age=$(newest_age_hours "$dir")
    if [ -z "$age" ]; then
      [ "$fresh_start" = "1" ] || problem "${label}no automatic backup found"
    elif [ "$age" -gt "$allowed" ]; then
      problem "${label}the newest automatic backup is $age hours old (one is due every $backup_hours)"
    fi
  done
}

push() { # push <name> : sends the result of the last check (in $problems) to Gatus
  url="$gatus/api/v1/endpoints/$(key server "$1")/external?success=true"
  [ -z "$problems" ] || url="$gatus/api/v1/endpoints/$(key server "$1")/external?success=false&error=$(urlencode "$problems")"
  if wget -q -T 10 -O /dev/null --post-data "" --header "Authorization: Bearer $token" "$url" 2> /dev/null; then
    [ "$gatus_down" = "0" ] || log "Gatus is reachable again."
    gatus_down=0
  else
    [ "$gatus_down" = "1" ] || log "Could not push to Gatus at $gatus (still starting?); retrying every ${interval}s."
    gatus_down=1
  fi
}

# --- main ------------------------------------------------------------------------------------------------------

umask 077 # the generated files hold the SMTP password
[ -s "$conf/.token" ] || od -An -N24 -tx1 /dev/urandom | tr -d ' \n' > "$conf/.token"
token=$(cat "$conf/.token")
write_alerting
write_services
write_checks
touch "$conf/ready"
log "Wrote the Gatus configuration; checking this server every ${interval}s."

gatus_down=0
sleep 10 # Gatus starts once this agent is healthy; give it a moment before the first push
while true; do
  for check in disk memory load backups; do
    "check_$check"
    case "$check" in
      disk) push "Disk space" ;;
      memory) push "Memory" ;;
      load) push "CPU load" ;;
      backups) push "Backups" ;;
    esac
    [ -z "$problems" ] || log "$check: $problems"
  done
  touch "$conf/ready"
  sleep "$interval"
done

#!/bin/sh
# Opens LF Cert Trainer to the internet with Tailscale Funnel, so people can use it from any browser without
# installing Tailscale. Funnel offers only three HTTPS ports (443, 8443 and 10000), so the app and its lab
# terminal share 443 (the terminal under /terminal) and each docs-pane site gets one of the other two:
#
#   https://<name>.ts.net             the app                    -> 127.0.0.1:4000     public
#   https://<name>.ts.net/terminal/   lab terminal (WebSocket)   -> 127.0.0.1:4001     public
#   https://<name>.ts.net:8443        docs pane: kubernetes.io   -> 127.0.0.1:4011     public
#   https://<name>.ts.net:10000       docs pane: helm.sh         -> 127.0.0.1:4012     public
#   https://<name>.ts.net:8446        status page (monitoring)   -> 127.0.0.1:4090     your tailnet only
#
# Mailpit, Postgres and the narrator stay on 127.0.0.1 and are not published at all.
#
#   scripts/tailscale-funnel.sh        turn Funnel on (and update .env to match)
#   scripts/tailscale-funnel.sh off    back to tailnet-only (scripts/tailscale-serve.sh's layout)
#   scripts/tailscale-funnel.sh container lf-cert-training.tailXXXX.ts.net [tskey-auth-...]
#                                      instead of this computer's Tailscale, publish through the `funnel` service in
#                                      compose.yaml: a Tailscale device of its own, with its own name. Only writes
#                                      .env (no tailscale CLI needed); then run `docker compose up -d`.
#
# It also edits .env: the terminal and docs URLs for the layout above, and SIGNUP_MODE=invite (so strangers cannot
# make accounts; admins add people in Admin > Users). A copy of the old file is kept as .env.before-funnel.
# Afterwards run `docker compose up -d` so the app picks up the new .env. See docs/self-hosting.md.
#
# Needs: MagicDNS, HTTPS certificates and the "funnel" node attribute in your tailnet policy (admin console).
# Linux: runs tailscale through sudo. Windows (Git Bash): open Git Bash as administrator.
set -eu
cd "$(dirname "$0")/.."

[ -f .env ] || { echo "No .env here. Run scripts/selfhost-init.sh first (docs/self-hosting.md)." >&2; exit 1; }
ts="tailscale"
if [ "$(id -u)" != "0" ] && command -v sudo > /dev/null 2>&1; then ts="sudo tailscale"; fi

env_value() { sed -n "s/^$1=//p" .env | tail -n 1 | sed 's/^["'\'']//; s/["'\'']$//'; }

# Sets KEY=value in .env, replacing the line if there is one, keeping the file private.
set_env() {
  umask 077
  tmp=".env.tmp.$$"
  if grep -q "^$1=" .env; then
    awk -v k="$1" -v v="$2" 'index($0, k "=") == 1 { print k "=" v; next } { print }' .env > "$tmp"
  else
    cat .env > "$tmp"
    printf '%s=%s\n' "$1" "$2" >> "$tmp"
  fi
  mv "$tmp" .env
}

if [ "${1:-}" = "container" ]; then
  name="${2:-}"
  case "$name" in
    *.*.ts.net) ;;
    *) echo "Usage: scripts/tailscale-funnel.sh container <name>.<tailnet>.ts.net [auth key]" >&2
       echo "The tailnet part is in the admin console under DNS (Tailnet DNS name), e.g. lf-cert-training.tail1234.ts.net." >&2
       exit 1 ;;
  esac
  [ -e .env.before-funnel ] || { umask 077; cp .env .env.before-funnel; }
  set_env TS_HOSTNAME "${name%%.*}"
  [ -n "${3:-}" ] && set_env TS_AUTHKEY "$3"
  set_env APP_URL "https://$name"
  set_env LAB_TERMINAL_URL "wss://$name"
  set_env LAB_DOCS_URL "kubernetes.io=https://$name:8443,helm.sh=https://$name:10000"
  set_env SIGNUP_MODE invite
  profiles=$(env_value COMPOSE_PROFILES)
  case ",$profiles," in
    *,funnel,*) ;;
    ,,) set_env COMPOSE_PROFILES funnel ;;
    *) set_env COMPOSE_PROFILES "$profiles,funnel" ;;
  esac
  [ -n "$(env_value TS_AUTHKEY)" ] || echo "Add TS_AUTHKEY=tskey-auth-... to .env before starting (admin console > Settings > Keys)." >&2
  echo "Updated .env for https://$name through the funnel container (old file kept as .env.before-funnel)."
  echo "If this computer also runs 'tailscale funnel' for the app, turn that off: tailscale serve reset (as administrator)."
  echo "Next: docker compose up -d   (then docker compose logs funnel, and scripts/smoke.sh)"
  exit 0
fi

command -v tailscale > /dev/null 2>&1 || { echo "Tailscale is not installed (see docs/self-hosting.md)." >&2; exit 1; }

app_url=$(env_value APP_URL)
host=$(printf '%s' "$app_url" | sed -n 's#^https://\([^/:]*\).*#\1#p')
case "$host" in
  *.ts.net) ;;
  *) echo "APP_URL in .env is '$app_url'; Funnel needs https://<name>.<tailnet>.ts.net (see docs/self-hosting.md)." >&2; exit 1 ;;
esac


web="$(env_value WEB_PORT)"; web="${web:-4000}"
controller="$(env_value LAB_CONTROLLER_PORT)"; controller="${controller:-4001}"
monitor="$(env_value MONITOR_PORT)"; monitor="${monitor:-4090}"

if [ "${1:-on}" = "off" ]; then
  echo "Turning Funnel off: the app goes back to your tailnet only."
  $ts serve reset
  set_env LAB_TERMINAL_URL "wss://$host:8443"
  set_env LAB_DOCS_URL "kubernetes.io=https://$host:8444,helm.sh=https://$host:8445"
  WEB_PORT="$web" LAB_CONTROLLER_PORT="$controller" MONITOR_PORT="$monitor" sh scripts/tailscale-serve.sh
  echo
  echo "Updated .env (terminal and docs URLs). SIGNUP_MODE is left as it is ($(env_value SIGNUP_MODE)); set it to open in .env if you want."
  echo "Next: docker compose up -d"
  exit 0
fi

[ -e .env.before-funnel ] || { umask 077; cp .env .env.before-funnel; }
set_env LAB_TERMINAL_URL "wss://$host"
set_env LAB_DOCS_URL "kubernetes.io=https://$host:8443,helm.sh=https://$host:10000"
mode=$(env_value SIGNUP_MODE)
if [ "$mode" = "open" ] && [ "${KEEP_OPEN_SIGNUPS:-}" = "1" ]; then
  echo "Warning: SIGNUP_MODE=open kept (KEEP_OPEN_SIGNUPS=1): anyone on the internet can make an account." >&2
else
  set_env SIGNUP_MODE invite
fi

# Start from a clean slate: the tailnet-only layout used 8443-8445 for other things.
$ts serve reset
$ts funnel --bg --https=443 "http://127.0.0.1:$web"
# Tailscale strips the /terminal mount before proxying and adds the target's own /terminal back, so the controller
# sees /terminal/<session> just as it does on a laptop.
$ts funnel --bg --https=443 --set-path=/terminal "http://127.0.0.1:$controller/terminal"
$ts funnel --bg --https=8443 "http://127.0.0.1:4011"
$ts funnel --bg --https=10000 "http://127.0.0.1:4012"
# The status page stays private: serve, not funnel.
$ts serve --bg --https=8446 "http://127.0.0.1:$monitor"
echo
$ts funnel status
echo
echo "Funnel is on for https://$host. Updated .env: LAB_TERMINAL_URL, LAB_DOCS_URL, SIGNUP_MODE=$(env_value SIGNUP_MODE)."
echo "Next: docker compose up -d   (then scripts/smoke.sh to check it)"

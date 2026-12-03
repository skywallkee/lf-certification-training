#!/bin/sh
# Smoke test of a running stack, from outside it, the way a browser reaches it:
#
#   scripts/smoke.sh                  checks the stack described by .env (or the local defaults)
#   APP_URL=https://box.tailnet.ts.net LAB_TERMINAL_URL=wss://box.tailnet.ts.net:8443 scripts/smoke.sh
#
# Checks: the web app answers and reaches its database, the main pages render, the lab controller is up, and the
# terminal WebSocket upgrades for the app's own address (and is refused for another one), which is what the lab
# player needs. The narrator and the mail inbox are reported but never fail the run (they are optional).
# Exits 1 when a required check fails. Needs only sh and curl. In a browser, Admin > System health runs the same
# terminal check from that browser.
set -u
cd "$(dirname "$0")/.."

# Values from .env unless already set in the environment.
env_value() {
  [ -f .env ] || return 0
  sed -n "s/^$1=//p" .env | tail -n 1 | sed 's/^["'\'']//; s/["'\'']$//'
}
WEB_PORT="${WEB_PORT:-$(env_value WEB_PORT)}"
WEB_PORT="${WEB_PORT:-4000}"
LAB_CONTROLLER_PORT="${LAB_CONTROLLER_PORT:-$(env_value LAB_CONTROLLER_PORT)}"
LAB_CONTROLLER_PORT="${LAB_CONTROLLER_PORT:-4001}"
NARRATOR_PORT="${NARRATOR_PORT:-$(env_value NARRATOR_PORT)}"
NARRATOR_PORT="${NARRATOR_PORT:-4880}"
MAILPIT_PORT="${MAILPIT_PORT:-$(env_value MAILPIT_PORT)}"
MAILPIT_PORT="${MAILPIT_PORT:-4025}"
APP_URL="${APP_URL:-$(env_value APP_URL)}"
APP_URL="${APP_URL:-http://localhost:$WEB_PORT}"
APP_URL="${APP_URL%/}"
LAB_TERMINAL_URL="${LAB_TERMINAL_URL:-$(env_value LAB_TERMINAL_URL)}"
LAB_TERMINAL_URL="${LAB_TERMINAL_URL:-ws://localhost:$LAB_CONTROLLER_PORT}"
# The web app as seen from this machine (the published port; APP_URL may be a proxy in front of it).
WEB_LOCAL="${WEB_LOCAL:-http://localhost:$WEB_PORT}"
CONTROLLER_LOCAL="${CONTROLLER_LOCAL:-http://localhost:$LAB_CONTROLLER_PORT}"

failures=0
pass() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; failures=$((failures + 1)); }
note() { printf '  --    %s\n' "$1"; }

# HTTP status of a GET (000 when nothing answers).
status_of() { curl -ksS -o /dev/null -w '%{http_code}' --max-time 15 "$1" 2>/dev/null || true; }

expect_page() {
  code=$(status_of "$1$2")
  if [ "$code" = 200 ]; then pass "$2 renders ($1)"; else fail "$2 answered $code ($1)"; fi
}

# Status line of a WebSocket upgrade to the terminal probe with the given Origin.
probe_status() {
  http_url=$(printf '%s' "$LAB_TERMINAL_URL" | sed 's#^ws://#http://#; s#^wss://#https://#; s#/*$##')
  curl -ksS -i -N --max-time 5 -o - \
    -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
    -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' -H "Origin: $1" \
    "$http_url/terminal/probe" 2>/dev/null | head -n 1 | tr -d '\r' | cut -d' ' -f2
}

echo "Smoke test: app $APP_URL, terminal $LAB_TERMINAL_URL"

echo "Web app"
health=$(curl -ksS --max-time 10 "$WEB_LOCAL/api/health" 2>/dev/null || true)
case "$health" in
  *'"ok":true'*) pass "/api/health: app up, database answers" ;;
  *) fail "/api/health answered '${health:-nothing}' ($WEB_LOCAL)" ;;
esac
for path in /sign-in /certs /certs/cka /certs/cka/lessons/cka-course-introduction /search?q=pod; do expect_page "$WEB_LOCAL" "$path"; done
if [ "$APP_URL" != "$WEB_LOCAL" ]; then expect_page "$APP_URL" /sign-in; fi
SIGNUP_MODE="${SIGNUP_MODE:-$(env_value SIGNUP_MODE)}"
if [ "${SIGNUP_MODE:-open}" != "open" ]; then
  # Invite-only: the sign-up API itself must refuse a stranger (the form is only one way in). No account is made.
  code=$(curl -ksS -o /dev/null -w '%{http_code}' --max-time 10 -X POST -H 'Content-Type: application/json' -H "Origin: $APP_URL" \
    -d '{"name":"Smoke test","email":"smoke-test-not-invited@example.com","password":"not-a-real-password-123"}' \
    "$WEB_LOCAL/api/auth/sign-up/email" 2>/dev/null || true)
  if [ "$code" = 403 ]; then pass "sign-ups are invite-only (the sign-up API refuses strangers)"; else fail "SIGNUP_MODE is $SIGNUP_MODE but the sign-up API answered '$code' (403 expected): run docker compose up -d after changing .env"; fi
fi

echo "Lab controller"
controller=$(curl -ksS --max-time 10 "$CONTROLLER_LOCAL/health" 2>/dev/null || true)
case "$controller" in
  *'"ok":true'*) pass "/health: $controller" ;;
  *) fail "/health answered '${controller:-nothing}' ($CONTROLLER_LOCAL)" ;;
esac
code=$(probe_status "$APP_URL")
if [ "$code" = 101 ]; then
  pass "terminal WebSocket upgrades for pages at $APP_URL"
else
  fail "terminal WebSocket for pages at $APP_URL answered '${code:-nothing}' (101 expected): is APP_URL the address you open the app at, and LAB_TERMINAL_URL reachable from here?"
fi
code=$(probe_status "http://not-this-app.invalid")
if [ "$code" = 403 ]; then pass "terminal WebSocket refuses other origins"; else fail "terminal WebSocket for another origin answered '${code:-nothing}' (403 expected)"; fi

echo "Optional services"
code=$(status_of "http://localhost:$NARRATOR_PORT/health")
if [ "$code" = 200 ]; then pass "narrator answers"; else note "narrator answered $code (lesson videos fall back to the browser's voice)"; fi
code=$(status_of "http://localhost:$MAILPIT_PORT/readyz")
if [ "$code" = 200 ]; then pass "local mail inbox answers"; else note "local mail inbox answered $code (fine when SMTP_URL sends real mail)"; fi

if [ "$failures" -gt 0 ]; then
  echo "$failures check(s) failed."
  exit 1
fi
echo "All required checks passed."

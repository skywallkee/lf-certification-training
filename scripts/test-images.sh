#!/bin/sh
# Checks the built images (docker compose build first): who they run as, healthchecks, size budgets, that no build
# secret or credential is baked into a layer, and that the app images cannot rewrite their own code. CI runs it in
# the "Docker images" job; run it locally the same way. Exits non-zero on the first image that fails a rule, after
# checking them all.
set -u
fail=0
ok() { printf '  ok    %s\n' "$1"; }
bad() { printf '  FAIL  %s\n' "$1"; fail=1; }

# image | user rule | healthcheck | size budget in MB
# The lab controller starts as root on purpose: its entrypoint joins the docker socket's group, then drops to node.
# The kubeadm node and the lab tools image are cluster nodes and the learner's workstation, which run as root.
IMAGES="
lfct-web:local|nonroot|yes|300
lfct-setup:local|nonroot|no|280
lfct-lab-controller:local|drops|yes|280
lfct-narrator:local|nonroot|yes|800
lfct-lab-tools:local|any|no|1000
lfct-kubeadm-node:local|any|no|2700
"

for row in $IMAGES; do
  image=$(echo "$row" | cut -d'|' -f1)
  user_rule=$(echo "$row" | cut -d'|' -f2)
  health=$(echo "$row" | cut -d'|' -f3)
  budget=$(echo "$row" | cut -d'|' -f4)
  echo "$image"
  if ! docker image inspect "$image" > /dev/null 2>&1; then
    bad "not built (docker compose build)"
    continue
  fi

  user=$(docker image inspect -f '{{.Config.User}}' "$image")
  case "$user_rule" in
    nonroot)
      if [ -z "$user" ] || [ "$user" = root ] || [ "$user" = 0 ] || [ "${user%%:*}" = 0 ]; then bad "runs as root (USER is '${user:-unset}')"; else ok "runs as $user"; fi ;;
    drops)
      out=$(docker run --rm --entrypoint sh "$image" -c 'grep -c "process.setuid\|setuid(" /app/docker-entrypoint.mjs 2>/dev/null || echo 0')
      if [ "${out:-0}" -gt 0 ]; then ok "entrypoint drops root"; else bad "entrypoint does not drop root"; fi ;;
    *) ok "user rule: none (${user:-root})" ;;
  esac

  hc=$(docker image inspect -f '{{if .Config.Healthcheck}}{{json .Config.Healthcheck.Test}}{{end}}' "$image")
  if [ "$health" = yes ]; then
    if [ -n "$hc" ]; then ok "healthcheck $hc"; else bad "no HEALTHCHECK"; fi
  fi

  size=$(docker image inspect -f '{{.Size}}' "$image")
  mb=$((size / 1000000))
  if [ "$mb" -le "$budget" ]; then ok "${mb} MB (budget ${budget} MB)"; else bad "${mb} MB is over the ${budget} MB budget"; fi

  # Build secrets (the proxy CA) are mounted, never copied; credentials never go in ENV.
  if docker history --no-trunc --format '{{.CreatedBy}}' "$image" | grep -Eiq 'BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY|(PASSWORD|SECRET|TOKEN)=[^$ ]'; then
    bad "a layer's command carries a credential"
  else ok "no credential in layer commands"; fi
  if docker image inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$image" | grep -Eiq '^[A-Z_]*(PASSWORD|SECRET|TOKEN)[A-Z_]*=.+'; then
    bad "ENV sets a credential"
  else ok "no credential in ENV"; fi
done

# The web app's files belong to root: a compromised app process cannot rewrite its own code.
echo "lfct-web:local files"
if docker image inspect lfct-web:local > /dev/null 2>&1; then
  if docker run --rm --entrypoint sh lfct-web:local -c 'test ! -w /app/platform/apps/web/server.js && test ! -w /app/platform/apps/web'; then ok "the app cannot write its own code"; else bad "the app code is writable by the app user"; fi
fi

exit $fail

#!/bin/sh
# Network namespace of lfct-metadata.service: `up` creates it (idempotent), `down` removes it.
#   node: lfct-md0 169.254.169.1/24  <->  lfct-metadata netns: lfct-md1 169.254.169.254/24 and 169.254.169.10/24
set -eu
ns=lfct-metadata
case "${1:-}" in
up)
  ip netns list | grep "^$ns\b" >/dev/null || ip netns add "$ns"
  if ! ip link show lfct-md0 >/dev/null 2>&1; then
    ip link add lfct-md0 type veth peer name lfct-md1 netns "$ns"
  fi
  ip addr replace 169.254.169.1/24 dev lfct-md0
  ip link set lfct-md0 up
  ip -n "$ns" link set lo up
  ip -n "$ns" addr replace 169.254.169.254/24 dev lfct-md1
  ip -n "$ns" addr replace 169.254.169.10/24 dev lfct-md1
  ip -n "$ns" link set lfct-md1 up
  ip -n "$ns" route replace default via 169.254.169.1
  ;;
down)
  ip link del lfct-md0 2>/dev/null || true
  ip netns del "$ns" 2>/dev/null || true
  ;;
*)
  echo "usage: $0 up|down" >&2
  exit 2
  ;;
esac

#!/bin/bash
# Runs one command in a short-lived pod and prints what it wrote: for lab checks and setups that test the cluster
# from inside, as a client pod would (wget a Service, look up a name).
#
# Why not `kubectl run --rm -i`: kubectl attaches only after the container has started, and a command that is done
# by then leaves kubectl to fall back to the pod's log, which fails now and then ("container not found") with
# kubectl and Kubernetes v1.37. A last line without a newline never reaches the log either. This waits for the pod
# to finish, then reads its log, and adds the newline.
#
# Usage: lab-probe [--context <cluster>] [-n <namespace>] <pod-name> <image> [kubectl run flags] -- <command> [args...]
#   for example: lab-probe -n default probe-1 busybox:1.37 --overrides='{"spec":{"nodeName":"node01"}}' -- wget -qO- http://web
# Prints the command's output. Exits 0 when the command succeeded, 1 when it failed or did not finish in 90 s.
set -uo pipefail
ctx=()
ns=default
while [ $# -gt 0 ]; do
  case "$1" in
    --context) ctx=(--context "$2"); shift 2 ;;
    -n|--namespace) ns=$2; shift 2 ;;
    *) break ;;
  esac
done
[ $# -ge 3 ] || { echo "usage: lab-probe [--context <cluster>] [-n <namespace>] <pod-name> <image> [kubectl run flags] -- <command> [args...]" >&2; exit 2; }
name=$1 image=$2
shift 2
extra=()
while [ $# -gt 0 ] && [ "$1" != "--" ]; do extra+=("$1"); shift; done
[ "${1:-}" = "--" ] && shift
[ $# -gt 0 ] || { echo "lab-probe: no command after --" >&2; exit 2; }
k() { kubectl "${ctx[@]}" -n "$ns" "$@"; }
k run "$name" --restart=Never --image="$image" "${extra[@]}" --command -- sh -c '"$0" "$@"; s=$?; echo; exit $s' "$@" >/dev/null || exit 1
phase=
for _ in $(seq 1 180); do
  phase=$(k get pod "$name" -o jsonpath='{.status.phase}' 2>/dev/null)
  case "$phase" in Succeeded|Failed) break ;; esac
  sleep 0.5
done
k logs "$name" 2>/dev/null
k delete pod "$name" --timeout=30s >/dev/null 2>&1
[ "$phase" = Succeeded ]

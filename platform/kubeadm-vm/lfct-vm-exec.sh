#!/bin/bash
# Runs a command in the microVM, as `docker exec` would in a container node: same arguments, stdin, output and
# exit status. Waits for the guest's ssh server (up to LFCT_VM_EXEC_WAIT seconds, 180 by default) on the first call.
set -uo pipefail
opts=(-q -i /vm/id_ed25519 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR
  -o ConnectTimeout=5 -o ServerAliveInterval=15 -o BatchMode=yes)
deadline=$(( $(date +%s) + ${LFCT_VM_EXEC_WAIT:-180} ))
until ssh "${opts[@]}" root@10.255.0.2 true </dev/null 2>/dev/null; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "lfct-vm-exec: the VM's ssh server did not answer" >&2
    exit 255
  fi
  sleep 1
done
exec ssh "${opts[@]}" root@10.255.0.2 -- "$(printf '%q ' "$@")"

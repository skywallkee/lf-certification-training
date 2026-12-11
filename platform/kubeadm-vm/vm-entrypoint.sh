#!/bin/bash
# The microVM node container's entrypoint: hand the container's network over to a QEMU/KVM guest and boot it.
#
#   eth0 (the lab network)  <-- tc mirred, both ways -->  tap0  <-->  guest eth0, same address and MAC
#   tap1 10.255.0.1/30      <-- private link -->                       guest eth1 10.255.0.2: lfct-vm-exec (ssh), DNS
#
# Environment: LFCT_VM_MEMORY_MB (2048), LFCT_VM_CPUS (2), LFCT_VM_SHARES ("PATH:ro PATH:rw ...", the container's
# bind mounts to pass on over 9p), LFCT_VM_ACCEL (kvm; tcg only to try the image on a machine without KVM).
set -euo pipefail

accel=${LFCT_VM_ACCEL:-kvm}
if [ "$accel" = kvm ] && [ ! -c /dev/kvm ]; then
  echo "lfct-vm-node: /dev/kvm is missing: this node boots a VM and needs a host with KVM (see ADR 0043)" >&2
  exit 1
fi

mac=$(cat /sys/class/net/eth0/address)
mtu=$(cat /sys/class/net/eth0/mtu)
cidr=$(ip -4 -o addr show dev eth0 | awk '{print $4; exit}')
gw=$(ip -4 route show default | awk '{print $3; exit}')
host=$(hostname)

ip tuntap add dev tap0 mode tap
ip link set tap0 mtu "$mtu" up
tc qdisc add dev eth0 ingress
tc filter add dev eth0 parent ffff: protocol all u32 match u32 0 0 action mirred egress redirect dev tap0
tc qdisc add dev tap0 ingress
tc filter add dev tap0 parent ffff: protocol all u32 match u32 0 0 action mirred egress redirect dev eth0

ip tuntap add dev tap1 mode tap
ip addr add 10.255.0.1/30 dev tap1
ip link set tap1 up
# DNS for the guest: Docker's resolver answers only inside this network namespace.
dnsmasq --no-resolv --no-hosts --server=127.0.0.11 --listen-address=10.255.0.1 --bind-dynamic --user=root

shares=() share_param=()
i=0
for share in ${LFCT_VM_SHARES:-}; do
  path=${share%:*} mode=${share##*:}
  ro=; [ "$mode" = ro ] && ro=,readonly=on
  shares+=(-virtfs "local,path=$path,mount_tag=share$i,security_model=none$ro")
  share_param+=("share$i:$path:$mode")
  i=$((i + 1))
done
shares_csv=$(IFS=,; echo "${share_param[*]:-}")

install -d /var/lib/lfct-vm
qemu-img create -q -f qcow2 -b /vm/root.qcow2 -F qcow2 /var/lib/lfct-vm/disk.qcow2

cpu=host; [ "$accel" = kvm ] || cpu=max
cmdline="console=ttyS0 root=/dev/vda rw rootfstype=ext4 net.ifnames=0 panic=-1 apparmor=1 security=apparmor"
cmdline+=" lfct.ip=$cidr lfct.gw=$gw lfct.mtu=$mtu lfct.host=$host lfct.shares=$shares_csv"

exec qemu-system-x86_64 \
  -name "$host" -machine "q35,accel=$accel" -cpu "$cpu" \
  -smp "${LFCT_VM_CPUS:-2}" -m "${LFCT_VM_MEMORY_MB:-2048}" \
  -uuid "$(cat /proc/sys/kernel/random/uuid)" \
  -nodefaults -no-user-config -display none -serial stdio -monitor none -no-reboot \
  -kernel /vm/vmlinuz -append "$cmdline" \
  -drive "file=/var/lib/lfct-vm/disk.qcow2,if=virtio,cache=unsafe,discard=unmap" \
  -netdev tap,id=lab,ifname=tap0,script=no,downscript=no -device "virtio-net-pci,netdev=lab,mac=$mac" \
  -netdev tap,id=ctl,ifname=tap1,script=no,downscript=no -device virtio-net-pci,netdev=ctl,mac=52:54:00:ff:00:02 \
  -device virtio-rng-pci \
  "${shares[@]}"

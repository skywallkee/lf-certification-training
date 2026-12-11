#!/bin/sh
# Runs once at boot in the microVM (lfct-vm-boot.service). Reads from /proc/cmdline:
#   lfct.ip=ADDR/PREFIX lfct.gw=GATEWAY lfct.mtu=MTU lfct.host=NAME lfct.shares=TAG:PATH:ro|rw,...
set -eu
param() { tr ' ' '\n' < /proc/cmdline | sed -n "s/^lfct\.$1=//p" | tail -1; }
ip=$(param ip) gw=$(param gw) mtu=$(param mtu) host=$(param host) shares=$(param shares)

# Kernel modules a kubeadm node loads (the container node got them from the host).
for m in overlay br_netfilter 9p 9pnet_virtio; do modprobe "$m" 2>/dev/null || true; done
sysctl -q -w net.ipv4.ip_forward=1 net.bridge.bridge-nf-call-iptables=1 net.bridge.bridge-nf-call-ip6tables=1

# The lab network on eth0, with the container's address; the private link to the container on eth1.
ip link set lo up
ip link set eth0 mtu "${mtu:-1500}" up
ip addr replace "$ip" dev eth0
ip route replace default via "$gw" dev eth0
ip link set eth1 up
ip addr replace 10.255.0.2/30 dev eth1

hostname "$host"
printf '%s\n' "$host" > /etc/hostname
printf '%s\n' '127.0.0.1 localhost' '::1 localhost ip6-localhost ip6-loopback' "${ip%/*} $host" > /etc/hosts
# containerd's OCI hook from kind (mount-product-files.sh) copies these into every container; kind's entrypoint,
# which a VM does not run, writes them. The VM's own DMI values are already unique.
mkdir -p /kind
cat /sys/class/dmi/id/product_name > /kind/product_name 2>/dev/null || echo kvm > /kind/product_name
cat /sys/class/dmi/id/product_uuid > /kind/product_uuid 2>/dev/null || cat /proc/sys/kernel/random/uuid > /kind/product_uuid

# The container forwards DNS to Docker's resolver, which knows the lab's names (controlplane, node01, the cluster).
rm -f /etc/resolv.conf
printf '%s\n' 'nameserver 10.255.0.1' > /etc/resolv.conf

# The container's bind mounts (kubeadm's output, the image cache, Trivy's database), shared over 9p.
IFS=,
for share in $shares; do
  tag=${share%%:*} rest=${share#*:}
  path=${rest%:*} mode=${rest##*:}
  mkdir -p "$path"
  mount -t 9p -o "trans=virtio,version=9p2000.L,msize=512000,$mode" "$tag" "$path"
done

# syntax=docker/dockerfile:1.7
# MicroVM node image for kubeadm labs that need the node's own kernel (ADR 0043): AppArmor, which the home server's
# CentOS kernel lacks, and anything else a container node cannot do. The container runs QEMU with KVM; the VM boots
# an Ubuntu kernel on a disk made from the kubeadm node image (platform/kubeadm-node), so it has the same tools,
# packages and images. The VM takes over the container's network identity (address, MAC, name): to the lab, the
# container is the node. The controller reaches the VM's shell through `lfct-vm-exec`, over a private link.
#
# Ubuntu packages come over plain HTTP from its archive (signed), so a TLS-inspecting proxy needs no CA here.
# `docker compose build kubeadm-vm` builds the kubeadm node image first and passes it in as the build context
# "kubeadm-node"; by hand: docker build --build-context kubeadm-node=docker-image://lfct-kubeadm-node:local .
# Needs /dev/kvm at run time.

ARG NODE_IMAGE=kubeadm-node
ARG UBUNTU_IMAGE=ubuntu:24.04

# --- The kernel: Ubuntu's, with AppArmor, overlayfs, br_netfilter, WireGuard and 9p --------------------------------
FROM ${UBUNTU_IMAGE} AS kernel
RUN <<'SH'
set -eu
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends linux-image-virtual
ver=$(ls /lib/modules)
install -d /out
cp "/boot/vmlinuz-$ver" /out/vmlinuz
install -d /out/modules
cp -a "/lib/modules/$ver" /out/modules/
# The boot needs no initramfs: the disk, its file system and the console are built in.
for opt in CONFIG_VIRTIO_BLK CONFIG_VIRTIO_PCI CONFIG_EXT4_FS CONFIG_SERIAL_8250_CONSOLE CONFIG_SECURITY_APPARMOR; do
  grep -q "^$opt=y" "/boot/config-$ver" || { echo "$opt is not built into $ver"; exit 1; }
done
for mod in overlay br_netfilter 9p 9pnet_virtio virtio_net wireguard vxlan; do
  modinfo -k "$ver" "$mod" >/dev/null 2>&1 || grep -q "/$mod.ko" "/lib/modules/$ver/modules.builtin" || { echo "no module $mod"; exit 1; }
done
SH

# --- The node's file system, exactly as the container node has it ---------------------------------------------------
FROM ${NODE_IMAGE} AS node

# --- The disk: an ext4 image of the node's file system with the kernel's modules and the VM's boot unit ------------
FROM ${UBUNTU_IMAGE} AS disk
RUN <<'SH'
set -eu
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends e2fsprogs qemu-utils openssh-client
SH
COPY --from=node / /rootfs/
# The node image is Debian with a merged /usr: /lib is a link to usr/lib.
COPY --from=kernel /out/modules/ /rootfs/usr/lib/modules/
COPY --chmod=0755 guest/lfct-vm-boot.sh /rootfs/usr/local/lib/lfct/vm-boot
COPY --chmod=0644 guest/lfct-vm-boot.service /rootfs/etc/systemd/system/lfct-vm-boot.service
COPY --chmod=0755 guest/kubelet-cgroups.sh /rootfs/usr/local/lib/lfct/kubelet-cgroups
WORKDIR /rootfs
RUN <<'SH'
set -eu
# Docker's files: in the VM, the boot unit writes them.
rm -f etc/hostname etc/hosts etc/resolv.conf .dockerenv
: > etc/machine-id
printf '%s\n' '/dev/vda / ext4 rw,relatime 0 1' > etc/fstab
[ -L lib ] || { echo "expected a merged /usr in the node image"; exit 1; }
# kind's kubelet drop-in makes the kubelet's cgroups in a way only a container allows: replace its steps.
printf '%s\n' '[Service]' 'ExecStartPre=' 'ExecStartPre=/usr/local/lib/lfct/kubelet-cgroups' > etc/systemd/system/kubelet.service.d/20-lfct-vm.conf
install -d etc/systemd/system/multi-user.target.wants
ln -sf /etc/systemd/system/lfct-vm-boot.service etc/systemd/system/multi-user.target.wants/lfct-vm-boot.service
# The controller's key, accepted only over the private link from the container.
ssh-keygen -q -t ed25519 -N '' -C lfct-vm -f /vm-key
install -d -m 0700 root/.ssh
printf 'from="10.255.0.1",no-agent-forwarding,no-X11-forwarding %s\n' "$(cat /vm-key.pub)" >> root/.ssh/authorized_keys
chmod 600 root/.ssh/authorized_keys
SH
WORKDIR /
RUN <<'SH'
set -eu
install -d /out
# 16 GB, sparse: the disk grows as the lab's images and pods fill it.
mkfs.ext4 -q -L root -E root_owner=0:0 -d /rootfs /out/root.img 16G
qemu-img convert -O qcow2 /out/root.img /out/root.qcow2
rm /out/root.img
SH

# --- The node: QEMU and what the container needs around it -----------------------------------------------------------
FROM ${UBUNTU_IMAGE}
RUN <<'SH'
set -eu
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends qemu-system-x86 qemu-utils iproute2 openssh-client dnsmasq-base
rm -rf /var/lib/apt/lists/*
SH
COPY --from=kernel /out/vmlinuz /vm/vmlinuz
COPY --from=disk /out/root.qcow2 /vm/root.qcow2
COPY --from=disk --chmod=0600 /vm-key /vm/id_ed25519
COPY --chmod=0755 vm-entrypoint.sh /usr/local/bin/lfct-vm-node
COPY --chmod=0755 lfct-vm-exec.sh /usr/local/bin/lfct-vm-exec
ENTRYPOINT ["/usr/local/bin/lfct-vm-node"]

# 0043. MicroVM nodes for kubeadm labs that need their own kernel

Date: 2026-12-10
Status: Accepted

## Context

Lab nodes are containers, and containers share the host's kernel. The home server runs CentOS, whose kernel has
SELinux and no AppArmor, so the CKS AppArmor topic (load a profile on a node, confine a pod with it) cannot work on
a container node there. Loading profiles into a shared host kernel is untidy anyway: every session sees them.
The user chose (2026-12-09) to boot such nodes as virtual machines inside containers.

## Decision

1. **A cluster field `vm: true`** (kubeadm only). Each node of such a cluster is a container from a second node
   image, `lfct-kubeadm-vm` (platform/kubeadm-vm), which runs QEMU with KVM.
2. **The VM's disk is the kubeadm node image.** The image build copies the node image's file system into an ext4
   disk (qcow2, with a per-boot overlay), adds the modules of Ubuntu 24.04's kernel (`linux-image-virtual`, with
   AppArmor, overlayfs, br_netfilter, WireGuard and 9p) and boots that kernel directly, with no initramfs. Tools,
   packages, preloaded images and ssh are the same as on a container node, with nothing to maintain twice.
3. **The VM takes the container's place on the network.** The container's `eth0` and a tap device are joined
   with tc `mirred` redirects both ways, and the guest uses the container's address and MAC, so the lab's names
   (controlplane, the cluster's name) reach the VM. A private link (10.255.0.0/30) joins container and guest for
   DNS (dnsmasq forwards to Docker's resolver, which answers only inside the container) and for control.
4. **The controller runs node commands through `lfct-vm-exec`**, an ssh client in the container that reaches the
   guest over the private link with a key baked into the image (accepted only from that link). `execRaw` wraps the
   command for containers labelled `lfct.vm=true`, so kubeadm init and join, image imports and every other node
   command work unchanged. The container's bind mounts (kubeadm's output, the image cache, Trivy's database) reach
   the guest over 9p at the same paths.
5. **Costs:** a VM holds its memory (`LAB_VM_MEMORY_MB`, 2 GB) from boot, so a `vm` node counts 3 capacity units.
   The image (about 3.5 GB) is in the compose profile `microvm`: `docker compose build kubeadm-vm` builds it, and
   Labs CI builds it only for a job that has a `vm` lab, on runners whose KVM it opens with a udev rule.

## Consequences

- AppArmor labs work on any host with KVM, and each session's profiles stay in its own kernel.
- A host without `/dev/kvm` (a VM without nested virtualisation, Docker Desktop on some machines) cannot run `vm`
  labs: the node fails at once with a message that names KVM.
- The guest kernel is Ubuntu's, not the host's: a lab may rely on Ubuntu's kernel features (AppArmor, WireGuard).
- The scripts image check (scripts/test-images.sh) does not cover the VM image, which the Docker CI job does not
  build; Labs CI does.

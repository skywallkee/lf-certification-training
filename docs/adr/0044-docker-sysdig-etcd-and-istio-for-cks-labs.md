# 0044. Docker Engine, Sysdig, the etcd binary and Istio for CKS labs

Date: 2026-12-11
Status: Accepted

## Context

The CKS plan's labs still lacked four tools: Docker Engine (image builds, the Docker socket, container hardening),
Sysdig (the exam's other runtime inspection tool, next to Falco), the etcd server binary (only `etcdctl` and
`etcdutl` were on the nodes), and Istio, which the user asked labs for on 2026-12-10 (earlier the plan had it as a
lesson only). Lab clusters are offline and kubeadm nodes already run containerd for the kubelet.

## Decision

1. **Docker Engine on every kubeadm node, off by default**: the static release binaries (`docker`, `dockerd`,
   `docker-init`, `docker-proxy`, checksum-pinned) and the buildx plugin, with systemd units `docker.socket` and
   `docker.service`. dockerd uses the node's containerd (namespace `moby`) and runc rather than its own, so a node
   never runs two containerds. Its bridge and networks use 10.249/16 and 10.250/16, clear of the pod, service and
   lab networks. Docker's packages are not used: `docker-ce` pulls in `containerd.io`, which would replace the node's.
2. **Sysdig on every kubeadm node**, built from source: Sysdig 0.41.4 (the latest release) on its own
   falcosecurity/libs 0.21.0, plus upstream libs commit acaf2de. Kernels with "bpf: Mark signal tracepoint siginfo
   arguments as scalar" (Ubuntu 24.04's 6.8 among them) reject the released probe's `signal_deliver` program, and
   with it the whole modern eBPF probe; the commit reads those fields with `BPF_CORE_READ`. The build (about three
   minutes, an Ubuntu 24.04 stage of the node image) takes every library but glibc along in `/usr/local/lib/sysdig`.
   The chisels still come from the release's `.deb`, without its packaging (which depends on dkms); its container
   plugin panics on this containerd's CRI answers, so Sysdig uses Falco's newer one, already on the node. The probe needs more locked memory than the 8 MiB default, so the node's systemd gives every unit (sshd
   and its sessions too) no memlock limit.
   Even patched, Sysdig 0.41's probe does not load on Linux 6.19 and later (other verifier changes, fixed only in
   libs releases whose API Sysdig's code does not build with). So a Sysdig lab runs on microVM nodes (`vm: true`,
   ADR 0043), whose Ubuntu 24.04 kernel it supports whatever the host runs. When Sysdig ships a release on newer
   libs, the patch and `vm: true` can go.
3. **The etcd server binary** from the same checksum-verified release as `etcdctl`.
4. **Istio in the tools image**: `istioctl` and the release's samples and manifests in `/opt/istio` (`/opt/istio-1.32.1`).
   A lab installs Istio with `istioctl install`, from `docker.io/istio/pilot` and `proxyv2`, which it lists as
   images like any other; nothing else of Istio is preloaded.

## Consequences

- The node image grows by about 150 MB and the tools image by about 110 MB (budget raised to 1000 MB).
- Docker's images live apart from the cluster's: a lab that needs a base image loads it from containerd
  (`ctr -n k8s.io images export`, `docker load`), which the fixture lab `sample-cks-node-engines` shows.
- Sysdig labs cost a microVM node (3 units) and its boot time; `sample-cks-sysdig-vm` proves the capture there.
- Sysdig and Docker are pinned for amd64; the node image already targets amd64 only for these.
- `sample-cks-istio` proves Istio on a k3s cluster with one worker: sidecars and STRICT mutual TLS.

# 0040. Security tools for CKS labs

Date: 2026-12-09
Status: Accepted

## Context

CKS labs need tools the CKA labs never did: Falco for runtime detection, gVisor for sandboxed pods, seccomp and
AppArmor profiles, kube-bench for the CIS benchmark, Trivy for image scanning, and syft, cosign, Kubesec and
KubeLinter for the supply chain. The exam has them installed on its nodes and its main host. Labs run offline
apart from what the lab controller prepares, and several sessions share one machine (the home server: CentOS,
8 cores, 16 GB).

Findings that shaped the decision:

- Falco's modern eBPF probe needs no kernel module and runs in a privileged container (a kubeadm node). It needs
  `CAP_SYS_RESOURCE` to raise its locked-memory limit, which a privileged container has on a normal Docker host.
- gVisor installs as two binaries and a containerd runtime handler.
- AppArmor profiles live in the host kernel. A host without AppArmor (CentOS, RHEL) cannot load them at all, and on a
  host with AppArmor every session loads into the same kernel.
- Trivy's vulnerability database is about 150 MB to download and 2 GB on disk. Trivy reads it fine from a read-only
  folder when its scan cache is kept in memory (`TRIVY_CACHE_BACKEND=memory`) and updates are off.
- Kubesec fetches Kubernetes JSON schemas from GitHub for every scan.

## Decision

1. **Node tools in the kubeadm node image**, installed and off: Falco (binary, rules and container plugin copied from
   the `falcosecurity/falco` image, with the Debian package's `falco-modern-bpf` unit and the `falco` alias, not
   enabled), gVisor (`runsc` and its shim, plus a `runsc` runtime handler in containerd's config), `apparmor_parser`
   (AppArmor's own service masked, so a node never loads the distribution's profiles into the host), kube-bench with
   its benchmark files, and Trivy.
2. **Workstation tools in the lab tools image**: Trivy, syft, cosign, Kubesec and KubeLinter, each pinned and
   checksum-verified (KubeLinter publishes no checksum file, so its hashes are pinned in the Dockerfile). Kubesec's
   workload schemas are baked in from a pinned commit, and a `kubesec` wrapper points `scan` at them.
3. **One shared Trivy database.** The controller keeps it in the volume `lfct-trivy-db` (one folder per download and a
   `current` link) and mounts it read-only at `/var/lib/trivy` into the workstation, the grader and the kubeadm nodes
   of any lab whose text names Trivy. A lab that needs it and finds none or one older than
   `LAB_TRIVY_DB_MAX_AGE_HOURS` (default 168) downloads it first through a short-lived helper container; a failed
   refresh keeps the older copy. A `trivy` wrapper sets the defaults (that folder, no updates, memory cache) unless
   the caller sets them, so it also works under `sudo`.
4. **AppArmor** works on hosts whose kernel has it (GitHub's runners, Ubuntu, Debian). For the home server the plan is
   kubeadm nodes that boot as small VMs inside containers (QEMU/KVM with an Ubuntu kernel), chosen by the user on
   2026-12-09; that is a later change to the lab engine and does not alter the images here.
5. **Proof**: two fixture labs, `sample-cks-workstation-tools` and `sample-cks-node-tools`, exercise every tool in the
   lab self-test.

## Consequences

- The lab tools image grows from about 0.6 GB to about 1.3 GB (the Go binaries), the node image by about 250 MB. Both
  are built once per machine.
- The first Trivy lab on a machine boots a minute or so slower; the database then takes about 2 GB of disk.
- Falco on a node sees the whole host's system calls, including other sessions'. Checks must look for the lab's own
  pod, file or process.
- AppArmor labs fail on hosts without AppArmor until the VM node type exists; profile names must be unique per lab
  because sessions share the host kernel.
- The cloud sandbox used for development cannot run Falco or gVisor (no `CAP_SYS_RESOURCE`): only CI and real hosts
  prove those parts.

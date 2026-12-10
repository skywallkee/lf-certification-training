# 0041. Cilium, policy engines and the CKS docs sites

Date: 2026-12-10
Status: Accepted

## Context

After the node and supply chain tools of [ADR 0040](0040-security-tools-for-cks-labs.md), CKS labs still need:

- A pod network that enforces NetworkPolicies. kubeadm lab clusters boot on kindnet, which ignores them. The exam
  also asks for Cilium's own policies (L7 rules on HTTP paths) and for pod to pod encryption with Cilium's WireGuard.
- Admission policy engines. The curriculum names none, but restricting registries and requiring labels are common
  CKS tasks, and Kyverno and OPA Gatekeeper are how clusters do it.
- bom, whose docs the exam allows, for SBOMs.
- The exam's allowed docs sites in the docs pane: besides kubernetes.io, Falco, etcd, Cilium, Istio, bom and the
  NGINX ingress controller (the Linux Foundation's "Resources Allowed" page, December 2026).

Lab clusters are offline. Cilium's images are on quay.io, and Docker Hub has all but `cilium-envoy`; Kyverno's
manifests name `reg.kyverno.io`, a front for `ghcr.io/kyverno`.

## Decision

1. **`cni: cilium` on a kubeadm cluster.** The kubeadm node image renders Cilium's release chart (v1.20.5) at build
   time into `/opt/cni-manifests/cilium-v1.20.5.yaml`: Kubernetes IPAM (the pod subnet kubeadm already gives each
   node), kube-proxy kept, one operator, images by tag and never pulled, Hubble without TLS (`helm template` would
   bake one random CA into a public image). `kubeadm init` skips kindnet for such a cluster; once every node has
   joined, the controller makes sure each node holds Cilium's three images (from the image cache, else streamed in)
   and applies the manifest. Cilium's images are added by the controller (`CILIUM_IMAGES` in its config, bumped
   with the node image's `CILIUM_VERSION`), so labs list only their own.
2. **Kyverno and Gatekeeper as release manifests in the tools image** (`/opt/policy-engines`, checksum-pinned),
   installed by the lab like the RabbitMQ operator ([ADR 0036](0036-workstation-files-charts-and-operators-for-labs.md)).
   Kyverno's image references point at ghcr.io, where the same images are published, so the image cache, the
   mirror fallback and the sandbox handle them like any other. A lab lists the images it needs.
3. **bom and the Cilium CLI in the tools image**, with bash completion.
4. **The CKS docs sites join the default docs hosts**: `falco.org`, `etcd.io`, `docs.cilium.io`, `istio.io`,
   `kubernetes-sigs.github.io` (bom) and `kubernetes.github.io` (ingress-nginx). The local setup serves them like
   kubernetes.io. A self-hosted server keeps one port per site and still has ports only for Kubernetes and Helm:
   Tailscale Funnel offers three public ports (443, 8443, 10000), and the app and those two sites use them. The
   other sites open in a new window there.

Two fixture labs prove it on CI: `sample-cks-cilium` (NetworkPolicy enforced, an L7 rule through Cilium's Envoy,
WireGuard switched on in `cilium-config`) and `sample-cks-policy-engines` (both engines installed offline, one
policy each).

## Consequences

- The kubeadm node image grows by the rendered manifest only (about 100 KB); Cilium's images, about 300 MB, are
  pulled once per machine for the first `cni: cilium` lab and kept in the image cache.
- Cilium boots in about half a minute after the joins, so such a cluster is ready a little later than on kindnet.
- WireGuard needs the host kernel's `wireguard` module (Linux 5.6 and later; GitHub's runners and the home server
  have it).
- Bumping Cilium means changing `CILIUM_VERSION` in the node image and `CILIUM_VERSION`/`CILIUM_IMAGES` in the
  controller together; the envoy tag comes from the chart's `values.yaml`.
- On a self-hosted server behind Funnel, CKS docs links other than kubernetes.io open in a new tab. Serving them in
  the pane there would need several sites behind one port (path prefixes and link rewriting), a later change.

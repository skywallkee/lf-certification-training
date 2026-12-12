# 0045. NGINX Ingress, a lab registry, host hardening targets, Hubble and the latest Kubernetes version

Date: 2026-12-12
Status: Accepted

## Context

A check of the CKS course and lab engine against the official CKS curriculum v1.37 (2026-12-12) found every
competency covered by lessons, but four things the labs could not do yet:

- **Ingress with TLS.** The exam allows the NGINX Ingress controller's docs, so its tasks use that controller and its
  annotations (`nginx.ingress.kubernetes.io/ssl-redirect`). Lab clusters had Traefik (k3s, ADR 0032) or no
  controller at all (kubeadm).
- **Artifact repositories and signed images.** With no registry in a lab, cosign could sign only files, nothing could
  pull a signed image, and no admission controller could check a signature.
- **Host hardening.** The node image had nothing to remove (no extra services or packages) and no firewall tool.
- **Smaller ones.** Hubble, Cilium's flow log, was not switched on explicitly and no lab used it; kubeadm lab clusters
  run v1.36, one minor behind the exam, because they need v1.37 as the target of the upgrade labs, and Kubernetes
  v1.38 is not released yet (kind has no v1.38 node image).

## Decision

1. **The NGINX Ingress controller in the lab tools image**: the bare-metal release manifest of v1.15.1 (the
   project's last release; it retired the controller in March 2026), checksum-pinned, in
   `/opt/ingress-nginx/ingress-nginx-v1.15.1.yaml`, with images by tag and fixed node ports (30880 for HTTP, 30443
   for HTTPS). A lab applies it and lists its two images from registry.k8s.io, as for Kyverno and Gatekeeper.
2. **A registry per lab, beside the clusters.** A lab that lists `registry:3.1.4` gets a container of that image on
   its session network, named `registry`, port 5000, plain HTTP, no login, removed with the session. Everything
   reaches it by that one name:
   - kubeadm nodes: containerd reads `certs.d` (`config_path`), and the node image carries
     `certs.d/registry:5000/hosts.toml` (plain HTTP); Docker on the node has it as an insecure registry. Docker's DNS
     resolves the name on the node, and kind's DNS forwarding gives it to pods.
   - k3s nodes: the controller writes `/etc/rancher/k3s/registries.yaml` before k3s starts and, on the server, a
     `coredns-custom` ConfigMap with a server block for the name (k3s's pods cannot use Docker's DNS).
   - grader and workstation: Docker's DNS; `crane` joins the tools image for copying and inspecting images.
   The registry runs outside the clusters so that the same image reference works on every node, in every cluster of
   a multi-cluster lab, and from pods such as Kyverno's, without a lab having to set anything up.
3. **Host hardening targets on kubeadm nodes**: vsftpd, telnet (`inetutils-telnetd` under `inetutils-inetd`) and
   rpcbind installed and disabled, for labs to switch on and learners to find and remove (dpkg needs no network),
   and ufw, off, with forwarding allowed so that pods keep working once a learner enables it.
4. **Hubble on** in the rendered Cilium manifest (it was the chart's default; now explicit): `hubble observe` in a
   Cilium agent shows its node's flows and verdicts. No relay: one agent per node answers for its node.
5. **`version: latest` on a kubeadm cluster**: before kubeadm runs, every node installs the newest kubeadm, kubelet
   and kubectl of the node's offline package repository (whose control plane images the node image already holds
   for upgrades), so the cluster runs the exam's version. The default stays one minor lower until Kubernetes v1.38
   and its kind node image exist.

## Consequences

- The tools image grows by about 10 MB (crane and the manifest); the node image by about 5 MB of packages.
- A registry lab costs one small container (256 MB limit) and nothing in the clusters. Images in it live as long as
  the session; `setup` fills it with `ctr images push --plain-http` from a kubeadm node or with `crane`.
- A `version: latest` cluster boots about 15 s slower and has no newer version to upgrade to.
- Four fixture labs prove the pieces: `sample-cks-ingress-nginx`, `sample-cks-registry` (a kubeadm and a k3s cluster,
  cosign and Kyverno's `ImageValidatingPolicy`), `sample-cks-node-hardening` and `sample-cks-hubble-latest`.

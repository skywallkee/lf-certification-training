# 0042. Lab services on kubeadm nodes: an ImagePolicyWebhook backend and an instance metadata endpoint

Date: 2026-12-10
Status: Accepted

## Context

Two CKS topics need a service that a real cluster gets from somewhere else:

- **ImagePolicyWebhook.** The exam asks to turn the admission plugin on in the API server, with an admission
  configuration and a kubeconfig for a backend, and often to make it fail closed (`defaultAllow: false`). The
  backend itself is someone else's: there is no upstream image for it, and an offline lab cluster cannot reach one.
- **Node metadata endpoints** ("Protect node metadata and endpoints"). On a cloud VM, `169.254.169.254` hands out
  instance data and credentials to anything on the node, pods included, and a NetworkPolicy egress rule with an
  `ipBlock` `except` keeps pods away from it. Lab nodes are containers on a home server, with no such endpoint.

## Decision

1. **One small Go program, `lfct-labsvc`** (`platform/kubeadm-node/labsvc`, standard library only), built and
   unit-tested in a stage of the kubeadm node image and installed on every node. Nothing is downloaded at build time.
2. **`lfct-image-policy.service`** (off until a lab starts it): an ImageReview backend (`imagepolicy.k8s.io/v1alpha1`)
   on `https://localhost:8443/image_policy`. Its decisions come from `/etc/kubernetes/image-policy/rules`, one
   `deny <regexp>` or `allow <regexp>` per line, first match wins, no match allows, read again on every request so a
   lab can change them without a restart. On its first start it makes a self-signed certificate for `localhost`,
   `127.0.0.1` and the node's name, which the kubeconfig names as its CA. It listens on loopback only: the API
   server runs in the host network, and nothing else should reach it.
3. **`lfct-metadata.service`** (off until a lab starts it, on each node that needs it): a fake AWS-style metadata
   tree with credentials that look real and are not. It runs in a network namespace of its own behind a veth pair
   (`169.254.169.1` on the node, `169.254.169.254` and `169.254.169.10` in the namespace). Bound to the node itself,
   the address would belong to the host, and Cilium gives host addresses the `host` identity, which an `ipBlock`
   does not select; in its own namespace it is an outside host, as on a cloud. `169.254.169.10` is a second outside
   address, so that a check can tell "only the metadata endpoint is blocked" from "all egress is blocked".
4. **Labs start the services in their setup** (`ssh controlplane systemctl start ...`) and write the rest: rules,
   admission configuration, kubeconfig. The fixture lab `sample-cks-node-services` proves both, on Cilium.

## Consequences

- Both services cost nothing until a lab starts them, and they leave with the lab's nodes.
- A lab that wires the webhook in must add a hostPath mount for `/etc/kubernetes/image-policy` to the API server,
  as on the exam; the kubeconfig's client certificate can be any certificate in `/etc/kubernetes/pki`, since the
  backend does not check client certificates.
- The metadata tree is AWS-shaped. GCP and Azure differ (headers, paths), which CKS does not test.
- The ImageReview API is still `v1alpha1` upstream. If it changes, `labsvc/imagepolicy.go` changes with it.

# 0037. Bare kubeadm nodes and a load balancer, for labs that build or grow a cluster

Date: 2026-12-04
Status: Accepted

## Context

Every kubeadm lab cluster starts built ([ADR 0033](0033-multi-node-and-kubeadm-lab-clusters.md)): the controller
runs `kubeadm init` and `kubeadm join` before the learner arrives. The CKA's Cluster Installation & High
Availability lessons (150-154) teach exactly those steps, plus joining more control plane nodes behind a load
balancer, and could not have labs: there was no machine without a cluster, and no address in front of several API
servers.

## Decision

1. **`bare: n` on a kubeadm cluster** boots its last `n` nodes with containerd, kubelet and kubeadm and stops
   there. The controller writes the kubelet flags a node in a container needs to `/etc/default/kubelet`, so a
   learner's `kubeadm init` or `join` works whatever settings kubeadm writes.
2. **A cluster with every node bare has no cluster at all.** The grader and the workstation get no kubeconfig for
   it (the tools image's entrypoint accepts an empty `LAB_CLUSTERS`), the controller waits for no API, and checks
   read the admin kubeconfig through `ssh controlplane`. The first node gets `/root/kubeadm-config.yaml` with only
   the settings a container needs (kubelet cgroup root, no swap or cgroup v1 refusal, kube-proxy not touching the
   conntrack limit, the SystemVerification preflight check skipped). kube-proxy cannot start with kubeadm's
   defaults in a container, and a lab should not fail on that, so the learner builds on this file with
   `kubeadm init --config`, as the lessons show.
3. **`loadBalancer: true`** starts an HAProxy container (`haproxy:3.2-alpine`, `LAB_LOAD_BALANCER_IMAGE`) that takes
   the cluster's name on the session network and forwards port 6443 to every node whose `/readyz` answers. The
   cluster is initialised with that name as its `controlPlaneEndpoint`, as before, so the admin kubeconfig, the
   grader and the workstation go through the load balancer, and bare nodes can join with `--control-plane`.
4. Both fields live in the existing `cluster_specs` column: no migration. Capacity units are unchanged (bare nodes
   count as workers; the load balancer uses a few megabytes).

## Consequences

- Two labs use it: `153-a-cluster-from-two-bare-machines` (init with a pod network, kindnet, kubectl for the user,
  a worker whose containerd is off) and `154-three-control-planes-behind-one-address` (upload-certs, two control
  plane joins, etcd quorum, a check that stops every static pod on `controlplane` and uses the cluster anyway).
- The load balancer has no shell. A lab that wants the learner to configure HAProxy would need it on a node.
- `kubeadm join` still needs `--ignore-preflight-errors=SystemVerification`, named in each scenario, as for
  `kubeadm upgrade` in the maintenance labs.
- Lab tools images built before this change wait five minutes for a kubeconfig that never comes and then fail on
  an all-bare lab: rebuild with `docker compose build lab-tools`.

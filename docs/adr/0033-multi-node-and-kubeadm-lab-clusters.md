# 0033. Lab clusters with worker nodes, and a kubeadm cluster type

Date: 2026-12-02
Status: Accepted

## Context

Every lab cluster was one k3s node ([ADR 0010](0010-phase-2-labs-on-local-docker.md)). About thirty of the planned
CKA labs cannot run there. Scheduling labs (taints, node selectors, affinity, DaemonSets, manual scheduling) need
several nodes. Labs on static pods, etcd backup and restore, certificates, the kubelet, node maintenance and cluster
upgrades need what the exam has and k3s hides: a control plane of static pods, an etcd that can be reached, the
kubelet as a system service, and a root shell on each node. Labs still run only on local Docker, on a home server
with 8 cores and 16 GB of memory, and must start without relying on the internet.

## Decision

1. **A lab chooses per cluster.** An entry of `clusters` is a name (one k3s node, as before) or
   `{ name, type, workers }` with `type` k3s or kubeadm and 0 to 2 workers. The lab table keeps the names in
   `clusters` and gains `cluster_specs` and `capacity_units`. Nodes are named `controlplane`, `node01`, `node02`, as
   in the lessons; a k3s cluster without workers keeps its old node name, so existing labs do not change.
2. **k3s workers are k3s agents.** One more container per worker joins the server with a token made per cluster.
3. **A kubeadm cluster is built by kubeadm, on the node image of the kind project.** `platform/kubeadm-node` builds
   `lfct-kubeadm-node` from `kindest/node`, which already runs systemd, containerd and the kubelet in a container
   and carries the control plane images of its version. The controller starts one container per node with the
   settings kind uses, runs `kubeadm init` on the first and `kubeadm join` on the others, applies the pod network
   and StorageClass that ship in the image, and hands the admin kubeconfig to the grader and the workstation in the
   form k3s writes it. The kind command line tool is not used: the controller already manages containers, networks,
   labels and clean-up for a session.
4. **Nodes are reached with ssh.** The image adds an ssh server and a `candidate` user with sudo. The controller
   makes a key pair per session in the grader and installs it in the workstation and on every node: the learner
   types `ssh node01` and `sudo -i`, as in the exam; `setup` and checks reach a node as root from the grader. No
   new place to run checks was added to the lab format.
5. **Upgrades work offline.** The image holds a local apt repository with `kubeadm`, `kubelet` and `kubectl`
   packages of the running version (v1.36.4) and the next minor version (v1.37.0), built from the binaries of the
   two kind node images, and the next version's control plane images are already in containerd. Other package
   sources are switched off on the node, so `apt-get update` behaves the same with or without internet.
6. **Capacity counts nodes by weight.** `LAB_MAX_CLUSTERS` counts units of one k3s node: a kubeadm control plane is
   2, each worker half, rounded up per cluster. A lab row stores its units, and the waiting line uses them.

## Consequences

- A kubeadm cluster with two workers boots in about 40 seconds and idles under 1 GB (2 GB is budgeted under load);
  it counts 3 of the home server's 6 units. A k3s cluster with two workers boots in under 20 seconds.
- The kubeadm clusters run Kubernetes v1.36 (and upgrade to v1.37), the k3s clusters v1.37, and the workstation's
  `kubectl` is v1.37, the version of the CKA curriculum (updated 2026-12-08 from v1.34). That stays inside kubectl's
  one-minor skew for both kinds of cluster; `kubectl` on a node always matches its cluster. The versions are build arguments of the node image and must be tags that `kindest/node` publishes.
- The upgrade differs from a real server in one line: the learner points apt at the next version's local folder
  instead of a `pkgs.k8s.io` URL. `kubeadm upgrade plan` may name a newer patch release than the repository holds
  when the node has internet; labs name the version to install.
- On a host that still uses cgroup v1, `kubeadm upgrade` stops at its system check unless it is run with
  `--ignore-preflight-errors=SystemVerification`. Docker Desktop, current Linux distributions and GitHub's runners
  use cgroup v2.
- The node image adds about 2.3 GB to the disk once (its build downloads two kind node images). Labs CI builds it
  only for jobs that test a kubeadm lab.
- A kubeadm node gives the learner root in a privileged container, which is close to root on the host. k3s labs
  already allow the same through privileged pods. This is acceptable for a private server whose learners are
  trusted, and must be revisited before labs are offered to strangers; the cloud plan
  ([ADR 0004](0004-on-demand-labs-two-clouds.md)) runs such labs in their own virtual machines.
- The pod network is kindnet and there is no ingress controller or metrics-server on a kubeadm cluster. Labs that
  need those stay on k3s.

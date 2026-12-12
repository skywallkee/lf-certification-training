import type Docker from "dockerode";

/**
 * The kubeadm cluster type: every node is a container of the kubeadm node image (platform/kubeadm-node), which
 * runs systemd, containerd and the kubelet. The controller runs `kubeadm init` on the first node and
 * `kubeadm join` on the others, so the cluster is what the exam shows: static pod control plane, etcd, kubelet
 * as a service, kube-proxy and CoreDNS as workloads. The pieces here are pure, so they can be tested without
 * Docker; DockerProvider puts them together.
 */

/** Pod and Service networks of every kubeadm lab cluster. Each cluster has a Docker network of its own session. */
export const POD_SUBNET = "10.244.0.0/16";
export const SERVICE_SUBNET = "10.96.0.0/16";
/** Where the control plane node finds the session volume, to hand the admin kubeconfig to the grader and the workstation. */
export const NODE_OUTPUT_DIR = "/lfct/output";
/** Where a node finds the image cache volume. */
export const NODE_IMAGE_CACHE_DIR = "/lfct/image-cache";

/**
 * The file `kubeadm init --config` reads. The kubelet settings are the ones a node in a container needs (the
 * kind project's): its own cgroup root, no swap check, no eviction for disk pressure on a shared disk, and no
 * refusal to start on a host that still runs cgroup v1.
 */
export function kubeadmConfig(opts: { cluster: string; version: string; nodeName: string }): string {
  return `apiVersion: kubeadm.k8s.io/v1beta4
kind: ClusterConfiguration
kubernetesVersion: ${opts.version}
controlPlaneEndpoint: "${opts.cluster}:6443"
apiServer:
  certSANs: ["${opts.cluster}", "${opts.nodeName}", "localhost", "127.0.0.1"]
networking:
  podSubnet: ${POD_SUBNET}
  serviceSubnet: ${SERVICE_SUBNET}
---
apiVersion: kubeadm.k8s.io/v1beta4
kind: InitConfiguration
nodeRegistration:
  name: ${opts.nodeName}
  criSocket: unix:///run/containerd/containerd.sock
---
apiVersion: kubelet.config.k8s.io/v1beta1
kind: KubeletConfiguration
cgroupDriver: systemd
cgroupRoot: /kubelet
failSwapOn: false
failCgroupV1: false
imageGCHighThresholdPercent: 100
evictionHard:
  nodefs.available: "0%"
  nodefs.inodesFree: "0%"
  imagefs.available: "0%"
---
apiVersion: kubeproxy.config.k8s.io/v1alpha1
kind: KubeProxyConfiguration
mode: iptables
conntrack:
  maxPerCore: 0
`;
}

/**
 * Shell for the control plane node, run once systemd is up: `kubeadm init` with the config on stdin, the pod
 * network and the default StorageClass that ship in the node image, and the admin kubeconfig written to the
 * session volume under the names the tools image expects (k3s writes "default" for cluster, user and context).
 * A cluster without workers lets ordinary pods onto its only node.
 */
export function initScript(opts: { cluster: string; nodeName: string; workers: number; cni?: "cilium" | undefined }): string {
  const kubectl = "kubectl --kubeconfig /etc/kubernetes/admin.conf";
  return [
    "set -e",
    "version=$(kubeadm version -o short)",
    'sed "s/__VERSION__/$version/" > /kind/kubeadm.conf',
    "kubeadm init --skip-phases=preflight --config /kind/kubeadm.conf --skip-token-print >/tmp/kubeadm-init.log 2>&1 || { tail -n 40 /tmp/kubeadm-init.log; exit 1; }",
    // Cilium goes in later (ciliumScript), once the nodes have joined and hold its images.
    ...(opts.cni ? [] : [`sed 's#{{ .PodSubnet }}#${POD_SUBNET}#' /kind/manifests/default-cni.yaml | ${kubectl} apply -f - >/dev/null`]),
    `${kubectl} apply -f /kind/manifests/default-storage.yaml >/dev/null`,
    ...(opts.workers === 0 ? [`${kubectl} taint nodes ${opts.nodeName} node-role.kubernetes.io/control-plane:NoSchedule- >/dev/null`] : []),
    `sed -e 's/kubernetes-admin@kubernetes/default/' -e 's/: kubernetes-admin$/: default/' -e 's/: kubernetes$/: default/' /etc/kubernetes/admin.conf > ${NODE_OUTPUT_DIR}/.${opts.cluster}.yaml`,
    `chmod 644 ${NODE_OUTPUT_DIR}/.${opts.cluster}.yaml && mv ${NODE_OUTPUT_DIR}/.${opts.cluster}.yaml ${NODE_OUTPUT_DIR}/${opts.cluster}.yaml`,
  ].join("\n");
}

/**
 * Shell for the control plane node of a cluster with `cni: cilium`: applies the Cilium manifest the node image
 * carries. Run after every node joined and imported the images, so that no Cilium pod starts on a node without
 * them (the nodes are offline, and a failed pull would back off for minutes).
 */
export function ciliumScript(version: string): string {
  return `kubectl --kubeconfig /etc/kubernetes/admin.conf apply -f /opt/cni-manifests/cilium-${version}.yaml >/dev/null`;
}

/**
 * Shell for every node of a cluster with `version: latest`, run before kubeadm: installs the newest kubeadm, kubelet and
 * kubectl of the node's offline package repository (the version an upgrade lab upgrades to, whose control plane images
 * the node image already holds) and points apt at that version's folder, as after an upgrade. kubeadm then builds the
 * cluster at that version.
 */
export const LATEST_VERSION_SCRIPT = [
  "set -e",
  "repo=/opt/pkgs.k8s.io/core/stable",
  'minor=$(ls "$repo" | sort -V | tail -n 1)',
  'echo "deb [trusted=yes] file:$repo/$minor/deb/ /" > /etc/apt/sources.list.d/kubernetes.list',
  "apt-get update -qq >/dev/null",
  "apt-mark unhold kubeadm kubelet kubectl >/dev/null",
  "DEBIAN_FRONTEND=noninteractive apt-get install -y -qq kubeadm kubelet kubectl >/dev/null",
  "apt-mark hold kubeadm kubelet kubectl >/dev/null",
  "rm -rf /var/cache/apt/archives/*.deb",
  "systemctl restart kubelet",
  'case "$(kubeadm version -o short)" in "$minor".*) ;; *) echo "kubeadm is $(kubeadm version -o short), not $minor"; exit 1 ;; esac',
].join("\n");

/** Where the first node of a cluster with no built node finds the kubeadm settings to start from. */
export const STARTER_CONFIG_PATH = "/root/kubeadm-config.yaml";

/**
 * The settings a learner's `kubeadm init --config` starts from on a cluster that nobody has built yet. They hold only
 * what a node in a container needs and a real server does not, each explained, and leave every choice of the lab
 * (pod network, endpoint, version) to the learner. kubeadm's defaults would give a kube-proxy that cannot start
 * here: it tries to raise a kernel limit a container cannot write.
 */
export const STARTER_CONFIG = `# kubeadm settings for the nodes of this lab. The nodes are containers, and the settings below are the ones a
# container needs and a real server would not. Keep them, and add what your cluster needs.
apiVersion: kubeadm.k8s.io/v1beta4
kind: InitConfiguration
nodeRegistration:
  # The host kernel's checks (cgroup v1, kernel config) do not apply to a container.
  ignorePreflightErrors: [SystemVerification]
---
apiVersion: kubeadm.k8s.io/v1beta4
kind: ClusterConfiguration
kubernetesVersion: __VERSION__
---
apiVersion: kubelet.config.k8s.io/v1beta1
kind: KubeletConfiguration
# The kubelet shares its machine with other containers: its own cgroup, no swap or disk pressure checks.
cgroupRoot: /kubelet
failSwapOn: false
failCgroupV1: false
imageGCHighThresholdPercent: 100
evictionHard:
  nodefs.available: "0%"
  nodefs.inodesFree: "0%"
  imagefs.available: "0%"
---
apiVersion: kubeproxy.config.k8s.io/v1alpha1
kind: KubeProxyConfiguration
# A container cannot raise the kernel's connection tracking limit, so kube-proxy must not try.
conntrack:
  maxPerCore: 0
`;

/**
 * Shell for a bare node, one that boots without kubeadm so that the learner runs `kubeadm init` or `join` on it.
 * The kubelet flags say what kubeadmConfig's KubeletConfiguration says, so that the kubelet works in a container
 * whatever settings the learner's kubeadm writes; flags win over the config file, and /etc/default/kubelet is
 * where a node's own kubelet flags live on a Debian or Ubuntu server (the kind image keeps one flag there). With
 * `starter`, the node also gets STARTER_CONFIG, on stdin.
 */
export function bareNodeScript(opts: { starter: boolean }): string {
  return [
    "set -e",
    `echo 'KUBELET_EXTRA_ARGS="--runtime-cgroups=/system.slice/containerd.service --cgroup-root=/kubelet --fail-swap-on=false --fail-cgroupv1=false --image-gc-high-threshold=100 --eviction-hard=nodefs.available<0%,nodefs.inodesFree<0%,imagefs.available<0%"' > /etc/default/kubelet`,
    ...(opts.starter ? [`version=$(kubeadm version -o short)`, `sed "s/__VERSION__/$version/" > ${STARTER_CONFIG_PATH}`] : []),
  ].join("\n");
}

/** The HAProxy settings of a cluster's load balancer: TCP to port 6443 of every node whose API server is ready. */
export function loadBalancerConfig(nodeNames: string[]): string {
  return [
    "global",
    "  log stdout format raw local0 warning",
    "resolvers docker",
    "  nameserver dns 127.0.0.11:53",
    "  hold valid 5s",
    "defaults",
    "  mode tcp",
    "  log global",
    "  timeout connect 5s",
    "  timeout client 1h",
    "  timeout server 1h",
    "frontend kube-apiserver",
    "  bind :6443",
    "  default_backend control-plane",
    "backend control-plane",
    "  option httpchk",
    "  http-check send meth GET uri /readyz",
    "  http-check expect status 200",
    "  default-server check check-ssl verify none inter 2s fall 2 rise 2 resolvers docker init-addr last,libc,none",
    ...nodeNames.map((n) => `  server ${n} ${n}:6443`),
    "",
  ].join("\n");
}

/** Shell that prints the `kubeadm join` command for this cluster's workers. */
export const JOIN_COMMAND_SCRIPT = "kubeadm token create --print-join-command 2>/dev/null";

/** Shell for a worker node: the join command the control plane printed, without the checks a container cannot pass. */
export function joinScript(joinCommand: string, nodeName: string): string {
  return `${joinCommand.trim()} --node-name ${nodeName} --skip-phases=preflight >/tmp/kubeadm-join.log 2>&1 || { tail -n 40 /tmp/kubeadm-join.log; exit 1; }`;
}

/** Shell that imports every archive of an image cache folder into the node's containerd. */
export function importCacheScript(cacheKey: string): string {
  return `for f in ${NODE_IMAGE_CACHE_DIR}/${cacheKey}/*.tar; do [ -e "$f" ] || continue; ctr -n k8s.io images import "$f" >/dev/null 2>&1 || echo "could not import $f"; done`;
}

/**
 * Shell that lets the session's key in: for root (the grader's setup and checks) and for "candidate" (the
 * learner, who becomes root with sudo). The private key arrives on stdin and is kept by both users too, so that
 * from any node `ssh node01` or `ssh controlplane` works, the node itself included, as between the nodes of the
 * exam. Host keys are not checked, as in the workstation: the nodes are made fresh for each session.
 */
export const AUTHORIZE_KEY_SCRIPT = [
  "set -e",
  "key=$(cat)",
  "install -d -m 0700 /root/.ssh",
  "install -d -m 0700 -o candidate -g candidate /home/candidate/.ssh",
  "for home in /root /home/candidate; do",
  '  printf "%s\\n" "$key" > "$home/.ssh/id_ed25519"',
  '  chmod 600 "$home/.ssh/id_ed25519"',
  '  ssh-keygen -y -f "$home/.ssh/id_ed25519" > "$home/.ssh/id_ed25519.pub"',
  '  cat "$home/.ssh/id_ed25519.pub" >> "$home/.ssh/authorized_keys"',
  '  chmod 600 "$home/.ssh/authorized_keys"',
  "done",
  "chown -R candidate:candidate /home/candidate/.ssh",
  "install -d /etc/ssh/ssh_config.d",
  "printf '%s\\n' 'Host *' '  StrictHostKeyChecking no' '  UserKnownHostsFile /dev/null' '  LogLevel ERROR' > /etc/ssh/ssh_config.d/lfct.conf",
].join("\n");

/**
 * How a node container is created: the settings the kind project runs its node image with. Privileged, because
 * the node runs containers itself; its own cgroup namespace and tmpfs on /run and /tmp, which systemd needs; an
 * anonymous volume on /var, so that containerd's overlay does not sit on Docker's overlay; a terminal, so that
 * systemd's console output lands in `docker logs`.
 */
export function nodeContainerOptions(opts: {
  containerName: string;
  hostname: string;
  image: string;
  network: string;
  aliases: string[];
  labels: Record<string, string>;
  binds: string[];
}): Docker.ContainerCreateOptions {
  return {
    name: opts.containerName,
    Hostname: opts.hostname,
    Image: opts.image,
    Tty: true,
    Env: ["container=docker"],
    Labels: opts.labels,
    Volumes: { "/var": {} },
    HostConfig: {
      Privileged: true,
      SecurityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
      Tmpfs: { "/tmp": "", "/run": "" },
      Binds: ["/lib/modules:/lib/modules:ro", ...opts.binds],
      NetworkMode: opts.network,
      // Not in dockerode's types yet: the node gets a cgroup namespace of its own, as `docker run --cgroupns=private`.
      ...({ CgroupnsMode: "private" } as object),
    },
    NetworkingConfig: { EndpointsConfig: { [opts.network]: { Aliases: opts.aliases } } },
  };
}

/** Label of a microVM node container (`vm: true`): its commands run in the VM, through `lfct-vm-exec`. */
export const LABEL_VM = "lfct.vm";

/**
 * How a microVM node container is created (platform/kubeadm-vm, ADR 0043). Privileged, for /dev/kvm, the tap
 * devices and the traffic redirect that give the VM the container's address. The container's bind mounts reach
 * the VM over 9p at the same paths (LFCT_VM_SHARES); the VM's disk overlay sits on an anonymous volume.
 */
export function vmNodeContainerOptions(opts: {
  containerName: string;
  hostname: string;
  image: string;
  network: string;
  aliases: string[];
  labels: Record<string, string>;
  binds: string[];
  memoryMb: number;
}): Docker.ContainerCreateOptions {
  const shares = opts.binds.map((bind) => {
    const [, path, mode] = bind.split(":");
    return `${path}:${mode === "ro" ? "ro" : "rw"}`;
  });
  return {
    name: opts.containerName,
    Hostname: opts.hostname,
    Image: opts.image,
    Env: [`LFCT_VM_MEMORY_MB=${opts.memoryMb}`, `LFCT_VM_SHARES=${shares.join(" ")}`],
    Labels: { ...opts.labels, [LABEL_VM]: "true" },
    Volumes: { "/var/lib/lfct-vm": {} },
    HostConfig: {
      Privileged: true,
      SecurityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
      Binds: opts.binds,
      NetworkMode: opts.network,
    },
    NetworkingConfig: { EndpointsConfig: { [opts.network]: { Aliases: opts.aliases } } },
  };
}

/** The `docker exec` command line that runs `cmd` in a microVM node's VM, with `env` set (ssh carries no environment). */
export function vmExecCommand(cmd: string[], env?: string[]): string[] {
  return ["lfct-vm-exec", ...(env && env.length > 0 ? ["env", ...env] : []), ...cmd];
}

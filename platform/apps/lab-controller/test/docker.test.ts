import { describe, expect, it } from "vitest";
import { parseAllDocuments } from "yaml";
import { METRICS_SERVER_IMAGE, TRAEFIK_IMAGE } from "../src/config.ts";
import { describeClusters, k3sDisabledAddons, k3sNodeFiles, mirrorReference, qualifiedImage, registryCoreDnsManifest } from "../src/provider/docker.ts";
import { AUTHORIZE_KEY_SCRIPT, bareNodeScript, ciliumScript, initScript, LATEST_VERSION_SCRIPT, joinScript, kubeadmConfig, LABEL_VM, loadBalancerConfig, nodeContainerOptions, POD_SUBNET, STARTER_CONFIG, STARTER_CONFIG_PATH, vmExecCommand, vmNodeContainerOptions } from "../src/provider/kubeadm.ts";

describe("qualifiedImage", () => {
  it("names images the way containerd lists them", () => {
    expect(qualifiedImage("nginx:1.27")).toBe("docker.io/library/nginx:1.27");
    expect(qualifiedImage("busybox")).toBe("docker.io/library/busybox:latest");
    expect(qualifiedImage("rancher/mirrored-pause:3.10.2")).toBe("docker.io/rancher/mirrored-pause:3.10.2");
    expect(qualifiedImage("registry.k8s.io/pause:3.10")).toBe("registry.k8s.io/pause:3.10");
    expect(qualifiedImage("localhost:5000/app")).toBe("localhost:5000/app:latest");
  });
});

describe("k3sDisabledAddons", () => {
  it("starts clusters without metrics-server unless the lab lists its image", () => {
    expect(k3sDisabledAddons(["nginx:1.29-alpine"])).toEqual(["traefik", "gateway-api-crd", "metrics-server"]);
    expect(k3sDisabledAddons(["nginx:1.29-alpine", METRICS_SERVER_IMAGE])).toEqual(["traefik", "gateway-api-crd"]);
  });

  it("starts clusters without Traefik unless the lab lists its image", () => {
    expect(k3sDisabledAddons(["nginx:1.29-alpine", TRAEFIK_IMAGE])).toEqual(["metrics-server"]);
    expect(k3sDisabledAddons([TRAEFIK_IMAGE, METRICS_SERVER_IMAGE])).toEqual([]);
  });
});

describe("k3sNodeFiles", () => {
  it("writes nothing for a plain k3s node", () => {
    expect(k3sNodeFiles({ cache: null, traefik: false, registryIp: undefined, coreDnsCustom: false })).toEqual({ script: [], env: [] });
  });
  it("links the image cache and writes Traefik's settings", () => {
    const files = k3sNodeFiles({ cache: "abc", traefik: true, registryIp: undefined, coreDnsCustom: false });
    expect(files.script.join(" && ")).toContain("/image-cache/abc/*.tar");
    expect(files.script.join(" && ")).toContain("lfct-traefik.yaml");
    expect(files.env.some((e) => e.startsWith("LFCT_TRAEFIK_MANIFEST="))).toBe(true);
  });
  it("lets every node pull from the lab registry and gives the server its DNS name", () => {
    const agent = k3sNodeFiles({ cache: null, traefik: false, registryIp: "172.18.0.5", coreDnsCustom: false });
    expect(agent.script).toContain(`printf '%s' "$LFCT_REGISTRIES" > /etc/rancher/k3s/registries.yaml`);
    expect(agent.env).toEqual(['LFCT_REGISTRIES=mirrors:\n  "registry:5000":\n    endpoint:\n      - "http://registry:5000"\n']);
    const server = k3sNodeFiles({ cache: null, traefik: false, registryIp: "172.18.0.5", coreDnsCustom: true });
    expect(server.script.join(" && ")).toContain("lfct-coredns-custom.yaml");
    expect(server.env.find((e) => e.startsWith("LFCT_COREDNS_CUSTOM="))).toContain("172.18.0.5 registry");
  });
  it("answers the registry's name in a CoreDNS server block of its own", () => {
    expect(registryCoreDnsManifest("10.0.0.9")).toContain("lfct-registry.server: |\n    registry:53 {\n      hosts {\n        10.0.0.9 registry\n");
  });
});

describe("describeClusters", () => {
  it("names what the boot screen says is starting", () => {
    expect(describeClusters([{ type: "k3s" }])).toBe("k3s");
    expect(describeClusters([{ type: "kubeadm" }])).toBe("a kubeadm cluster");
    expect(describeClusters([{ type: "k3s" }, { type: "k3s" }, { type: "kubeadm" }])).toBe("2 k3s clusters and a kubeadm cluster");
    expect(describeClusters([{ type: "k3s" }, { type: "kubeadm" }, { type: "kubeadm" }])).toBe("a k3s cluster and 2 kubeadm clusters");
  });
});

describe("kubeadm clusters", () => {
  it("gives every node the session's key, so that ssh works from node to node without a host key prompt", () => {
    expect(AUTHORIZE_KEY_SCRIPT).toContain("for home in /root /home/candidate; do");
    expect(AUTHORIZE_KEY_SCRIPT).toContain('> "$home/.ssh/id_ed25519"');
    expect(AUTHORIZE_KEY_SCRIPT).toContain('>> "$home/.ssh/authorized_keys"');
    expect(AUTHORIZE_KEY_SCRIPT).toContain("StrictHostKeyChecking no");
  });
  it("writes a kubeadm config that answers on the cluster's name and suits a node in a container", () => {
    const config = parseAllDocuments(kubeadmConfig({ cluster: "blue", version: "v1.36.4", nodeName: "blue-controlplane" })).map((d) => d.toJS());
    expect(config.map((d) => d.kind)).toEqual(["ClusterConfiguration", "InitConfiguration", "KubeletConfiguration", "KubeProxyConfiguration"]);
    expect(config[0]).toMatchObject({ kubernetesVersion: "v1.36.4", controlPlaneEndpoint: "blue:6443", networking: { podSubnet: POD_SUBNET } });
    expect(config[0].apiServer.certSANs).toEqual(["blue", "blue-controlplane", "localhost", "127.0.0.1"]);
    expect(config[1].nodeRegistration.name).toBe("blue-controlplane");
    expect(config[2]).toMatchObject({ cgroupRoot: "/kubelet", failSwapOn: false, failCgroupV1: false });
  });

  it("lets pods onto the control plane node only when the cluster has no workers", () => {
    expect(initScript({ cluster: "k8s", nodeName: "controlplane", workers: 0 })).toContain("taint nodes controlplane node-role.kubernetes.io/control-plane:NoSchedule-");
    expect(initScript({ cluster: "k8s", nodeName: "controlplane", workers: 2 })).not.toContain("taint nodes");
    // kindnet unless the cluster asks for Cilium, which goes in later, once every node holds its images.
    expect(initScript({ cluster: "k8s", nodeName: "controlplane", workers: 1 })).toContain("default-cni.yaml");
    expect(initScript({ cluster: "k8s", nodeName: "controlplane", workers: 1, cni: "cilium" })).not.toContain("default-cni.yaml");
    expect(ciliumScript("v1.20.5")).toContain("apply -f /opt/cni-manifests/cilium-v1.20.5.yaml");
  });

  it("hands the admin kubeconfig over under the names the tools image expects, in one move", () => {
    const script = initScript({ cluster: "k8s", nodeName: "controlplane", workers: 1 });
    expect(script).toContain("s/kubernetes-admin@kubernetes/default/");
    expect(script).toContain("mv /lfct/output/.k8s.yaml /lfct/output/k8s.yaml");
  });

  it("joins a worker under its node name without the checks a container cannot pass", () => {
    expect(joinScript("kubeadm join k8s:6443 --token abc.def --discovery-token-ca-cert-hash sha256:00\n", "node01")).toMatch(
      /^kubeadm join k8s:6443 --token abc\.def --discovery-token-ca-cert-hash sha256:00 --node-name node01 --skip-phases=preflight /,
    );
  });

  it("gives the first bare node a starter config that leaves the lab's choices to the learner", () => {
    const config = parseAllDocuments(STARTER_CONFIG.replace("__VERSION__", "v1.36.4")).map((d) => d.toJS());
    expect(config.map((d) => d.kind)).toEqual(["InitConfiguration", "ClusterConfiguration", "KubeletConfiguration", "KubeProxyConfiguration"]);
    expect(config[0].nodeRegistration.ignorePreflightErrors).toEqual(["SystemVerification"]);
    expect(config[1]).toEqual({ apiVersion: "kubeadm.k8s.io/v1beta4", kind: "ClusterConfiguration", kubernetesVersion: "v1.36.4" });
    expect(config[2]).toMatchObject({ cgroupRoot: "/kubelet", failSwapOn: false, failCgroupV1: false });
    expect(config[3].conntrack).toEqual({ maxPerCore: 0 });
    expect(bareNodeScript({ starter: true })).toContain(`> ${STARTER_CONFIG_PATH}`);
    expect(bareNodeScript({ starter: false })).not.toContain(STARTER_CONFIG_PATH);
    // The kind image's own kubelet flag stays.
    expect(bareNodeScript({ starter: false })).toContain("--runtime-cgroups=/system.slice/containerd.service --cgroup-root=/kubelet");
  });

  it("puts a load balancer in front of every node's API server, checked on /readyz", () => {
    const config = loadBalancerConfig(["controlplane", "node01", "node02"]);
    expect(config).toContain("bind :6443");
    expect(config).toContain("http-check send meth GET uri /readyz");
    expect(config.match(/^ {2}server /gm)).toHaveLength(3);
    expect(config).toContain("  server node02 node02:6443");
  });

  it("creates a node the way the kind project runs its node image", () => {
    const options = nodeContainerOptions({ containerName: "c", hostname: "node01", image: "node:local", network: "net", aliases: ["node01"], labels: {}, binds: ["vol:/lfct/output"] });
    expect(options.HostConfig).toMatchObject({ Privileged: true, CgroupnsMode: "private", Tmpfs: { "/tmp": "", "/run": "" }, Binds: ["/lib/modules:/lib/modules:ro", "vol:/lfct/output"] });
    expect(options).toMatchObject({ Hostname: "node01", Tty: true, Volumes: { "/var": {} } });
  });

  it("creates a microVM node that passes its bind mounts on to the VM and is labelled as one", () => {
    const options = vmNodeContainerOptions({ containerName: "c", hostname: "controlplane", image: "vm:local", network: "net", aliases: ["controlplane"], labels: { a: "b" }, binds: ["vol:/lfct/output", "cache:/lfct/image-cache:ro"], memoryMb: 2048 });
    expect(options.Env).toEqual(["LFCT_VM_MEMORY_MB=2048", "LFCT_VM_SHARES=/lfct/output:rw /lfct/image-cache:ro"]);
    expect(options.Labels).toEqual({ a: "b", [LABEL_VM]: "true" });
    expect(options.HostConfig).toMatchObject({ Privileged: true, Binds: ["vol:/lfct/output", "cache:/lfct/image-cache:ro"] });
    expect(options.HostConfig?.Binds).not.toContain("/lib/modules:/lib/modules:ro");
  });

  it("runs a command in a microVM node through lfct-vm-exec, with its environment", () => {
    expect(vmExecCommand(["bash", "-c", "echo hi"])).toEqual(["lfct-vm-exec", "bash", "-c", "echo hi"]);
    expect(vmExecCommand(["ctr", "version"], ["A=1"])).toEqual(["lfct-vm-exec", "env", "A=1", "ctr", "version"]);
  });
});

describe("LATEST_VERSION_SCRIPT", () => {
  it("installs the newest minor of the offline repository and points apt at it", () => {
    expect(LATEST_VERSION_SCRIPT).toContain('minor=$(ls "$repo" | sort -V | tail -n 1)');
    expect(LATEST_VERSION_SCRIPT).toContain('file:$repo/$minor/deb/ /" > /etc/apt/sources.list.d/kubernetes.list');
    expect(LATEST_VERSION_SCRIPT).toContain("apt-mark hold kubeadm kubelet kubectl");
    expect(LATEST_VERSION_SCRIPT.startsWith("set -e\n")).toBe(true);
  });
});

describe("mirrorReference", () => {
  it("finds a Docker Hub image on a mirror of Docker Hub", () => {
    expect(mirrorReference("nginx:1.29-alpine", "mirror.gcr.io")).toBe("mirror.gcr.io/library/nginx:1.29-alpine");
    expect(mirrorReference("rancher/k3s:v1.37.3-k3s1", "mirror.gcr.io")).toBe("mirror.gcr.io/rancher/k3s:v1.37.3-k3s1");
    expect(mirrorReference("docker.io/library/busybox:1.37", "mirror.gcr.io")).toBe("mirror.gcr.io/library/busybox:1.37");
  });

  it("leaves other registries, digests and a missing mirror alone", () => {
    expect(mirrorReference("registry.k8s.io/pause:3.10", "mirror.gcr.io")).toBeNull();
    expect(mirrorReference("localhost:5000/shop:1", "mirror.gcr.io")).toBeNull();
    expect(mirrorReference("nginx@sha256:abc", "mirror.gcr.io")).toBeNull();
    expect(mirrorReference("nginx:1.29-alpine", "")).toBeNull();
  });
});

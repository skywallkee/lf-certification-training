import { createHash, randomBytes } from "node:crypto";
import type { Duplex } from "node:stream";
import { clusterNodeNames, type ClusterSpec, isBareCluster } from "@lfct/curriculum";
import Docker from "dockerode";
import WebSocket from "ws";
import { CILIUM_IMAGES, CILIUM_VERSION, type Config, METRICS_SERVER_IMAGE, REGISTRY_HOST, REGISTRY_IMAGE, TRAEFIK_IMAGE, TRAEFIK_SUPPORT_IMAGES } from "../config.ts";
import { AUTHORIZE_KEY_SCRIPT, bareNodeScript, LATEST_VERSION_SCRIPT, ciliumScript, importCacheScript, initScript, JOIN_COMMAND_SCRIPT, joinScript, kubeadmConfig, LABEL_VM, loadBalancerConfig, NODE_IMAGE_CACHE_DIR, NODE_OUTPUT_DIR, nodeContainerOptions, STARTER_CONFIG, vmExecCommand, vmNodeContainerOptions } from "./kubeadm.ts";
import { refreshScript, TRIVY_DB_MOUNT, TRIVY_DB_VOLUME, usesTrivy } from "./trivy-db.ts";
import type { ExecOptions, ExecResult, LabProvider, ProvisionContext, Resources, TerminalConnection } from "./types.ts";

/**
 * Local Docker provider: the laptop stand-in for the plan's Tier 1 lab node. Each session gets
 *
 * - a bridge network and a volume, both named after the session;
 * - the lab's clusters, one container per node (privileged, the same technique as k3d and kind). A k3s cluster
 *   is a k3s server plus one k3s agent per worker. A kubeadm cluster is built with `kubeadm init` and
 *   `kubeadm join` on containers that run systemd (see kubeadm.ts). The first node of a cluster answers to the
 *   cluster's name on the session network and writes the admin kubeconfig to the volume; every node answers to
 *   its node name, and kubeadm nodes take ssh from the grader, the workstation and each other with a key made per session;
 * - `grader`: the lab tools image, idle, with cluster-admin rights; checks and the task setup run here, out of
 *   the learner's reach;
 * - `workstation`: the lab tools image serving tmux through ttyd as the unprivileged "candidate" user, with a
 *   per-session password the browser never sees.
 *
 * Everything carries `lfct.session` and `lfct.delete-after` labels, so the sweeper can remove leftovers even if
 * the database row is gone.
 */

const LABEL_MANAGED = "lfct.managed";
const LABEL_SESSION = "lfct.session";
const LABEL_DELETE_AFTER = "lfct.delete-after";
const LABEL_ROLE = "lfct.role";
const TTYD_PORT = 7681;
/** Shared by every session: `docker save` archives of the images clusters need, imported by k3s as it boots. */
export const IMAGE_CACHE_VOLUME = "lfct-image-cache";
/** k3s imports every archive in this folder into containerd when it starts (its airgap mechanism). */
const K3S_IMAGES_DIR = "/var/lib/rancher/k3s/agent/images";
/** k3s applies every manifest in this folder when it starts. */
const K3S_MANIFESTS_DIR = "/var/lib/rancher/k3s/server/manifests";

/**
 * How the Traefik that k3s ships is set up for a lab that asks for it, so that the manifests of the lessons work
 * unchanged: it also acts on Ingresses of the class `nginx` and understands the ingress-nginx annotations (such as
 * rewrite-target), it implements Gateway API under the GatewayClass `traefik` without creating a Gateway of its
 * own, and it listens on 80 and 443 itself, because a Gateway listener must name a port Traefik listens on.
 */
export const TRAEFIK_MANIFEST = `apiVersion: helm.cattle.io/v1
kind: HelmChartConfig
metadata:
  name: traefik
  namespace: kube-system
spec:
  valuesContent: |-
    providers:
      kubernetesIngressNGINX:
        enabled: true
      kubernetesGateway:
        enabled: true
    gateway:
      enabled: false
    ports:
      web:
        port: 80
      websecure:
        port: 443
---
apiVersion: networking.k8s.io/v1
kind: IngressClass
metadata:
  name: nginx
spec:
  controller: k8s.io/ingress-nginx
`;

export interface DockerResources extends Resources {
  provider: "local-docker";
  network: string;
  volume: string;
  /** `clusters`: the first node's container of each cluster. `nodes`: every node's container, first node first. */
  containers: { clusters: Record<string, string>; nodes?: Record<string, string[]>; grader: string; workstation: string };
  terminal: { host: string; port: number; credential: string };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Limits for the workstation and grader containers, where learner input runs: no privilege gain through setuid
 * binaries (ttyd starts as root and drops to "candidate" with su, which still works), and a process cap so a fork
 * bomb in the terminal stops at the container instead of filling the host's process table.
 */
export const TOOLS_LIMITS: { SecurityOpt: string[]; PidsLimit: number } = { SecurityOpt: ["no-new-privileges"], PidsLimit: 1024 };

/** What a node prints when a kubeadm step failed on it: the kubelet's and containerd's recent errors, the containers. */
const KUBEADM_FAILURE_DIAGNOSTICS = [
  "echo '--- kubelet errors'; journalctl -u kubelet --no-pager -o cat 2>&1 | grep -E '^[EF][0-9]' | grep -v 'mirror pod\\|not found' | tail -n 12 | cut -c1-400",
  "echo '--- containerd errors'; journalctl -u containerd --no-pager -o cat 2>&1 | grep -iE 'level=(error|fatal)' | tail -n 12 | cut -c1-400",
  "echo '--- containers'; crictl ps -a 2>&1 | head -n 12",
].join("; ");

export class DockerProvider implements LabProvider {
  readonly name = "local-docker";
  private readonly docker: Docker;
  /** Image cache folders being built or known to exist, by key; one build per key at a time. */
  private readonly cacheBuilds = new Map<string, Promise<string | null>>();
  /** The running refresh of the shared Trivy database, so that sessions booting together wait for one download. */
  private trivyRefresh: Promise<void> | null = null;
  /** Node containers that run their node in a microVM (`vm: true`), whose commands go through `lfct-vm-exec`. */
  private readonly vmNodes = new Set<string>();
  /** What a container's labels said about it, for containers this process did not create (after a restart). */
  private readonly vmChecked = new Map<string, boolean>();

  constructor(private readonly config: Config["docker"], docker?: Docker) {
    this.docker = docker ?? new Docker();
  }

  private base(sessionId: string): string {
    return `lfct-lab-${sessionId.replaceAll("-", "").slice(0, 12)}`;
  }

  private labels(sessionId: string, deleteAfter: Date, role?: string): Record<string, string> {
    return {
      [LABEL_MANAGED]: "true",
      [LABEL_SESSION]: sessionId,
      [LABEL_DELETE_AFTER]: deleteAfter.toISOString(),
      ...(role ? { [LABEL_ROLE]: role } : {}),
    };
  }

  /**
   * Pulls an image unless it is already on this machine. A refused pull is tried again twice; after that a
   * Docker Hub image comes from the mirror, if one is set, and gets its Docker Hub name.
   */
  async ensureImage(image: string): Promise<void> {
    try {
      await this.docker.getImage(image).inspect();
      return;
    } catch {
      // not present: pull below
    }
    let failure: unknown;
    for (const delay of [0, 5_000, 20_000]) {
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        await this.pull(image);
        return;
      } catch (err) {
        failure = err;
      }
    }
    const mirrored = mirrorReference(image, this.config.imageMirror);
    if (!mirrored) throw failure;
    console.warn(`[labs] could not pull ${image} (${failure instanceof Error ? failure.message : String(failure)}); pulling ${mirrored} instead`);
    await this.pull(mirrored);
    const at = image.lastIndexOf(":");
    await this.docker.getImage(mirrored).tag(at > image.lastIndexOf("/") ? { repo: image.slice(0, at), tag: image.slice(at + 1) } : { repo: image });
  }

  private async pull(image: string): Promise<void> {
    const stream = await this.docker.pull(image);
    await new Promise<void>((resolve, reject) => {
      this.docker.modem.followProgress(stream, (err: Error | null) => (err ? reject(err) : resolve()));
    });
  }

  async provision(ctx: ProvisionContext): Promise<DockerResources> {
    const { sessionId, lab, deleteAfter } = ctx;
    const base = this.base(sessionId);
    const traefik = lab.images.includes(TRAEFIK_IMAGE);
    // The registry runs beside the clusters, not in them: no node needs its image.
    const registry = lab.images.includes(REGISTRY_IMAGE);
    const nodeImages = lab.images.filter((image) => image !== REGISTRY_IMAGE);
    const clusterNames = lab.clusters.length > 0 ? lab.clusters : ["k8s"];
    const plans = clusterNames.map((name) => {
      const spec: ClusterSpec = lab.clusterSpecs?.[name] ?? { type: "k3s", workers: 0 };
      return { name, spec, nodeNames: clusterNodeNames(name, spec, clusterNames.length) };
    });
    const k3s = plans.some((p) => p.spec.type === "k3s");
    const kubeadm = plans.some((p) => p.spec.type === "kubeadm");
    // What each type of cluster needs in its nodes: k3s its own system images, a kubeadm node only the lab's (its
    // image carries the rest).
    const k3sImages = k3s ? [...new Set([...this.config.preloadImages, ...nodeImages, ...(traefik ? TRAEFIK_SUPPORT_IMAGES : [])])] : [];
    const cilium = plans.some((p) => p.spec.type === "kubeadm" && p.spec.cni === "cilium");
    const kubeadmImages = kubeadm ? [...new Set([...nodeImages, ...(cilium ? CILIUM_IMAGES : [])])] : [];
    const imagesFor = (type: ClusterSpec["type"]) => (type === "kubeadm" ? kubeadmImages : k3sImages);

    await ctx.onStep("images", "Checking the cluster, tools and task images on this machine");
    if (kubeadm) await this.requireKubeadmImage(plans.some((p) => p.spec.type === "kubeadm" && p.spec.vm));
    const loadBalancer = plans.some((p) => p.spec.loadBalancer);
    // Labs that use Trivy get the shared vulnerability database, downloaded or refreshed first when needed.
    const trivy = usesTrivy(lab);
    const trivyBinds = trivy ? [`${TRIVY_DB_VOLUME}:${TRIVY_DB_MOUNT}:ro`] : [];
    if (trivy) await this.ensureTrivyDb();
    await Promise.all([...(k3s ? [this.config.k3sImage] : []), ...(loadBalancer ? [this.config.loadBalancerImage] : []), ...(registry ? [REGISTRY_IMAGE] : []), this.config.toolsImage, ...new Set([...k3sImages, ...kubeadmImages])].map((image) => this.ensureImage(image)));
    // Saved once per set of images and imported by each node while it boots, instead of streamed into every node
    // after its API is up. Null when the cache is off or could not be built: the images are streamed in later.
    const [k3sCache, kubeadmCache] = await Promise.all([this.imageCache(k3sImages), this.imageCache(kubeadmImages)]);
    const cache = k3sCache;

    const nodeCount = plans.reduce((sum, p) => sum + p.nodeNames.length, 0);
    await ctx.onStep("cluster", `Creating the network and starting ${describeClusters(plans.map((p) => p.spec))}${nodeCount > plans.length ? ` (${nodeCount} nodes)` : ""}`);
    const network = `${base}-net`;
    const volume = `${base}-kube`;
    await Promise.all([
      this.docker.createNetwork({ Name: network, Driver: "bridge", Labels: this.labels(sessionId, deleteAfter) }),
      this.docker.createVolume({ Name: volume, Labels: this.labels(sessionId, deleteAfter) }),
    ]);

    // The lab's registry starts first: k3s nodes need its address for their DNS settings when they boot.
    let registryIp: string | undefined;
    if (registry) {
      const [host, port] = REGISTRY_HOST.split(":");
      const container = await this.docker.createContainer({
        name: `${base}-registry`,
        Hostname: host,
        Image: REGISTRY_IMAGE,
        Env: [`REGISTRY_HTTP_ADDR=0.0.0.0:${port}`, "REGISTRY_STORAGE_DELETE_ENABLED=true", "OTEL_TRACES_EXPORTER=none"],
        Labels: this.labels(sessionId, deleteAfter, "node"),
        HostConfig: { NetworkMode: network, Memory: 256 * 1024 * 1024 },
        NetworkingConfig: { EndpointsConfig: { [network]: { Aliases: [host!] } } },
      });
      await container.start();
      registryIp = (await container.inspect()).NetworkSettings.Networks[network]?.IPAddress;
      if (!registryIp) throw new Error("the lab registry has no address on the session network");
    }

    // A cluster nobody has built yet has no kubeconfig to wait for: the grader and the workstation leave it out.
    const builtNames = plans.filter((p) => !isBareCluster(p.spec)).map((p) => p.name);
    const clusterEnv = `LAB_CLUSTERS=${builtNames.join(" ")}`;
    const password = randomBytes(18).toString("base64url");
    const credential = `candidate:${password}`;
    const workstationName = `${base}-workstation`;

    // Every container starts at once: the grader and the workstation wait for the kubeconfigs on their own.
    type Plan = (typeof plans)[number];
    const startK3s = async ({ name, spec, nodeNames }: Plan): Promise<[string, string[]]> => {
      const disabled = k3sDisabledAddons(lab.images);
      // Workers join the server with a token made for this cluster; a cluster without workers starts as it always did.
      const token = spec.workers > 0 ? randomBytes(24).toString("hex") : undefined;
      const serverArgs = [
        "server",
        ...(disabled.length > 0 ? [`--disable=${disabled.join(",")}`] : []),
        `--tls-san=${name}`,
        `--write-kubeconfig=/output/${name}.yaml`,
        "--write-kubeconfig-mode=644",
        ...(token ? [`--token=${token}`] : []),
      ];
      const startNode = async (index: number): Promise<string> => {
        const server = index === 0;
        const nodeName = nodeNames[index]!;
        const manifest = server && traefik;
        const coreDnsCustom = server && registryIp !== undefined;
        const files = k3sNodeFiles({ cache, traefik: manifest, registryIp: registryIp, coreDnsCustom });
        const node = await this.docker.createContainer({
          name: server ? `${base}-${name}` : `${base}-${name}-${index}`,
          Hostname: nodeName,
          Image: this.config.k3sImage,
          // With the cache, link its archives into k3s's airgap image folder first; k3s imports them as it starts.
          // Traefik's settings are a manifest k3s must find when it starts, or it would install Traefik twice.
          ...(files.script.length > 0 ? { Entrypoint: ["/bin/sh", "-c", [...files.script, 'exec /bin/k3s "$@"'].join(" && "), "k3s"] } : {}),
          ...(files.env.length > 0 ? { Env: files.env } : {}),
          Cmd: server ? serverArgs : ["agent", `--server=https://${name}:6443`, `--token=${token}`],
          Labels: this.labels(sessionId, deleteAfter, server ? "cluster" : "node"),
          HostConfig: {
            Privileged: true,
            Tmpfs: { "/run": "", "/var/run": "" },
            Binds: [...(server ? [`${volume}:/output`] : []), ...(cache ? [`${IMAGE_CACHE_VOLUME}:/image-cache:ro`] : [])],
            NetworkMode: network,
            ...(server && this.config.clusterMemoryMb > 0 ? { Memory: this.config.clusterMemoryMb * 1024 * 1024 } : {}),
          },
          NetworkingConfig: { EndpointsConfig: { [network]: { Aliases: server ? [name, nodeName] : [nodeName] } } },
        });
        await node.start();
        return node.id;
      };
      return [name, await Promise.all(nodeNames.map((_, i) => startNode(i)))];
    };
    const startKubeadm = async ({ name, spec, nodeNames }: Plan): Promise<[string, string[]]> => {
      // The first `built` nodes become the cluster; the rest are bare: installed, never initialised or joined.
      const built = nodeNames.length - Math.min(spec.bare ?? 0, nodeNames.length);
      // With a load balancer, the cluster's name belongs to it and not to the first node.
      const nameOnNode = !spec.loadBalancer;
      const ids = await Promise.all(
        nodeNames.map(async (nodeName, index) => {
          const first = index === 0;
          const options = {
            containerName: `${base}-${name}-${index}`,
            hostname: nodeName,
            network,
            aliases: first && nameOnNode ? [name, nodeName] : [nodeName],
            labels: this.labels(sessionId, deleteAfter, first ? "cluster" : "node"),
            binds: [...(first && built > 0 ? [`${volume}:${NODE_OUTPUT_DIR}`] : []), ...(kubeadmCache ? [`${IMAGE_CACHE_VOLUME}:${NODE_IMAGE_CACHE_DIR}:ro`] : []), ...trivyBinds],
          };
          const node = await this.docker.createContainer(
            spec.vm
              ? vmNodeContainerOptions({ ...options, image: this.config.kubeadmVmImage, memoryMb: this.config.vmMemoryMb })
              : nodeContainerOptions({ ...options, image: this.config.kubeadmImage }),
          );
          await node.start();
          if (spec.vm) this.vmNodes.add(node.id);
          return node.id;
        }),
      );
      const run = async (id: string, script: string, what: string, stdin?: string) => {
        const out = await this.execRaw(id, ["bash", "-c", script], { timeoutMs: 300_000, ...(stdin !== undefined ? { stdin } : {}) });
        if (out.exitCode !== 0) {
          // A kubeadm step that fails usually fails on the kubelet or the container runtime: their last errors say why.
          const kubelet = what.startsWith("kubeadm")
            ? (await this.execRaw(id, ["bash", "-c", KUBEADM_FAILURE_DIAGNOSTICS], { timeoutMs: 15_000 }).catch(() => ({ output: "" }))).output.trim()
            : "";
          throw new Error(`${what} failed on cluster ${name}: ${out.output.trim().slice(-800)}${kubelet ? `\n${kubelet.slice(-4000)}` : ""}`);
        }
        return out.output;
      };
      if (spec.loadBalancer) {
        // Started once the nodes exist, so that their names resolve; HAProxy checks each node's /readyz and sends
        // traffic only to the ones that answer.
        const lb = await this.docker.createContainer({
          name: `${base}-${name}-lb`,
          Hostname: `${name}-lb`,
          Image: this.config.loadBalancerImage,
          Entrypoint: ["/bin/sh", "-c", 'printf "%s" "$LFCT_HAPROXY_CONFIG" > /tmp/haproxy.cfg && exec haproxy -W -db -f /tmp/haproxy.cfg'],
          Env: [`LFCT_HAPROXY_CONFIG=${loadBalancerConfig(nodeNames)}`],
          Labels: this.labels(sessionId, deleteAfter, "node"),
          HostConfig: { NetworkMode: network, Memory: 64 * 1024 * 1024 },
          NetworkingConfig: { EndpointsConfig: { [network]: { Aliases: [name, `${name}-lb`] } } },
        });
        await lb.start();
      }
      // systemd starts containerd; nothing works on a node before that.
      await Promise.all(ids.map((id) => this.waitForContainer(id, "systemctl is-active containerd >/dev/null 2>&1 && ctr version >/dev/null 2>&1", 120_000, `a node of ${name} did not start`)));
      // The lab's images go into every node while kubeadm works; the image step later fills in what is missing.
      // A cluster on the newest version the node image carries installs it on every node before kubeadm runs.
      if (spec.version === "latest") await Promise.all(ids.map((id) => run(id, LATEST_VERSION_SCRIPT, "installing the latest Kubernetes version")));
      const imported = kubeadmCache ? Promise.all(ids.map((id) => this.execRaw(id, ["bash", "-c", importCacheScript(kubeadmCache)], { timeoutMs: 600_000 }))) : Promise.resolve([]);
      await Promise.all(ids.map((id, i) => (i < built ? null : i === 0 ? run(id, bareNodeScript({ starter: true }), "preparing a bare node", STARTER_CONFIG) : run(id, bareNodeScript({ starter: false }), "preparing a bare node"))));
      if (built > 0) {
        await run(ids[0]!, initScript({ cluster: name, nodeName: nodeNames[0]!, workers: spec.workers, cni: spec.cni }), "kubeadm init", kubeadmConfig({ cluster: name, version: "__VERSION__", nodeName: nodeNames[0]! }));
      }
      if (built > 1) {
        const join = await run(ids[0]!, JOIN_COMMAND_SCRIPT, "creating the join token");
        await Promise.all(ids.slice(1, built).map((id, i) => run(id, joinScript(join, nodeNames[i + 1]!), "kubeadm join")));
      }
      await imported;
      if (built > 0 && spec.cni === "cilium") {
        // Every node needs Cilium's images before its pods start; stream in what the cache did not bring.
        await Promise.all(ids.slice(0, built).map(async (id) => {
          const missing = await this.missingImages(id, CILIUM_IMAGES);
          if (missing.length > 0) await this.importImages(id, missing);
        }));
        await run(ids[0]!, ciliumScript(CILIUM_VERSION), "installing Cilium");
      }
      return [name, ids];
    };
    const startCluster = (plan: Plan) => (plan.spec.type === "kubeadm" ? startKubeadm(plan) : startK3s(plan));
    const startGrader = async () => {
      const grader = await this.docker.createContainer({
        name: `${base}-grader`,
        Hostname: "grader",
        Image: this.config.toolsImage,
        Cmd: ["grader"],
        Env: [clusterEnv],
        Labels: this.labels(sessionId, deleteAfter, "grader"),
        HostConfig: { Binds: [`${volume}:/lab:ro`, ...trivyBinds], NetworkMode: network, ...TOOLS_LIMITS },
      });
      await grader.start();
      return grader;
    };
    const startWorkstation = async () => {
      const workstation = await this.docker.createContainer({
        name: workstationName,
        Hostname: "workstation",
        Image: this.config.toolsImage,
        Cmd: ["workstation"],
        Env: [`TTYD_CREDENTIAL=${credential}`, clusterEnv],
        Labels: this.labels(sessionId, deleteAfter, "workstation"),
        ExposedPorts: { [`${TTYD_PORT}/tcp`]: {} },
        HostConfig: {
          Binds: [`${volume}:/lab:ro`, ...trivyBinds],
          NetworkMode: network,
          ...TOOLS_LIMITS,
          ...(this.config.reach === "host" ? { PortBindings: { [`${TTYD_PORT}/tcp`]: [{ HostIp: "127.0.0.1", HostPort: "" }] } } : {}),
        },
      });
      if (this.config.reach === "network") {
        // The controller's own network: it dials the terminal by container name; the k3s API stays private.
        await this.docker.getNetwork(this.config.network).connect({ Container: workstation.id });
      }
      await workstation.start();
      return workstation;
    };
    const [nodeEntries, grader, workstation] = await Promise.all([Promise.all(plans.map(startCluster)), startGrader(), startWorkstation()]);
    const nodes: Record<string, string[]> = Object.fromEntries(nodeEntries);
    const clusters: Record<string, string> = Object.fromEntries(nodeEntries.map(([name, ids]) => [name, ids[0]!]));

    const resources: DockerResources = {
      provider: "local-docker",
      network,
      volume,
      containers: { clusters, nodes, grader: grader.id, workstation: workstation.id },
      terminal: { host: workstationName, port: TTYD_PORT, credential },
    };
    if (this.config.reach === "host") {
      const info = await workstation.inspect();
      const binding = info.NetworkSettings.Ports[`${TTYD_PORT}/tcp`]?.[0];
      if (!binding) throw new Error("the workstation's terminal port was not published");
      resources.terminal = { host: "127.0.0.1", port: Number(binding.HostPort), credential };
    }

    await ctx.onStep("api", nodeCount > 1 ? "Waiting for the Kubernetes API and every node" : "Waiting for the Kubernetes API and the node");
    await Promise.all(
      plans.map(async ({ name, spec, nodeNames: allNodes }) => {
        if (isBareCluster(spec)) return;
        const nodeNames = allNodes.slice(0, allNodes.length - (spec.bare ?? 0));
        const kc = `KUBECONFIG=$HOME/.kube/clusters/${name}.yaml`;
        await this.waitFor(sessionId, resources, `${kc} kubectl get --raw /readyz >/dev/null 2>&1`, 240_000, `the Kubernetes API of ${name} did not become ready`);
        // Ready, and without the taints a node carries while it starts (not-ready, unreachable, network-unavailable):
        // the node lifecycle controller removes those a moment after the node turns Ready, and a lab's first pods
        // and its checks of the nodes' taints must not see them.
        await this.waitFor(
          sessionId,
          resources,
          `[ "$(${kc} kubectl get nodes -o name 2>/dev/null | wc -l)" -ge ${nodeNames.length} ] && ${kc} kubectl wait --for=condition=Ready nodes --all --timeout=5s >/dev/null 2>&1 && [ -z "$(${kc} kubectl get nodes -o jsonpath='{.items[*].spec.taints[*].key}' 2>/dev/null | tr ' ' '\\n' | grep '^node\\.kubernetes\\.io/')" ]`,
          180_000,
          nodeNames.length > 1 ? `the nodes of ${name} did not all become Ready` : `the node of ${name} did not become Ready`,
          "grader",
          `${kc} kubectl get nodes -o jsonpath='{range .items[*]}{.metadata.name}: {.status.conditions[?(@.type=="Ready")].status} {.status.conditions[?(@.type=="Ready")].message} taints={.spec.taints[*].key}; {end}' 2>&1`,
        );
        if (spec.type === "kubeadm") {
          // The cluster's DNS and the default service account, which a lab's first pods need.
          await this.waitFor(
            sessionId,
            resources,
            `${kc} kubectl -n kube-system rollout status deployment/coredns --timeout=5s >/dev/null 2>&1 && ${kc} kubectl -n default get serviceaccount default >/dev/null 2>&1`,
            180_000,
            `the DNS of ${name} did not start`,
          );
        }
      }),
    );
    if (kubeadm) {
      await this.shareNodeKey(sessionId, resources, plans.filter((p) => p.spec.type === "kubeadm").flatMap((p) => nodes[p.name]!));
    }

    const k3sNames = plans.filter((p) => p.spec.type === "k3s").map((p) => p.name);
    if (traefik && k3sNames.length > 0) {
      // k3s installs Traefik with a job after the node is up; the lab starts once it serves both kinds of routes.
      await ctx.onStep("api", "Waiting for the ingress controller");
      await Promise.all(
        k3sNames.map((name) =>
          this.waitFor(
            sessionId,
            resources,
            `export KUBECONFIG=$HOME/.kube/clusters/${name}.yaml; kubectl -n kube-system rollout status deployment/traefik --timeout=5s >/dev/null 2>&1 && kubectl wait --for=condition=Accepted gatewayclass/traefik --timeout=5s >/dev/null 2>&1`,
            300_000,
            `the ingress controller of ${name} did not start`,
            "grader",
            // What Traefik's install got to, so a failed boot says why.
            `export KUBECONFIG=$HOME/.kube/clusters/${name}.yaml; kubectl -n kube-system get pods,jobs --no-headers 2>&1 | grep -Ei 'traefik|helm' ; kubectl get gatewayclass --no-headers 2>&1`,
          ),
        ),
      );
    }

    // A node imports the cached archives while it boots; anything it did not get is streamed in now.
    const loadCount = new Set([...k3sImages, ...kubeadmImages]).size;
    const cached = plans.every((p) => (p.spec.type === "kubeadm" ? kubeadmCache !== null || kubeadmImages.length === 0 : k3sCache !== null));
    await ctx.onStep("load-images", cached ? `Checking the images in ${nodeCount > 1 ? "each node" : "the cluster"}` : `Loading ${loadCount} image${loadCount === 1 ? "" : "s"} into ${nodeCount > 1 ? "each node" : "the cluster"}`);
    await Promise.all(
      plans.flatMap(({ name, spec }) => {
        const images = imagesFor(spec.type);
        const fromCache = (spec.type === "kubeadm" ? kubeadmCache : k3sCache) !== null;
        return images.length === 0
          ? []
          : nodes[name]!.map(async (id) => {
              const missing = fromCache ? await this.missingImages(id, images) : images;
              if (fromCache && missing.length > 0) console.warn(`[labs] ${missing.length} cached image(s) were not imported at boot; streaming them in: ${missing.join(", ")}`);
              if (missing.length > 0) await this.importImages(id, missing);
            });
      }),
    );

    if (lab.seed) {
      await ctx.onStep("setup", "Creating the starting state");
      const result = await this.exec(sessionId, resources, "grader", "kubectl apply -f -", { stdin: lab.seed, timeoutMs: 120_000 });
      if (result.exitCode !== 0) throw new Error(`the seed manifests could not be applied: ${result.output.slice(-500)}`);
    }
    if (lab.setup) {
      await ctx.onStep("setup", "Running the task setup");
      const result = await this.exec(sessionId, resources, "grader", `set -e\n${lab.setup}`, { timeoutMs: 180_000 });
      if (result.exitCode !== 0) throw new Error(`the task setup failed: ${result.output.slice(-500)}`);
    }

    await ctx.onStep("terminal", "Starting your terminal");
    await this.waitFor(
      sessionId,
      resources,
      `test "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:${TTYD_PORT}/)" = 401`,
      60_000,
      "the terminal did not start",
      "workstation",
    );
    // The terminal is up, so the learner's home and kubeconfig are in place: now the files the tasks start from.
    if (lab.workstationSetup) {
      await ctx.onStep("terminal", "Putting your starting files in place");
      const result = await this.exec(sessionId, resources, "workstation", `set -e\ncd "$HOME"\n${lab.workstationSetup}`, { asCandidate: true, timeoutMs: 60_000 });
      if (result.exitCode !== 0) throw new Error(`the workstation files could not be made: ${result.output.slice(-500)}`);
    }
    return resources;
  }

  /** The kubeadm node images are built on this machine (docker compose build kubeadm-node kubeadm-vm); they cannot be pulled. */
  private async requireKubeadmImage(vm: boolean): Promise<void> {
    const [image, service] = vm ? [this.config.kubeadmVmImage, "kubeadm-vm"] : [this.config.kubeadmImage, "kubeadm-node"];
    try {
      await this.docker.getImage(image).inspect();
    } catch {
      throw new Error(`this lab needs the kubeadm node image ${image}, which is not on this machine. Build it with: docker compose build ${service}`);
    }
  }

  /**
   * Makes an ssh key for the session in the grader and lets it into every kubeadm node: the grader reaches a
   * node as root (task setup and checks: `ssh controlplane systemctl stop kubelet`), the learner as "candidate"
   * from the workstation (`ssh node01`, then `sudo -i`) and from one node to another (or to itself). The key never
   * leaves the session's containers.
   */
  private async shareNodeKey(sessionId: string, resources: DockerResources, nodeIds: string[]): Promise<void> {
    const fail = (what: string, out: ExecResult) => new Error(`${what}: ${out.output.trim().slice(-300) || `exit ${out.exitCode}`}. If the lab tools image is old, rebuild it: docker compose build lab-tools`);
    const made = await this.exec(sessionId, resources, "grader", "set -e; install -d -m 0700 /root/.ssh; rm -f /root/.ssh/id_ed25519 /root/.ssh/id_ed25519.pub; ssh-keygen -q -t ed25519 -N '' -C lab -f /root/.ssh/id_ed25519");
    if (made.exitCode !== 0) throw fail("the session's ssh key could not be made", made);
    const [priv, pub] = await Promise.all([
      this.exec(sessionId, resources, "grader", "cat /root/.ssh/id_ed25519"),
      this.exec(sessionId, resources, "grader", "cat /root/.ssh/id_ed25519.pub"),
    ]);
    if (priv.exitCode !== 0 || pub.exitCode !== 0) throw fail("the session's ssh key could not be read", priv.exitCode !== 0 ? priv : pub);
    const install = [
      "set -e",
      "key=$(cat)",
      "for home in /root /home/candidate; do",
      '  install -d -m 0700 "$home/.ssh"',
      '  printf "%s\n" "$key" > "$home/.ssh/id_ed25519"',
      '  chmod 600 "$home/.ssh/id_ed25519"',
      "done",
      "chown -R candidate:candidate /home/candidate/.ssh",
    ].join("\n");
    const given = await this.exec(sessionId, resources, "workstation", install, { stdin: priv.output });
    if (given.exitCode !== 0) throw fail("the ssh key could not be installed in the workstation", given);
    await Promise.all(
      nodeIds.map(async (id) => {
        const out = await this.execRaw(id, ["bash", "-c", AUTHORIZE_KEY_SCRIPT], { stdin: priv.output, timeoutMs: 30_000 });
        if (out.exitCode !== 0) throw new Error(`the ssh key could not be installed on a node: ${out.output.trim().slice(-300)}`);
      }),
    );
  }

  /** Runs a script in one container until it succeeds. */
  private async waitForContainer(containerId: string, script: string, timeoutMs: number, message: string): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const result = await this.execRaw(containerId, ["sh", "-c", script], { timeoutMs: 15_000 }).catch(() => ({ exitCode: 1, output: "" }));
      if (result.exitCode === 0) return;
      await sleep(500);
    }
    throw new Error(message);
  }

  /**
   * The image cache: one folder per set of images (keyed by their image ids, so a rebuilt or re-pulled image
   * gets a new folder) in the `lfct-image-cache` volume, holding one `docker save` archive per image. Built by a
   * short-lived helper container the first time a set is needed, then reused by every boot. Folders unused for
   * 14 days are removed. Returns the folder name, or null to fall back to streaming the images in.
   */
  private async imageCache(images: string[]): Promise<string | null> {
    if (!this.config.imageCache || images.length === 0) return null;
    let key: string;
    try {
      const ids = await Promise.all(images.map(async (i) => `${i}@${(await this.docker.getImage(i).inspect()).Id}`));
      key = createHash("sha256").update(ids.sort().join("\n")).digest("hex").slice(0, 16);
    } catch (err) {
      console.warn(`[labs] image cache skipped: ${(err as Error).message}`);
      return null;
    }
    let pending = this.cacheBuilds.get(key);
    if (!pending) {
      pending = this.buildImageCache(key, images).catch((err: Error) => {
        console.warn(`[labs] could not build the image cache; streaming images instead (${err.message})`);
        this.cacheBuilds.delete(key);
        return null;
      });
      this.cacheBuilds.set(key, pending);
    }
    return pending;
  }

  private async buildImageCache(key: string, images: string[]): Promise<string | null> {
    await this.docker.createVolume({ Name: IMAGE_CACHE_VOLUME, Labels: { [LABEL_MANAGED]: "true", [LABEL_ROLE]: "image-cache" } });
    const helper = await this.docker.createContainer({
      Image: this.config.toolsImage,
      Entrypoint: ["sleep", "900"],
      User: "root",
      Labels: { [LABEL_MANAGED]: "true", [LABEL_ROLE]: "image-cache" },
      HostConfig: { Binds: [`${IMAGE_CACHE_VOLUME}:/cache`], AutoRemove: true, NetworkMode: "none" },
    });
    await helper.start();
    try {
      const sh = (script: string, stdinStream?: NodeJS.ReadableStream) =>
        this.execRaw(helper.id, ["sh", "-c", script], { timeoutMs: 600_000, user: "root", ...(stdinStream ? { stdinStream } : {}) });
      if ((await sh(`test -f /cache/${key}/.complete && touch /cache/${key}`)).exitCode === 0) return key;
      const tmp = `/cache/.${key}.${process.pid}.${Date.now()}`;
      await sh(`mkdir -p ${tmp}`);
      let saved = 0;
      for (const [i, image] of images.entries()) {
        const errors: string[] = [];
        for (const options of this.saveOptions(image)) {
          try {
            const tar = await this.saveImage(options);
            const out = await sh(`cat > ${tmp}/${i}.tar`, tar);
            if (out.exitCode !== 0) throw new Error(out.output.trim().slice(-300));
            errors.length = 0;
            saved++;
            break;
          } catch (err) {
            errors.push((err as Error).message);
          }
        }
        if (errors.length > 0) {
          await sh(`rm -f ${tmp}/${i}.tar`);
          console.warn(`[labs] could not cache ${image}; it will be streamed in instead (${errors.join("; ")})`);
        }
      }
      if (saved === 0) {
        await sh(`rm -rf ${tmp}`);
        return null;
      }
      const done = await sh(
        `touch ${tmp}/.complete && rm -rf /cache/${key} && mv ${tmp} /cache/${key} && find /cache -mindepth 1 -maxdepth 1 -mtime +14 -exec rm -rf {} +; true`,
      );
      if (done.exitCode !== 0) throw new Error(done.output.trim().slice(-300));
      console.log(`[labs] cached ${saved} image(s) for fast boots (${key})`);
      return key;
    } finally {
      await helper.remove({ force: true }).catch(() => undefined);
    }
  }

  /** Makes sure the shared Trivy database exists and is no older than LAB_TRIVY_DB_MAX_AGE_HOURS (ADR 0040). */
  private ensureTrivyDb(): Promise<void> {
    this.trivyRefresh ??= this.refreshTrivyDb().finally(() => {
      this.trivyRefresh = null;
    });
    return this.trivyRefresh;
  }

  private async refreshTrivyDb(): Promise<void> {
    await this.docker.createVolume({ Name: TRIVY_DB_VOLUME, Labels: { [LABEL_MANAGED]: "true", [LABEL_ROLE]: "trivy-db" } });
    // On Docker's default network: the download is the one step of a lab that needs the internet.
    const helper = await this.docker.createContainer({
      Image: this.config.toolsImage,
      Entrypoint: ["sleep", "900"],
      User: "root",
      Labels: { [LABEL_MANAGED]: "true", [LABEL_ROLE]: "trivy-db" },
      HostConfig: { Binds: [`${TRIVY_DB_VOLUME}:/store`], AutoRemove: true },
    });
    await helper.start();
    try {
      const out = await this.execRaw(helper.id, ["bash", "-c", refreshScript(this.config.trivyDbMaxAgeHours)], { timeoutMs: 600_000, user: "root" });
      const result = out.output.trim().split("\n").pop() ?? "";
      if (out.exitCode !== 0) throw new Error(`the Trivy vulnerability database could not be downloaded: ${out.output.trim().slice(-400)}`);
      if (result === "downloaded") console.log("[labs] downloaded the Trivy vulnerability database");
      if (result === "stale") console.warn("[labs] could not refresh the Trivy vulnerability database; using the older copy");
    } finally {
      await helper.remove({ force: true }).catch(() => undefined);
    }
  }

  /** Images a cluster's containerd does not have yet, comparing fully qualified references. */
  private async missingImages(clusterId: string, images: string[]): Promise<string[]> {
    const out = await this.execRaw(clusterId, ["ctr", "-n", "k8s.io", "images", "ls", "-q"], { timeoutMs: 30_000 });
    if (out.exitCode !== 0) return images;
    const have = new Set(out.output.split("\n").map((l) => l.trim()));
    return images.filter((i) => !have.has(qualifiedImage(i)));
  }

  private async waitFor(
    sessionId: string,
    resources: Resources,
    script: string,
    timeoutMs: number,
    message: string,
    where: "grader" | "workstation" = "grader",
    detail?: string,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const result = await this.exec(sessionId, resources, where, script, { timeoutMs: 15_000 }).catch(() => ({ exitCode: 1, output: "" }));
      if (result.exitCode === 0) return;
      await sleep(500);
    }
    // What the cluster looked like when the wait gave up, so a failed boot says why.
    const seen = detail ? (await this.exec(sessionId, resources, where, detail, { timeoutMs: 15_000 }).catch(() => ({ exitCode: 1, output: "" }))).output.trim() : "";
    throw new Error(seen ? `${message} (${seen.slice(-800)})` : message);
  }

  /**
   * Streams `docker save` of each image into a cluster's containerd: the fallback when the image cache is off
   * or missed an image. An image Docker cannot export in a form containerd accepts is skipped with a warning,
   * and k3s pulls it from its registry instead.
   */
  private async importImages(clusterId: string, images: string[]): Promise<void> {
    for (const image of images) {
      const failures: string[] = [];
      for (const options of this.saveOptions(image)) {
        try {
          const tar = await this.saveImage(options);
          const result = await this.execRaw(clusterId, ["ctr", "-n", "k8s.io", "images", "import", "-"], { stdinStream: tar, timeoutMs: 600_000 });
          if (result.exitCode !== 0) throw new Error(result.output.trim().slice(-300));
          failures.length = 0;
          break;
        } catch (err) {
          failures.push((err as Error).message);
        }
      }
      if (failures.length > 0) console.warn(`[labs] could not preload ${image}; k3s will pull it instead (${failures.join("; ")})`);
    }
  }

  /**
   * `docker save` options for one image. Docker's containerd image store references every platform unless
   * asked for one, so the host's platform is asked for first; some Docker versions refuse that filter, so the
   * second try goes without it.
   */
  private saveOptions(image: string): Record<string, unknown>[] {
    const arch = process.arch === "arm64" ? "arm64" : "amd64";
    return [{ names: [image], platform: JSON.stringify({ os: "linux", architecture: arch }) }, { names: [image] }];
  }

  private saveImage(options: Record<string, unknown>): Promise<NodeJS.ReadableStream> {
    return new Promise((resolve, reject) => {
      this.docker.modem.dial(
        { path: "/images/get?", options, method: "GET", isStream: true, statusCodes: { 200: true, 404: "image not found", 500: "server error" } },
        (err: Error | null, stream: unknown) => (err ? reject(err) : resolve(stream as NodeJS.ReadableStream)),
      );
    });
  }

  async exec(_sessionId: string, resources: Resources, where: "grader" | "workstation", script: string, opts: ExecOptions = {}): Promise<ExecResult> {
    const res = resources as DockerResources;
    const id = res.containers[where];
    const env = opts.asCandidate ? ["HOME=/home/candidate", "KUBECONFIG=/home/candidate/.kube/config"] : ["HOME=/root"];
    return this.execRaw(id, ["bash", "-c", script], {
      ...(opts.stdin !== undefined ? { stdin: opts.stdin } : {}),
      timeoutMs: opts.timeoutMs ?? 30_000,
      user: opts.asCandidate ? "candidate" : "root",
      env,
    });
  }

  /** True for a microVM node container: its node is the VM inside, which `docker exec` does not reach. */
  private async isVmNode(containerId: string): Promise<boolean> {
    if (this.vmNodes.has(containerId)) return true;
    let known = this.vmChecked.get(containerId);
    if (known === undefined) {
      const info = await this.docker.getContainer(containerId).inspect().catch(() => null);
      known = info?.Config?.Labels?.[LABEL_VM] === "true";
      this.vmChecked.set(containerId, known);
    }
    return known;
  }

  private async execRaw(
    containerId: string,
    command: string[],
    opts: { stdin?: string; stdinStream?: NodeJS.ReadableStream; timeoutMs: number; user?: string; env?: string[] },
  ): Promise<ExecResult> {
    const container = this.docker.getContainer(containerId);
    // In a microVM node the command runs in the VM, as root, over the container's private link to it.
    const vm = await this.isVmNode(containerId);
    const cmd = vm ? vmExecCommand(command, opts.env) : command;
    const withStdin = opts.stdin !== undefined || opts.stdinStream !== undefined;
    const exec = await container.exec({
      Cmd: cmd,
      AttachStdout: true,
      AttachStderr: true,
      AttachStdin: withStdin,
      ...(opts.user && !vm ? { User: opts.user } : {}),
      ...(opts.env && !vm ? { Env: opts.env } : {}),
    });
    const stream = (await exec.start({ hijack: true, stdin: withStdin })) as Duplex;
    const chunks: Buffer[] = [];
    const sink = { write: (c: Buffer) => chunks.push(Buffer.from(c)) };
    this.docker.modem.demuxStream(stream, sink as never, sink as never);
    if (opts.stdin !== undefined) {
      stream.end(opts.stdin);
    } else if (opts.stdinStream) {
      opts.stdinStream.pipe(stream);
    }
    const done = new Promise<void>((resolve, reject) => {
      stream.on("end", resolve);
      stream.on("close", resolve);
      stream.on("error", reject);
    });
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), opts.timeoutMs);
    });
    const outcome = await Promise.race([done.then(() => "done" as const), timeout]);
    clearTimeout(timer);
    if (outcome === "timeout") {
      stream.destroy();
      return { exitCode: 124, output: `${Buffer.concat(chunks).toString("utf8")}\n(timed out after ${opts.timeoutMs} ms)` };
    }
    // The exit code can lag the end of the stream by a moment.
    for (let i = 0; i < 20; i++) {
      const info = await exec.inspect();
      if (!info.Running) return { exitCode: info.ExitCode ?? 1, output: Buffer.concat(chunks).toString("utf8") };
      await sleep(50);
    }
    return { exitCode: 1, output: Buffer.concat(chunks).toString("utf8") };
  }

  async openTerminal(_sessionId: string, resources: Resources, size: { cols: number; rows: number }): Promise<TerminalConnection> {
    const { terminal } = resources as DockerResources;
    return openTtyd(`ws://${terminal.host}:${terminal.port}/ws`, terminal.credential, size);
  }

  async destroy(sessionId: string): Promise<void> {
    const filters = JSON.stringify({ label: [`${LABEL_SESSION}=${sessionId}`] });
    const containers = await this.docker.listContainers({ all: true, filters });
    await Promise.all(containers.map((c) => this.docker.getContainer(c.Id).remove({ force: true, v: true }).catch(() => undefined)));
    const networks = await this.docker.listNetworks({ filters });
    for (const n of networks) await this.docker.getNetwork(n.Id).remove().catch(() => undefined);
    const { Volumes } = await this.docker.listVolumes({ filters });
    for (const v of Volumes ?? []) await this.docker.getVolume(v.Name).remove({ force: true }).catch(() => undefined);
  }

  async listSessions(): Promise<{ sessionId: string; expiresAt: Date | null }[]> {
    const filters = JSON.stringify({ label: [`${LABEL_MANAGED}=true`] });
    const [containers, networks] = await Promise.all([
      this.docker.listContainers({ all: true, filters }),
      this.docker.listNetworks({ filters }),
    ]);
    const out = new Map<string, Date | null>();
    for (const labels of [...containers.map((c) => c.Labels), ...networks.map((n) => n.Labels ?? {})]) {
      const id = labels[LABEL_SESSION];
      if (!id) continue;
      const after = labels[LABEL_DELETE_AFTER];
      out.set(id, after ? new Date(after) : null);
    }
    return [...out].map(([sessionId, expiresAt]) => ({ sessionId, expiresAt }));
  }
}

/**
 * ttyd's WebSocket protocol (1.7): subprotocol "tty"; the first client message is JSON with the base64
 * credential and the terminal size; after that each frame starts with a command byte. Client: "0" input,
 * "1" resize (JSON). Server: "0" output, "1" window title, "2" preferences.
 */
export function openTtyd(url: string, credential: string, size: { cols: number; rows: number }): Promise<TerminalConnection> {
  const auth = Buffer.from(credential).toString("base64");
  const ws = new WebSocket(url, ["tty"], { headers: { Authorization: `Basic ${auth}` }, handshakeTimeout: 10_000 });
  const dataListeners: ((d: Buffer) => void)[] = [];
  const closeListeners: ((reason: string) => void)[] = [];
  let closed = false;
  const fireClose = (reason: string) => {
    if (closed) return;
    closed = true;
    for (const cb of closeListeners) cb(reason);
  };
  return new Promise((resolve, reject) => {
    ws.once("error", (err) => {
      reject(err);
      fireClose(err.message);
    });
    ws.once("open", () => {
      ws.send(JSON.stringify({ AuthToken: auth, columns: size.cols, rows: size.rows }));
      resolve({
        write: (data) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(Buffer.concat([Buffer.from("0"), Buffer.from(data, "utf8")]));
        },
        resize: (cols, rows) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(Buffer.from(`1${JSON.stringify({ columns: cols, rows })}`));
        },
        onData: (cb) => dataListeners.push(cb),
        onClose: (cb) => closeListeners.push(cb),
        close: () => ws.close(),
      });
    });
    ws.on("message", (raw: Buffer) => {
      const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
      if (buf[0] === 0x30) for (const cb of dataListeners) cb(buf.subarray(1));
    });
    ws.on("close", () => fireClose("terminal closed"));
  });
}

/** "k3s", "a kubeadm cluster", "2 k3s clusters and a kubeadm cluster": what the boot screen says is starting. */
export function describeClusters(specs: Pick<ClusterSpec, "type">[]): string {
  const count = (type: ClusterSpec["type"]) => specs.filter((s) => s.type === type).length;
  const [k3s, kubeadm] = [count("k3s"), count("kubeadm")];
  const parts = [
    ...(k3s > 0 ? [specs.length === 1 ? "k3s" : k3s === 1 ? "a k3s cluster" : `${k3s} k3s clusters`] : []),
    ...(kubeadm > 0 ? [kubeadm === 1 ? "a kubeadm cluster" : `${kubeadm} kubeadm clusters`] : []),
  ];
  return parts.join(" and ");
}

/**
 * The k3s add-ons a lab's clusters start without: Traefik and metrics-server each stay on only for a lab that lists its
 * image. Since k3s v1.37 the Gateway API CRDs come from an add-on of their own (a Helm chart, so it leaves a Helm release
 * and needs the klipper-helm image); it goes with Traefik, so a lab without Traefik starts with no Gateway API CRDs and
 * no Helm release, as before.
 */
export function k3sDisabledAddons(labImages: string[]): string[] {
  return [
    ...(labImages.includes(TRAEFIK_IMAGE) ? [] : ["traefik", "gateway-api-crd"]),
    ...(labImages.includes(METRICS_SERVER_IMAGE) ? [] : ["metrics-server"]),
  ];
}

/**
 * What a k3s node writes before k3s starts, as shell steps and the environment they read: links to the image cache's
 * archives (k3s imports them as it boots), Traefik's settings (a manifest k3s must find when it starts, or it would
 * install Traefik twice), and for a lab with a registry (ADR 0045) a registries.yaml that lets containerd pull from it
 * over plain HTTP, plus, on the server, a CoreDNS server block that gives pods the registry's name: k3s's pods cannot
 * use Docker's DNS, which answers only inside each container.
 */
export function k3sNodeFiles(opts: { cache: string | null; traefik: boolean; registryIp: string | undefined; coreDnsCustom: boolean }): { script: string[]; env: string[] } {
  const script: string[] = [];
  const env: string[] = [];
  if (opts.cache) script.push(`mkdir -p ${K3S_IMAGES_DIR}`, `ln -sf /image-cache/${opts.cache}/*.tar ${K3S_IMAGES_DIR}/`);
  if (opts.traefik || opts.coreDnsCustom) script.push(`mkdir -p ${K3S_MANIFESTS_DIR}`);
  if (opts.traefik) {
    script.push(`printf '%s' "$LFCT_TRAEFIK_MANIFEST" > ${K3S_MANIFESTS_DIR}/lfct-traefik.yaml`);
    env.push(`LFCT_TRAEFIK_MANIFEST=${TRAEFIK_MANIFEST}`);
  }
  if (opts.registryIp) {
    script.push("mkdir -p /etc/rancher/k3s", `printf '%s' "$LFCT_REGISTRIES" > /etc/rancher/k3s/registries.yaml`);
    env.push(`LFCT_REGISTRIES=${k3sRegistries()}`);
    if (opts.coreDnsCustom) {
      script.push(`printf '%s' "$LFCT_COREDNS_CUSTOM" > ${K3S_MANIFESTS_DIR}/lfct-coredns-custom.yaml`);
      env.push(`LFCT_COREDNS_CUSTOM=${registryCoreDnsManifest(opts.registryIp)}`);
    }
  }
  return { script, env };
}

/** k3s's registries.yaml for the lab registry: plain HTTP, no credentials. */
export function k3sRegistries(): string {
  return `mirrors:\n  "${REGISTRY_HOST}":\n    endpoint:\n      - "http://${REGISTRY_HOST}"\n`;
}

/**
 * The coredns-custom ConfigMap k3s's CoreDNS reads (`import /etc/coredns/custom/*.server`): a server block of its own
 * that answers the registry's name with its address on the session network.
 */
export function registryCoreDnsManifest(ip: string): string {
  const host = REGISTRY_HOST.split(":")[0];
  return `apiVersion: v1
kind: ConfigMap
metadata:
  name: coredns-custom
  namespace: kube-system
data:
  lfct-registry.server: |
    ${host}:53 {
      hosts {
        ${ip} ${host}
      }
    }
`;
}

/** "nginx:1.27" -> "docker.io/library/nginx:1.27", as containerd lists it. */
export function qualifiedImage(ref: string): string {
  let name = ref;
  const first = name.split("/")[0]!;
  const hasRegistry = name.includes("/") && (first.includes(".") || first.includes(":") || first === "localhost");
  if (!hasRegistry) name = `docker.io/${name.includes("/") ? "" : "library/"}${name}`;
  const last = name.slice(name.lastIndexOf("/") + 1);
  if (!last.includes(":") && !name.includes("@")) name += ":latest";
  return name;
}

/**
 * Where a Docker Hub image is on a mirror of Docker Hub: `nginx:1.29` on mirror.gcr.io is
 * `mirror.gcr.io/library/nginx:1.29`. Null without a mirror, for an image of another registry, and for an image
 * named by digest (the tag step would not keep the digest).
 */
export function mirrorReference(image: string, mirror: string): string | null {
  if (!mirror || image.includes("@")) return null;
  const parts = image.split("/");
  const first = parts[0]!;
  const hasRegistry = parts.length > 1 && (first.includes(".") || first.includes(":") || first === "localhost");
  if (hasRegistry && first !== "docker.io") return null;
  const path = hasRegistry ? parts.slice(1) : parts;
  return `${mirror}/${path.length === 1 ? "library/" : ""}${path.join("/")}`;
}

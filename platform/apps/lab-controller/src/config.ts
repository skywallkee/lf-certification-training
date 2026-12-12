import { parseDocsHosts } from "@lfct/labs/docs";

/** Controller configuration from the environment. Defaults suit `docker compose up` on a laptop. */
function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number`);
  return n;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. See .env.example at the repository root.`);
  return value;
}

/** Images the k3s version below needs at boot; loading them from the host cache makes boots fast and offline. */
export const K3S_SYSTEM_IMAGES = [
  "rancher/mirrored-pause:3.10.2",
  "rancher/mirrored-coredns-coredns:1.15.0",
  "rancher/local-path-provisioner:v0.0.37",
];

/**
 * k3s ships metrics-server, and labs start without it to boot faster. A lab that lists this image in `images`
 * gets it (kubectl top, autoscaling on CPU). The tag is the one this k3s version deploys.
 */
export const METRICS_SERVER_IMAGE = "rancher/mirrored-metrics-server:v0.9.1";

/**
 * k3s ships Traefik, and labs start without it to boot faster. A lab that lists this image in `images` gets it as
 * its ingress controller and Gateway API implementation. The tags are the ones this k3s version deploys.
 */
export const TRAEFIK_IMAGE = "rancher/mirrored-library-traefik:3.7.19";
/** What k3s needs besides Traefik itself: the job that installs its chart, and the pod that opens ports 80 and 443 on the node. */
export const TRAEFIK_SUPPORT_IMAGES = ["rancher/klipper-helm:v0.14.0-build20261106", "rancher/klipper-lb:v0.4.18"];

/**
 * A container registry for the lab (ADR 0045): a lab that lists this image gets it as a container of its own on the
 * session network, at REGISTRY_HOST, empty, plain HTTP and without authentication. Every node pulls from it (the kubeadm
 * node image trusts it in containerd and Docker; k3s gets a registries.yaml), pods resolve its name, and the grader and
 * the workstation push to it (crane, cosign, `ctr images push --plain-http` on a node). It never runs in the cluster.
 */
export const REGISTRY_IMAGE = "registry:3.1.4";
export const REGISTRY_HOST = "registry:5000";

/**
 * Cilium, the pod network of a kubeadm cluster with `cni: cilium`. The kubeadm node image renders its manifest
 * (platform/kubeadm-node, CILIUM_VERSION) with these images, by tag; the controller loads them into the nodes.
 * Bump both together.
 */
export const CILIUM_VERSION = "v1.20.5";
export const CILIUM_IMAGES = [
  `quay.io/cilium/cilium:${CILIUM_VERSION}`,
  `quay.io/cilium/operator-generic:${CILIUM_VERSION}`,
  "quay.io/cilium/cilium-envoy:v1.39.6-1794557904-dee711ff0e84b106edd0abcdd71961af1b870359",
];

/** "kubernetes.io=4011,helm.sh=4012" -> [["kubernetes.io", 4011], ["helm.sh", 4012]] */
export function parseDocsPorts(raw: string | undefined): [string, number][] {
  const out: [string, number][] = [];
  for (const part of (raw ?? "").split(",")) {
    if (!part.trim()) continue;
    const [site, port] = part.split("=").map((x) => x.trim().toLowerCase());
    const n = Number(port);
    if (!site || !Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`LAB_DOCS_PORTS: "${part.trim()}" is not site=port`);
    out.push([site, n]);
  }
  return out;
}

export function loadConfig() {
  const provider = (process.env.LAB_PROVIDER ?? "docker") as "docker" | "fake";
  if (provider !== "docker" && provider !== "fake") throw new Error("LAB_PROVIDER must be docker or fake");
  const tokenSecret = required("LAB_TOKEN_SECRET");
  if (tokenSecret.length < 32) throw new Error("LAB_TOKEN_SECRET must be at least 32 characters");
  const controllerSecret = required("LAB_CONTROLLER_SECRET");
  return {
    databaseUrl: required("DATABASE_URL"),
    port: int("LAB_CONTROLLER_PORT", 4001),
    provider,
    /** Shared secret for the web app's calls to the internal API. */
    controllerSecret,
    /** Verifies the terminal tokens the web app signs. */
    tokenSecret,
    /** Origins allowed to open the terminal WebSocket (the web app's public URL). */
    allowedOrigins: (process.env.LAB_ALLOWED_ORIGINS ?? "http://localhost:4000")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean),
    /** Documentation sites the docs pane may show (LAB_DOCS_HOSTS, comma-separated). */
    docsHosts: parseDocsHosts(process.env.LAB_DOCS_HOSTS),
    /** Where browsers reach the docs viewer (the web app's LAB_DOCS_URL), so rewritten links stay in it. */
    docsUrl: process.env.LAB_DOCS_URL || undefined,
    /**
     * Extra ports that each serve one docs site at their root (LAB_DOCS_PORTS="kubernetes.io=4011,helm.sh=4012"),
     * for hosts where `<site>.localhost` does not reach this server, such as a home server over Tailscale.
     */
    docsPorts: parseDocsPorts(process.env.LAB_DOCS_PORTS),
    sweepSeconds: int("LAB_SWEEP_SECONDS", 30),
    /** A session still booting after this long is marked failed and removed. */
    bootTimeoutSeconds: int("LAB_BOOT_TIMEOUT_SECONDS", 600),
    docker: {
      k3sImage: process.env.LAB_K3S_IMAGE ?? "rancher/k3s:v1.37.3-k3s1",
      toolsImage: process.env.LAB_TOOLS_IMAGE ?? "lfct-lab-tools:local",
      /** The node image of kubeadm clusters, built from platform/kubeadm-node (docker compose build kubeadm-node). */
      kubeadmImage: process.env.LAB_KUBEADM_IMAGE ?? "lfct-kubeadm-node:local",
      /**
       * The microVM node image of kubeadm clusters with `vm: true`, built from platform/kubeadm-vm (docker compose
       * build kubeadm-vm) on top of the node image (ADR 0043), and the memory each such node's VM gets.
       */
      kubeadmVmImage: process.env.LAB_KUBEADM_VM_IMAGE ?? "lfct-kubeadm-vm:local",
      vmMemoryMb: int("LAB_VM_MEMORY_MB", 2048),
      /** The load balancer in front of a kubeadm cluster with `loadBalancer: true` (pulled like a lab image). */
      loadBalancerImage: process.env.LAB_LOAD_BALANCER_IMAGE ?? "haproxy:3.2-alpine",
      /**
       * How the controller reaches a lab's terminal. "network": the controller runs in Docker on LAB_NETWORK and
       * dials the workstation by name (docker compose). "host": the controller runs on the host and dials a port
       * published on 127.0.0.1 (pnpm dev).
       */
      reach: (process.env.LAB_REACH ?? "host") as "host" | "network",
      network: process.env.LAB_NETWORK ?? "lfct-labs",
      preloadImages: (process.env.LAB_PRELOAD_IMAGES ?? K3S_SYSTEM_IMAGES.join(","))
        .split(",")
        .map((i) => i.trim())
        .filter(Boolean),
      clusterMemoryMb: int("LAB_CLUSTER_MEMORY_MB", 0),
      /**
       * Save the preloaded images once into the lfct-image-cache volume and let k3s import them while it boots
       * (LAB_IMAGE_CACHE=false streams them into each cluster after its API is up, as before).
       */
      imageCache: (process.env.LAB_IMAGE_CACHE ?? "true") !== "false",
      /**
       * A registry that mirrors Docker Hub, such as mirror.gcr.io. Used only when Docker Hub itself refuses a
       * pull (its limit on anonymous pulls, HTTP 429); the image is then tagged with its Docker Hub name.
       */
      /**
       * How old the shared Trivy vulnerability database may get before a lab that uses Trivy downloads a fresh one
       * (ADR 0040). A week by default: a database that changes less often keeps scan results, and so the labs'
       * checks, the same from one session to the next.
       */
      trivyDbMaxAgeHours: int("LAB_TRIVY_DB_MAX_AGE_HOURS", 168),
      imageMirror: (process.env.LAB_IMAGE_MIRROR ?? "").replace(/^https?:\/\//, "").replace(/\/+$/, ""),
    },
  };
}

export type Config = ReturnType<typeof loadConfig>;

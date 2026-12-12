/** Lab cluster shapes and node names, without Node imports, for the browser and the exam assembly. See ClusterSpecSchema in content.ts. */

/** How one cluster of a lab is built: its type and its worker nodes. */
export interface ClusterSpec {
  type: "k3s" | "kubeadm";
  workers: number;
  /** kubeadm only: how many nodes, counted from the last, boot without kubeadm (installed, not joined). */
  bare?: number;
  /** kubeadm only: an HAProxy in front of every node's API server answers to the cluster's name. */
  loadBalancer?: boolean;
  /** kubeadm only: the pod network, when it is not kindnet. */
  cni?: "cilium";
  /** kubeadm only: every node is a microVM with a kernel of its own (AppArmor on any host). */
  vm?: boolean;
  /** kubeadm only: "latest" builds the cluster at the newest version the node image carries (its upgrade target). */
  version?: "latest";
}

/** The node names of one cluster, control plane first. See ClusterSpecSchema for the naming. */
export function clusterNodeNames(name: string, spec: ClusterSpec, clusterCount: number): string[] {
  const prefix = clusterCount > 1 ? `${name}-` : "";
  const first = spec.type === "k3s" && spec.workers === 0 ? `${name}-node` : `${prefix}controlplane`;
  return [first, ...Array.from({ length: spec.workers }, (_, i) => `${prefix}node${String(i + 1).padStart(2, "0")}`)];
}

/** Replaces a mock pool task's placeholders: its cluster's name and node names. */
export function fillPlaceholders(text: string, values: { cluster: string; nodes: readonly string[] }): string {
  return text
    .replaceAll("{{cluster}}", values.cluster)
    .replaceAll("{{controlplane}}", values.nodes[0] ?? "")
    .replaceAll("{{node01}}", values.nodes[1] ?? "")
    .replaceAll("{{node02}}", values.nodes[2] ?? "");
}

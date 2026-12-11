import { labSessionMinutes } from "@lfct/labs";

/** How lesson labs describe themselves: what the learner does, how hard it is, and the target time. */

export const LAB_TYPE_LABEL = { build: "Build", fix: "Fix", investigate: "Investigate" } as const;
export const LAB_TYPE_HINT = {
  build: "You create something that meets the goals.",
  fix: "Something is broken in the starting state. You find it and repair it.",
  investigate: "You find facts about the cluster and write them down.",
} as const;
export const LAB_LEVEL_LABEL: Record<number, string> = { 1: "Level 1 · warm-up", 2: "Level 2 · standard", 3: "Level 3 · challenge" };

interface LabFacts {
  labType: keyof typeof LAB_TYPE_LABEL | null;
  level: number | null;
  minutes: number;
}

/** "Build · Level 2 · standard · target 15 min": the short facts line of a lab card. */
export function labFacts(lab: LabFacts): string[] {
  return [
    ...(lab.labType ? [LAB_TYPE_LABEL[lab.labType]] : []),
    ...(lab.level && LAB_LEVEL_LABEL[lab.level] ? [LAB_LEVEL_LABEL[lab.level]!] : []),
    `target ${lab.minutes} min`,
  ];
}

/** "15 minutes is the target. The lab stays open for 30, so you can finish at your own pace." */
export function timeNote(targetMinutes: number): string {
  return `${targetMinutes} minutes is the target. The lab stays open for ${labSessionMinutes(targetMinutes)}, so you can finish at your own pace.`;
}

interface ClusterFacts {
  clusters: string[];
  clusterSpecs: Record<string, { type: "k3s" | "kubeadm"; workers: number; bare?: number; loadBalancer?: boolean; cni?: "cilium"; vm?: boolean }>;
}

/** "a fresh three-node kubeadm cluster with ssh to its nodes" or "2 fresh clusters (blue, green), one kubectl context each": what the lab boots. */
export function clustersNote(lab: ClusterFacts): string {
  const count = ["", "single-node", "two-node", "three-node"];
  const one = (name: string) => {
    const spec = lab.clusterSpecs[name] ?? { type: "k3s" as const, workers: 0 };
    return { nodes: count[1 + spec.workers] ?? `${1 + spec.workers}-node`, kubeadm: spec.type === "kubeadm", cilium: spec.cni === "cilium", vm: spec.vm === true };
  };
  if (lab.clusters.length <= 1) {
    const spec = lab.clusterSpecs[lab.clusters[0] ?? "k8s"];
    const bare = spec?.type === "kubeadm" ? Math.min(spec.bare ?? 0, spec.workers + 1) : 0;
    if (spec && bare > 0) {
      // Labs that build or grow a cluster: say what is there and what is not.
      const total = spec.workers + 1;
      const lb = spec.loadBalancer ? ", behind a load balancer" : "";
      if (bare === total) return `${total === 1 ? "a fresh machine" : `${count[total]?.replace("-node", "") ?? total} fresh machines`} with kubeadm installed and no cluster yet, with ssh to each${lb}`;
      return `a fresh ${count[total - bare]} kubeadm cluster${lb}, ${bare === 1 ? "one more machine" : `${bare} more machines`} ready to join, and ssh to every node`;
    }
    const c = one(lab.clusters[0] ?? "k8s");
    return `a fresh ${c.nodes} ${c.kubeadm ? `kubeadm cluster${c.cilium ? " on Cilium" : ""}${c.vm ? " of virtual machines" : ""} with ssh to its nodes` : "cluster"}`;
  }
  const parts = lab.clusters.map((name) => {
    const c = one(name);
    return `${name}: ${c.nodes}${c.kubeadm ? " kubeadm" : ""}`;
  });
  return `${lab.clusters.length} fresh clusters (${parts.join(", ")}), one kubectl context each`;
}

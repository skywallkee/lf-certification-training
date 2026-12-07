/**
 * Turns the tasks drawn for a configurable mock exam (custom-mock.ts) into one exam the lab controller boots like any
 * practical mock: its clusters, one setup and one workstation setup, the union of images and docs, and the tasks with
 * weights that add up to 100. No Node imports.
 */
import { clusterNodeNames, fillPlaceholders, type ClusterSpec } from "./content-clusters.ts";
import { examMinutes, percentWeights, sharedClusterSpec, type MockExamConfig } from "./custom-mock.ts";

interface DocLink {
  title: string;
  url: string;
}

/** A pool task as the database keeps it (the mock_task table). */
export interface AssembleTask {
  id: string;
  title: string;
  competency: string;
  domain: string;
  difficulty: "normal" | "difficult";
  points: number;
  minutes: number;
  clusterSpec: { type: "k3s" | "kubeadm"; workers: number };
  exclusive: boolean;
  images: string[];
  setup: string | null;
  workstationSetup: string | null;
  solutions: { title: string; script: string }[];
  body: string;
  hints: string[];
  doc: DocLink | null;
  docs: DocLink[];
  checks: { id: string; description: string; failMessage?: string; assert?: Record<string, unknown>; namespace?: string; script?: string; runIn: "grader" | "workstation"; guard: boolean; wait?: string }[];
  mock: boolean;
}

export interface AssembledTask {
  id: string;
  title: string;
  weight: number;
  body: string;
  hints: string[];
  cluster: string;
  competency: string;
  doc?: DocLink;
  checks: AssembleTask["checks"];
  /** Where the task came from, for the results page: its pool difficulty and points. */
  difficulty: "normal" | "difficult";
  points: number;
}

export interface AssembledExam {
  minutes: number;
  docs: DocLink[];
  clusters: string[];
  clusterSpecs: Record<string, ClusterSpec>;
  capacityUnits: number;
  images: string[];
  setup: string | null;
  workstationSetup: string | null;
  solution: string;
  solutions: { title: string; script: string }[];
  tasks: AssembledTask[];
  competencyRefs: string[];
  passPercent: number;
  mock: boolean;
}

const BASE_DOCS: DocLink[] = [
  { title: "Kubernetes docs: kubectl Quick Reference", url: "https://kubernetes.io/docs/reference/kubectl/quick-reference/" },
  { title: "Helm docs", url: "https://helm.sh/docs/" },
];

/**
 * Cluster names and specs for the tasks: c1 for the tasks that share a cluster (sized for the largest need among
 * them), then one cluster each for the exclusive tasks. Returns the cluster of every task by task id.
 */
export function planClusters(tasks: readonly Pick<AssembleTask, "id" | "exclusive" | "clusterSpec">[]): { specs: Record<string, ClusterSpec>; taskCluster: Map<string, string> } {
  const specs: Record<string, ClusterSpec> = {};
  const taskCluster = new Map<string, string>();
  const shared = sharedClusterSpec(tasks.map((t) => ({ exclusive: t.exclusive, cluster: t.clusterSpec })));
  let n = 0;
  if (shared) specs[`c${++n}`] = shared;
  for (const t of tasks) {
    if (!t.exclusive) taskCluster.set(t.id, "c1");
    else {
      const name = `c${++n}`;
      specs[name] = { type: t.clusterSpec.type, workers: t.clusterSpec.workers };
      taskCluster.set(t.id, name);
    }
  }
  return { specs, taskCluster };
}

function clusterUnits(spec: ClusterSpec): number {
  return Math.ceil((spec.type === "kubeadm" ? 2 : 1) + spec.workers / 2);
}

/** A script run once per task, in a subshell so one task's variables and folder changes stay its own. */
function perTask(parts: { id: string; cluster: string; script: string }[], reset: string): string | null {
  if (parts.length === 0) return null;
  const blocks = parts.map((p) => `# Task ${p.id}\nkubectl config use-context ${p.cluster} >/dev/null 2>&1 || true\n(\n${p.script}\n)`);
  return `${blocks.join("\n\n")}\n\nkubectl config use-context ${reset} >/dev/null 2>&1 || true`;
}

/** The exam the lab controller boots, from the drawn tasks in their exam order. */
export function assembleMockExam(drawn: readonly AssembleTask[], config: MockExamConfig, opts: { passPercent: number }): AssembledExam {
  const { specs, taskCluster } = planClusters(drawn);
  const names = Object.keys(specs);
  const nodesOf = (cluster: string) => clusterNodeNames(cluster, specs[cluster]!, names.length);
  const fillFor = (t: AssembleTask) => {
    const cluster = taskCluster.get(t.id)!;
    return (s: string) => fillPlaceholders(s, { cluster, nodes: nodesOf(cluster) });
  };
  const weights = percentWeights(drawn.map((t) => t.points));
  const tasks: AssembledTask[] = drawn.map((t, i) => {
    const fill = fillFor(t);
    return {
      id: t.id,
      title: t.title,
      weight: weights[i]!,
      body: fill(t.body),
      hints: config.hints ? t.hints.map(fill) : [],
      cluster: taskCluster.get(t.id)!,
      competency: t.competency,
      ...(t.doc ? { doc: t.doc } : {}),
      checks: t.checks.map((c) => JSON.parse(fill(JSON.stringify(c))) as AssembleTask["checks"][number]),
      difficulty: t.difficulty,
      points: t.points,
    };
  });
  const setup = perTask(
    drawn.filter((t) => t.setup).map((t) => ({ id: t.id, cluster: taskCluster.get(t.id)!, script: fillFor(t)(t.setup!) })),
    names[0]!,
  );
  const workstationSetup = perTask(
    drawn.filter((t) => t.workstationSetup).map((t) => ({ id: t.id, cluster: taskCluster.get(t.id)!, script: fillFor(t)(t.workstationSetup!) })),
    names[0]!,
  );
  // The reference solution, task by task, each after switching to its cluster as the exam asks the learner to.
  const solution = drawn
    .map((t) => `# Task ${t.id}: ${t.title}\nkubectl config use-context ${taskCluster.get(t.id)!}\n${fillFor(t)(t.solutions[0]?.script ?? "true")}`)
    .join("\n\n");
  const docs = [...BASE_DOCS, ...drawn.flatMap((t) => [...(t.doc ? [t.doc] : []), ...t.docs])];
  return {
    minutes: examMinutes(config, drawn.length),
    docs: docs.filter((d, i) => docs.findIndex((x) => x.url === d.url) === i),
    clusters: names,
    clusterSpecs: specs,
    capacityUnits: Math.max(1, Object.values(specs).reduce((n, s) => n + clusterUnits(s), 0)),
    images: [...new Set(drawn.flatMap((t) => t.images))].sort(),
    setup,
    workstationSetup,
    solution,
    solutions: [],
    tasks,
    competencyRefs: [...new Set(drawn.map((t) => t.competency))],
    passPercent: opts.passPercent,
    mock: drawn.some((t) => t.mock),
  };
}

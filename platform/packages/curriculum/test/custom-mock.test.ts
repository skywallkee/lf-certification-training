import { describe, expect, it } from "vitest";
import {
  MAX_EXCLUSIVE_TASKS,
  UNLIMITED_MINUTES,
  assembleMockExam,
  defaultMockConfig,
  drawMockTasks,
  examMinutes,
  examUnits,
  loadContent,
  loadCurriculum,
  mockTaskAsLab,
  parseMockConfig,
  percentWeights,
  planClusters,
  poolCounts,
  type AssembleTask,
  type CertForMock,
  type PoolTask,
} from "../src/index.ts";

function seeded(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CKA: CertForMock = {
  code: "CKA",
  durationMinutes: 120,
  domains: [
    { key: "arch", name: "Architecture", weight: 25 },
    { key: "work", name: "Workloads", weight: 15 },
    { key: "net", name: "Networking", weight: 20 },
    { key: "storage", name: "Storage", weight: 10 },
    { key: "trouble", name: "Troubleshooting", weight: 30 },
  ],
};
const ORDER = CKA.domains.map((d) => d.key);

function pool(spec: Record<string, { normal: number; difficult?: number; exclusive?: number }>): PoolTask[] {
  const out: PoolTask[] = [];
  for (const [domain, n] of Object.entries(spec)) {
    for (let i = 0; i < n.normal; i++) out.push({ id: `${domain}-n${i}`, domain, difficulty: "normal", exclusive: i < (n.exclusive ?? 0), minutes: 6, cluster: { type: "k3s", workers: 0 } });
    for (let i = 0; i < (n.difficult ?? 0); i++) out.push({ id: `${domain}-d${i}`, domain, difficulty: "difficult", exclusive: false, minutes: 9, cluster: { type: "k3s", workers: 0 } });
  }
  return out;
}

describe("configurable mock exam settings", () => {
  it("defaults to the real exam: its length, task count, domain weights, normal tasks, one clock", () => {
    const c = defaultMockConfig(CKA);
    expect(c).toMatchObject({ mode: "exam", timeMode: "exam", minutes: 120, taskCount: 16, difficulty: "normal", hints: false, order: "shuffled", freshFirst: true });
    expect(c.weights).toEqual({ arch: 25, work: 15, net: 20, storage: 10, trouble: 30 });
  });

  it("cleans untrusted settings against the cert", () => {
    const c = parseMockConfig({ timeMode: "per-task", minutesPerTask: 999, taskCount: -3, difficulty: "insane", weights: { storage: 100, arch: "abc", bogus: 50 }, hints: "on" }, CKA);
    expect(c.timeMode).toBe("per-task");
    expect(c.minutesPerTask).toBe(30);
    expect(c.taskCount).toBe(1);
    expect(c.difficulty).toBe("normal");
    expect(c.weights).toEqual({ arch: 25, work: 15, net: 20, storage: 100, trouble: 30 });
    expect(c.hints).toBe(true);
    expect(parseMockConfig("nonsense", CKA)).toEqual(defaultMockConfig(CKA));
  });

  it("works out the session length per time mode", () => {
    expect(examMinutes({ timeMode: "exam", minutes: 90, minutesPerTask: 7 }, 10)).toBe(90);
    expect(examMinutes({ timeMode: "per-task", minutes: 90, minutesPerTask: 7 }, 10)).toBe(70);
    expect(examMinutes({ timeMode: "unlimited", minutes: 90, minutesPerTask: 7 }, 10)).toBe(UNLIMITED_MINUTES);
  });
});

describe("drawing the tasks of an exam", () => {
  const big = pool({ arch: { normal: 8, difficult: 3 }, work: { normal: 8 }, net: { normal: 8 }, storage: { normal: 8 }, trouble: { normal: 8, difficult: 4 } });

  it("splits the tasks over the domains by exam weight", () => {
    const { tasks, missing } = drawMockTasks({ pool: big, config: defaultMockConfig(CKA), domainOrder: ORDER, random: seeded(1) });
    expect(missing).toBe(0);
    const per = (d: string) => tasks.filter((t) => t.domain === d).length;
    expect([per("arch"), per("work"), per("net"), per("storage"), per("trouble")]).toEqual([4, 2, 3, 2, 5]);
    expect(tasks.every((t) => t.difficulty === "normal")).toBe(true);
  });

  it("draws one domain only when the others are turned off", () => {
    const config = { ...defaultMockConfig(CKA), taskCount: 5, weights: { arch: 0, work: 0, net: 0, storage: 100, trouble: 0 } };
    const { tasks } = drawMockTasks({ pool: big, config, domainOrder: ORDER, random: seeded(2) });
    expect(tasks).toHaveLength(5);
    expect(tasks.every((t) => t.domain === "storage")).toBe(true);
  });

  it("asks for difficult tasks only, and says how many it could not find", () => {
    const config = { ...defaultMockConfig(CKA), difficulty: "difficult" as const };
    const { tasks, missing } = drawMockTasks({ pool: big, config, domainOrder: ORDER, random: seeded(3) });
    expect(tasks).toHaveLength(7);
    expect(missing).toBe(9);
    expect(poolCounts(big, "difficult").get("trouble")).toBe(4);
  });

  it("prefers tasks the learner has not had", () => {
    const seen = new Set(["storage-n0", "storage-n1", "storage-n2", "storage-n3", "storage-n4", "storage-n5"]);
    const config = { ...defaultMockConfig(CKA), taskCount: 2, weights: { arch: 0, work: 0, net: 0, storage: 1, trouble: 0 } };
    const { tasks } = drawMockTasks({ pool: big, config, domainOrder: ORDER, seen, random: seeded(4) });
    expect(tasks.map((t) => t.id).sort()).toEqual(["storage-n6", "storage-n7"]);
  });

  it("never takes more than two tasks that need a cluster of their own, and fills the seats with others", () => {
    const p = pool({ trouble: { normal: 6, exclusive: 5 } });
    const config = { ...defaultMockConfig(CKA), taskCount: 4, weights: { arch: 0, work: 0, net: 0, storage: 0, trouble: 1 } };
    for (let seed = 1; seed < 20; seed++) {
      const { tasks } = drawMockTasks({ pool: p, config, domainOrder: ORDER, random: seeded(seed) });
      expect(tasks.filter((t) => t.exclusive).length).toBeLessThanOrEqual(MAX_EXCLUSIVE_TASKS);
      expect(tasks.length).toBe(3);
    }
  });

  it("keeps within the machine's room", () => {
    const p: PoolTask[] = [
      { id: "a", domain: "trouble", difficulty: "normal", exclusive: true, minutes: 8, cluster: { type: "kubeadm", workers: 1 } },
      { id: "b", domain: "trouble", difficulty: "normal", exclusive: true, minutes: 8, cluster: { type: "kubeadm", workers: 1 } },
      { id: "c", domain: "trouble", difficulty: "normal", exclusive: false, minutes: 8, cluster: { type: "k3s", workers: 0 } },
    ];
    const config = { ...defaultMockConfig(CKA), taskCount: 3, weights: { arch: 0, work: 0, net: 0, storage: 0, trouble: 1 } };
    const { tasks } = drawMockTasks({ pool: p, config, domainOrder: ORDER, maxUnits: 4, random: seeded(5) });
    expect(examUnits(tasks)).toBeLessThanOrEqual(4);
    expect(tasks.map((t) => t.id)).toContain("c");
  });

  it("groups the tasks by domain in curriculum order when asked", () => {
    const config = { ...defaultMockConfig(CKA), order: "by-domain" as const };
    const { tasks } = drawMockTasks({ pool: big, config, domainOrder: ORDER, random: seeded(6) });
    const ranks = tasks.map((t) => ORDER.indexOf(t.domain));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });
});

describe("putting the exam together", () => {
  it("turns points into weights that add up to 100", () => {
    for (const points of [[4, 4, 7, 5, 6], [1], [13, 13, 13], [1, 1, 1, 1, 1, 1, 1, 20, 20, 20]]) {
      const w = percentWeights(points);
      expect(w.reduce((a, b) => a + b, 0)).toBe(100);
      expect(Math.min(...w)).toBeGreaterThanOrEqual(1);
    }
  });

  it("puts shared tasks on c1 and gives each exclusive task its own cluster", () => {
    const { specs, taskCluster } = planClusters([
      { id: "a", exclusive: false, clusterSpec: { type: "k3s", workers: 0 } },
      { id: "b", exclusive: true, clusterSpec: { type: "kubeadm", workers: 1 } },
      { id: "c", exclusive: false, clusterSpec: { type: "k3s", workers: 1 } },
    ]);
    expect(specs).toEqual({ c1: { type: "k3s", workers: 1 }, c2: { type: "kubeadm", workers: 1 } });
    expect(Object.fromEntries(taskCluster)).toEqual({ a: "c1", b: "c2", c: "c1" });
  });

  it("fills placeholders, joins the setups per task and drops hints unless asked", () => {
    const task = (id: string, exclusive: boolean): AssembleTask => ({
      id,
      title: id,
      competency: "cka/troubleshooting/troubleshoot-clusters-nodes",
      domain: "troubleshooting",
      difficulty: "normal",
      points: 5,
      minutes: 6,
      clusterSpec: { type: "kubeadm", workers: 1 },
      exclusive,
      images: ["busybox:1.37"],
      setup: "ssh {{node01}} systemctl stop kubelet",
      workstationSetup: null,
      solutions: [{ title: "Reference solution", script: "ssh {{node01}} systemctl start kubelet" }],
      body: "Fix {{node01}} on {{cluster}}.",
      hints: ["Look at {{node01}}."],
      doc: null,
      docs: [],
      checks: [{ id: "ready", description: "{{node01}} is Ready", script: "kubectl get node {{node01}}", runIn: "grader", guard: false }],
      mock: false,
    });
    const config = defaultMockConfig(CKA);
    const exam = assembleMockExam([task("one", true), task("two", true)], config, { passPercent: 66 });
    expect(exam.clusters).toEqual(["c1", "c2"]);
    expect(exam.tasks[0]!.body).toBe("Fix c1-node01 on c1.");
    expect(exam.tasks[1]!.checks[0]!.script).toBe("kubectl get node c2-node01");
    expect(exam.tasks[0]!.hints).toEqual([]);
    expect(exam.setup).toContain("kubectl config use-context c2");
    expect(exam.setup).toContain("ssh c2-node01 systemctl stop kubelet");
    expect(exam.tasks.reduce((n, t) => n + t.weight, 0)).toBe(100);
    expect(exam.minutes).toBe(120);
    const withHints = assembleMockExam([task("one", true)], { ...config, hints: true }, { passPercent: 66 });
    expect(withHints.tasks[0]!.hints).toEqual(["Look at controlplane".replace("controlplane", "node01") + "."]);
  });
});

describe("the CKA task pool", () => {
  it("loads, and every task turns into a lab the self-test can run", async () => {
    const content = await loadContent(await loadCurriculum());
    const cka = content.mockTasks.filter((t) => t.cert === "CKA");
    expect(cka.length).toBeGreaterThan(0);
    for (const t of cka) {
      const lab = mockTaskAsLab(t);
      expect(lab.tasks).toHaveLength(1);
      expect(JSON.stringify(lab)).not.toMatch(/\{\{(cluster|controlplane|node0[12])\}\}/);
    }
  });
});

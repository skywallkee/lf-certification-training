import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { clusterNodeNames, clusterSpecs, ClusterSpecSchema, clusterUnits, isBareCluster, compareFileOrder, ContentError, labColumns, labSolutions, loadContent, loadCurriculum, mockProblems, TEST_FIXTURES_DIR, type Curriculum, type LabInput } from "../src/index.ts";

// Each test here parses the whole content tree (over 450 mock pool tasks alone), which outgrows the 5 s default on CI.
describe("content in the repository", { timeout: 30_000 }, () => {
  let curriculum: Curriculum;
  beforeAll(async () => {
    curriculum = await loadCurriculum();
  });

  // The sample set is gone from content/: the sample lessons were removed when the real CKA lessons arrived, and the
  // sample questions, labs and mock exams became test fixtures (TEST_FIXTURES_DIR). The tests below count the
  // fixtures alone, so real content can be added without touching them.
  it("ships no sample items: nothing under sample/, nothing marked mock, no sample- ids", async () => {
    const content = await loadContent(curriculum);
    const items = [...content.lessons, ...content.questions, ...content.labs, ...content.quizMocks];
    expect(items.filter((i) => i.mock || i.file.includes("/sample/") || i.file.startsWith("test-fixtures/") || i.id.startsWith("sample-"))).toEqual([]);
  });

  it("loads the test fixtures only when asked, next to the real content", async () => {
    const real = await loadContent(curriculum);
    const all = await loadContent(curriculum, { testFixtures: true });
    const ids = (items: { id: string }[]) => items.map((i) => i.id);
    expect(ids(all.lessons)).toEqual(ids(real.lessons));
    for (const key of ["questions", "labs", "quizMocks"] as const) {
      expect(ids(all[key].filter((i) => !i.mock))).toEqual(ids(real[key]));
      expect(all[key].filter((i) => i.mock).every((i) => i.file.startsWith("test-fixtures/") && i.file.includes("/sample/"))).toBe(true);
    }
    expect(TEST_FIXTURES_DIR.endsWith(path.join("test", "fixtures", "sample-content"))).toBe(true);
  });

  it("outlines the CKA course in sections, numbering lessons in file order", async () => {
    const content = await loadContent(curriculum);
    const cka = content.lessonSections.filter((s) => s.cert === "CKA");
    // Sections 1 and 2 are complete and pinned. Later sections arrive one lesson at a time, in any number and under
    // any key, so they are only held to the general rules below and new lessons never need a change here.
    expect(cka.slice(0, 2).map((s) => [s.key, s.title])).toEqual([
      ["introduction", "Introduction"],
      ["core-concepts", "Core Concepts"],
    ]);
    expect(cka[0]!.lessonIds).toEqual(["cka-course-introduction", "cka-about-cka-certification"]);
    expect(cka[1]!.lessonIds).toHaveLength(23);
    expect(cka.map((s) => s.position)).toEqual(cka.map((_, i) => i));
    expect(new Set(cka.map((s) => s.key)).size).toBe(cka.length);
    // The page writes "Section N:" itself.
    for (const s of cka) expect(s.title, s.key).not.toMatch(/^section\b/i);
    const lessons = content.lessons.filter((l) => l.cert === "CKA");
    // Every CKA lesson names a section in its front matter, and the outline lists it there exactly once.
    for (const l of lessons) expect(cka.find((s) => s.key === l.section)?.lessonIds, l.file).toContain(l.id);
    const files = new Map(lessons.map((l) => [l.id, l.file]));
    const ordered = cka.flatMap((s) => s.lessonIds).map((id) => files.get(id)!);
    expect(ordered).toEqual(lessons.map((l) => l.file).sort(compareFileOrder));
    // Lesson N is the file numbered NN for sections 1 and 2. Later files keep increasing numbers across sections,
    // with gaps allowed while a section is still being written. A letter after the number ("60a-") inserts a lesson
    // after an existing one without renumbering the files that follow it.
    const keys = ordered.map((file) => {
      const m = /^lessons\/cka\/(\d+)([a-z]?)-/.exec(file);
      return m ? Number(m[1]) + (m[2] ? (m[2].charCodeAt(0) - 96) / 100 : 0) : NaN;
    });
    expect(keys.slice(0, 25)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    keys.forEach((n, i) => expect(n, ordered[i]).toBeGreaterThan(i === 0 ? 0 : keys[i - 1]!));
  });

  it("outlines the CKS course in its eight sections, each lesson named in front matter and listed in file order", async () => {
    const content = await loadContent(curriculum);
    const cks = content.lessonSections.filter((s) => s.cert === "CKS");
    expect(cks.map((s) => s.key)).toEqual([
      "introduction",
      "cluster-setup",
      "cluster-hardening",
      "microservice-vulnerabilities",
      "system-hardening",
      "supply-chain-security",
      "runtime-security",
      "exam-readiness",
    ]);
    expect(cks[0]!.lessonIds).toEqual([
      "cks-course-introduction",
      "cks-about-the-cks",
      "cks-using-the-cks-lab-environment",
      "cks-4cs-of-cloud-native-security-and-threat-modelling",
    ]);
    const lessons = content.lessons.filter((l) => l.cert === "CKS");
    for (const l of lessons) expect(cks.find((s) => s.key === l.section)?.lessonIds, l.file).toContain(l.id);
    const files = new Map(lessons.map((l) => [l.id, l.file]));
    expect(cks.flatMap((s) => s.lessonIds).map((id) => files.get(id)!)).toEqual(lessons.map((l) => l.file).sort(compareFileOrder));
  });

  it("gives every CKA and CKS lesson a quiz of at least three questions, banked one file per lesson", async () => {
    const content = await loadContent(curriculum);
    const files = new Map(content.lessons.map((l) => [l.id, l.file]));
    for (const l of content.lessons.filter((x) => x.cert === "CKA" || x.cert === "CKS")) {
      const quiz = content.questions.filter((q) => q.lesson === l.id);
      expect(quiz.length, l.id).toBeGreaterThanOrEqual(3);
      // questions/cka/04-cluster-architecture.yaml holds the quiz of lessons/cka/04-cluster-architecture.mdx.
      const bank = files.get(l.id)!.replace(/^lessons\//, "questions/").replace(/\.mdx$/, ".yaml");
      expect(new Set(quiz.map((q) => q.file)), l.id).toEqual(new Set([bank]));
    }
  });

  it("has 74 fixture questions across KCNA, KCSA, CKA and CKNE, all marked mock", async () => {
    const content = await loadContent(curriculum, { testFixtures: true });
    const sample = content.questions.filter((q) => q.mock);
    expect(sample).toHaveLength(74);
    expect(new Set(sample.map((i) => i.cert))).toEqual(new Set(["KCNA", "KCSA", "CKA", "CKNE"]));
  });

  it("loads the fixture practical mock exams for CKA, CKAD and CKS: a pass mark, a competency per task and no hints", async () => {
    const mocks = (await loadContent(curriculum, { testFixtures: true })).labs.filter((l) => l.kind === "mock" && l.mock);
    expect(mocks.map((m) => [m.id, m.minutes, m.tasks.length, m.passPercent, m.clusters.length])).toEqual([
      ["sample-cka-mock-full", 120, 16, 66, 3],
      ["sample-cka-mock-half", 60, 8, 66, 3],
      ["sample-ckad-mock-full", 120, 11, 66, 2],
      ["sample-cks-mock-full", 120, 12, 67, 2],
    ]);
    for (const m of mocks) {
      const prefix = `${m.cert.toLowerCase()}/`;
      expect(m.tasks.every((t) => t.competency?.startsWith(prefix) && t.hints.length === 0 && t.doc)).toBe(true);
    }
  });

  it("weights the CKAD and CKS mocks like their exam domains", async () => {
    const mocks = (await loadContent(curriculum, { testFixtures: true })).labs.filter((l) => l.id === "sample-ckad-mock-full" || l.id === "sample-cks-mock-full");
    for (const m of mocks) {
      const cert = curriculum.certs.get(m.cert)!;
      const byDomain = new Map<string, number>();
      for (const t of m.tasks) {
        const domain = t.competency!.split("/")[1]!;
        byDomain.set(domain, (byDomain.get(domain) ?? 0) + t.weight);
      }
      expect(Object.fromEntries(byDomain)).toEqual(Object.fromEntries(cert.domains.map((d) => [d.key, d.weight])));
    }
  });

  it("loads the fixture multiple-choice mocks for KCNA and KCSA, one with a fixed question list", async () => {
    const quizMocks = (await loadContent(curriculum, { testFixtures: true })).quizMocks.filter((m) => m.mock);
    expect(quizMocks.map((m) => [m.id, m.cert, m.minutes, m.questionCount, m.passPercent, m.questions?.length ?? null])).toEqual([
      ["sample-kcna-mock-full", "KCNA", 90, 60, 75, null],
      ["sample-kcna-mock-quick", "KCNA", 15, 10, 75, 10],
      ["sample-kcsa-mock-full", "KCSA", 90, 60, 75, null],
    ]);
  });

  it("holds multiple-choice mocks to their rules", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "lfct-quiz-mock-"));
    try {
      await cp(path.join(curriculum.contentDir, "curriculum"), path.join(dir, "curriculum"), { recursive: true });
      await mkdir(path.join(dir, "questions"), { recursive: true });
      await writeFile(path.join(dir, "questions", "kcna.yaml"), stringify({ questions: [questionOf("kcna-q1", "kcna/kubernetes-fundamentals/scheduling")] }));
      await mkdir(path.join(dir, "mocks"), { recursive: true });
      const mock = { format: "multiple-choice", id: "m1", title: "T", summary: "S", minutes: 90, questionCount: 2, passPercent: 75 };
      await writeFile(path.join(dir, "mocks", "a.yaml"), stringify({ ...mock, id: "hands-on", cert: "CKA" }));
      await writeFile(path.join(dir, "mocks", "b.yaml"), stringify({ ...mock, id: "listed", cert: "KCNA", questions: ["kcna-q1", "nope"] }));
      await writeFile(path.join(dir, "mocks", "c.yaml"), stringify({ ...mock, id: "too-many", cert: "KCNA", questions: ["kcna-q1"] }));
      const err = await loadContent(await loadCurriculum(dir)).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ContentError);
      expect((err as ContentError).problems).toEqual([
        "mocks/a.yaml: cert: CKA is a hands-on exam; write a practical mock exam for it instead",
        "mocks/c.yaml: questionCount: is more than the 1 listed questions",
        'mocks/b.yaml: questions.1: unknown question "nope"',
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("holds mock exams to their extra rules", () => {
    const base = mockBase();
    expect(mockProblems(base)).toEqual([]);
    expect(mockProblems({ ...base, passPercent: undefined })).toContain("passPercent: required for a mock exam");
    expect(mockProblems({ ...base, tasks: base.tasks.map((t, i) => (i === 0 ? { ...t, hints: ["x"], competency: undefined } : t)) })).toEqual([
      "tasks.0.hints: mock exams have no hints, as in the real exam",
      "tasks.0.competency: required in a mock exam (it decides the score per domain)",
    ]);
  });

  it("loads the nineteen fixture labs, one of them with three clusters, with weights adding up to 100 and a reference solution", async () => {
    const labs = (await loadContent(curriculum, { testFixtures: true })).labs.filter((l) => l.kind === "lab" && l.mock);
    expect(labs.map((l) => l.cert).sort()).toEqual(["CKA", "CKA", "CKA", "CKA", "CKAD", "CKNE", "CKS", "CKS", "CKS", "CKS", "CKS", "CKS", "CKS", "CKS", "CKS", "CKS", "CKS", "CKS", "CKS"]);
    const multi = labs.find((l) => l.id === "sample-cka-three-clusters")!;
    expect(multi.clusters).toEqual(["c1", "c2", "c3"]);
    expect(multi.tasks.map((t) => t.cluster)).toEqual(["c1", "c2", "c3"]);
    expect(labs.find((l) => l.id === "sample-cka-rbac-pod-reader")!.clusters).toEqual(["k8s"]);
    for (const lab of labs) {
      expect(lab.mock).toBe(true);
      expect(lab.tasks.reduce((n, t) => n + t.weight, 0)).toBe(100);
      expect(labSolutions(lab).length).toBeGreaterThan(0);
    }
  });

  it("reads a cluster as a name or as its type and workers, and names its nodes", async () => {
    const labs = (await loadContent(curriculum, { testFixtures: true })).labs;
    const k3s = labs.find((l) => l.id === "sample-cka-two-workers")!;
    expect(k3s.clusters).toEqual([{ name: "k8s", type: "k3s", workers: 2 }]);
    expect(labColumns(k3s)).toMatchObject({ clusters: ["k8s"], clusterSpecs: { k8s: { type: "k3s", workers: 2 } }, capacityUnits: 2 });
    const kubeadm = labs.find((l) => l.id === "sample-cka-kubeadm-nodes")!;
    expect(labColumns(kubeadm)).toMatchObject({ clusters: ["k8s"], clusterSpecs: { k8s: { type: "kubeadm", workers: 1 } }, capacityUnits: 3 });
    expect(labColumns(kubeadm).tasks.every((t) => t.cluster === "k8s")).toBe(true);
    // Plain names stay one k3s node each, one unit each.
    expect(labColumns(labs.find((l) => l.id === "sample-cka-three-clusters")!)).toMatchObject({ clusters: ["c1", "c2", "c3"], capacityUnits: 3 });

    expect(clusterUnits({ type: "k3s", workers: 0 })).toBe(1);
    expect(clusterUnits({ type: "k3s", workers: 1 })).toBe(2);
    expect(clusterUnits({ type: "kubeadm", workers: 0 })).toBe(2);
    expect(clusterUnits({ type: "kubeadm", workers: 2 })).toBe(3);
    expect(clusterUnits({ type: "kubeadm", workers: 0, vm: true })).toBe(3);
    expect(clusterUnits({ type: "kubeadm", workers: 1, vm: true })).toBe(6);

    expect(clusterNodeNames("k8s", { type: "k3s", workers: 0 }, 1)).toEqual(["k8s-node"]);
    expect(clusterNodeNames("k8s", { type: "k3s", workers: 2 }, 1)).toEqual(["controlplane", "node01", "node02"]);
    expect(clusterNodeNames("k8s", { type: "kubeadm", workers: 0 }, 1)).toEqual(["controlplane"]);
    expect(clusterNodeNames("blue", { type: "kubeadm", workers: 1 }, 2)).toEqual(["blue-controlplane", "blue-node01"]);
    expect(clusterNodeNames("green", { type: "k3s", workers: 0 }, 2)).toEqual(["green-node"]);
  });

  it("takes bare nodes and a load balancer only on kubeadm clusters, and keeps them in the cluster specs", () => {
    const ok = ClusterSpecSchema.parse({ name: "k8s", type: "kubeadm", workers: 2, bare: 2, loadBalancer: true });
    expect(clusterSpecs({ clusters: [ok] })).toEqual({ k8s: { type: "kubeadm", workers: 2, bare: 2, loadBalancer: true } });
    expect(clusterSpecs({ clusters: [ClusterSpecSchema.parse({ name: "k8s", type: "kubeadm", workers: 1 })] })).toEqual({ k8s: { type: "kubeadm", workers: 1 } });
    expect(ClusterSpecSchema.safeParse({ name: "k8s", workers: 1, bare: 1 }).success).toBe(false);
    expect(ClusterSpecSchema.safeParse({ name: "k8s", type: "kubeadm", workers: 1, bare: 3 }).success).toBe(false);
    expect(clusterSpecs({ clusters: [ClusterSpecSchema.parse({ name: "k8s", type: "kubeadm", workers: 1, cni: "cilium" })] })).toEqual({ k8s: { type: "kubeadm", workers: 1, cni: "cilium" } });
    expect(ClusterSpecSchema.safeParse({ name: "k8s", workers: 1, cni: "cilium" }).success).toBe(false);
    expect(clusterSpecs({ clusters: [ClusterSpecSchema.parse({ name: "k8s", type: "kubeadm", workers: 0, vm: true })] })).toEqual({ k8s: { type: "kubeadm", workers: 0, vm: true } });
    expect(ClusterSpecSchema.safeParse({ name: "k8s", workers: 0, vm: true }).success).toBe(false);
    expect(clusterSpecs({ clusters: [ClusterSpecSchema.parse({ name: "k8s", type: "kubeadm", workers: 1, version: "latest" })] })).toEqual({ k8s: { type: "kubeadm", workers: 1, version: "latest" } });
    expect(ClusterSpecSchema.safeParse({ name: "k8s", workers: 0, version: "latest" }).success).toBe(false);
    expect(ClusterSpecSchema.safeParse({ name: "k8s", type: "kubeadm", workers: 0, version: "1.37" }).success).toBe(false);
    expect(ClusterSpecSchema.safeParse({ name: "k8s", type: "kubeadm", workers: 1, cni: "calico" }).success).toBe(false);
    expect(isBareCluster({ type: "kubeadm", workers: 1, bare: 2 })).toBe(true);
    expect(isBareCluster({ type: "kubeadm", workers: 2, bare: 2 })).toBe(false);
    expect(isBareCluster({ type: "kubeadm", workers: 0 })).toBe(false);
  });

  it("keeps exactly one deliberately broken question, with a known issue and no correct option", async () => {
    const { questions } = await loadContent(curriculum, { testFixtures: true });
    const broken = questions.filter((q) => q.mock && q.knownIssue);
    expect(broken.map((q) => q.id)).toEqual(["sample-cka-022"]);
    expect(broken[0]!.options.some((o) => o.correct)).toBe(false);
  });
});

describe("content validation", () => {
  let dir: string;
  let curriculum: Curriculum;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "lfct-content-"));
    curriculum = { ...(await loadCurriculum()), contentDir: dir };
  });
  afterAll(async () => rm(dir, { recursive: true, force: true }));

  async function put(rel: string, text: string) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), text);
  }

  it("reports every problem at once", async () => {
    await put(
      "lessons/real/unknown-ref.mdx",
      ["---", "id: unknown-ref", "title: T", "summary: S", "minutes: 5", "competencies:", "  - cka/storage/not-a-competency", "---", "Body"].join("\n"),
    );
    await put(
      "lessons/real/mock-outside-sample.mdx",
      ["---", "id: mock-outside", "title: T", "summary: S", "minutes: 5", "mock: true", "competencies:", "  - cka/storage/implement-storage-classes-dynamic-volume", "---", "Body"].join("\n"),
    );
    await put("lessons/real/no-front-matter.mdx", "Just a body");
    await put(
      "questions/real/bank.yaml",
      [
        "questions:",
        "  - id: two-right",
        "    kind: single",
        "    competencies: [cka/storage/implement-storage-classes-dynamic-volume]",
        "    stem: Pick one",
        "    options: [{ id: a, text: A, correct: true }, { id: b, text: B, correct: true }]",
        "    explanation: Because",
        "    source: { title: Docs, url: https://kubernetes.io/docs/ }",
        "  - id: two-right",
        "    kind: multiple",
        "    competencies: [cka/storage/implement-storage-classes-dynamic-volume]",
        "    stem: Pick some",
        "    options: [{ id: a, text: A, correct: true }, { id: b, text: B, correct: true }]",
        "    explanation: Because",
        "    source: { title: Docs, url: http://insecure.example.com }",
      ].join("\n"),
    );

    const err = await loadContent(curriculum).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ContentError);
    const problems = (err as ContentError).problems.join("\n");
    expect(problems).toContain('unknown competency "cka/storage/not-a-competency"');
    expect(problems).toContain("mock lessons belong under a sample/ folder");
    expect(problems).toContain("missing YAML front matter");
    expect(problems).toContain("single-answer question needs exactly 1 correct option, has 2");
    expect(problems).toContain("must be an https URL");
  });
});

describe("lesson quiz links", () => {
  let dir: string;
  let curriculum: Curriculum;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "lfct-lesson-quiz-"));
    curriculum = { ...(await loadCurriculum()), contentDir: dir };
  });
  afterAll(async () => rm(dir, { recursive: true, force: true }));

  async function put(rel: string, text: string) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), text);
  }
  const question = (id: string, ref: string, extra: Record<string, unknown> = {}) => ({
    id,
    kind: "single",
    competencies: [ref],
    stem: "Pick one",
    options: [
      { id: "a", text: "A", correct: true },
      { id: "b", text: "B" },
    ],
    explanation: "Because",
    source: { title: "Docs", url: "https://kubernetes.io/docs/" },
    ...extra,
  });

  it("applies the bank's lesson to its questions, lets a question override it, and checks the lesson", async () => {
    const ref = "cka/storage/implement-storage-classes-dynamic-volume";
    await put("lessons/cka/01-a.mdx", ["---", "id: lesson-a", "title: A", "summary: S", "minutes: 5", "competencies:", `  - ${ref}`, "---", "Body"].join("\n"));
    await put("lessons/cka/02-b.mdx", ["---", "id: lesson-b", "title: B", "summary: S", "minutes: 5", "competencies:", `  - ${ref}`, "---", "Body"].join("\n"));
    await put("questions/cka/01-a.yaml", stringify({ lesson: "lesson-a", questions: [question("q1", ref), question("q2", ref, { lesson: "lesson-b" })] }));
    await put("questions/none.yaml", stringify({ questions: [question("q3", ref)] }));
    const content = await loadContent(curriculum);
    expect(content.questions.map((q) => [q.id, q.lesson])).toEqual([
      ["q1", "lesson-a"],
      ["q2", "lesson-b"],
      ["q3", undefined],
    ]);

    await put("questions/bad.yaml", stringify({ questions: [question("q4", ref, { lesson: "nope" }), question("q5", "kcna/kubernetes-fundamentals/scheduling", { lesson: "lesson-a" })] }));
    const err = await loadContent(curriculum).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ContentError);
    expect((err as ContentError).problems).toEqual([
      'questions/bad.yaml: questions.0.lesson: unknown lesson "nope"',
      'questions/bad.yaml: questions.1: "q5" is a KCNA question but lesson "lesson-a" is CKA',
    ]);
  });
});

describe("lesson sections validation", () => {
  let dir: string;
  let curriculum: Curriculum;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "lfct-sections-"));
    curriculum = { ...(await loadCurriculum()), contentDir: dir };
  });
  afterAll(async () => rm(dir, { recursive: true, force: true }));

  const lesson = (id: string, section?: string, competency = "cka/storage/implement-storage-classes-dynamic-volume") =>
    ["---", `id: ${id}`, ...(section ? [`section: ${section}`] : []), "title: T", "summary: S", "minutes: 5", "competencies:", `  - ${competency}`, "---", "Body"].join("\n");
  async function put(rel: string, text: string) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), text);
  }
  async function problemsOf(): Promise<string> {
    const err = await loadContent(curriculum).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ContentError);
    return (err as ContentError).problems.join("\n");
  }
  const outline = (...sections: { key: string; title: string }[]) => stringify({ cert: "CKA", sections });

  it("builds the outline from each lesson's front matter, in file order, keeping sections not written yet", async () => {
    await put("lessons/cka/01-a.mdx", lesson("a", "one"));
    await put("lessons/cka/02-b.mdx", lesson("b", "one"));
    await put("lessons/cka/03-c.mdx", lesson("c", "two"));
    await put("lessons/cka/sections.yaml", outline({ key: "one", title: "One" }, { key: "two", title: "Two" }, { key: "three", title: "Three" }));
    const content = await loadContent(curriculum);
    expect(content.lessonSections.map((s) => [s.key, s.position, s.lessonIds])).toEqual([
      ["one", 0, ["a", "b"]],
      ["two", 1, ["c"]],
      ["three", 2, []],
    ]);
    expect(content.lessons.find((l) => l.id === "c")?.section).toBe("two");
  });

  it("reports missing and unknown sections, and sections out of file order", async () => {
    await put("lessons/cka/01-a.mdx", lesson("a", "two"));
    await put("lessons/cka/02-b.mdx", lesson("b", "one"));
    await put("lessons/cka/03-c.mdx", lesson("c"));
    await put("lessons/cka/04-d.mdx", lesson("d", "ghost"));
    await put("lessons/cka/sections.yaml", outline({ key: "one", title: "One" }, { key: "two", title: "Two" }));
    const problems = await problemsOf();
    expect(problems).toContain('lessons/cka/02-b.mdx: section: "one" comes before "two" (lessons/cka/01-a.mdx)');
    expect(problems).toContain("lessons/cka/03-c.mdx: section: required; name one of the CKA sections in lessons/cka/sections.yaml (one, two)");
    expect(problems).toContain('lessons/cka/04-d.mdx: section: unknown section "ghost"');
  });

  it("reports duplicate keys, \"Section N\" titles and a section on a cert with no sections file", async () => {
    await put("lessons/cka/01-a.mdx", lesson("a", "one"));
    await put("lessons/cka/02-b.mdx", lesson("b", "one"));
    await put("lessons/cka/03-c.mdx", lesson("c", "one"));
    await rm(path.join(dir, "lessons/cka/04-d.mdx"));
    await put("lessons/kcna/01-k.mdx", lesson("k", "one", "kcna/kubernetes-fundamentals/scheduling"));
    await put("lessons/cka/sections.yaml", outline({ key: "one", title: "One" }, { key: "one", title: "Again" }));
    let problems = await problemsOf();
    expect(problems).toContain("sections.1: duplicate section key one");
    expect(problems).toContain("lessons/kcna/01-k.mdx: section: KCNA has no lessons/kcna/sections.yaml");
    await put("lessons/cka/sections.yaml", outline({ key: "one", title: "One" }, { key: "two", title: "Section 2: Two" }));
    problems = await problemsOf();
    expect(problems).toContain('sections.1.title: the page adds "Section N: " itself');
    expect(problems).not.toContain("CKA has no");
  });

  it("numbers lesson 100 after lesson 99, not between 10 and 11", async () => {
    await rm(path.join(dir, "lessons/kcna/01-k.mdx"));
    await put("lessons/cka/99-e.mdx", lesson("e", "two"));
    await put("lessons/cka/100-f.mdx", lesson("f", "two"));
    await put("lessons/cka/sections.yaml", outline({ key: "one", title: "One" }, { key: "two", title: "Two" }));
    const content = await loadContent(curriculum);
    expect(content.lessonSections.map((s) => s.lessonIds)).toEqual([["a", "b", "c"], ["e", "f"]]);
  });
});

describe("lab validation", () => {
  let dir: string;
  let curriculum: Curriculum;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "lfct-labs-"));
    curriculum = { ...(await loadCurriculum()), contentDir: dir };
  });
  afterAll(async () => rm(dir, { recursive: true, force: true }));

  it("checks weights, check kinds, ids and the sample folder rule", async () => {
    await mkdir(path.join(dir, "labs/real"), { recursive: true });
    await writeFile(
      path.join(dir, "labs/real/bad.yaml"),
      [
        "id: bad-lab",
        "mock: true",
        "title: T",
        "summary: S",
        "tier: 1",
        "minutes: 20",
        "competencies: [cka/cluster-architecture-installation-configuration/manage-role-based-access-control]",
        "solution: echo",
        "tasks:",
        "  - id: a",
        "    title: A",
        "    weight: 60",
        "    body: B",
        "    checks:",
        "      - id: both",
        "        description: D",
        "        script: 'true'",
        "        assert: { kind: Pod }",
        "  - id: b",
        "    title: B",
        "    weight: 30",
        "    body: B",
        "    checks:",
        "      - id: ws-assert",
        "        description: D",
        "        runIn: workstation",
        "        assert: { kind: Pod }",
      ].join("\n"),
    );
    const err = await loadContent(curriculum).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ContentError);
    const problems = (err as ContentError).problems.join("\n");
    expect(problems).toContain("task weights must add up to 100, they add up to 90");
    expect(problems).toContain("a check needs exactly one of assert or script");
    expect(problems).toContain("assert checks always run in the grader");
  });

  it("checks the lesson lab fields: goals, solutions, wrong answers, guards and lessons", async () => {
    await rm(path.join(dir, "labs"), { recursive: true, force: true });
    await mkdir(path.join(dir, "labs/cka"), { recursive: true });
    const lab = (over: { lessons?: string; solution?: string; text?: string; guard?: string; fails?: string; wait?: string }) =>
      [
        "id: lesson-lab",
        "title: T",
        "summary: S",
        "minutes: 15",
        "type: build",
        "level: 2",
        `lessons: ${over.lessons ?? "[]"}`,
        "scenario: A short story.",
        "seed: |",
        "  apiVersion: v1",
        "  kind: Namespace",
        "  metadata: { name: shop }",
        "competencies: [cka/cluster-architecture-installation-configuration/manage-role-based-access-control]",
        over.solution ?? "solutions: [{ title: One, script: echo }, { title: Two, script: echo }]",
        `wrong: [{ title: W, fails: ${over.fails ?? "x"}, script: echo }]`,
        "tasks:",
        "  - id: a",
        "    title: A",
        "    weight: 100",
        over.text ?? "    goal: G",
        "    checks:",
        `      - { id: x, description: D, script: 'true'${over.guard ?? ""}${over.wait ?? ""} }`,
        "      - { id: y, description: D, script: 'true', guard: true }",
      ].join("\n");
    const file = path.join(dir, "labs/cka/lesson-lab.yaml");
    const problemsOf = async (text: string) => {
      await writeFile(file, text);
      const out = await loadContent(curriculum).catch((e: unknown) => e);
      return out instanceof ContentError ? out.problems.join("\n") : "";
    };

    expect(await problemsOf(lab({}))).toBe("");
    const loaded = (await loadContent(curriculum)).labs.find((l) => l.id === "lesson-lab")!;
    expect(loaded.tier).toBe(1);
    expect(labSolutions(loaded).map((s) => s.title)).toEqual(["One", "Two"]);
    expect(labColumns(loaded)).toMatchObject({ solution: "echo", labType: "build", level: 2, scenario: "A short story." });
    expect(labColumns(loaded).tasks[0]).toMatchObject({ body: "G", goal: "G", cluster: "k8s" });

    expect(await problemsOf(lab({ lessons: "[no-such-lesson]" }))).toContain('lessons.0: unknown lesson "no-such-lesson"');
    expect(await problemsOf(lab({ solution: "solution: echo\nsolutions: [{ title: One, script: echo }]" }))).toContain("exactly one of solution or solutions");
    expect(await problemsOf(lab({ text: "    goal: G\n    body: B" }))).toContain("a task needs exactly one of goal or body");
    expect(await problemsOf(lab({ fails: "nope" }))).toContain('"nope" is not a check of this lab');
    expect(await problemsOf(lab({ guard: ", guard: true" }))).toContain("at least one check that is not a guard");
    expect(await problemsOf(lab({ wait: ", wait: 10m" }))).toContain("must be seconds from 1s to 120s");
    await rm(file);
  });

  it("checks cluster names and that every task of a multi-cluster lab names one of them", async () => {
    await rm(path.join(dir, "labs"), { recursive: true, force: true });
    await mkdir(path.join(dir, "labs/sample"), { recursive: true });
    const lab = (clusters: string, firstCluster: string) =>
      [
        "id: multi",
        "mock: true",
        "title: T",
        "summary: S",
        "tier: 1",
        "minutes: 20",
        `clusters: ${clusters}`,
        "competencies: [cka/cluster-architecture-installation-configuration/manage-role-based-access-control]",
        "solution: echo",
        "tasks:",
        "  - id: a",
        "    title: A",
        `    cluster: ${firstCluster}`,
        "    weight: 50",
        "    body: B",
        "    checks: [{ id: x, description: D, script: 'true' }]",
        "  - id: b",
        "    title: B",
        "    weight: 50",
        "    body: B",
        "    checks: [{ id: y, description: D, script: 'true' }]",
      ].join("\n");
    await writeFile(path.join(dir, "labs/sample/multi.yaml"), lab("[c1, c2]", "c9"));
    let problems = ((await loadContent(curriculum).catch((e: unknown) => e)) as ContentError).problems.join("\n");
    expect(problems).toContain('"c9" is not one of the lab\'s clusters (c1, c2)');
    expect(problems).toContain("tasks.1.cluster: required when the lab has more than one cluster");

    await writeFile(path.join(dir, "labs/sample/multi.yaml"), lab("[c1, grader]", "c1"));
    problems = ((await loadContent(curriculum).catch((e: unknown) => e)) as ContentError).problems.join("\n");
    expect(problems).toContain("clusters.1: is reserved");

    await writeFile(path.join(dir, "labs/sample/multi.yaml"), lab("[c1, c2, c3, c4]", "c1"));
    problems = ((await loadContent(curriculum).catch((e: unknown) => e)) as ContentError).problems.join("\n");
    expect(problems).toContain("expected array to have <=3 items");
  });
});

function mockBase(): LabInput {
  return {
    id: "m",
    title: "t",
    summary: "s",
    tier: 1,
    minutes: 60,
    passPercent: 66,
    competencies: ["cka/storage/implement-storage-classes-dynamic-volume"],
    docs: [],
    clusters: ["c1"],
    images: [],
    lessons: [],
    wrong: [],
    solution: "true",
    mock: true,
    tasks: [1, 2, 3, 4].map((n) => ({
      id: `t${n}`,
      title: "t",
      weight: 25,
      body: "b",
      hints: [],
      competency: "cka/storage/implement-storage-classes-dynamic-volume",
      checks: [{ id: `c${n}`, description: "d", runIn: "grader" as const, guard: false, script: "true" }],
    })),
  };
}

function questionOf(id: string, competency: string) {
  return {
    id,
    kind: "single",
    competencies: [competency],
    stem: "Q?",
    options: [
      { id: "a", text: "A", correct: true },
      { id: "b", text: "B" },
    ],
    explanation: "E",
    source: { title: "S", url: "https://kubernetes.io/docs/" },
  };
}

import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as z from "zod";
import { KeySchema } from "./schema.ts";
import { clusterNodeNames, fillPlaceholders, type ClusterSpec } from "./content-clusters.ts";

export { clusterNodeNames, fillPlaceholders, type ClusterSpec };
import type { Curriculum } from "./load.ts";
import { DiagramsSchema, VideoSchema, lessonMediaProblems } from "./lesson-media.ts";

/**
 * Lessons and question banks. Lessons are MDX files with YAML front matter under content/lessons;
 * question banks are YAML files under content/questions. Items marked `mock: true` show a "Sample content"
 * label in the app and live under a `sample/` folder. The old sample questions, labs and mock exams are no
 * longer content: they are test fixtures (TEST_FIXTURES_DIR), loaded only when a test asks for them.
 */

/**
 * The test fixture set: the former sample questions, labs and mock exams, in the content/ layout. Unit and browser
 * tests load it next to the real content (`testFixtures: true`, or CONTENT_TEST_FIXTURES=true for the ingest) so
 * the quiz, lab and mock exam features have something to run on. It never ships to learners.
 */
export const TEST_FIXTURES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../test/fixtures/sample-content");

const CompetencyRefSchema = z.string().regex(/^[a-z]{2,6}\/[a-z0-9-]+\/[a-z0-9-]+$/, "must be <cert>/<domain>/<competency>");

export const DocLinkSchema = z.strictObject({
  title: z.string().trim().min(1),
  url: z.url().refine((u) => u.startsWith("https://"), "must be an https URL"),
});

export const LessonFrontMatterSchema = z.strictObject({
  id: KeySchema,
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().min(1).max(280),
  minutes: z.int().min(1).max(120),
  competencies: z.array(CompetencyRefSchema).min(1),
  docs: z.array(DocLinkSchema).default([]),
  mock: z.boolean().default(false),
  /**
   * The course section this lesson belongs to: a section key from content/lessons/<cert>/sections.yaml. Required for
   * every lesson of a cert that has a sections file (sample lessons aside). Order within the section comes from the
   * NN- number of the file name.
   */
  section: KeySchema.optional(),
  /** Diagrams the body places with <Diagram id="..." /> and the video reuses (lesson-media.ts). */
  diagrams: DiagramsSchema,
  /** The narrated, animated lesson video (lesson-media.ts). */
  video: VideoSchema.optional(),
});

/**
 * content/lessons/<cert>/sections.yaml: the sections of one cert's course, in order. It lists no lessons: each lesson
 * names its section in its front matter (`section: <key>`), so adding a lesson never touches this shared file. Sections
 * are shown in this order on the cert page, and lessons are numbered across them in file order ("Lesson 1" is the first
 * lesson of the first section). A section may be declared before any lesson uses it; the page hides it until then.
 */
export const LessonSectionsFileSchema = z.strictObject({
  cert: z.string().regex(/^[A-Z]{2,6}$/, "an upper-case cert code such as CKA"),
  sections: z
    .array(
      z.strictObject({
        key: KeySchema,
        title: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .refine((t) => !/^section\b/i.test(t), 'the page adds "Section N: " itself; leave it out of the title'),
      }),
    )
    .min(1),
});

export const QuestionOptionSchema = z.strictObject({
  id: z.string().regex(/^[a-z]$/, "option ids are single lowercase letters"),
  text: z.string().trim().min(1),
  correct: z.boolean().default(false),
});

export const QuestionSchema = z
  .strictObject({
    id: KeySchema,
    kind: z.enum(["single", "multiple"]),
    competencies: z.array(CompetencyRefSchema).min(1),
    /** Markdown: inline code and fenced code blocks are allowed. */
    stem: z.string().trim().min(1),
    options: z.array(QuestionOptionSchema).min(2).max(6),
    explanation: z.string().trim().min(1),
    source: DocLinkSchema,
    /**
     * The lesson this question checks (a lesson id of the same cert). Lesson questions make up the short quiz at
     * the end of that lesson, and still count everywhere else (practice, review, readiness). A bank can set
     * `lesson` once for all of its questions.
     */
    lesson: KeySchema.optional(),
    /**
     * A known problem with the item. The sample set uses it for one deliberately broken question so the
     * admin flag queue has something in it; the ingest opens a flag for every item that has one.
     */
    knownIssue: z.string().trim().min(1).optional(),
  })
  .superRefine((q, ctx) => {
    const ids = q.options.map((o) => o.id);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", path: ["options"], message: "duplicate option id" });
    const correct = q.options.filter((o) => o.correct).length;
    if (q.kind === "single" && correct !== 1 && !q.knownIssue) {
      ctx.addIssue({ code: "custom", path: ["options"], message: `single-answer question needs exactly 1 correct option, has ${correct}` });
    }
    if (q.kind === "multiple" && correct < 2 && !q.knownIssue) {
      ctx.addIssue({ code: "custom", path: ["options"], message: `multiple-answer question needs at least 2 correct options, has ${correct}` });
    }
  });

export const QuestionBankSchema = z.strictObject({
  mock: z.boolean().default(false),
  /** Default lesson for every question in the bank that sets none (content/questions/<cert>/NN-slug.yaml per lesson). */
  lesson: KeySchema.optional(),
  questions: z.array(QuestionSchema).min(1),
});

/**
 * Hands-on labs (Phase 2). One YAML file per lab under content/labs. A lab is a set of tasks on a fresh
 * cluster; each task has graded checks. A check is either a Chainsaw assertion tree (`assert`), matched
 * against the cluster by the grader, or a shell script (`script`) that passes when it exits 0. Checks run in
 * a grader container the learner cannot reach (`runIn: grader`), or inside the learner's workstation for
 * files they were asked to write (`runIn: workstation`). The reference `solution` is a shell script run in
 * the workstation; the lab self-test applies it and expects every check to pass.
 */
export const LabCheckSchema = z
  .strictObject({
    id: KeySchema,
    /** What the check verifies, written as the passing state: "Deployment web has 3 ready replicas". */
    description: z.string().trim().min(1).max(200),
    /** Shown when the check fails, to say what is wrong without giving the answer away. */
    failMessage: z.string().trim().min(1).max(300).optional(),
    assert: z.record(z.string(), z.unknown()).optional(),
    /** Namespace for an `assert` on a namespaced resource whose tree has no metadata.namespace. */
    namespace: KeySchema.optional(),
    script: z.string().trim().min(1).optional(),
    runIn: z.enum(["grader", "workstation"]).default("grader"),
    /**
     * A guard states something that must stay true (the account cannot read Secrets, the other app still runs). It earns
     * no points; while it fails, the task scores zero. Guards stop shortcuts that reach the goal by breaking something.
     */
    guard: z.boolean().default(false),
    /** How long the grader waits for the outcome, for example "60s" for pods that must become Ready. Default 5 s. */
    wait: z
      .string()
      .regex(/^([1-9]|[1-9][0-9]|1[01][0-9]|120)s$/, "must be seconds from 1s to 120s")
      .optional(),
  })
  .superRefine((c, ctx) => {
    if (Boolean(c.assert) === Boolean(c.script)) {
      ctx.addIssue({ code: "custom", message: "a check needs exactly one of assert or script" });
    }
    if (c.assert && c.runIn === "workstation") {
      ctx.addIssue({ code: "custom", path: ["runIn"], message: "assert checks always run in the grader" });
    }
  });

export const LabTaskSchema = z.strictObject({
  id: KeySchema,
  title: z.string().trim().min(1).max(120),
  /** Share of the lab score, in percent. Task weights add up to 100. */
  weight: z.int().min(1).max(100),
  /**
   * Markdown task text, as the learner reads it. Lesson labs write it as `goal`: a result to reach in the scenario's
   * terms, never the steps. Mock exams and older labs use `body`. Exactly one of the two.
   */
  body: z.string().trim().min(1).optional(),
  goal: z.string().trim().min(1).optional(),
  /** Up to three progressive hints (a nudge, the concept, the approach in words); using one is recorded. */
  hints: z.array(z.string().trim().min(1)).max(3).default([]),
  /** The cluster this task is about (one of the lab's `clusters`). Required when the lab has more than one. */
  cluster: z.string().optional(),
  /** Mock exams: the competency the task tests, for the score per domain on the results page. */
  competency: CompetencyRefSchema.optional(),
  /** Mock exams: the doc page that covers the task, linked from a failed task on the results page. */
  doc: DocLinkSchema.optional(),
  checks: z.array(LabCheckSchema).min(1),
});

/** A cluster name: also its kubectl context and its host name on the lab network. */
export const ClusterNameSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,15}$/, "must be a short lowercase name (letters, digits, hyphens)")
  .refine((n) => !["grader", "workstation", "localhost"].includes(n), "is reserved");

export const CLUSTER_TYPES = ["k3s", "kubeadm"] as const;
export type ClusterType = (typeof CLUSTER_TYPES)[number];


/**
 * One cluster of a lab, written out: `{ name: k8s, type: kubeadm, workers: 2 }`. A plain name means one k3s node.
 *
 * - `k3s`: light and quick to boot; the control plane is one process, so there are no static pods, no etcd to back
 *   up and no shell on the nodes.
 * - `kubeadm`: built with kubeadm on nodes that run systemd, as in the exam: static pod control plane, etcd,
 *   kubelet as a service, and `ssh <node>` from the workstation (then `sudo -i`).
 *
 * The first node is `controlplane` (on a k3s cluster without workers it keeps its older name, `<cluster>-node`);
 * workers are `node01` and `node02`. In a lab with several clusters every node name starts with the cluster's
 * name (`blue-controlplane`, `blue-node01`).
 */
export const ClusterSpecSchema = z
  .strictObject({
    name: ClusterNameSchema,
    type: z.enum(CLUSTER_TYPES).default("k3s"),
    workers: z.int().min(0).max(2).default(0),
    /**
     * kubeadm only, for labs that build or grow a cluster: the last `bare` nodes boot with containerd, kubelet
     * and kubeadm installed but never run `kubeadm init` or `join`. With every node bare there is no cluster at
     * all until the learner makes one, and no kubectl context on the workstation.
     */
    bare: z.int().min(0).max(3).optional(),
    /**
     * kubeadm only: an HAProxy container takes the cluster's name on the session network and forwards port 6443
     * to the API server of every node that answers its health check, as in front of an HA control plane. The
     * cluster is built with that name as its `controlPlaneEndpoint`, so more control plane nodes can join.
     */
    loadBalancer: z.boolean().optional(),
    /**
     * kubeadm only: the pod network the cluster boots with. Unset, kindnet (light, no NetworkPolicy enforcement);
     * `cilium` for labs that need NetworkPolicies enforced, Cilium's L7 policies or its WireGuard encryption (CKS).
     * The controller loads Cilium's images into the nodes by itself; the lab does not list them.
     */
    cni: z.enum(["cilium"]).optional(),
    /**
     * kubeadm only: every node is a microVM (QEMU/KVM inside the node container) with a kernel of its own, for labs
     * the host's kernel cannot serve, such as AppArmor on a CentOS host (ADR 0043). Needs /dev/kvm on the host; a
     * node takes about 2 GB and boots 20 to 40 s slower.
     */
    vm: z.boolean().optional(),
    /**
     * kubeadm only: `latest` builds the cluster at the newest Kubernetes version the node image carries, the one its
     * upgrade labs upgrade to (v1.37 while the default is v1.36), for labs that need the exam's version. Such a
     * cluster has no newer version to upgrade to. Boots about 15 s slower (each node installs the packages first).
     */
    version: z.enum(["latest"]).optional(),
  })
  .refine((c) => c.type === "kubeadm" || (c.bare === undefined && c.loadBalancer === undefined && c.cni === undefined && c.vm === undefined && c.version === undefined), "bare, loadBalancer, cni, vm and version need type: kubeadm")
  .refine((c) => (c.bare ?? 0) <= c.workers + 1, "bare cannot be more than the cluster's nodes (workers + 1)");

type ClusterEntry = string | z.infer<typeof ClusterSpecSchema>;

/** A cluster's name, however the lab wrote it. */
export function clusterName(entry: ClusterEntry): string {
  return typeof entry === "string" ? entry : entry.name;
}

/** The lab's cluster names, in boot order: the kubectl contexts. */
export function clusterNames(lab: { clusters: readonly ClusterEntry[] }): string[] {
  return lab.clusters.map(clusterName);
}

/** Type and workers of every cluster of the lab, by name. */
export function clusterSpecs(lab: { clusters: readonly ClusterEntry[] }): Record<string, ClusterSpec> {
  return Object.fromEntries(
    lab.clusters.map((c) => [
      clusterName(c),
      typeof c === "string"
        ? { type: "k3s" as const, workers: 0 }
        : { type: c.type, workers: c.workers, ...(c.bare ? { bare: c.bare } : {}), ...(c.loadBalancer ? { loadBalancer: true } : {}), ...(c.cni ? { cni: c.cni } : {}), ...(c.vm ? { vm: true } : {}), ...(c.version ? { version: c.version } : {}) },
    ]),
  );
}

/**
 * Room a cluster takes on the machine, in the units LAB_MAX_CLUSTERS counts: a k3s node is 1 (about 600 MB), a
 * kubeadm control plane 2, each worker half a unit, rounded up per cluster. A microVM node holds its memory (2 GB)
 * from boot, so each one is 3 units.
 */
export function clusterUnits(spec: ClusterSpec): number {
  if (spec.vm) return 3 * (1 + spec.workers);
  return Math.ceil((spec.type === "kubeadm" ? 2 : 1) + spec.workers / 2);
}

/** The units of all of a lab's clusters together. */
export function capacityUnits(specs: Record<string, ClusterSpec>): number {
  return Math.max(1, Object.values(specs).reduce((sum, s) => sum + clusterUnits(s), 0));
}

/** True when no node of the cluster is built: the learner runs `kubeadm init` and there is no kubeconfig until then. */
export function isBareCluster(spec: ClusterSpec): boolean {
  return (spec.bare ?? 0) >= spec.workers + 1;
}


/** A named shell script run in the workstation as the learner: a reference solution, or a tempting wrong answer. */
const LabScriptSchema = z.string().trim().min(1);

export const LAB_TYPES = ["build", "fix", "investigate"] as const;
export type LabType = (typeof LAB_TYPES)[number];

export const LabSchema = z
  .strictObject({
    id: KeySchema,
    title: z.string().trim().min(1).max(120),
    summary: z.string().trim().min(1).max(280),
    /** 1: virtual cluster sized (k3s), 2: kubeadm VMs, 3: Linux VM. Phase 2 runs tier 1 only. */
    tier: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
    /**
     * Lesson labs: the target time, shown as a soft goal (the session itself runs for twice as long, 20 minutes at
     * least). Mock exams: the exam timer.
     */
    minutes: z.int().min(5).max(240),
    /** Lesson ids the lab belongs to: it is listed on these lesson pages, under the first lesson's course section. */
    lessons: z.array(KeySchema).max(5).default([]),
    /** What the learner does: builds something, fixes something broken in the seed state, or finds facts out. */
    type: z.enum(LAB_TYPES).optional(),
    /** 1 warm-up (one idea from the lesson), 2 standard (ideas combined, exam-like wording), 3 challenge. */
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
    /** Markdown: the story the goals belong to, in two or three sentences. Shown before and during the lab. */
    scenario: z.string().trim().min(1).max(1200).optional(),
    competencies: z.array(CompetencyRefSchema).min(1),
    docs: z.array(DocLinkSchema).default([]),
    /**
     * Clusters to boot, 1 to 3. Each is a kubectl context on the workstation; with more than one, every task
     * names its cluster and the learner switches context per task, as in the exams. An entry is a name (one k3s
     * node) or `{ name, type, workers }` for a kubeadm cluster or worker nodes.
     */
    clusters: z.array(z.union([ClusterNameSchema, ClusterSpecSchema])).min(1).max(3).default(["k8s"]),
    /** Container images the tasks need, loaded into every cluster before the learner starts. */
    images: z.array(z.string().regex(/^[a-z0-9./_:-]+$/, "must be an image reference")).default([]),
    /**
     * The starting state as Kubernetes manifests (one YAML stream), applied to the first cluster with cluster-admin
     * rights before the clock starts and before `setup` runs.
     */
    seed: z.string().trim().min(1).optional(),
    /**
     * Shell run once in the grader with cluster-admin rights before the terminal opens, after `seed`: for what
     * manifests cannot express (waiting for a rollout, breaking something on purpose). Every cluster is a
     * context (`kubectl --context <name>`); the first one is the current context.
     */
    setup: z.string().trim().min(1).optional(),
    /**
     * Shell run once on the workstation as the learner ("candidate", in their home folder) after `setup`, before the
     * clock starts: for the files a task starts from (a Kustomize folder, a values file, a broken manifest).
     */
    workstationSetup: z.string().trim().min(1).optional(),
    /** Reference solution, run in the workstation by the self-test, shown to the learner after the lab. */
    solution: LabScriptSchema.optional(),
    /**
     * Several reference solutions instead of one `solution`, when there is more than one real way to reach the goals.
     * The self-test proves every one passes every check; the learner sees them all after the lab.
     */
    solutions: z.array(z.strictObject({ title: z.string().trim().min(1).max(120), script: LabScriptSchema })).min(1).max(4).optional(),
    /**
     * Tempting wrong answers. The self-test runs each on a fresh cluster and expects the check named in `fails` to
     * fail, which proves the checks reject it. Never shown to the learner.
     */
    wrong: z.array(z.strictObject({ title: z.string().trim().min(1).max(120), fails: KeySchema, script: LabScriptSchema })).max(6).default([]),
    tasks: z.array(LabTaskSchema).min(1),
    /** Mock exams only: the pass mark in percent (66 for CKA and CKAD, 67 for CKS). */
    passPercent: z.int().min(1).max(100).optional(),
    mock: z.boolean().default(false),
  })
  .superRefine((lab, ctx) => {
    const total = lab.tasks.reduce((sum, t) => sum + t.weight, 0);
    if (total !== 100) ctx.addIssue({ code: "custom", path: ["tasks"], message: `task weights must add up to 100, they add up to ${total}` });
    const taskIds = lab.tasks.map((t) => t.id);
    if (new Set(taskIds).size !== taskIds.length) ctx.addIssue({ code: "custom", path: ["tasks"], message: "duplicate task id" });
    const checkIds = lab.tasks.flatMap((t) => t.checks.map((c) => c.id));
    if (new Set(checkIds).size !== checkIds.length) ctx.addIssue({ code: "custom", path: ["tasks"], message: "duplicate check id" });
    const names = clusterNames(lab);
    if (new Set(names).size !== names.length) ctx.addIssue({ code: "custom", path: ["clusters"], message: "duplicate cluster name" });
    if (Boolean(lab.solution) === Boolean(lab.solutions)) {
      ctx.addIssue({ code: "custom", path: ["solutions"], message: "a lab needs exactly one of solution or solutions" });
    }
    if (new Set(lab.lessons).size !== lab.lessons.length) ctx.addIssue({ code: "custom", path: ["lessons"], message: "duplicate lesson id" });
    lab.wrong.forEach((w, i) => {
      if (!checkIds.includes(w.fails)) ctx.addIssue({ code: "custom", path: ["wrong", i, "fails"], message: `"${w.fails}" is not a check of this lab` });
    });
    lab.tasks.forEach((t, i) => {
      if (Boolean(t.body) === Boolean(t.goal)) {
        ctx.addIssue({ code: "custom", path: ["tasks", i, "goal"], message: "a task needs exactly one of goal or body" });
      }
      if (t.checks.every((c) => c.guard)) {
        ctx.addIssue({ code: "custom", path: ["tasks", i, "checks"], message: "a task needs at least one check that is not a guard" });
      }
      if (t.cluster !== undefined && !names.includes(t.cluster)) {
        ctx.addIssue({ code: "custom", path: ["tasks", i, "cluster"], message: `"${t.cluster}" is not one of the lab's clusters (${names.join(", ")})` });
      }
      if (t.cluster === undefined && names.length > 1) {
        ctx.addIssue({ code: "custom", path: ["tasks", i, "cluster"], message: "required when the lab has more than one cluster" });
      }
    });
  });

/**
 * Multiple-choice mock exams for the knowledge certs (KCNA, KCSA, CGOA and the like). One YAML file per mock under
 * content/mocks with `format: multiple-choice`. A mock either lists its questions, or (the default) draws
 * `questionCount` questions from the cert's published bank at the start of each attempt, spread over the domains by
 * their exam weight. Timed, no feedback until the learner submits, then a score per domain against the pass mark.
 */
export const QuizMockSchema = z
  .strictObject({
    format: z.literal("multiple-choice"),
    id: KeySchema,
    title: z.string().trim().min(1).max(120),
    summary: z.string().trim().min(1).max(280),
    /** The cert code, upper case (KCNA). Its questions are the pool. */
    cert: z.string().regex(/^[A-Z][A-Z0-9]{1,7}$/, "must be a cert code such as KCNA"),
    /** The exam timer. */
    minutes: z.int().min(5).max(240),
    /** Questions per attempt (60 in the real KCNA and KCSA). With a fixed list, at most the list's length. */
    questionCount: z.int().min(1).max(120),
    /** Pass mark in percent (75 for KCNA and KCSA). */
    passPercent: z.int().min(1).max(100),
    /** A fixed list of question ids, asked in a shuffled order. Leave out to draw from the bank by domain weight. */
    questions: z.array(KeySchema).min(1).optional(),
    mock: z.boolean().default(false),
  })
  .superRefine((m, ctx) => {
    if (m.questions && new Set(m.questions).size !== m.questions.length) ctx.addIssue({ code: "custom", path: ["questions"], message: "duplicate question id" });
    if (m.questions && m.questionCount > m.questions.length) {
      ctx.addIssue({ code: "custom", path: ["questionCount"], message: `is more than the ${m.questions.length} listed questions` });
    }
  });

export type QuizMockInput = z.infer<typeof QuizMockSchema>;

/** How hard a mock exam task is: "normal" is pitched like the real exam, "difficult" a step harder. */
export const MOCK_DIFFICULTIES = ["normal", "difficult"] as const;
export type MockDifficulty = (typeof MOCK_DIFFICULTIES)[number];

/**
 * Placeholders a mock task's text and scripts may use, replaced when the task is put into an exam: the cluster
 * (kubectl context) it runs on, and that cluster's node names (which carry the cluster's name when an exam boots
 * several clusters).
 */
export const MOCK_TASK_PLACEHOLDERS = ["{{cluster}}", "{{controlplane}}", "{{node01}}", "{{node02}}"] as const;

/**
 * One task of a cert's mock exam pool. One YAML file per task under content/mocks/<cert>/tasks with `format: task`.
 * Configurable mock exams draw their tasks from the pool by domain (from the task's competency), difficulty and
 * count, so a task stands on its own: its own setup, solution and checks, and its own namespaces and object names,
 * because tasks that are not `exclusive` share one cluster with the other tasks of the exam.
 */
export const MockTaskSchema = z
  .strictObject({
    format: z.literal("task"),
    id: KeySchema,
    title: z.string().trim().min(1).max(120),
    /** The competency the task tests; its domain is the pool the task belongs to and groups the score. */
    competency: CompetencyRefSchema,
    difficulty: z.enum(MOCK_DIFFICULTIES),
    /** The task's worth in points, like the percentages the real exam shows next to each task (4 to 13 in the CKA). */
    points: z.int().min(1).max(20),
    /** Minutes an exam-ready candidate needs: the per-task timer and the suggested exam length come from it. */
    minutes: z.int().min(1).max(30),
    /**
     * The cluster the task needs: one k3s node unless it says otherwise. Tasks that share a cluster run on the
     * largest cluster any of them needs, so a shared task must not depend on node names or the node count.
     */
    cluster: z
      .strictObject({ type: z.enum(CLUSTER_TYPES).default("k3s"), workers: z.int().min(0).max(2).default(0) })
      .default({ type: "k3s", workers: 0 }),
    /**
     * True when the task changes or breaks something cluster-wide (nodes, the control plane, kubelet, the default
     * StorageClass): it gets a cluster of its own. An exam has at most two of these.
     */
    exclusive: z.boolean().default(false),
    images: z.array(z.string().regex(/^[a-z0-9./_:-]+$/, "must be an image reference")).default([]),
    /** Shell run in the grader before the exam starts, with the task's cluster as the current context. */
    setup: z.string().trim().min(1).optional(),
    /** Shell run on the workstation as the learner before the exam starts: files the task starts from (keep them in a folder named after the task). */
    workstationSetup: z.string().trim().min(1).optional(),
    solution: LabScriptSchema.optional(),
    solutions: z.array(z.strictObject({ title: z.string().trim().min(1).max(120), script: LabScriptSchema })).min(1).max(4).optional(),
    wrong: z.array(z.strictObject({ title: z.string().trim().min(1).max(120), fails: KeySchema, script: LabScriptSchema })).max(6).default([]),
    /** Markdown task text, written like an exam task. */
    body: z.string().trim().min(1),
    /** Shown only when the learner turns hints on in the exam setup. Using one is recorded. */
    hints: z.array(z.string().trim().min(1)).max(3).default([]),
    /** The doc page that covers the task: linked from the results page when the task is missed. */
    doc: DocLinkSchema.optional(),
    /** Extra doc pages for the exam's docs pane. */
    docs: z.array(DocLinkSchema).default([]),
    checks: z.array(LabCheckSchema).min(1),
    mock: z.boolean().default(false),
  })
  .superRefine((t, ctx) => {
    const checkIds = t.checks.map((c) => c.id);
    if (new Set(checkIds).size !== checkIds.length) ctx.addIssue({ code: "custom", path: ["checks"], message: "duplicate check id" });
    if (t.checks.every((c) => c.guard)) ctx.addIssue({ code: "custom", path: ["checks"], message: "a task needs at least one check that is not a guard" });
    if (Boolean(t.solution) === Boolean(t.solutions)) ctx.addIssue({ code: "custom", path: ["solutions"], message: "a task needs exactly one of solution or solutions" });
    t.wrong.forEach((w, i) => {
      if (!checkIds.includes(w.fails)) ctx.addIssue({ code: "custom", path: ["wrong", i, "fails"], message: `"${w.fails}" is not a check of this task` });
    });
    if (t.cluster.workers < 2 && /\{\{node02\}\}/.test(JSON.stringify(t))) {
      ctx.addIssue({ code: "custom", path: ["cluster", "workers"], message: "{{node02}} needs a cluster with 2 workers" });
    }
    if (t.cluster.workers < 1 && /\{\{node01\}\}/.test(JSON.stringify(t))) {
      ctx.addIssue({ code: "custom", path: ["cluster", "workers"], message: "{{node01}} needs a cluster with a worker" });
    }
    if (!t.exclusive && /\{\{(controlplane|node0[12])\}\}/.test(JSON.stringify(t))) {
      ctx.addIssue({ code: "custom", path: ["exclusive"], message: "a task that names nodes changes or reads them: mark it exclusive so it gets its own cluster" });
    }
  });

export type MockTaskInput = z.infer<typeof MockTaskSchema>;

export interface MockTask extends MockTaskInput {
  cert: string;
  /** The domain key, from the competency (cka/<domain>/<competency>). */
  domain: string;
  file: string;
  hash: string;
}

/** True for a file under content/mocks that is one task of a mock exam pool (it says `format: task`). */
export function isMockTaskFile(raw: unknown): boolean {
  return typeof raw === "object" && raw !== null && (raw as Record<string, unknown>).format === "task";
}


/** The columns of the mock_task table for a pool task. */
export function mockTaskColumns(t: MockTask) {
  return {
    certCode: t.cert,
    domain: t.domain,
    competency: t.competency,
    difficulty: t.difficulty,
    title: t.title,
    points: t.points,
    minutes: t.minutes,
    clusterSpec: { type: t.cluster.type, workers: t.cluster.workers },
    exclusive: t.exclusive,
    images: t.images,
    setup: t.setup ?? null,
    workstationSetup: t.workstationSetup ?? null,
    solutions: labSolutions(t),
    wrong: t.wrong,
    body: t.body,
    hints: t.hints,
    doc: t.doc ?? null,
    docs: t.docs,
    checks: t.checks,
    mock: t.mock,
    file: t.file,
    contentHash: t.hash,
  };
}

/**
 * A pool task as a lab of one task on its own cluster, for the lab self-test: the reference solution must pass every
 * check and each wrong answer must fail its check, as for labs.
 */
export function mockTaskAsLab(t: MockTask): Lab {
  const cluster = "k8s";
  const nodes = clusterNodeNames(cluster, t.cluster, 1);
  const fill = (s: string) => fillPlaceholders(s, { cluster, nodes });
  const lab: Lab = {
    id: t.id,
    title: t.title,
    summary: `Mock exam pool task (${t.difficulty}).`,
    tier: 1,
    minutes: Math.max(5, t.minutes),
    lessons: [],
    competencies: [t.competency],
    docs: t.docs,
    clusters: t.cluster.type === "k3s" && t.cluster.workers === 0 ? [cluster] : [{ name: cluster, type: t.cluster.type, workers: t.cluster.workers }],
    images: t.images,
    ...(t.setup ? { setup: fill(t.setup) } : {}),
    ...(t.workstationSetup ? { workstationSetup: fill(t.workstationSetup) } : {}),
    ...(t.solution ? { solution: fill(t.solution) } : {}),
    ...(t.solutions ? { solutions: t.solutions.map((s) => ({ ...s, script: fill(s.script) })) } : {}),
    wrong: t.wrong.map((w) => ({ ...w, script: fill(w.script) })),
    tasks: [
      {
        id: "task",
        title: t.title,
        weight: 100,
        body: fill(t.body),
        hints: t.hints.map(fill),
        competency: t.competency,
        ...(t.doc ? { doc: t.doc } : {}),
        checks: t.checks.map((c) => JSON.parse(fill(JSON.stringify(c))) as LabCheck),
      },
    ],
    mock: t.mock,
    kind: "mock",
    cert: t.cert,
    file: t.file,
    hash: t.hash,
  };
  return lab;
}

export type LabInput = z.infer<typeof LabSchema>;

/** A task's text, whichever field holds it. */
export function taskText(task: { goal?: string | undefined; body?: string | undefined }): string {
  return task.goal ?? task.body ?? "";
}

/**
 * The columns of the lab table that come straight from a lab definition; the ingest, the admin editor and the
 * self-test all build their rows from this.
 */
export function labColumns(l: LabInput) {
  const solutions = labSolutions(l);
  const names = clusterNames(l);
  const specs = clusterSpecs(l);
  return {
    title: l.title,
    summary: l.summary,
    tier: l.tier,
    minutes: l.minutes,
    docs: l.docs,
    clusters: names,
    clusterSpecs: specs,
    capacityUnits: capacityUnits(specs),
    images: l.images,
    seed: l.seed ?? null,
    setup: l.setup ?? null,
    workstationSetup: l.workstationSetup ?? null,
    solution: solutions[0]?.script ?? "",
    solutions: l.solutions ?? [],
    wrong: l.wrong,
    lessons: l.lessons,
    labType: l.type ?? null,
    level: l.level ?? null,
    scenario: l.scenario ?? null,
    tasks: l.tasks.map((t) => ({ ...t, body: taskText(t), cluster: t.cluster ?? names[0]! })),
    competencyRefs: l.competencies,
    passPercent: l.passPercent ?? null,
    mock: l.mock,
  };
}

/** A lab's reference solutions as a list: the named ones, or the single `solution` under a default title. */
export function labSolutions(lab: Pick<LabInput, "solution" | "solutions">): { title: string; script: string }[] {
  return lab.solutions ?? (lab.solution ? [{ title: "Reference solution", script: lab.solution }] : []);
}
export type LabTask = z.infer<typeof LabTaskSchema>;
export type LabCheck = z.infer<typeof LabCheckSchema>;

export type DocLink = z.infer<typeof DocLinkSchema>;
export type QuestionInput = z.infer<typeof QuestionSchema>;

export interface Lesson extends z.infer<typeof LessonFrontMatterSchema> {
  /** Cert code of the first competency: the cert the lesson belongs to. */
  cert: string;
  /** MDX body without the front matter. */
  body: string;
  /** Path relative to content/. */
  file: string;
  hash: string;
}

/** One section of a cert's course outline (sections.yaml), with the lessons that name it, in file order. */
export interface LessonSection {
  cert: string;
  key: string;
  title: string;
  /** 0-based position within the cert's outline. */
  position: number;
  /** Ids of the lessons whose front matter names this section, in file order. Empty for a section not written yet. */
  lessonIds: string[];
  file: string;
}

export interface Question extends QuestionInput {
  cert: string;
  mock: boolean;
  file: string;
  hash: string;
}

export interface Lab extends LabInput {
  /** "lab" for files under content/labs, "mock" for practical mock exams under content/mocks. */
  kind: "lab" | "mock";
  cert: string;
  file: string;
  hash: string;
}

export interface QuizMock extends QuizMockInput {
  file: string;
  hash: string;
}

export interface Content {
  lessons: Lesson[];
  lessonSections: LessonSection[];
  questions: Question[];
  labs: Lab[];
  quizMocks: QuizMock[];
  /** The mock exam task pools of every cert (content/mocks/<cert>/tasks). */
  mockTasks: MockTask[];
}

export class ContentError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Content is invalid:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "ContentError";
  }
}

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/**
 * File order with numbers compared as numbers, so "100-x.mdx" comes after "99-x.mdx" (plain string order would put
 * it between "10-" and "11-"). Lessons are numbered in this order.
 */
export function compareFileOrder(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}

async function walk(dir: string, ext: RegExp): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries.sort((a, b) => compareFileOrder(a.name, b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full, ext)));
    else if (ext.test(entry.name)) files.push(full);
  }
  return files;
}

function hashOf(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
}

function certOf(ref: string): string {
  return (ref.split("/")[0] ?? "").toUpperCase();
}

export interface LoadContentOptions {
  /** Also load the test fixture set (TEST_FIXTURES_DIR). Tests only; default false. */
  testFixtures?: boolean;
}

/** Loads and validates lessons, question banks and labs against the curriculum. Throws ContentError listing every problem. */
export async function loadContent(curriculum: Curriculum, opts: LoadContentOptions = {}): Promise<Content> {
  const roots = [curriculum.contentDir, ...(opts.testFixtures ? [TEST_FIXTURES_DIR] : [])];
  /** Every matching file under <root>/<kind> for each root: real content first, then the fixtures. */
  const walkAll = async (kind: string, ext: RegExp) => (await Promise.all(roots.map((r) => walk(path.join(r, kind), ext)))).flat();
  const problems: string[] = [];
  const lessons: Lesson[] = [];
  const questions: Question[] = [];
  const labs: Lab[] = [];
  const quizMocks: QuizMock[] = [];
  const mockTasks: MockTask[] = [];
  const rel = (full: string) =>
    full.startsWith(TEST_FIXTURES_DIR + path.sep)
      ? `test-fixtures/${path.relative(TEST_FIXTURES_DIR, full).split(path.sep).join("/")}`
      : path.relative(curriculum.contentDir, full).split(path.sep).join("/");
  const checkRefs = (file: string, where: string, refs: string[]) => {
    for (const ref of refs) {
      if (!curriculum.competencies.has(ref)) problems.push(`${file}: ${where}: unknown competency "${ref}"`);
    }
  };

  const lessonIds = new Set<string>();
  for (const full of await walkAll("lessons", /\.mdx$/)) {
    const file = rel(full);
    const text = await readFile(full, "utf8");
    const fm = FRONT_MATTER.exec(text);
    if (!fm) {
      problems.push(`${file}: missing YAML front matter`);
      continue;
    }
    const parsed = LessonFrontMatterSchema.safeParse(parse(fm[1] ?? ""));
    if (!parsed.success) {
      problems.push(...parsed.error.issues.map((i) => `${file}: ${i.path.join(".") || "(front matter)"}: ${i.message}`));
      continue;
    }
    const meta = parsed.data;
    if (lessonIds.has(meta.id)) problems.push(`${file}: duplicate lesson id ${meta.id}`);
    lessonIds.add(meta.id);
    checkRefs(file, "competencies", meta.competencies);
    if (meta.mock && !file.includes("/sample/")) problems.push(`${file}: mock lessons belong under a sample/ folder`);
    if (!meta.mock && file.includes("/sample/")) problems.push(`${file}: files under sample/ must set mock: true`);
    const body = text.slice(fm[0].length).trim();
    if (body.length === 0) problems.push(`${file}: empty lesson body`);
    problems.push(...lessonMediaProblems({ ...meta, body }).map((p) => `${file}: ${p}`));
    const cert = certOf(meta.competencies[0]!);
    lessons.push({ ...meta, cert, body, file, hash: hashOf({ meta, body }) });
  }

  const lessonSections = await loadLessonSections(await walkAll("lessons", /^sections\.ya?ml$/), rel, lessons, problems);

  const questionIds = new Set<string>();
  for (const full of await walkAll("questions", /\.ya?ml$/)) {
    const file = rel(full);
    let raw: unknown;
    try {
      raw = parse(await readFile(full, "utf8"));
    } catch (err) {
      problems.push(`${file}: YAML parse error: ${(err as Error).message}`);
      continue;
    }
    const parsed = QuestionBankSchema.safeParse(raw);
    if (!parsed.success) {
      problems.push(...parsed.error.issues.map((i) => `${file}: ${i.path.join(".") || "(root)"}: ${i.message}`));
      continue;
    }
    const bank = parsed.data;
    if (bank.mock && !file.includes("/sample/")) problems.push(`${file}: mock question banks belong under a sample/ folder`);
    if (!bank.mock && file.includes("/sample/")) problems.push(`${file}: files under sample/ must set mock: true`);
    for (const [i, q] of bank.questions.entries()) {
      if (questionIds.has(q.id)) problems.push(`${file}: questions.${i}: duplicate question id ${q.id}`);
      questionIds.add(q.id);
      checkRefs(file, `questions.${i}.competencies`, q.competencies);
      const item = { ...q, lesson: q.lesson ?? bank.lesson };
      if (item.lesson === undefined) delete item.lesson;
      questions.push({ ...item, cert: certOf(q.competencies[0]!), mock: bank.mock, file, hash: hashOf(item) });
      if (item.lesson !== undefined) {
        const target = lessons.find((l) => l.id === item.lesson);
        const where = q.lesson !== undefined ? `questions.${i}.lesson` : "lesson";
        if (!target) problems.push(`${file}: ${where}: unknown lesson "${item.lesson}"`);
        else if (target.cert !== certOf(q.competencies[0]!)) {
          problems.push(`${file}: questions.${i}: "${q.id}" is a ${certOf(q.competencies[0]!)} question but lesson "${item.lesson}" is ${target.cert}`);
        }
      }
    }
  }

  // Labs and practical mock exams share one format and one table: a mock exam is a long lab with a pass mark,
  // tasks tagged with a competency each, and no hints (see content/README.md).
  const labIds = new Set<string>();
  const quizMockFiles: { m: QuizMockInput; file: string }[] = [];
  const labFiles = [
    ...(await walkAll("labs", /\.ya?ml$/)).map((full) => ({ full, kind: "lab" as const })),
    ...(await walkAll("mocks", /\.ya?ml$/)).map((full) => ({ full, kind: "mock" as const })),
  ];
  for (const { full, kind } of labFiles) {
    const file = rel(full);
    let raw: unknown;
    try {
      raw = parse(await readFile(full, "utf8"));
    } catch (err) {
      problems.push(`${file}: YAML parse error: ${(err as Error).message}`);
      continue;
    }
    if (kind === "mock" && isMockTaskFile(raw)) {
      const mt = MockTaskSchema.safeParse(raw);
      if (!mt.success) {
        problems.push(...mt.error.issues.map((i) => `${file}: ${i.path.join(".") || "(root)"}: ${i.message}`));
        continue;
      }
      const t = mt.data;
      if (labIds.has(t.id)) problems.push(`${file}: duplicate mock task, mock or lab id ${t.id}`);
      labIds.add(t.id);
      checkRefs(file, "competency", [t.competency]);
      if (t.mock && !file.includes("/sample/")) problems.push(`${file}: mock tasks marked mock belong under a sample/ folder`);
      if (!t.mock && file.includes("/sample/")) problems.push(`${file}: files under sample/ must set mock: true`);
      mockTasks.push({ ...t, cert: certOf(t.competency), domain: t.competency.split("/")[1]!, file, hash: hashOf(t) });
      continue;
    }
    if (kind === "mock" && isQuizMockFile(raw)) {
      const qm = QuizMockSchema.safeParse(raw);
      if (!qm.success) {
        problems.push(...qm.error.issues.map((i) => `${file}: ${i.path.join(".") || "(root)"}: ${i.message}`));
        continue;
      }
      const m = qm.data;
      if (labIds.has(m.id)) problems.push(`${file}: duplicate mock or lab id ${m.id}`);
      labIds.add(m.id);
      problems.push(...quizMockProblems(m, curriculum).map((p) => `${file}: ${p}`));
      if (m.mock && !file.includes("/sample/")) problems.push(`${file}: mock exams marked mock belong under a sample/ folder`);
      if (!m.mock && file.includes("/sample/")) problems.push(`${file}: files under sample/ must set mock: true`);
      quizMockFiles.push({ m, file });
      continue;
    }
    const parsed = LabSchema.safeParse(raw);
    if (!parsed.success) {
      problems.push(...parsed.error.issues.map((i) => `${file}: ${i.path.join(".") || "(root)"}: ${i.message}`));
      continue;
    }
    const lab = parsed.data;
    if (labIds.has(lab.id)) problems.push(`${file}: duplicate lab id ${lab.id}`);
    labIds.add(lab.id);
    checkRefs(file, "competencies", lab.competencies);
    if (lab.mock && !file.includes("/sample/")) problems.push(`${file}: mock labs belong under a sample/ folder`);
    if (!lab.mock && file.includes("/sample/")) problems.push(`${file}: files under sample/ must set mock: true`);
    if (kind === "mock") problems.push(...mockProblems(lab).map((p) => `${file}: ${p}`));
    else if (lab.passPercent !== undefined) problems.push(`${file}: passPercent: only mock exams (content/mocks) have a pass mark`);
    lab.tasks.forEach((t, i) => t.competency && checkRefs(file, `tasks.${i}.competency`, [t.competency]));
    const labCert = certOf(lab.competencies[0]!);
    lab.lessons.forEach((id, i) => {
      const lesson = lessons.find((l) => l.id === id);
      if (!lesson) problems.push(`${file}: lessons.${i}: unknown lesson "${id}"`);
      else if (lesson.cert !== labCert) problems.push(`${file}: lessons.${i}: "${id}" is a ${lesson.cert} lesson, but the lab is ${labCert}`);
    });
    labs.push({ ...lab, kind, cert: certOf(lab.competencies[0]!), file, hash: hashOf(lab) });
  }

  // Fixed question lists must name questions of the mock's cert (checked once every bank is loaded).
  const questionCert = new Map(questions.map((q) => [q.id, q.cert]));
  for (const { m, file } of quizMockFiles) {
    m.questions?.forEach((id, i) => {
      const cert = questionCert.get(id);
      if (!questionIds.has(id)) problems.push(`${file}: questions.${i}: unknown question "${id}"`);
      else if (cert !== undefined && cert !== m.cert) problems.push(`${file}: questions.${i}: "${id}" is a ${cert} question, not ${m.cert}`);
    });
    quizMocks.push({ ...m, file, hash: hashOf(m) });
  }

  if (problems.length > 0) throw new ContentError(problems);
  return { lessons, lessonSections, questions, labs, quizMocks, mockTasks };
}

/**
 * Reads every lessons/<cert>/sections.yaml and builds the outline from the lessons' `section` front matter: every lesson
 * of a cert with a sections file (sample lessons aside) names a section declared there, and sections follow file order
 * (no lesson file sits in an earlier section than the file before it), so lesson numbers match file numbers.
 */
async function loadLessonSections(files: string[], rel: (full: string) => string, lessons: Lesson[], problems: string[]): Promise<LessonSection[]> {
  const out: LessonSection[] = [];
  const certs = new Set<string>();
  // Certs with a sections file, valid or not, by folder: a broken file is reported once, not on every lesson.
  const withFile = new Set(files.map((full) => path.basename(path.dirname(full)).toUpperCase()));
  for (const full of files) {
    const file = rel(full);
    let raw: unknown;
    try {
      raw = parse(await readFile(full, "utf8"));
    } catch (err) {
      problems.push(`${file}: YAML parse error: ${(err as Error).message}`);
      continue;
    }
    const parsed = LessonSectionsFileSchema.safeParse(raw);
    if (!parsed.success) {
      problems.push(...parsed.error.issues.map((i) => `${file}: ${i.path.join(".") || "(root)"}: ${i.message}`));
      continue;
    }
    const { cert, sections } = parsed.data;
    if (certs.has(cert)) problems.push(`${file}: a second sections file for ${cert}`);
    certs.add(cert);
    const position = new Map<string, number>();
    sections.forEach((s, i) => {
      if (position.has(s.key)) problems.push(`${file}: sections.${i}: duplicate section key ${s.key}`);
      else position.set(s.key, i);
    });
    const lessonIds = sections.map(() => [] as string[]);
    const own = lessons.filter((l) => l.cert === cert && !l.mock).sort((a, b) => compareFileOrder(a.file, b.file));
    let previous: Lesson | undefined;
    for (const l of own) {
      if (l.section === undefined) {
        problems.push(`${l.file}: section: required; name one of the ${cert} sections in ${file} (${[...position.keys()].join(", ")})`);
        continue;
      }
      const at = position.get(l.section);
      if (at === undefined) {
        problems.push(`${l.file}: section: unknown section "${l.section}"; ${file} declares ${[...position.keys()].join(", ")}`);
        continue;
      }
      if (previous !== undefined && at < position.get(previous.section!)!) {
        problems.push(
          `${l.file}: section: "${l.section}" comes before "${previous.section}" (${previous.file}) in ${file}; lessons are numbered in file order, so renumber the file or fix its section`,
        );
      }
      lessonIds[at]!.push(l.id);
      previous = l;
    }
    sections.forEach((s, i) => out.push({ cert, key: s.key, title: s.title, position: i, lessonIds: lessonIds[i]!, file }));
  }
  for (const l of lessons) {
    if (l.section !== undefined && !withFile.has(l.cert)) problems.push(`${l.file}: section: ${l.cert} has no lessons/${l.cert.toLowerCase()}/sections.yaml`);
  }
  return out;
}

/** True for a file under content/mocks in the multiple-choice format (it says `format: multiple-choice`). */
export function isQuizMockFile(raw: unknown): boolean {
  return typeof raw === "object" && raw !== null && (raw as Record<string, unknown>).format === "multiple-choice";
}

/** Rules for a multiple-choice mock that need the curriculum. Exported for tests and the editor. */
export function quizMockProblems(m: QuizMockInput, curriculum: { certs: ReadonlyMap<string, { examStyle: string }> }): string[] {
  const cert = curriculum.certs.get(m.cert);
  if (!cert) return [`cert: unknown cert "${m.cert}"`];
  if (cert.examStyle !== "multiple-choice") return [`cert: ${m.cert} is a hands-on exam; write a practical mock exam for it instead`];
  return [];
}

/** Extra rules for practical mock exams, on top of the lab format. Exported for tests. */
export function mockProblems(lab: LabInput): string[] {
  const problems: string[] = [];
  if (lab.passPercent === undefined) problems.push("passPercent: required for a mock exam");
  if (lab.minutes < 30) problems.push("minutes: a mock exam lasts at least 30 minutes");
  if (lab.tasks.length < 4) problems.push("tasks: a mock exam has at least 4 tasks");
  const cert = (lab.competencies[0] ?? "").split("/")[0];
  lab.tasks.forEach((t, i) => {
    if (t.hints.length > 0) problems.push(`tasks.${i}.hints: mock exams have no hints, as in the real exam`);
    if (!t.competency) problems.push(`tasks.${i}.competency: required in a mock exam (it decides the score per domain)`);
    else if (t.competency.split("/")[0] !== cert) problems.push(`tasks.${i}.competency: must belong to the mock's cert (${cert})`);
  });
  return problems;
}

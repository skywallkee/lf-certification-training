import { sql } from "drizzle-orm";
import type { MockExamConfig } from "../custom-mock.ts";
import type { Diagrams, Video } from "../lesson-media.ts";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Curriculum and content tables, loaded from content/ by the ingest job. The web app reads them;
 * nothing but the ingest job writes them. Lessons and questions reference competency.ref by value
 * (not by foreign key) so a curriculum revision never cascades into content.
 */

export const examStyle = pgEnum("exam_style", ["performance", "multiple-choice"]);
export const verification = pgEnum("curriculum_verification", ["text", "visual", "pending"]);

export const certification = pgTable("certification", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  examStyle: examStyle("exam_style").notNull(),
  durationMinutes: integer("duration_minutes"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const program = pgTable("program", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  sourceUrl: text("source_url").notNull(),
});

export const programMember = pgTable(
  "program_member",
  {
    programKey: text("program_key")
      .notNull()
      .references(() => program.key, { onDelete: "cascade" }),
    certCode: text("cert_code")
      .notNull()
      .references(() => certification.code),
    requiredFrom: date("required_from"),
    retiredAt: date("retired_at"),
  },
  (t) => [primaryKey({ columns: [t.programKey, t.certCode] })],
);

/** One row per distinct curriculum content of a cert. Old versions stay so past attempts keep their context. */
export const curriculumVersion = pgTable(
  "curriculum_version",
  {
    /** `<CODE>:<first 16 hex chars of the content hash>`. */
    id: text("id").primaryKey(),
    certCode: text("cert_code")
      .notNull()
      .references(() => certification.code),
    version: text("version"),
    sourceUrl: text("source_url").notNull(),
    sourceCommit: text("source_commit"),
    sourceBlobSha: text("source_blob_sha"),
    retrievedAt: date("retrieved_at").notNull(),
    effectiveFrom: date("effective_from"),
    verification: verification("verification").notNull(),
    contentHash: text("content_hash").notNull(),
    isCurrent: boolean("is_current").notNull().default(false),
    loadedAt: timestamp("loaded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("curriculum_version_cert_idx").on(t.certCode),
    uniqueIndex("curriculum_version_one_current_idx").on(t.certCode).where(sql`${t.isCurrent}`),
  ],
);

export const domain = pgTable(
  "domain",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    versionId: text("version_id")
      .notNull()
      .references(() => curriculumVersion.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    weight: integer("weight").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [uniqueIndex("domain_version_key_idx").on(t.versionId, t.key)],
);

export const competency = pgTable(
  "competency",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    domainId: integer("domain_id")
      .notNull()
      .references(() => domain.id, { onDelete: "cascade" }),
    /** Stable id used to tag content: `<cert>/<domain>/<competency>`. */
    ref: text("ref").notNull(),
    statement: text("statement").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [uniqueIndex("competency_domain_ref_idx").on(t.domainId, t.ref), index("competency_ref_idx").on(t.ref)],
);

export interface DocLinkJson {
  title: string;
  url: string;
}

export interface QuestionOptionJson {
  id: string;
  text: string;
  correct: boolean;
}

/** MDX lessons, one row per file in content/lessons. Keyed by the lesson's stable id. */
export const lesson = pgTable(
  "lesson",
  {
    id: text("id").primaryKey(),
    certCode: text("cert_code")
      .notNull()
      .references(() => certification.code),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    minutes: integer("minutes").notNull(),
    body: text("body").notNull(),
    docs: jsonb("docs").$type<DocLinkJson[]>().notNull(),
    /** Diagrams placed in the body with <Diagram id>, keyed by id (lesson-media.ts). */
    diagrams: jsonb("diagrams").$type<Diagrams>().notNull().default({}),
    /** The narrated lesson video, or null when the lesson has none (lesson-media.ts). */
    video: jsonb("video").$type<Video>(),
    competencyRefs: text("competency_refs").array().notNull(),
    mock: boolean("mock").notNull().default(false),
    /** The course section the front matter names (a key of lesson_section), or null. Kept so editor exports keep it. */
    section: text("section"),
    /** "file": loaded from content/ by the ingest. "app": created or edited in the admin editor; the ingest leaves it alone. */
    origin: text("origin").$type<"file" | "app">().notNull().default("file"),
    /** Drafts are hidden from learners until an admin publishes them. Ingested items are always published. */
    published: boolean("published").notNull().default(true),
    file: text("file").notNull(),
    contentHash: text("content_hash").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lesson_cert_idx").on(t.certCode), index("lesson_refs_idx").using("gin", t.competencyRefs)],
);

/**
 * A cert's course outline, one row per section of content/lessons/<cert>/sections.yaml, with the ids of the lessons
 * whose front matter names it. Replaced on every ingest.
 */
export const lessonSection = pgTable(
  "lesson_section",
  {
    certCode: text("cert_code")
      .notNull()
      .references(() => certification.code),
    key: text("key").notNull(),
    title: text("title").notNull(),
    position: integer("position").notNull(),
    /** Lesson ids in course order. Ids of lessons that no longer exist are skipped by the app. */
    lessonIds: text("lesson_ids").array().notNull(),
    file: text("file").notNull(),
  },
  (t) => [primaryKey({ columns: [t.certCode, t.key] })],
);

export const questionKind = pgEnum("question_kind", ["single", "multiple"]);

/** Multiple-choice questions, one row per item in content/questions. Keyed by the question's stable id. */
export const question = pgTable(
  "question",
  {
    id: text("id").primaryKey(),
    certCode: text("cert_code")
      .notNull()
      .references(() => certification.code),
    kind: questionKind("kind").notNull(),
    stem: text("stem").notNull(),
    options: jsonb("options").$type<QuestionOptionJson[]>().notNull(),
    explanation: text("explanation").notNull(),
    sourceTitle: text("source_title").notNull(),
    sourceUrl: text("source_url").notNull(),
    competencyRefs: text("competency_refs").array().notNull(),
    /** The lesson whose end-of-lesson quiz asks this question, or null. A lesson id by value, like competency refs. */
    lessonId: text("lesson_id"),
    mock: boolean("mock").notNull().default(false),
    knownIssue: text("known_issue"),
    /** "file": loaded from content/ by the ingest. "app": created or edited in the admin editor; the ingest leaves it alone. */
    origin: text("origin").$type<"file" | "app">().notNull().default("file"),
    /** Drafts are hidden from learners until an admin publishes them. Ingested items are always published. */
    published: boolean("published").notNull().default(true),
    file: text("file").notNull(),
    contentHash: text("content_hash").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("question_cert_idx").on(t.certCode), index("question_refs_idx").using("gin", t.competencyRefs), index("question_lesson_idx").on(t.lessonId)],
);

export interface LabCheckJson {
  id: string;
  description: string;
  failMessage?: string;
  assert?: Record<string, unknown>;
  namespace?: string;
  script?: string;
  runIn: "grader" | "workstation";
  /** Must stay true; earns no points, and while it fails the task scores zero. */
  guard?: boolean;
  /** How long the grader waits for the outcome, such as "60s". */
  wait?: string;
}

export interface ClusterSpecJson {
  type: "k3s" | "kubeadm";
  workers: number;
  bare?: number;
  loadBalancer?: boolean;
  cni?: "cilium";
  vm?: boolean;
  version?: "latest";
}

/** A named script: a reference solution, or (with `fails`) a wrong answer the self-test expects a check to reject. */
export interface LabScriptJson {
  title: string;
  script: string;
  fails?: string;
}

export interface LabTaskJson {
  id: string;
  title: string;
  weight: number;
  /** The task text. Lesson labs write it as a goal; `goal` repeats it then, so the editor exports the same field. */
  body: string;
  goal?: string;
  hints: string[];
  /** The cluster (kubectl context) the task is about. */
  cluster: string;
  /** Mock exams: the competency the task tests (its domain groups the score). */
  competency?: string;
  /** Mock exams: the doc page that covers the task. */
  doc?: DocLinkJson;
  checks: LabCheckJson[];
}

/**
 * Hands-on labs, one row per file in content/labs, and practical mock exams (kind "mock"), one per file in
 * content/mocks: a mock is a long lab with a pass mark. Tasks carry their checks; the web app never sends checks
 * or the solution to the browser before the session ends. Keyed by the lab's stable id.
 */
export const lab = pgTable(
  "lab",
  {
    id: text("id").primaryKey(),
    certCode: text("cert_code")
      .notNull()
      .references(() => certification.code),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    tier: integer("tier").notNull(),
    minutes: integer("minutes").notNull(),
    docs: jsonb("docs").$type<DocLinkJson[]>().notNull(),
    /** Cluster names, booted in this order; each is a kubectl context. */
    clusters: text("clusters").array().notNull().default(["k8s"]),
    /** Type (k3s or kubeadm) and worker nodes of each cluster, by name. A cluster not listed is one k3s node. */
    clusterSpecs: jsonb("cluster_specs").$type<Record<string, ClusterSpecJson>>().notNull().default({}),
    /** Room the lab's clusters take on the machine, in the units LAB_MAX_CLUSTERS counts (a k3s node is 1). */
    capacityUnits: integer("capacity_units").notNull().default(1),
    images: text("images").array().notNull(),
    /** Kubernetes manifests applied before `setup`: the lab's starting state. */
    seed: text("seed"),
    setup: text("setup"),
    /** Shell run on the workstation as the learner after `setup`: the files the tasks start from. */
    workstationSetup: text("workstation_setup"),
    /** The reference solution; with several, the first one (all of them are in `solutions`). */
    solution: text("solution").notNull(),
    /** Named reference solutions, when the lab has more than one way; empty for a single `solution`. */
    solutions: jsonb("solutions").$type<LabScriptJson[]>().notNull().default([]),
    /** Wrong answers the self-test proves are rejected. Never sent to the browser. */
    wrong: jsonb("wrong").$type<LabScriptJson[]>().notNull().default([]),
    /** Lesson ids the lab is listed under. */
    lessons: text("lessons").array().notNull().default([]),
    /** build, fix or investigate. */
    labType: text("lab_type").$type<"build" | "fix" | "investigate">(),
    /** 1 warm-up, 2 standard, 3 challenge. */
    level: integer("level"),
    /** The story the goals belong to (Markdown). */
    scenario: text("scenario"),
    tasks: jsonb("tasks").$type<LabTaskJson[]>().notNull(),
    competencyRefs: text("competency_refs").array().notNull(),
    /** "lab" or "mock" (a practical mock exam). */
    kind: text("kind").$type<"lab" | "mock">().notNull().default("lab"),
    /** Mock exams: pass mark in percent. */
    passPercent: integer("pass_percent"),
    /**
     * Configurable mock exams only: the settings the learner picked. Such an exam is put together from the cert's task
     * pool for one attempt (origin "generated", never published or listed).
     */
    examConfig: jsonb("exam_config").$type<MockExamConfig>(),
    mock: boolean("mock").notNull().default(false),
    /** "file": loaded from content/ by the ingest. "app": created or edited in the admin editor; the ingest leaves it alone. */
    origin: text("origin").$type<"file" | "app" | "generated">().notNull().default("file"),
    /** Drafts are hidden from learners until an admin publishes them. Ingested items are always published. */
    published: boolean("published").notNull().default(true),
    file: text("file").notNull(),
    contentHash: text("content_hash").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lab_cert_idx").on(t.certCode), index("lab_refs_idx").using("gin", t.competencyRefs), index("lab_lessons_idx").using("gin", t.lessons)],
);

/**
 * Multiple-choice mock exams (content/mocks files with `format: multiple-choice`): a timed exam over the cert's
 * question bank. The questions are drawn per attempt (by domain weight) unless the mock lists them.
 */
export const quizMock = pgTable(
  "quiz_mock",
  {
    id: text("id").primaryKey(),
    certCode: text("cert_code")
      .notNull()
      .references(() => certification.code),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    minutes: integer("minutes").notNull(),
    questionCount: integer("question_count").notNull(),
    passPercent: integer("pass_percent").notNull(),
    /** A fixed list of question ids, or null to draw from the bank. */
    questionIds: text("question_ids").array(),
    mock: boolean("mock").notNull().default(false),
    /** "file": loaded from content/ by the ingest. "app": created or edited in the admin editor; the ingest leaves it alone. */
    origin: text("origin").$type<"file" | "app">().notNull().default("file"),
    /** Drafts are hidden from learners until an admin publishes them. Ingested items are always published. */
    published: boolean("published").notNull().default(true),
    file: text("file").notNull(),
    contentHash: text("content_hash").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("quiz_mock_cert_idx").on(t.certCode)],
);

/**
 * The mock exam task pools (content/mocks/<cert>/tasks, `format: task`). Configurable mock exams draw their tasks from
 * here by domain and difficulty. A task's text and scripts may hold placeholders ({{cluster}}, {{controlplane}},
 * {{node01}}, {{node02}}), filled in when the exam is put together.
 */
export const mockTask = pgTable(
  "mock_task",
  {
    id: text("id").primaryKey(),
    certCode: text("cert_code")
      .notNull()
      .references(() => certification.code),
    /** The domain key of the competency: the pool the task belongs to. */
    domain: text("domain").notNull(),
    competency: text("competency").notNull(),
    difficulty: text("difficulty").$type<"normal" | "difficult">().notNull(),
    title: text("title").notNull(),
    points: integer("points").notNull(),
    minutes: integer("minutes").notNull(),
    clusterSpec: jsonb("cluster_spec").$type<{ type: "k3s" | "kubeadm"; workers: number }>().notNull(),
    exclusive: boolean("exclusive").notNull().default(false),
    images: text("images").array().notNull().default([]),
    setup: text("setup"),
    workstationSetup: text("workstation_setup"),
    solutions: jsonb("solutions").$type<LabScriptJson[]>().notNull(),
    wrong: jsonb("wrong").$type<LabScriptJson[]>().notNull().default([]),
    body: text("body").notNull(),
    hints: text("hints").array().notNull().default([]),
    doc: jsonb("doc").$type<DocLinkJson>(),
    docs: jsonb("docs").$type<DocLinkJson[]>().notNull().default([]),
    checks: jsonb("checks").$type<LabCheckJson[]>().notNull(),
    mock: boolean("mock").notNull().default(false),
    published: boolean("published").notNull().default(true),
    file: text("file").notNull(),
    contentHash: text("content_hash").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("mock_task_pool_idx").on(t.certCode, t.domain, t.difficulty)],
);

/** One row per ingest run, for the admin page. */
export const ingestRun = pgTable("ingest_run", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  curriculumVersionsAdded: integer("curriculum_versions_added").notNull().default(0),
  lessons: integer("lessons").notNull().default(0),
  questions: integer("questions").notNull().default(0),
  labs: integer("labs").notNull().default(0),
  /** Whether the run also loaded the test fixtures (CONTENT_TEST_FIXTURES); the column predates them. */
  includeSample: boolean("include_sample").notNull(),
  ok: boolean("ok").notNull().default(false),
  message: text("message"),
});

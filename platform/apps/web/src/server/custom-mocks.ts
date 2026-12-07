import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, isNotNull } from "drizzle-orm";
import { assembleMockExam, drawMockTasks, examShape, type AssembleTask, type CertForMock, type MockExamConfig, type PoolTask } from "@lfct/curriculum";
import { lab as labTable, mockTask } from "@lfct/curriculum/db";
import { getDb } from "@/db";
import { labSession } from "@/db/schema";
import { env } from "@/env";
import type { CatalogCert } from "./catalog";
import type { LabRow } from "./labs";

/** What the setup screen needs to know about each pool task: no text, no checks. */
export type PoolEntry = PoolTask;

/** The cert as the setup screen and the draw see it, or null for a cert that has no hands-on exam. */
export function certForMock(cert: CatalogCert | undefined): CertForMock | null {
  if (!cert || cert.examStyle !== "performance") return null;
  return { code: cert.code, durationMinutes: cert.durationMinutes ?? 120, domains: cert.domains.map((d) => ({ key: d.key, name: d.name, weight: d.weight })) };
}

/** The published pool of a cert, as the setup screen counts it. */
export async function getMockPool(cert: string): Promise<PoolEntry[]> {
  const rows = await getDb()
    .select({ id: mockTask.id, domain: mockTask.domain, difficulty: mockTask.difficulty, exclusive: mockTask.exclusive, minutes: mockTask.minutes, cluster: mockTask.clusterSpec })
    .from(mockTask)
    .where(and(eq(mockTask.certCode, cert), eq(mockTask.published, true)));
  return rows;
}

/** Certs with at least one pool task, for the mock exams page. */
export async function poolCerts(): Promise<Map<string, number>> {
  const rows = await getDb().select({ cert: mockTask.certCode }).from(mockTask).where(eq(mockTask.published, true));
  const out = new Map<string, number>();
  for (const r of rows) out.set(r.cert, (out.get(r.cert) ?? 0) + 1);
  return out;
}

/** Pool task ids this learner had in earlier configurable mock exams of the cert. */
export async function seenPoolTasks(userId: string, cert: string): Promise<Set<string>> {
  const rows = await getDb()
    .select({ tasks: labTable.tasks })
    .from(labSession)
    .innerJoin(labTable, eq(labTable.id, labSession.labId))
    .where(and(eq(labSession.userId, userId), eq(labSession.certCode, cert), eq(labTable.origin, "generated"), isNotNull(labSession.startedAt)));
  return new Set(rows.flatMap((r) => r.tasks.map((t) => t.id)));
}

/** True for an exam put together for one learner's attempt. */
export function isGeneratedMock(mock: Pick<LabRow, "origin">): boolean {
  return mock.origin === "generated";
}

/** A generated exam opens only for the learner it was made for; authored mocks follow canOpen. */
export function ownsGeneratedMock(mock: Pick<LabRow, "origin" | "examConfig">, userId: string): boolean {
  return mock.origin === "generated" && mock.examConfig?.owner === userId;
}

export type CreateResult = { ok: true; mock: LabRow } | { ok: false; error: "empty" | "too-big" };

/**
 * Draws the tasks for the settings and stores the exam as a lab row of its own (origin "generated", unpublished),
 * so the lab controller, the player, the results page and the history read it like any practical mock.
 */
export async function createCustomMock(userId: string, cert: CertForMock, config: MockExamConfig): Promise<CreateResult> {
  const db = getDb();
  const [poolRows, seen] = await Promise.all([
    db.select().from(mockTask).where(and(eq(mockTask.certCode, cert.code), eq(mockTask.published, true))),
    config.freshFirst ? seenPoolTasks(userId, cert.code) : Promise.resolve(new Set<string>()),
  ]);
  const pool = poolRows.map((r) => ({ ...r, cluster: r.clusterSpec }));
  const { tasks } = drawMockTasks({
    pool,
    config,
    domainOrder: cert.domains.map((d) => d.key),
    seen,
    ...(env.labs.maxClusters !== null ? { maxUnits: env.labs.maxClusters } : {}),
  });
  if (tasks.length === 0) return { ok: false, error: "empty" };
  const drawn: AssembleTask[] = tasks.map((t) => ({
    id: t.id,
    title: t.title,
    competency: t.competency,
    domain: t.domain,
    difficulty: t.difficulty,
    points: t.points,
    minutes: t.minutes,
    clusterSpec: t.clusterSpec,
    exclusive: t.exclusive,
    images: t.images,
    setup: t.setup,
    workstationSetup: t.workstationSetup,
    solutions: t.solutions,
    body: t.body,
    hints: t.hints,
    doc: t.doc,
    docs: t.docs,
    checks: t.checks as AssembleTask["checks"],
    mock: t.mock,
  }));
  const exam = assembleMockExam(drawn, config, { passPercent: examShape(cert.code).passPercent });
  if (env.labs.maxClusters !== null && exam.capacityUnits > env.labs.maxClusters) return { ok: false, error: "too-big" };
  const difficulty = config.difficulty === "mixed" ? "mixed" : config.difficulty;
  const time = config.timeMode === "unlimited" ? "no time limit" : config.timeMode === "per-task" ? `${config.minutesPerTask} min per task` : `${exam.minutes} min`;
  const id = `custom-${cert.code.toLowerCase()}-${randomBytes(6).toString("hex")}`;
  const [row] = await db
    .insert(labTable)
    .values({
      id,
      certCode: cert.code,
      title: `Custom ${cert.code} mock exam`,
      summary: `${exam.tasks.length} ${difficulty} tasks, ${time}, drawn from the ${cert.code} task pool for your settings.`,
      tier: 1,
      kind: "mock",
      origin: "generated",
      published: false,
      file: "generated",
      contentHash: "",
      lessons: [],
      wrong: [],
      labType: null,
      level: null,
      scenario: null,
      seed: null,
      ...exam,
      examConfig: { ...config, owner: userId },
    })
    .returning();
  return { ok: true, mock: row! };
}

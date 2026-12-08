import "server-only";
import { and, desc, eq, gte, inArray, isNotNull, ne } from "drizzle-orm";
import { amountLeft, domainScores, mockStartBlock, nextPeriodStart, usageWindowStart, type CheckResult, type GradedAttempt, type MockStartBlock, type UsageLimit } from "@lfct/labs";
import { lab as labTable } from "@lfct/curriculum/db";
import { getDb } from "@/db";
import { labCheckRun, labSession } from "@/db/schema";
import { slotForLab, type Capacity, type LabRow, type LabUsage } from "./labs";
import { getLimitFor } from "./limits";

/** Published practical mock exams, by cert then length (full first). Tasks include checks: keep them on the server. */
export async function listMocks(): Promise<LabRow[]> {
  const rows = await getDb().select().from(labTable).where(and(eq(labTable.kind, "mock"), eq(labTable.published, true)));
  return rows.sort((a, b) => a.certCode.localeCompare(b.certCode) || b.minutes - a.minutes || a.title.localeCompare(b.title));
}

/** The history series of a cert's configurable mock exams (they share one score trend). */
export function customSeriesId(cert: string): string {
  return `custom-${cert.toLowerCase()}`;
}

/** The series a mock attempt belongs to on the history page: its own mock, or its cert's custom series. */
export function seriesIdOf(mock: Pick<LabRow, "id" | "origin" | "certCode">): string {
  return mock.origin === "generated" ? customSeriesId(mock.certCode) : mock.id;
}

/** Authored mocks open as labs do (published, or for admins); an exam made for one attempt opens for its learner only. */
export function canOpenMock(mock: Pick<LabRow, "origin" | "published" | "examConfig">, user: { id: string; role: string }): boolean {
  if (mock.origin === "generated") return mock.examConfig?.owner === user.id || user.role === "admin";
  return mock.published || user.role === "admin";
}

export async function getMock(id: string): Promise<LabRow | null> {
  const [row] = await getDb()
    .select()
    .from(labTable)
    .where(and(eq(labTable.id, id), eq(labTable.kind, "mock")));
  return row ?? null;
}

export interface MockUsage {
  /** The learner's mock exam limit (their own, or the site default). */
  limit: UsageLimit;
  /** Practical mock attempts (any cert, either mode) started in the limit's current period (this month when unlimited). */
  used: number;
  /** Attempts left in the current period; null when unlimited. */
  left: number | null;
  /** When the attempts come back; null when unlimited. */
  resetsOn: Date | null;
}

/** Attempts that count are the ones the learner started (pressed Start); failed boots and unstarted ones are free. */
export async function getMockUsage(userId: string, now = new Date()): Promise<MockUsage> {
  const { limit } = await getLimitFor(userId, "mock_exams");
  const rows = await getDb()
    .select({ mode: labSession.mode })
    .from(labSession)
    .where(and(eq(labSession.userId, userId), isNotNull(labSession.startedAt), gte(labSession.startedAt, usageWindowStart(limit, now))));
  const used = rows.filter((r) => r.mode !== "lab").length;
  return { limit, used, left: amountLeft(limit, used), resetsOn: limit.kind === "unlimited" ? null : nextPeriodStart(limit.period, now) };
}

/** Why this learner cannot start this mock now, or null. Both modes share one allowance. */
export function mockBlockFor(
  mock: Pick<LabRow, "certCode" | "capacityUnits">,
  mockUsage: MockUsage,
  usage: LabUsage,
  capacity: Capacity,
  now = new Date(),
): MockStartBlock | null {
  return mockStartBlock({
    used: mockUsage.used,
    limit: mockUsage.limit,
    activeSessionId: usage.active?.id ?? null,
    slot: slotForLab(usage.userId, mock, capacity),
    controllerUp: capacity.controllerUp,
    now,
  });
}

/** The domain names of a cert, by key, for the score per domain. */
export function domainName(catalogCert: { domains: { key: string; name: string }[] } | undefined, key: string): string {
  return catalogCert?.domains.find((d) => d.key === key)?.name ?? key;
}

/** Practice mode: each Check run grades one task, so the newest run per task is that task's current state. */
export async function getLastChecksPerTask(sessionId: string): Promise<CheckResult[]> {
  const runs = await getDb()
    .select()
    .from(labCheckRun)
    .where(and(eq(labCheckRun.sessionId, sessionId), eq(labCheckRun.kind, "check")))
    .orderBy(desc(labCheckRun.createdAt), desc(labCheckRun.id));
  const seen = new Set<string>();
  const out: CheckResult[] = [];
  for (const run of runs) {
    const taskId = run.results[0]?.taskId;
    if (!taskId || seen.has(taskId)) continue;
    seen.add(taskId);
    out.push(...run.results.map(({ detail: _d, ...r }) => r));
  }
  return out;
}

export interface MockHistory {
  mock: LabRow;
  /** Graded attempts (started and scored), oldest first, with their score per domain. */
  graded: GradedAttempt[];
}

/**
 * Every graded attempt of the learner, grouped by mock exam, with each attempt's score per domain computed from
 * its final grading. Mocks the learner never finished an attempt of are left out.
 */
export async function getMockHistory(userId: string): Promise<MockHistory[]> {
  const db = getDb();
  const sessions = await db
    .select()
    .from(labSession)
    .where(and(eq(labSession.userId, userId), ne(labSession.mode, "lab"), isNotNull(labSession.startedAt), isNotNull(labSession.score)))
    .orderBy(labSession.startedAt);
  if (sessions.length === 0) return [];
  const generatedIds = [...new Set(sessions.map((s) => s.labId).filter((id) => id.startsWith("custom-")))];
  const [mocks, generated, finals] = await Promise.all([
    listMocks(),
    generatedIds.length > 0 ? db.select().from(labTable).where(and(inArray(labTable.id, generatedIds), eq(labTable.origin, "generated"))) : Promise.resolve([]),
    db
      .select({ sessionId: labCheckRun.sessionId, results: labCheckRun.results, id: labCheckRun.id })
      .from(labCheckRun)
      .where(and(inArray(labCheckRun.sessionId, sessions.map((s) => s.id)), eq(labCheckRun.kind, "final")))
      .orderBy(labCheckRun.id),
  ]);
  const finalBySession = new Map(finals.map((f) => [f.sessionId, f.results]));
  const out: MockHistory[] = [];
  for (const mock of mocks) {
    const graded = sessions
      .filter((s) => s.labId === mock.id)
      .map((s) => ({
        id: s.id,
        at: s.startedAt!,
        score: s.score!,
        mode: s.mode,
        passMark: mock.passPercent ?? 66,
        domains: domainScores(mock.tasks, finalBySession.get(s.id) ?? []).map((d) => ({ domain: d.domain, percent: d.percent })),
      }));
    if (graded.length > 0) out.push({ mock, graded });
  }
  // Configurable mock exams: every attempt has an exam of its own, so they form one series per cert.
  const byCert = new Map<string, LabRow[]>();
  for (const g of generated) byCert.set(g.certCode, [...(byCert.get(g.certCode) ?? []), g]);
  for (const [cert, exams] of byCert) {
    const examById = new Map(exams.map((e) => [e.id, e]));
    const graded = sessions
      .filter((s) => examById.has(s.labId))
      .map((s) => {
        const exam = examById.get(s.labId)!;
        return {
          id: s.id,
          at: s.startedAt!,
          score: s.score!,
          mode: s.mode,
          passMark: exam.passPercent ?? 66,
          domains: domainScores(exam.tasks, finalBySession.get(s.id) ?? []).map((d) => ({ domain: d.domain, percent: d.percent })),
        };
      });
    const latest = exams.reduce((a, b) => (a.updatedAt > b.updatedAt ? a : b));
    if (graded.length > 0) out.push({ mock: { ...latest, id: customSeriesId(cert), title: `Custom ${cert} mock exams`, summary: "Exams you put together on the setup screen." }, graded });
  }
  return out;
}

/** A title for an attempt whose mock is not in the published list: a configurable exam, or a removed mock. */
export function mockTitleFallback(a: { labId: string; certCode: string }): string {
  return a.labId.startsWith("custom-") ? `Custom ${a.certCode} mock exam` : a.labId;
}

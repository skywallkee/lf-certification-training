import "server-only";
import { and, eq, isNotNull } from "drizzle-orm";
import { getDb } from "@/db";
import { labSession, quiz } from "@/db/schema";
import { daysBetween, type IsoDate } from "@/lib/dates";
import { nextSteps, type NextStep } from "@/lib/next-step";
import type { Readiness } from "@/lib/readiness";
import type { Catalog, CatalogCert } from "./catalog";
import { listLabs } from "./labs";
import { listMocks } from "./mocks";
import { getCompletedLessons } from "./progress";
import { listQuizMocks } from "./quiz-mocks";

/**
 * The steps Today offers for the focus cert (see lib/next-step.ts for the order): gathers the cert's lessons, labs
 * and mock exams with what the learner has done in each.
 */
export async function getNextSteps(
  userId: string,
  catalog: Catalog,
  focus: CatalogCert | null,
  readiness: Readiness | null,
  today: IsoDate,
  reviewDue: number,
): Promise<NextStep[]> {
  if (!focus) return nextSteps({ cert: null, domains: [], competencies: [], lessons: [], completedLessons: new Set(), questionsByCompetency: new Map(), reviewDue });
  const db = getDb();
  const [completed, labs, practicalMocks, quizMocks, sessions, quizAttempts] = await Promise.all([
    getCompletedLessons(userId),
    listLabs(),
    listMocks(),
    listQuizMocks(),
    db
      .select({ labId: labSession.labId, mode: labSession.mode, score: labSession.score, startedAt: labSession.startedAt, endedAt: labSession.endedAt })
      .from(labSession)
      .where(and(eq(labSession.userId, userId), eq(labSession.certCode, focus.code), isNotNull(labSession.score))),
    db
      .select({ createdAt: quiz.createdAt, finishedAt: quiz.finishedAt })
      .from(quiz)
      .where(and(eq(quiz.userId, userId), eq(quiz.kind, "mock"), eq(quiz.certCode, focus.code), isNotNull(quiz.score))),
  ]);
  const labRuns = sessions.filter((s) => s.mode === "lab");
  const solved = new Set(labRuns.filter((s) => s.score === 100).map((s) => s.labId));
  const tried = new Set(labRuns.map((s) => s.labId));
  const lastMock = [
    ...sessions.filter((s) => s.mode === "exam").map((s) => s.endedAt ?? s.startedAt),
    ...quizAttempts.map((a) => a.finishedAt ?? a.createdAt),
  ]
    .filter((d): d is Date => d !== null)
    .sort((a, b) => b.getTime() - a.getTime())[0];

  return nextSteps({
    cert: focus.code,
    domains: readiness?.domains ?? [],
    competencies: focus.domains.flatMap((d) => d.competencies.map((c) => ({ ref: c.ref, statement: c.statement, domainKey: d.key }))),
    lessons: catalog.lessons.filter((l) => l.certCode === focus.code),
    completedLessons: completed,
    questionsByCompetency: catalog.questionsByCompetency,
    reviewDue,
    labs: labs
      .filter((l) => l.certCode === focus.code)
      .map((l) => ({ id: l.id, title: l.title, minutes: l.minutes, competencyRefs: l.competencyRefs, solved: solved.has(l.id), tried: tried.has(l.id) })),
    mocks: [
      ...practicalMocks.filter((m) => m.certCode === focus.code).map((m) => ({ id: m.id, title: m.title, minutes: m.minutes, href: `/mocks/${m.id}` })),
      ...quizMocks.filter((m) => m.certCode === focus.code).map((m) => ({ id: m.id, title: m.title, minutes: m.minutes, href: "/mocks" })),
    ],
    readinessScore: readiness?.sufficient ? readiness.score : null,
    daysSinceMock: lastMock ? Math.max(0, daysBetween(lastMock.toISOString().slice(0, 10), today)) : null,
  });
}

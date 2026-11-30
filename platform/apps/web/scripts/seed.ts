import { randomUUID } from "node:crypto";
import { lab, lesson, question } from "@lfct/curriculum/db";
import { hashPassword } from "better-auth/crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "../src/db/schema.ts";
import { addDays, addMonths, todayIn } from "../src/lib/dates.ts";
import { nextReviewState, type ReviewState } from "../src/lib/review.ts";
import { seedCohort } from "./seed-cohort.ts";
import { seedDiscussions } from "./seed-discussions.ts";

/**
 * Seeds the sample learners described in the spec, one per stage, so Today, Path and readiness can be
 * checked at each: a new user, a mid-path user (3 passed, 1 booked, 1 expiring) and a Golden user, plus an
 * admin, and the sample cohort behind the admin analytics page (seed-cohort.ts). Dates are relative to today so the
 * states stay true. Development and test databases only.
 * Run after migrations and the content ingest: pnpm --filter @lfct/web db:seed
 */
export const SAMPLE_PASSWORD = "sample-password-123";
export const SAMPLE_USERS = {
  new: { email: "new@example.com", name: "Nadia (new learner)" },
  mid: { email: "mid@example.com", name: "Mo (mid-path learner)" },
  golden: { email: "golden@example.com", name: "Gita (Golden learner)" },
  admin: { email: "admin@example.com", name: "Ada (admin)" },
} as const;

const GOLDEN = ["KCNA", "KCSA", "CKA", "CKAD", "CKS", "LFCS", "CKNE", "PCA", "OTCA", "CGOA", "CAPA", "ICA", "CCA", "KCA", "CBA", "CNPA", "CNPE"];

/** Accuracy per CKA domain for the mid-path learner; Storage is the weak one, as in the mockups. */
const MID_ACCURACY: Record<string, number> = {
  troubleshooting: 0.6,
  "cluster-architecture-installation-configuration": 0.72,
  "servicing-networking": 0.66,
  "workloads-scheduling": 0.75,
  storage: 0.4,
};

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/** Emails of the sample learners, so setup can tell whether they exist. */
export const SAMPLE_EMAILS = Object.values(SAMPLE_USERS).map((u) => u.email);

export async function seed(databaseUrl: string, opts: { today?: string; cohort?: boolean } = {}): Promise<void> {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
  const db = drizzle(pool, { schema });
  const today = opts.today ?? todayIn("UTC");
  try {
    const emails = Object.values(SAMPLE_USERS).map((u) => u.email);
    await db.delete(schema.user).where(inArray(schema.user.email, emails));
    const hash = await hashPassword(SAMPLE_PASSWORD);
    const ids: Record<keyof typeof SAMPLE_USERS, string> = { new: randomUUID(), mid: randomUUID(), golden: randomUUID(), admin: randomUUID() };
    for (const [key, u] of Object.entries(SAMPLE_USERS) as [keyof typeof SAMPLE_USERS, (typeof SAMPLE_USERS)[keyof typeof SAMPLE_USERS]][]) {
      await db.insert(schema.user).values({ id: ids[key], name: u.name, email: u.email, emailVerified: true, role: key === "admin" ? "admin" : "user" });
      await db.insert(schema.account).values({ id: randomUUID(), accountId: ids[key], providerId: "credential", userId: ids[key], password: hash, updatedAt: new Date() });
    }
    const now = new Date();

    // Admin: onboarded, no study yet.
    await db.insert(schema.profile).values({ userId: ids.admin, timeZone: "UTC", goal: "golden", hoursPerWeek: 2, focusCert: "KCNA", onboardedAt: now });

    // Golden: all 17 passed; KCSA passed long ago so it is expiring.
    await db.insert(schema.profile).values({ userId: ids.golden, timeZone: "Europe/Bucharest", goal: "golden", hoursPerWeek: 3, focusCert: null, onboardedAt: now });
    await db.insert(schema.certStatus).values(
      GOLDEN.map((cert, i) => ({
        userId: ids.golden,
        certCode: cert,
        state: "passed" as const,
        passedOn: cert === "KCSA" ? addDays(addMonths(today, -24), 60) : addDays(today, -30 - i * 20),
      })),
    );

    // Mid-path: KCNA (expiring), KCSA and CKAD passed; CKA booked; focus CKA.
    await db.insert(schema.profile).values({ userId: ids.mid, timeZone: "Europe/Bucharest", goal: "golden", hoursPerWeek: 4, focusCert: "CKA", onboardedAt: now });
    await db.insert(schema.certStatus).values([
      { userId: ids.mid, certCode: "KCNA", state: "passed", passedOn: addDays(addMonths(today, -24), 40) },
      { userId: ids.mid, certCode: "KCSA", state: "passed", passedOn: addDays(today, -167) },
      { userId: ids.mid, certCode: "CKAD", state: "passed", passedOn: addDays(today, -83) },
      { userId: ids.mid, certCode: "CKA", state: "booked", bookedFor: addDays(today, 55) },
    ]);
    // The first three CKA lessons in course order (file names start with their number), read on the last three days.
    const readLessons = await db
      .select({ id: lesson.id })
      .from(lesson)
      .where(and(eq(lesson.certCode, "CKA"), eq(lesson.published, true)))
      .orderBy(asc(lesson.file))
      .limit(3);
    if (readLessons.length > 0) {
      await db.insert(schema.lessonProgress).values(
        readLessons.map((l, i) => ({ userId: ids.mid, lessonId: l.id, completedAt: new Date(now.getTime() - (readLessons.length - i) * 86_400_000) })),
      );
    }

    const ckaQuestions = await db
      .select({ id: question.id, refs: question.competencyRefs, options: question.options, knownIssue: question.knownIssue })
      .from(question)
      .where(eq(question.certCode, "CKA"));
    // There may be no questions yet: then the learner simply has no practice history.
    const usable = ckaQuestions.filter((q) => !q.knownIssue);
    const rand = rng(42);
    const review = new Map<string, ReviewState>();
    // Ten days of practice ending yesterday, so the learner has a streak and a due review queue.
    for (let day = 10; day >= 1 && usable.length > 0; day--) {
      const date = addDays(today, -day);
      const quizId = randomUUID();
      const at = new Date(`${date}T18:00:00Z`);
      const picked = [...usable].sort(() => rand() - 0.5).slice(0, 7);
      await db.insert(schema.quiz).values({ id: quizId, userId: ids.mid, kind: "practice", feedback: "instant", certCode: "CKA", questionIds: picked.map((q) => q.id), createdAt: at, finishedAt: at });
      for (const [i, q] of picked.entries()) {
        const domainKey = q.refs[0]!.split("/")[1]!;
        const correct = rand() < (MID_ACCURACY[domainKey] ?? 0.6);
        const right = q.options.filter((o) => o.correct).map((o) => o.id);
        const wrong = q.options.find((o) => !o.correct)?.id ?? "a";
        await db.insert(schema.answer).values({
          userId: ids.mid,
          quizId,
          questionId: q.id,
          certCode: "CKA",
          selected: correct ? right : [wrong],
          correct,
          answeredAt: new Date(at.getTime() + i * 60_000),
        });
        const next = nextReviewState(review.get(q.id), correct, date);
        if (next === null) review.delete(q.id);
        else if (next) review.set(q.id, next);
      }
    }
    // A first look at CKNE three days ago: a few answers, some missed, so the progress dashboard shows a second
    // cert without enough evidence yet and the review page offers a session per cert.
    const ckneQuestions = (await db.select({ id: question.id, options: question.options, knownIssue: question.knownIssue }).from(question).where(eq(question.certCode, "CKNE"))).filter(
      (q) => !q.knownIssue,
    );
    if (ckneQuestions.length > 0) {
      const date = addDays(today, -3);
      const at = new Date(`${date}T19:00:00Z`);
      const picked = ckneQuestions.slice(0, 6);
      const quizId = randomUUID();
      await db.insert(schema.quiz).values({ id: quizId, userId: ids.mid, kind: "practice", feedback: "instant", certCode: "CKNE", questionIds: picked.map((q) => q.id), createdAt: at, finishedAt: at });
      for (const [i, q] of picked.entries()) {
        const correct = i % 2 === 0;
        const right = q.options.filter((o) => o.correct).map((o) => o.id);
        const wrong = q.options.find((o) => !o.correct)?.id ?? "a";
        await db.insert(schema.answer).values({ userId: ids.mid, quizId, questionId: q.id, certCode: "CKNE", selected: correct ? right : [wrong], correct, answeredAt: new Date(at.getTime() + i * 60_000) });
        const next = nextReviewState(review.get(q.id), correct, date);
        if (next) review.set(q.id, next);
      }
    }
    if (review.size > 0) {
      await db.insert(schema.reviewItem).values([...review].map(([questionId, s]) => ({ userId: ids.mid, questionId, ...s })));
    }

    // Hands-on history for CKA, dated in the previous calendar month so this month's lab minutes and mock exam
    // attempts stay untouched: one lab solved (every check green), and one timed mock exam just under the pass mark.
    const lastMonth = addDays(`${today.slice(0, 8)}01`, -2);
    const [rbacLab] = await db.select().from(lab).where(eq(lab.id, "sample-cka-rbac-pod-reader"));
    const [fullMock] = await db.select().from(lab).where(eq(lab.id, "sample-cka-mock-full"));
    const graded = async (row: typeof lab.$inferSelect, mode: "lab" | "exam", day: string, passTask: (i: number) => boolean) => {
      const start = new Date(`${day}T17:00:00Z`);
      const end = new Date(start.getTime() + row.minutes * 60_000);
      const results = row.tasks.flatMap((t, i) => t.checks.map((c) => ({ taskId: t.id, checkId: c.id, passed: passTask(i), message: c.description })));
      const total = row.tasks.reduce((n, t) => n + t.weight, 0) || 1;
      const score = Math.round((row.tasks.filter((_, i) => passTask(i)).reduce((n, t) => n + t.weight, 0) * 100) / total);
      const sessionId = randomUUID();
      await db.insert(schema.labSession).values({
        id: sessionId,
        userId: ids.mid,
        labId: row.id,
        certCode: row.certCode,
        status: "finished",
        provider: "local-docker",
        minutes: row.minutes,
        createdAt: start,
        readyAt: start,
        startedAt: mode === "exam" ? start : null,
        expiresAt: end,
        endedAt: end,
        score,
        mode,
      });
      await db.insert(schema.labCheckRun).values({ sessionId, kind: "final", results, score, createdAt: end });
    };
    if (rbacLab) await graded(rbacLab, "lab", addDays(lastMonth, -4), () => true);
    if (fullMock) await graded(fullMock, "exam", lastMonth, (i) => i % 3 !== 2 && i < fullMock.tasks.length - 2);
    console.log(`Seeded ${Object.keys(SAMPLE_USERS).length} sample learners (password: ${SAMPLE_PASSWORD}).`);
    console.log(`Seeded ${await seedDiscussions(db, ids, now)} sample discussion posts.`);
    if (opts.cohort !== false) console.log(`Seeded ${await seedCohort(db, today)} sample cohort learners for the admin analytics page.`);
  } finally {
    await pool.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set");
    process.exit(1);
  }
  if (process.env.NODE_ENV === "production" && !process.argv.includes("--force")) {
    console.error("Refusing to seed sample learners with NODE_ENV=production.");
    process.exit(1);
  }
  await seed(url);
}

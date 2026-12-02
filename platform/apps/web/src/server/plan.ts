import "server-only";
import { and, desc, eq, gte, isNotNull, isNull } from "drizzle-orm";
import { question } from "@lfct/curriculum/db";
import { getDb } from "@/db";
import { answer, labSession, lessonProgress, profile, studyDay, studyPin, studyTarget } from "@/db/schema";
import { addDays, dateIn, type IsoDate } from "@/lib/dates";
import { parseUsual, usualFromHours, type StudyTime } from "@/lib/study-calendar";
import { buildPlan, buildWork, MOCK_MINUTES, studyMinutes, weekStart, type PlanDomain, type StudyPlan, type Work } from "@/lib/study-plan";
import { lessonOutline, lessonPath, type Catalog, type CatalogCert } from "./catalog";
import { listLabs } from "./labs";
import { listMocks } from "./mocks";
import { getCompletedLessons, getReadiness, getReported } from "./progress";
import { listQuizMocks } from "./quiz-mocks";

/** The date a plan counts down to: the booked exam when there is one, otherwise the learner's target date. */
export interface ExamDate {
  cert: string;
  examOn: IsoDate;
  booked: boolean;
}

export async function getExamDates(userId: string): Promise<Map<string, ExamDate>> {
  const [reported, targets] = await Promise.all([
    getReported(userId),
    getDb().select().from(studyTarget).where(eq(studyTarget.userId, userId)),
  ]);
  const out = new Map<string, ExamDate>();
  for (const t of targets) out.set(t.certCode, { cert: t.certCode, examOn: t.examOn, booked: false });
  for (const [cert, r] of reported) {
    if (r.state === "booked" && r.bookedFor) out.set(cert, { cert, examOn: r.bookedFor, booked: true });
    // A passed cert needs no plan, even if a stale target is left.
    if (r.state === "passed") out.delete(cert);
  }
  return out;
}

/**
 * The learner's study time: their usual week (set on the plan page, or their hours a week spread evenly) and the
 * dates from today on that differ from it.
 */
export async function getStudyTime(userId: string, today: IsoDate): Promise<StudyTime> {
  const db = getDb();
  const [[p], days] = await Promise.all([
    db.select({ usual: profile.studyMinutes, hours: profile.hoursPerWeek }).from(profile).where(eq(profile.userId, userId)),
    db.select({ day: studyDay.day, minutes: studyDay.minutes }).from(studyDay).where(and(eq(studyDay.userId, userId), gte(studyDay.day, today))),
  ]);
  return { usual: parseUsual(p?.usual) ?? usualFromHours(p?.hours), days: Object.fromEntries(days.map((d) => [d.day, d.minutes])) };
}

/**
 * The work left for each of the given certs (lib/study-plan.ts): lessons not finished with their quiz, labs not
 * solved, practice questions never answered, the cert's mock exam. Readiness is only read for certs the learner has
 * evidence for; the others count every domain as not started.
 */
export async function getWork(userId: string, catalog: Catalog, codes: string[], today: IsoDate): Promise<Map<string, Work>> {
  const db = getDb();
  const [completed, labs, mocks, quizMocks, solved, questions, answered] = await Promise.all([
    getCompletedLessons(userId),
    listLabs(),
    listMocks(),
    listQuizMocks(),
    db
      .select({ labId: labSession.labId, certCode: labSession.certCode })
      .from(labSession)
      .where(and(eq(labSession.userId, userId), eq(labSession.mode, "lab"), eq(labSession.score, 100))),
    db.select({ id: question.id, certCode: question.certCode, lessonId: question.lessonId }).from(question).where(and(eq(question.published, true), isNull(question.knownIssue))),
    db.selectDistinct({ id: answer.questionId, certCode: answer.certCode }).from(answer).where(eq(answer.userId, userId)),
  ]);
  const solvedLabs = new Set(solved.map((s) => s.labId));
  const answeredIds = new Set(answered.map((a) => a.id));
  const quizSize = new Map<string, number>();
  for (const q of questions) if (q.lessonId) quizSize.set(q.lessonId, (quizSize.get(q.lessonId) ?? 0) + 1);
  const withEvidence = new Set([...answered.map((a) => a.certCode), ...solved.map((s) => s.certCode), ...[...completed].flatMap((id) => catalog.lessonsById.get(id)?.certCode ?? [])]);

  const out = new Map<string, Work>();
  await Promise.all(
    codes.map(async (code) => {
      const cert = catalog.certs.get(code);
      if (!cert) return;
      const domains: PlanDomain[] = withEvidence.has(code)
        ? (await getReadiness(userId, cert, today)).domains.map((d) => ({ key: d.key, name: d.name, weight: d.weight, mastery: d.mastery, answers: d.answers }))
        : cert.domains.map((d) => ({ key: d.key, name: d.name, weight: d.weight, mastery: 0, answers: 0 }));
      // The cert's own course, in order; lessons of other certs that cover its topics are not part of the plan.
      const course = lessonOutline(catalog, cert)
        .filter((s) => s.key !== "related")
        .flatMap((s) => s.lessons.map((l) => ({ ...l, section: s.number ? s.title : null })));
      const mock = mocks.find((m) => m.certCode === code) ?? quizMocks.find((m) => m.certCode === code);
      out.set(
        code,
        buildWork({
          cert: code,
          examStyle: cert.examStyle,
          lessons: course
            .filter((l) => !completed.has(l.lesson.id))
            .map((l) => ({
              id: l.lesson.id,
              number: l.number,
              title: l.lesson.title,
              minutes: l.lesson.minutes,
              href: lessonPath(l.lesson),
              section: l.section,
              // A lesson quiz asks at most 10 questions (server/lesson-quiz.ts).
              quizQuestions: Math.min(10, quizSize.get(l.lesson.id) ?? 0),
            })),
          lessonCount: course.length,
          labs: labs.filter((l) => l.certCode === code && !solvedLabs.has(l.id)).map((l) => ({ id: l.id, title: l.title, minutes: l.minutes })),
          questionsLeft: questions.filter((q) => q.certCode === code && !q.lessonId && !answeredIds.has(q.id)).length,
          mock: mock ? { minutes: mock.minutes || MOCK_MINUTES[cert.examStyle], href: `/mocks/${mock.id}` } : null,
          domains,
        }),
      );
    }),
  );
  return out;
}

/** Minutes of work left per cert, for the date forms' "how achievable is this date" check. */
export async function getWorkMinutes(userId: string, catalog: Catalog, codes: string[], today: IsoDate): Promise<Record<string, number>> {
  const work = await getWork(userId, catalog, codes, today);
  return Object.fromEntries([...work].map(([code, w]) => [code, w.items.reduce((s, i) => s + i.minutes, 0)]));
}

export interface CertPlan {
  cert: CatalogCert;
  date: ExamDate | null;
  plan: StudyPlan | null;
  /** The work left, also for a cert without a date (for the earliest-date estimate). */
  work: Work;
  focus: boolean;
}

/**
 * Plans for every cert with an exam date, plus the focus cert (without a date it gets a prompt to set one).
 * Soonest exam first. `hoursPerWeek` is only the fallback for a learner who never set their study time per day.
 */
export async function getPlans(
  userId: string,
  catalog: Catalog,
  opts: { today: IsoDate; hoursPerWeek: number | null; focusCert: string | null; time?: StudyTime },
): Promise<CertPlan[]> {
  const dates = await getExamDates(userId);
  const codes = new Set([...dates.keys()]);
  // A passed focus cert is being refreshed or renewed: it gets a plan too (with a prompt to set the renewal exam date).
  if (opts.focusCert) codes.add(opts.focusCert);
  const list = [...codes].filter((c) => catalog.certs.has(c));
  if (list.length === 0) return [];
  const [time, work, pins] = await Promise.all([
    opts.time ?? getStudyTime(userId, opts.today),
    getWork(userId, catalog, list, opts.today),
    getDb().select({ certCode: studyPin.certCode, itemKey: studyPin.itemKey, day: studyPin.day }).from(studyPin).where(eq(studyPin.userId, userId)),
  ]);
  const plans = list.map((code): CertPlan => {
    const cert = catalog.certs.get(code)!;
    const date = dates.get(code) ?? null;
    const w = work.get(code)!;
    const plan = date
      ? buildPlan({
          cert: code,
          today: opts.today,
          examOn: date.examOn,
          work: w,
          time,
          pins: Object.fromEntries(pins.filter((p) => p.certCode === code).map((p) => [p.itemKey, p.day])),
        })
      : null;
    return { cert, date, plan, work: w, focus: code === opts.focusCert };
  });
  return plans.sort(
    (a, b) => (a.date ? 0 : 1) - (b.date ? 0 : 1) || (a.date?.examOn ?? "").localeCompare(b.date?.examOn ?? "") || Number(b.focus) - Number(a.focus),
  );
}

export interface StudyActivity {
  /** Rough study minutes this week (Monday to today, local time), from answers, lessons, labs and mocks. */
  thisWeekMinutes: number;
  lastWeekMinutes: number;
  /** Last local day with any study, or null. */
  lastStudyDay: IsoDate | null;
}

/** Study time this week and last, and the last study day, in the learner's time zone. */
export async function getStudyActivity(userId: string, catalog: Catalog, timeZone: string, today: IsoDate): Promise<StudyActivity> {
  const db = getDb();
  const lastMonday = addDays(weekStart(today), -7);
  // A day of slack on each side of the local week boundary; rows are filtered by local date below.
  const since = new Date(`${addDays(lastMonday, -1)}T00:00:00Z`);
  const [answers, lessons, sessions, lastAnswer, lastLesson, lastSession] = await Promise.all([
    db.select({ at: answer.answeredAt }).from(answer).where(and(eq(answer.userId, userId), gte(answer.answeredAt, since))),
    db.select({ id: lessonProgress.lessonId, at: lessonProgress.completedAt }).from(lessonProgress).where(and(eq(lessonProgress.userId, userId), gte(lessonProgress.completedAt, since))),
    db
      .select({ start: labSession.readyAt, startedAt: labSession.startedAt, end: labSession.endedAt })
      .from(labSession)
      .where(and(eq(labSession.userId, userId), isNotNull(labSession.endedAt), gte(labSession.endedAt, since))),
    db.select({ at: answer.answeredAt }).from(answer).where(eq(answer.userId, userId)).orderBy(desc(answer.answeredAt)).limit(1),
    db.select({ at: lessonProgress.completedAt }).from(lessonProgress).where(eq(lessonProgress.userId, userId)).orderBy(desc(lessonProgress.completedAt)).limit(1),
    db.select({ at: labSession.endedAt }).from(labSession).where(and(eq(labSession.userId, userId), isNotNull(labSession.endedAt))).orderBy(desc(labSession.endedAt)).limit(1),
  ]);
  const thisMonday = weekStart(today);
  const inWeek = (at: Date, from: IsoDate, to: IsoDate) => {
    const d = dateIn(timeZone, at);
    return d >= from && d <= to;
  };
  const tally = (from: IsoDate, to: IsoDate) =>
    studyMinutes({
      answers: answers.filter((a) => inWeek(a.at, from, to)).length,
      lessonMinutes: lessons.filter((l) => inWeek(l.at, from, to)).reduce((s, l) => s + (catalog.lessonsById.get(l.id)?.minutes ?? 10), 0),
      sessionMinutes: sessions
        .filter((s) => s.end && inWeek(s.end, from, to))
        .reduce((sum, s) => {
          const start = s.startedAt ?? s.start;
          if (!start || !s.end) return sum;
          return sum + Math.min(240, Math.max(0, (s.end.getTime() - start.getTime()) / 60_000));
        }, 0),
    });
  const lastAt = [lastAnswer[0]?.at, lastLesson[0]?.at, lastSession[0]?.at].filter((d): d is Date => Boolean(d)).sort((a, b) => b.getTime() - a.getTime())[0];
  return {
    thisWeekMinutes: tally(thisMonday, today),
    lastWeekMinutes: tally(lastMonday, addDays(thisMonday, -1)),
    lastStudyDay: lastAt ? dateIn(timeZone, lastAt) : null,
  };
}

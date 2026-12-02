import { addDays, daysBetween, type IsoDate } from "./dates.ts";
import { READY_AT } from "./readiness.ts";
import { buildCalendar, feasibilityNote, type Feasibility, type Level, type StudyCalendar, type StudyTime, type WorkItem } from "./study-calendar.ts";

/**
 * A study plan from today to the exam date (ADR 0019, reworked by ADR 0029).
 *
 * 1. Work left (buildWork): the lessons not finished yet, each with its end-of-lesson quiz, the labs not solved,
 *    practice questions never answered, and a timed mock exam near the end. A cert with no lessons here falls back
 *    to a typical course for its exam style (BASE_HOURS) scaled by how far each domain is from the book-ready mark.
 * 2. The calendar (study-calendar.ts) lays that work out day by day in the study time the learner set, and says
 *    how achievable the exam date is.
 * 3. Weeks (buildPlan): the same days grouped by week, for "This week", the weeks ahead and the weekly email.
 *
 * Every number here is an estimate to steer the week, not a promise.
 */

/** Hours a learner starting from zero needs to reach book-ready, per exam style, for a cert with no lessons here. */
export const BASE_HOURS: Record<ExamStyle, number> = { performance: 40, "multiple-choice": 20 };
/** Length of a timed mock exam when the cert's own is not known, in minutes. */
export const MOCK_MINUTES: Record<ExamStyle, number> = { performance: 120, "multiple-choice": 90 };
/** Rough minutes a practice question takes. */
export const MINUTES_PER_ANSWER = 1.5;
/** Length of a block of practice questions, and of a study block for a cert with no lessons, in minutes. */
export const PRACTICE_BLOCK_MINUTES = 30;
export const STUDY_BLOCK_MINUTES = 45;

export type ExamStyle = "performance" | "multiple-choice";

export interface PlanDomain {
  key: string;
  name: string;
  weight: number;
  mastery: number;
  /** Graded items; with none the domain counts as 0% for the plan. */
  answers: number;
}

export interface WorkInput {
  cert: string;
  examStyle: ExamStyle;
  /** Lessons not finished yet, in course order. */
  lessons: { id: string; number: number | null; title: string; minutes: number; href: string; section: string | null; quizQuestions: number }[];
  /** Lessons the cert has, finished or not. */
  lessonCount: number;
  /** Labs not solved yet. */
  labs: { id: string; title: string; minutes: number }[];
  /** Practice questions never answered that belong to no lesson quiz. */
  questionsLeft: number;
  /** The cert's timed mock exam, if it has one. */
  mock: { minutes: number; href: string } | null;
  domains: PlanDomain[];
}

export interface Work {
  items: WorkItem[];
  /** "content": from the lessons, labs and questions left. "typical": the cert has no lessons here yet. */
  basis: "content" | "typical";
}

/** How far a domain is from book-ready, from 0 (there) to 1 (no evidence). */
export function domainGap(d: PlanDomain): number {
  const m = d.answers > 0 ? d.mastery : 0;
  return Math.max(0, READY_AT - m) / READY_AT;
}

export function hoursNeeded(examStyle: ExamStyle, domains: PlanDomain[]): number {
  const total = domains.reduce((s, d) => s + d.weight, 0) || 1;
  const gap = domains.reduce((s, d) => s + (d.weight / total) * domainGap(d), 0);
  return Math.round(BASE_HOURS[examStyle] * gap * 10) / 10;
}

/** Puts the extras between the base items at even steps (all at the end when there is no base). */
function spread<T>(base: T[], extras: T[]): T[] {
  const out: T[] = [];
  let next = 0;
  base.forEach((item, i) => {
    out.push(item);
    while (next < extras.length && Math.round(((next + 1) * base.length) / (extras.length + 1)) <= i + 1) out.push(extras[next++]!);
  });
  return [...out, ...extras.slice(next)];
}

/** The work left for a cert, in the order to do it. */
export function buildWork(input: WorkInput): Work {
  const lower = input.cert.toLowerCase();
  const basis = input.lessonCount > 0 ? "content" : "typical";
  const labs: WorkItem[] = input.labs.map((l) => ({ key: `lab:${l.id}`, kind: "lab", label: `Lab: ${l.title}`, minutes: l.minutes, href: `/labs/${l.id}` }));
  const blocks = Math.ceil((input.questionsLeft * MINUTES_PER_ANSWER) / PRACTICE_BLOCK_MINUTES);
  const practice: WorkItem[] = Array.from({ length: blocks }, (_, i) => ({
    key: `practice:${i + 1}`,
    kind: "practice",
    label: "Practice questions",
    minutes: i === blocks - 1 ? Math.max(5, Math.round((input.questionsLeft * MINUTES_PER_ANSWER - i * PRACTICE_BLOCK_MINUTES) / 5) * 5) : PRACTICE_BLOCK_MINUTES,
    href: `/practice?cert=${input.cert}`,
  }));
  const weakest = [...input.domains].sort((a, b) => domainGap(b) * b.weight - domainGap(a) * a.weight)[0];
  const end: WorkItem[] = input.mock
    ? [
        { key: "mock", kind: "mock", label: `Timed ${input.cert} mock exam`, minutes: input.mock.minutes, href: input.mock.href },
        {
          key: "weak-spots",
          kind: "practice",
          label: "Go over what the mock exam showed",
          minutes: PRACTICE_BLOCK_MINUTES,
          href: weakest ? `/practice?cert=${input.cert}&domains=${weakest.key}` : `/practice?cert=${input.cert}`,
        },
      ]
    : [];

  let base: WorkItem[];
  if (basis === "content") {
    base = input.lessons.map((l) => ({
      key: `lesson:${l.id}`,
      kind: "lesson",
      label: l.number ? `${l.number}. ${l.title}` : l.title,
      minutes: l.minutes + Math.round(l.quizQuestions * MINUTES_PER_ANSWER),
      href: l.href,
      ...(l.section ? { group: l.section } : {}),
    }));
  } else {
    // No lessons here: a typical course for the exam, less what the labs, questions and mock already cover, shared
    // out over the domains by weight times gap, the biggest need first.
    const covered = [...labs, ...practice, ...end].reduce((s, i) => s + i.minutes, 0);
    const minutes = Math.max(0, hoursNeeded(input.examStyle, input.domains) * 60 - covered);
    const total = input.domains.reduce((s, d) => s + d.weight, 0) || 1;
    const need = input.domains.map((d) => ({ d, share: (d.weight / total) * domainGap(d) })).filter((n) => n.share > 0);
    const shareSum = need.reduce((s, n) => s + n.share, 0);
    base = need
      .sort((a, b) => b.share - a.share)
      .flatMap(({ d, share }) => {
        const n = Math.round((minutes * share) / shareSum / STUDY_BLOCK_MINUTES);
        return Array.from({ length: n }, (_, i): WorkItem => ({
          key: `study:${d.key}:${i + 1}`,
          kind: "study",
          label: `Study ${d.name}`,
          minutes: STUDY_BLOCK_MINUTES,
          href: `/certs/${lower}/domains/${d.key}`,
          group: d.name,
        }));
      });
  }
  return { items: [...spread(spread(base, labs), practice), ...end], basis };
}

export type TaskKind = "study" | "lab" | "review" | "mock" | "quiz" | "rest" | "exam";

export interface PlanTask {
  kind: TaskKind;
  label: string;
  minutes: number;
  href?: string;
}

export type WeekPhase = "learn" | "prepare" | "review" | "exam";

export interface PlanWeek {
  /** Monday of the week (ISO weeks), clipped to today for the first week. */
  start: IsoDate;
  /** Sunday of the week, clipped to the exam date for the last week. */
  end: IsoDate;
  phase: WeekPhase;
  minutes: number;
  tasks: PlanTask[];
  /** Course sections or domains this week works on, by name. */
  focus: string[];
}

export interface PlanInput {
  cert: string;
  today: IsoDate;
  examOn: IsoDate;
  work: Work;
  time: StudyTime;
  /** Items the learner moved, by key, with the day they chose. */
  pins?: Record<string, IsoDate>;
}

export interface StudyPlan {
  cert: string;
  examOn: IsoDate;
  daysLeft: number;
  /** How achievable the exam date is. */
  level: Level;
  /** One or two sentences on the level, with the study time a day the date takes when it is early. */
  note: string;
  basis: Work["basis"];
  feasibility: Feasibility;
  calendar: StudyCalendar;
  weeks: PlanWeek[];
}

/** Monday on or before the date. */
export function weekStart(date: IsoDate): IsoDate {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 Sunday
  return addDays(date, -((day + 6) % 7));
}

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

function weekOf(cert: string, days: StudyCalendar["days"]): PlanWeek {
  const items = days.flatMap((d) => d.items);
  const tasks: PlanTask[] = [];
  const review = days.reduce((s, d) => s + d.review, 0);
  if (review > 0) tasks.push({ kind: "review", label: "Clear your review queue, a few minutes a day", minutes: review, href: "/review" });
  // Lessons and study blocks, one line per course section or domain, in plan order.
  const groups = new Map<string, WorkItem[]>();
  for (const i of items) if (i.kind === "lesson" || i.kind === "study") groups.set(`${i.kind}:${i.group ?? ""}`, [...(groups.get(`${i.kind}:${i.group ?? ""}`) ?? []), i]);
  for (const list of groups.values()) {
    const first = list[0]!;
    const label =
      first.kind === "study"
        ? first.label
        : list.length === 1
          ? `Lesson ${first.label}`
          : first.group
            ? `${list.length} lessons in ${first.group}`
            : `${list.length} lessons, from ${first.label}`;
    tasks.push({ kind: "study", label, minutes: list.reduce((s, i) => s + i.minutes, 0), ...(first.href ? { href: first.href } : {}) });
  }
  for (const i of items) if (i.kind === "lab") tasks.push({ kind: "lab", label: i.label, minutes: i.minutes, ...(i.href ? { href: i.href } : {}) });
  const practice = items.filter((i) => i.kind === "practice");
  if (practice.length > 0) {
    const only = practice.length === 1 ? practice[0]! : undefined;
    tasks.push({ kind: "quiz", label: only ? only.label : "Practice questions", minutes: practice.reduce((s, i) => s + i.minutes, 0), ...(practice[0]!.href ? { href: practice[0]!.href } : {}) });
  }
  for (const i of items) if (i.kind === "mock") tasks.push({ kind: "mock", label: `Take a timed ${cert} mock exam in exam mode`, minutes: i.minutes, ...(i.href ? { href: i.href } : {}) });
  const exam = days.some((d) => d.phase === "exam");
  if (days.some((d) => d.phase === "rest")) tasks.push({ kind: "rest", label: "Rest the day before. Check your ID and the exam check-in steps.", minutes: 0 });
  if (exam) tasks.push({ kind: "exam", label: `${cert} exam`, minutes: 0 });
  return {
    start: days[0]!.date,
    end: days.at(-1)!.date,
    phase: exam ? "exam" : items.some((i) => i.kind === "mock") ? "prepare" : items.length > 0 ? "learn" : "review",
    minutes: days.reduce((s, d) => s + d.minutes, 0),
    tasks,
    focus: [...new Set(items.flatMap((i) => ((i.kind === "lesson" || i.kind === "study") && i.group ? [i.group] : [])))],
  };
}

export function buildPlan(input: PlanInput): StudyPlan {
  const { cert, today, examOn } = input;
  const calendar = buildCalendar({ today, examOn, items: input.work.items, time: input.time, ...(input.pins ? { pins: input.pins } : {}) });
  const byWeek = new Map<IsoDate, StudyCalendar["days"]>();
  for (const d of calendar.days) byWeek.set(weekStart(d.date), [...(byWeek.get(weekStart(d.date)) ?? []), d]);
  const f = calendar.feasibility;
  const typical = input.work.basis === "typical" && f.totalMinutes > 0 ? ` ${cert} has no lessons here yet, so the time is a typical one for this exam, scaled by your readiness.` : "";
  return {
    cert,
    examOn,
    daysLeft: daysBetween(today, examOn),
    level: f.level,
    note: feasibilityNote(f) + (f.level === "past" ? "" : typical),
    basis: input.work.basis,
    feasibility: f,
    calendar,
    weeks: [...byWeek.values()].map((days) => weekOf(cert, days)),
  };
}

/** Rough study minutes from activity: a question 1.5 min, a lesson its own length, a lab or mock its real time. */
export function studyMinutes(activity: { answers: number; lessonMinutes: number; sessionMinutes: number }): number {
  return Math.round(activity.answers * MINUTES_PER_ANSWER + activity.lessonMinutes + activity.sessionMinutes);
}

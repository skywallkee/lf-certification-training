import type { DomainMastery } from "./readiness.ts";

/**
 * What to do next for the focus cert. Today shows the first step as the recommendation and the next two as other
 * options, so there is nearly always a lesson, questions, a lab or a mock exam to start:
 *
 *  1. a big pile of review (REVIEW_FIRST_AT or more questions due), because spaced review only works on time;
 *  2. a mock exam, once readiness is high enough or the course is finished, and none was sat lately;
 *  3. a lab the learner has read the lesson for and not solved yet (one they started comes first);
 *  4. questions on a domain they have practised and score badly in;
 *  5. the next unfinished lesson, in course order;
 *  6. questions on the heaviest, weakest domain (weight times the gap to full mastery);
 *  and a smaller pile of review right after the first step.
 */

export interface StepLesson {
  id: string;
  title: string;
  minutes: number;
  competencyRefs: string[];
}

export interface StepCompetency {
  ref: string;
  statement: string;
  domainKey: string;
}

export interface StepLab {
  id: string;
  title: string;
  minutes: number;
  competencyRefs: string[];
  /** Solved: a graded session scored 100%. */
  solved: boolean;
  /** Tried: any graded session. */
  tried: boolean;
}

export interface StepMock {
  id: string;
  title: string;
  minutes: number;
  /** Where the mock exam starts. */
  href: string;
}

export type NextStep =
  | { kind: "pick-focus" }
  | { kind: "review"; due: number }
  | { kind: "lesson"; cert: string; lesson: StepLesson; position: number; total: number; domain?: DomainMastery }
  | { kind: "quiz"; cert: string; domain: DomainMastery; questions: number; why: "weak" | "ranked" }
  | { kind: "lab"; cert: string; lab: StepLab }
  | { kind: "mock"; cert: string; mock: StepMock; why: "ready" | "course-done" }
  | { kind: "thin-content"; cert: string };

export interface NextStepInput {
  cert: string | null;
  domains: DomainMastery[];
  /** Competencies of the focus cert in curriculum order. */
  competencies: StepCompetency[];
  /** Lessons of the focus cert in course order. */
  lessons: StepLesson[];
  completedLessons: Set<string>;
  /** Question count per competency ref. */
  questionsByCompetency: Map<string, number>;
  /** Review questions due today or earlier, across every cert. */
  reviewDue?: number;
  /** Labs of the focus cert. */
  labs?: StepLab[];
  /** Mock exams of the focus cert, the one to suggest first. */
  mocks?: StepMock[];
  /** Readiness score (0 to 1) once there is enough evidence for one, else null. */
  readinessScore?: number | null;
  /** Days since the learner last sat a mock exam in exam mode for this cert, or null if never. */
  daysSinceMock?: number | null;
}

/** This many due review questions or more go first; fewer follow the first step. */
export const REVIEW_FIRST_AT = 10;
/** Readiness from which a mock exam is the better use of a session than more lessons. */
export const MOCK_READY_AT = 0.7;
/** No mock exam is suggested again within this many days of the last one. */
export const MOCK_GAP_DAYS = 14;
/** A practised domain under this mastery gets questions before the next lesson. */
export const WEAK_MASTERY = 0.5;
/** Graded items in a domain before its mastery says anything. */
export const WEAK_MIN_ANSWERS = 5;

export function rankDomains(domains: DomainMastery[]): DomainMastery[] {
  return [...domains].sort((a, b) => b.weight * (1 - b.mastery) - a.weight * (1 - a.mastery) || b.weight - a.weight);
}

/** Every step worth offering, the recommended one first. Never empty. */
export function nextSteps(input: NextStepInput): NextStep[] {
  const cert = input.cert;
  const due = input.reviewDue ?? 0;
  const review: NextStep[] = due > 0 ? [{ kind: "review", due }] : [];
  if (!cert) return [{ kind: "pick-focus" }, ...review];

  const steps: NextStep[] = [];
  const domainByKey = new Map(input.domains.map((d) => [d.key, d]));
  const domainKeyOf = new Map(input.competencies.map((c) => [c.ref, c.domainKey]));
  const questionsIn = (domainKey: string) =>
    input.competencies.filter((c) => c.domainKey === domainKey).reduce((n, c) => n + (input.questionsByCompetency.get(c.ref) ?? 0), 0);

  const lessonIndex = input.lessons.findIndex((l) => !input.completedLessons.has(l.id));
  const courseDone = input.lessons.length > 0 && lessonIndex === -1;

  const mock = input.mocks?.[0];
  const rested = input.daysSinceMock == null || input.daysSinceMock >= MOCK_GAP_DAYS;
  const ready = input.readinessScore != null && input.readinessScore >= MOCK_READY_AT;
  if (mock && rested && (ready || courseDone)) steps.push({ kind: "mock", cert, mock, why: ready ? "ready" : "course-done" });

  const read = new Set(input.lessons.filter((l) => input.completedLessons.has(l.id)).flatMap((l) => l.competencyRefs));
  const open = (input.labs ?? []).filter((l) => !l.solved && (courseDone || input.lessons.length === 0 || l.competencyRefs.some((r) => read.has(r))));
  const lab = open.find((l) => l.tried) ?? open[0];
  if (lab) steps.push({ kind: "lab", cert, lab });

  const weak = rankDomains(input.domains).find((d) => d.answers >= WEAK_MIN_ANSWERS && d.mastery < WEAK_MASTERY && questionsIn(d.key) > 0);
  if (weak) steps.push({ kind: "quiz", cert, domain: weak, questions: questionsIn(weak.key), why: "weak" });

  if (lessonIndex >= 0) {
    const lesson = input.lessons[lessonIndex]!;
    const domainKey = lesson.competencyRefs.map((r) => domainKeyOf.get(r)).find((k) => k !== undefined);
    steps.push({ kind: "lesson", cert, lesson, position: lessonIndex + 1, total: input.lessons.length, domain: domainKey ? domainByKey.get(domainKey) : undefined });
  }

  if (!weak) {
    const ranked = rankDomains(input.domains).find((d) => questionsIn(d.key) > 0);
    if (ranked) steps.push({ kind: "quiz", cert, domain: ranked, questions: questionsIn(ranked.key), why: "ranked" });
  }

  if (steps.length === 0) return review.length > 0 ? [...review, { kind: "thin-content", cert }] : [{ kind: "thin-content", cert }];
  return due >= REVIEW_FIRST_AT ? [...review, ...steps] : [steps[0]!, ...review, ...steps.slice(1)];
}

/** The one recommended next step. */
export function nextStep(input: NextStepInput): NextStep {
  return nextSteps(input)[0]!;
}

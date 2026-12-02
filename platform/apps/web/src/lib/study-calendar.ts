import { addDays, daysBetween, type IsoDate } from "./dates.ts";

/**
 * The day-by-day study calendar (ADR 0029).
 *
 * 1. Work: what is left to do for a cert, as an ordered list of items with minutes (lessons with their quiz, labs,
 *    practice blocks, a timed mock exam). study-plan.ts builds that list.
 * 2. Time: the minutes the learner set for each weekday (their usual week) with changes for single dates; a date
 *    set to 0 is a day off.
 * 3. Calendar: the items are laid out in order from today, each day taking what fits its time. The day before the
 *    exam is kept for rest and review. When the work does not fit before the exam at the set time, every study day
 *    is scaled up by the same factor so that it does, and the plan says how much study a day that takes.
 * 4. How achievable a date is: the work against the time available, as a level (comfortable to not realistic),
 *    with the earliest date the learner could sit the exam at the time they set.
 *
 * Everything here is pure and cheap, so the date forms run the same check in the browser while a date is picked.
 */

/** Used when the learner never set their hours. */
export const DEFAULT_HOURS_PER_WEEK = 4;
/** Share of a day kept for the review queue, and its cap in minutes. */
export const REVIEW_SHARE = 0.15;
export const REVIEW_DAILY_CAP = 15;
/** Most study a learner can set for one day. */
export const MAX_DAY_MINUTES = 600;
/** How far ahead the earliest exam date is searched for. */
export const HORIZON_DAYS = 730;
/**
 * When the work does not fit the set time, the date is rated by the study a day it takes against the time the
 * learner set. A stretch: up to 1.5 times the set time and 3 hours a day, or up to twice the set time while that is
 * 2 hours a day or less. Demanding: up to 4 times the set time and 5 hours a day. Beyond that it is not realistic.
 */
export const STRETCH = { ratio: 1.5, daily: 180, lightRatio: 2, lightDaily: 120 };
export const DEMANDING = { ratio: 4, daily: 300 };
/** Work fitting in this share of the available time is comfortable. */
export const COMFORTABLE_FACTOR = 0.8;

export type WorkKind = "lesson" | "practice" | "lab" | "mock" | "study";

export interface WorkItem {
  /** Stable for as long as the item is left to do; a move to another day is stored under it. */
  key: string;
  kind: WorkKind;
  label: string;
  minutes: number;
  href?: string;
  /** Course section or exam domain the item belongs to, for the weekly summary. */
  group?: string;
}

export interface StudyTime {
  /** Minutes for each weekday of a usual week, Monday first. */
  usual: number[];
  /** Minutes for single dates that differ from the usual week; 0 is a day off. */
  days: Record<IsoDate, number>;
}

function roundTo5(minutes: number): number {
  return Math.round(minutes / 5) * 5;
}

/** A usual week from hours a week, spread evenly over the seven days. */
export function usualFromHours(hoursPerWeek: number | null | undefined): number[] {
  const perDay = Math.max(5, roundTo5(((hoursPerWeek ?? DEFAULT_HOURS_PER_WEEK) * 60) / 7));
  return Array.from({ length: 7 }, () => perDay);
}

/** A stored usual week, or null when it is not seven whole numbers of minutes in range. */
export function parseUsual(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length !== 7) return null;
  if (!value.every((m) => Number.isInteger(m) && m >= 0 && m <= MAX_DAY_MINUTES)) return null;
  return value as number[];
}

/** 0 Monday to 6 Sunday. */
export function weekdayIndex(date: IsoDate): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export function minutesOn(time: StudyTime, date: IsoDate): number {
  return time.days[date] ?? time.usual[weekdayIndex(date)] ?? 0;
}

/** Minutes of a day kept for the review queue. */
export function reviewMinutes(dayMinutes: number): number {
  if (dayMinutes <= 0) return 0;
  return Math.min(dayMinutes, REVIEW_DAILY_CAP, Math.max(5, roundTo5(dayMinutes * REVIEW_SHARE)));
}

/** Minutes of a day left for new work once review is taken out. */
function contentMinutes(dayMinutes: number): number {
  return Math.max(0, dayMinutes - reviewMinutes(dayMinutes));
}

/** The last day new work is planned on: two days before the exam, so that the day before stays free. */
function lastWorkDay(examOn: IsoDate): IsoDate {
  return addDays(examOn, -2);
}

/**
 * The earliest exam date the work fits before at the set study time (the day after a rest day after the last
 * item), or null when the usual week has no study time at all or the date is more than two years away.
 */
export function earliestExamDate(today: IsoDate, totalMinutes: number, time: StudyTime): IsoDate | null {
  if (totalMinutes <= 0) return today;
  let left = totalMinutes;
  for (let i = 0; i <= HORIZON_DAYS; i++) {
    const date = addDays(today, i);
    left -= contentMinutes(minutesOn(time, date));
    if (left <= 0) return addDays(date, 2);
  }
  return null;
}

export type Level = "ready" | "comfortable" | "on-track" | "stretch" | "demanding" | "unrealistic" | "past";

export interface Feasibility {
  level: Level;
  /** Work left, in minutes. */
  totalMinutes: number;
  /** Minutes for new work between today and the exam at the set study time. */
  availableMinutes: number;
  /** Days with study time between today and the exam, the day before the exam left out. */
  studyDays: number;
  /** Average minutes the learner set for a study day. */
  setDaily: number;
  /** Average minutes a study day the exam date takes, review included, rounded to 5. */
  neededDaily: number;
  /** Work over available time; above 1 the days are scaled up by it. */
  factor: number;
  /** Earliest exam date at the set study time, or null (see earliestExamDate). */
  earliest: IsoDate | null;
  /** Days between the earliest date and the exam date (negative when the exam comes first). */
  spareDays: number | null;
}

/** How achievable an exam date is, from the work left and the study time set. */
export function assess(input: { today: IsoDate; examOn: IsoDate; totalMinutes: number; time: StudyTime }): Feasibility {
  const { today, examOn, time } = input;
  const totalMinutes = Math.max(0, Math.round(input.totalMinutes));
  const last = lastWorkDay(examOn);
  let availableMinutes = 0;
  let setMinutes = 0;
  let reviewTotal = 0;
  let studyDays = 0;
  for (let date = today; date <= last; date = addDays(date, 1)) {
    const m = minutesOn(time, date);
    if (m <= 0) continue;
    studyDays += 1;
    setMinutes += m;
    reviewTotal += reviewMinutes(m);
    availableMinutes += contentMinutes(m);
  }
  const earliest = earliestExamDate(today, totalMinutes, time);
  const factor = totalMinutes === 0 ? 0 : availableMinutes > 0 ? totalMinutes / availableMinutes : Infinity;
  const setDaily = studyDays > 0 ? roundTo5(setMinutes / studyDays) : 0;
  const neededDaily = studyDays > 0 ? Math.max(5, roundTo5((totalMinutes + reviewTotal) / studyDays)) : 0;
  const ratio = setDaily > 0 ? neededDaily / setDaily : Infinity;
  const level: Level =
    examOn < today
      ? "past"
      : totalMinutes === 0
        ? "ready"
        : factor <= COMFORTABLE_FACTOR
          ? "comfortable"
          : factor <= 1
            ? "on-track"
            : studyDays === 0
              ? "unrealistic"
              : (ratio <= STRETCH.ratio && neededDaily <= STRETCH.daily) || (ratio <= STRETCH.lightRatio && neededDaily <= STRETCH.lightDaily)
                ? "stretch"
                : ratio <= DEMANDING.ratio && neededDaily <= DEMANDING.daily
                  ? "demanding"
                  : "unrealistic";
  return {
    level,
    totalMinutes,
    availableMinutes,
    studyDays,
    setDaily,
    neededDaily: factor > 1 ? neededDaily : setDaily,
    factor,
    earliest,
    spareDays: earliest ? daysBetween(earliest, examOn) : null,
  };
}

export const LEVEL_LABEL: Record<Level, string> = {
  ready: "Ready",
  comfortable: "Comfortable",
  "on-track": "On track",
  stretch: "Doable with more time",
  demanding: "Very demanding",
  unrealistic: "Not realistic",
  past: "Date passed",
};

function hm(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

const DAY_MONTH = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function longDate(date: IsoDate): string {
  return DAY_MONTH.format(new Date(`${date}T00:00:00Z`));
}

/** One or two sentences on how achievable the date is and what it takes. */
export function feasibilityNote(f: Feasibility): string {
  const work = `About ${hm(roundTo5(f.totalMinutes))} of study left`;
  const days = `${f.studyDays} study day${f.studyDays === 1 ? "" : "s"}`;
  const earliest = f.earliest ? ` At the time you set, the earliest realistic exam date is ${longDate(f.earliest)}.` : "";
  switch (f.level) {
    case "past":
      return "This exam date has passed. Set a new date, or mark the cert passed on Certifications.";
    case "ready":
      return "Nothing is left on the plan. Keep it fresh with review and a timed mock exam.";
    case "comfortable":
      return `${work}. At the time you set you finish with ${f.spareDays ?? 0} day${f.spareDays === 1 ? "" : "s"} to spare, so there is room for days off.`;
    case "on-track":
      return `${work} and ${days} before the exam. The time you set is enough, with little room to spare.`;
    case "stretch":
      return `${work}. To make this date you need about ${hm(f.neededDaily)} on each of your ${days}, up from the ${hm(f.setDaily)} you set.${earliest}`;
    case "demanding":
      return `${work}. This date takes about ${hm(f.neededDaily)} on each of your ${days}, well above the ${hm(f.setDaily)} you set.${earliest}`;
    case "unrealistic":
      return f.studyDays === 0
        ? `${work} and no study day before the exam.${earliest}`
        : `${work}. This date would take about ${hm(f.neededDaily)} on each of your ${days}.${earliest}`;
  }
}

export interface PlacedItem extends WorkItem {
  /** Moved to this day by the learner. */
  pinned: boolean;
}

export type DayPhase = "study" | "off" | "rest" | "exam";

export interface CalendarDay {
  date: IsoDate;
  phase: DayPhase;
  /** Minutes the learner set for the day. */
  set: number;
  /** True when the date differs from the usual week. */
  custom: boolean;
  /** Minutes for the review queue. */
  review: number;
  items: PlacedItem[];
  /** Review plus the items. */
  minutes: number;
}

export interface StudyCalendar {
  /** Every day from today to the exam. */
  days: CalendarDay[];
  feasibility: Feasibility;
  /** Items that found no day (no study day before the exam). */
  unplaced: WorkItem[];
  /** The day the last item is planned on. */
  finishOn: IsoDate | null;
}

/**
 * Lays the work out day by day. Each study day adds its time to a running budget and takes the next items while
 * at least half of the next one fits, so a day is never off by more than half an item and the days even out. Items
 * the learner moved go on their day on top of what the day already holds: a move never pushes another item out, so a
 * day takes as many items as the learner puts there, and the plan after it simply ends sooner.
 */
export function buildCalendar(input: { today: IsoDate; examOn: IsoDate; items: WorkItem[]; time: StudyTime; pins?: Record<string, IsoDate> }): StudyCalendar {
  const { today, examOn, items, time } = input;
  const feasibility = assess({ today, examOn, totalMinutes: items.reduce((s, i) => s + i.minutes, 0), time });
  if (examOn < today) return { days: [], feasibility, unplaced: items, finishOn: null };
  const last = lastWorkDay(examOn);
  const scale = Number.isFinite(feasibility.factor) && feasibility.factor > 1 ? feasibility.factor : 1;

  // A move holds while its day is before the exam's rest day, whatever time the day has (a day off included: it
  // then holds just what the learner put there); otherwise the item goes back in line.
  const pinned = new Map<IsoDate, WorkItem[]>();
  const queue: WorkItem[] = [];
  for (const item of items) {
    const day = input.pins?.[item.key];
    if (day && day >= today && day <= last) pinned.set(day, [...(pinned.get(day) ?? []), item]);
    else queue.push(item);
  }

  const days: CalendarDay[] = [];
  let budget = 0;
  let finishOn: IsoDate | null = null;
  for (let date = today; date <= examOn; date = addDays(date, 1)) {
    const set = minutesOn(time, date);
    const custom = date in time.days;
    if (date === examOn) {
      days.push({ date, phase: "exam", set, custom, review: 0, items: [], minutes: 0 });
      continue;
    }
    const review = reviewMinutes(set);
    if (date > last) {
      days.push({ date, phase: "rest", set, custom, review, items: [], minutes: review });
      continue;
    }
    if (set <= 0 && !pinned.has(date)) {
      days.push({ date, phase: "off", set, custom, review: 0, items: [], minutes: 0 });
      continue;
    }
    const placed: PlacedItem[] = (pinned.get(date) ?? []).map((i) => ({ ...i, pinned: true }));
    // Moved items come on top of the day's own share: they take no budget, so nothing planned here is pushed out.
    budget += contentMinutes(set) * scale;
    while (queue.length > 0 && budget + 1e-6 >= queue[0]!.minutes / 2) {
      const item = queue.shift()!;
      budget -= item.minutes;
      placed.push({ ...item, pinned: false });
    }
    if (placed.length > 0) finishOn = date;
    days.push({ date, phase: "study", set, custom, review, items: placed, minutes: review + placed.reduce((s, i) => s + i.minutes, 0) });
  }
  // Scaled up, everything fits by the last study day; rounding may leave an item, which goes on that day.
  if (queue.length > 0 && scale > 1) {
    const lastStudy = days.findLast((d) => d.phase === "study");
    if (lastStudy) {
      for (const item of queue.splice(0)) {
        lastStudy.items.push({ ...item, pinned: false });
        lastStudy.minutes += item.minutes;
      }
      finishOn = lastStudy.date;
    }
  }
  return { days, feasibility, unplaced: queue, finishOn: queue.length > 0 ? null : finishOn };
}

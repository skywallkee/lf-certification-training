import { describe, expect, it } from "vitest";
import { dueReminders, localClock, NUDGE_AFTER_DAYS, type ReminderContext } from "../src/lib/reminders.ts";
import { assess, buildCalendar, earliestExamDate, feasibilityNote, minutesOn, parseUsual, reviewMinutes, usualFromHours, weekdayIndex, type StudyTime, type WorkItem } from "../src/lib/study-calendar.ts";
import { buildPlan, buildWork, domainGap, hoursNeeded, studyMinutes, weekStart, type PlanDomain, type PlanInput, type WorkInput } from "../src/lib/study-plan.ts";

const CKA: PlanDomain[] = [
  { key: "cluster", name: "Cluster architecture", weight: 25, mastery: 0.33, answers: 0 },
  { key: "workloads", name: "Workloads", weight: 15, mastery: 0.33, answers: 0 },
  { key: "networking", name: "Networking", weight: 20, mastery: 0.33, answers: 0 },
  { key: "storage", name: "Storage", weight: 10, mastery: 0.33, answers: 0 },
  { key: "troubleshooting", name: "Troubleshooting", weight: 30, mastery: 0.33, answers: 0 },
];

/** 60 minutes every day: 10 for review, 50 for new work. */
const HOUR: StudyTime = { usual: [60, 60, 60, 60, 60, 60, 60], days: {} };

function lessons(n: number, minutes = 20): WorkItem[] {
  return Array.from({ length: n }, (_, i) => ({ key: `lesson:l${i + 1}`, kind: "lesson" as const, label: `${i + 1}. Lesson ${i + 1}`, minutes, href: `/l${i + 1}`, group: i < n / 2 ? "Core concepts" : "Scheduling" }));
}

function workInput(over: Partial<WorkInput> = {}): WorkInput {
  return {
    cert: "CKA",
    examStyle: "performance",
    lessons: Array.from({ length: 10 }, (_, i) => ({ id: `l${i + 1}`, number: i + 1, title: `Lesson ${i + 1}`, minutes: 20, href: `/l${i + 1}`, section: "Core concepts", quizQuestions: 4 })),
    lessonCount: 12,
    labs: [
      { id: "lab-a", title: "Fix a node", minutes: 45 },
      { id: "lab-b", title: "Expose a service", minutes: 30 },
    ],
    questionsLeft: 30,
    mock: { minutes: 120, href: "/mocks/cka-full" },
    domains: CKA,
    ...over,
  };
}

function input(over: Partial<PlanInput> = {}): PlanInput {
  // 2026-11-25 is a Wednesday.
  return { cert: "CKA", today: "2026-11-25", examOn: "2027-01-20", work: buildWork(workInput()), time: HOUR, ...over };
}

describe("study time", () => {
  it("spreads hours a week evenly, and reads a stored week", () => {
    expect(usualFromHours(4)).toEqual([35, 35, 35, 35, 35, 35, 35]);
    expect(usualFromHours(null)).toEqual(usualFromHours(4));
    expect(parseUsual([60, 0, 60, 0, 60, 0, 0])).toEqual([60, 0, 60, 0, 60, 0, 0]);
    expect(parseUsual([60, 0, 60])).toBeNull();
    expect(parseUsual([60, 0, 60, 0, 60, 0, 9999])).toBeNull();
    expect(parseUsual(null)).toBeNull();
  });

  it("takes a single date over the usual week", () => {
    const time: StudyTime = { usual: [30, 30, 30, 30, 30, 90, 0], days: { "2026-11-28": 0, "2026-11-29": 120 } };
    expect(weekdayIndex("2026-11-25")).toBe(2);
    expect(minutesOn(time, "2026-11-25")).toBe(30);
    expect(minutesOn(time, "2026-11-28")).toBe(0); // a Saturday taken off
    expect(minutesOn(time, "2026-11-29")).toBe(120); // a Sunday with time
    expect(minutesOn(time, "2026-12-06")).toBe(0);
  });

  it("keeps a little of each day for review", () => {
    expect(reviewMinutes(0)).toBe(0);
    expect(reviewMinutes(35)).toBe(5);
    expect(reviewMinutes(60)).toBe(10);
    expect(reviewMinutes(240)).toBe(15);
  });
});

describe("work left", () => {
  it("lists lessons with their quiz, labs, practice and the mock exam last", () => {
    const { items, basis } = buildWork(workInput());
    expect(basis).toBe("content");
    expect(items.filter((i) => i.kind === "lesson")).toHaveLength(10);
    expect(items.find((i) => i.key === "lesson:l1")).toMatchObject({ label: "1. Lesson 1", minutes: 26, group: "Core concepts" });
    expect(items.filter((i) => i.kind === "lab").map((i) => i.key)).toEqual(["lab:lab-a", "lab:lab-b"]);
    // 30 questions at 1.5 minutes: one 30-minute block and one of 15.
    expect(items.filter((i) => i.key.startsWith("practice:")).map((i) => i.minutes)).toEqual([30, 15]);
    expect(items.at(-2)!.kind).toBe("mock");
    expect(items.at(-1)!.key).toBe("weak-spots");
    // Labs and practice sit between the lessons, not in one lump.
    expect(items[0]!.kind).toBe("lesson");
    expect(items.findIndex((i) => i.kind === "lab")).toBeLessThan(8);
  });

  it("falls back to a typical course by domain gap for a cert with no lessons", () => {
    expect(domainGap(CKA[0]!)).toBe(1);
    expect(domainGap({ ...CKA[0]!, answers: 10, mastery: 0.9 })).toBe(0);
    expect(hoursNeeded("performance", CKA)).toBe(40);
    expect(hoursNeeded("multiple-choice", CKA)).toBe(20);
    const { items, basis } = buildWork(workInput({ lessons: [], lessonCount: 0, labs: [], questionsLeft: 0, mock: null }));
    expect(basis).toBe("typical");
    expect(items.every((i) => i.kind === "study")).toBe(true);
    expect(items.reduce((s, i) => s + i.minutes, 0)).toBeGreaterThan(38 * 60);
    expect(items[0]!.label).toBe("Study Troubleshooting");
    const ready = buildWork(workInput({ lessons: [], lessonCount: 0, labs: [], questionsLeft: 0, mock: null, domains: CKA.map((d) => ({ ...d, answers: 30, mastery: 0.9 })) }));
    expect(ready.items).toHaveLength(0);
  });
});

describe("study calendar", () => {
  it("lays the work out in order, a day at a time, and keeps the day before the exam free", () => {
    const cal = buildCalendar({ today: "2026-11-25", examOn: "2026-12-09", items: lessons(12), time: HOUR });
    expect(cal.days).toHaveLength(15);
    expect(cal.days[0]).toMatchObject({ date: "2026-11-25", phase: "study", review: 10 });
    // 50 minutes of new work a day takes two 20-minute lessons, or three when at least half of the third fits.
    expect(cal.days[0]!.items.map((i) => i.key)).toEqual(["lesson:l1", "lesson:l2", "lesson:l3"]);
    expect(cal.days[1]!.items.map((i) => i.key)).toEqual(["lesson:l4", "lesson:l5"]);
    expect(cal.days.flatMap((d) => d.items.map((i) => i.key))).toEqual(lessons(12).map((i) => i.key));
    expect(cal.days.at(-1)!.phase).toBe("exam");
    expect(cal.days.at(-2)).toMatchObject({ phase: "rest", items: [] });
    expect(cal.finishOn).toBe("2026-11-29");
    expect(cal.unplaced).toHaveLength(0);
    for (const d of cal.days) expect(d.minutes).toBeLessThanOrEqual(d.set + 10);
  });

  it("plans nothing on a day off and moves the work to the next days", () => {
    const time: StudyTime = { usual: HOUR.usual, days: { "2026-11-26": 0 } };
    const cal = buildCalendar({ today: "2026-11-25", examOn: "2026-12-09", items: lessons(12), time });
    expect(cal.days[1]).toMatchObject({ date: "2026-11-26", phase: "off", custom: true, items: [], minutes: 0 });
    expect(cal.days[2]!.items[0]!.key).toBe("lesson:l4");
    expect(cal.finishOn).toBe("2026-11-30");
  });

  it("puts a moved item on its day and fills the rest around it", () => {
    const cal = buildCalendar({ today: "2026-11-25", examOn: "2026-12-09", items: lessons(12), time: HOUR, pins: { "lesson:l12": "2026-11-25", "lesson:l1": "2026-12-08" } });
    // The first move holds; the second names the rest day before the exam, so that lesson stays in line.
    expect(cal.days[0]!.items[0]).toMatchObject({ key: "lesson:l12", pinned: true });
    expect(cal.days[0]!.items[1]).toMatchObject({ key: "lesson:l1", pinned: false });
    expect(cal.days.flatMap((d) => d.items)).toHaveLength(12);
  });

  it("adds a moved item to its day without pushing out what the day already holds", () => {
    const base = buildCalendar({ today: "2026-11-25", examOn: "2026-12-09", items: lessons(12), time: HOUR });
    expect(base.days[0]!.items.map((i) => i.key)).toEqual(["lesson:l1", "lesson:l2", "lesson:l3"]);
    // Pull lessons 7, 8 and 9 to today: today keeps its own three and holds all six.
    const pins = { "lesson:l7": "2026-11-25", "lesson:l8": "2026-11-25", "lesson:l9": "2026-11-25" };
    const cal = buildCalendar({ today: "2026-11-25", examOn: "2026-12-09", items: lessons(12), time: HOUR, pins });
    expect(cal.days[0]!.items.map((i) => i.key)).toEqual(["lesson:l7", "lesson:l8", "lesson:l9", "lesson:l1", "lesson:l2", "lesson:l3"]);
    expect(cal.days[1]!.items.map((i) => i.key)).toEqual(base.days[1]!.items.map((i) => i.key));
    expect(cal.days.flatMap((d) => d.items)).toHaveLength(12);
    expect(cal.finishOn! < base.finishOn!).toBe(true);
  });

  it("lets the line move up when the item next in line is moved away", () => {
    // A day of an hour holds 50 minutes of new work: lesson a (40) fits, and b (40) waits for tomorrow.
    const items: WorkItem[] = [40, 40, 10, 40].map((minutes, i) => ({ key: `lesson:${"abcd"[i]}`, kind: "lesson", label: "abcd"[i]!, minutes }));
    const today = (pins: Record<string, string>) =>
      buildCalendar({ today: "2026-11-25", examOn: "2026-12-09", items, time: HOUR, pins }).days[0]!.items.map((i) => i.key);
    expect(today({})).toEqual(["lesson:a"]);
    // Moving c, which is behind b, adds just c.
    expect(today({ "lesson:c": "2026-11-25" })).toEqual(["lesson:c", "lesson:a"]);
    // Moving b, the next in line, also lets the short c behind it into the time today has left. Nothing is pushed
    // out; the plan ends sooner.
    expect(today({ "lesson:b": "2026-11-25" })).toEqual(["lesson:b", "lesson:a", "lesson:c"]);
  });

  it("keeps moved items on their day when the day's time changes, even to a day off", () => {
    const pins = { "lesson:l7": "2026-11-26" };
    const short: StudyTime = { usual: HOUR.usual, days: { "2026-11-26": 15 } };
    expect(buildCalendar({ today: "2026-11-25", examOn: "2026-12-09", items: lessons(12), time: short, pins }).days[1]!.items[0]).toMatchObject({ key: "lesson:l7", pinned: true });
    const off: StudyTime = { usual: HOUR.usual, days: { "2026-11-26": 0 } };
    const cal = buildCalendar({ today: "2026-11-25", examOn: "2026-12-09", items: lessons(12), time: off, pins });
    // The day off holds only what was put there by hand: nothing is added automatically, and there is no review.
    expect(cal.days[1]).toMatchObject({ phase: "study", set: 0, review: 0, minutes: 20 });
    expect(cal.days[1]!.items.map((i) => i.key)).toEqual(["lesson:l7"]);
    // Without the move the plan goes back to course order.
    expect(buildCalendar({ today: "2026-11-25", examOn: "2026-12-09", items: lessons(12), time: off }).days[1]!.phase).toBe("off");
  });

  it("scales the days up when the exam date is early, so everything still fits", () => {
    // 40 lessons of 20 minutes is 800 minutes; 5 study days at 50 minutes hold 250.
    const cal = buildCalendar({ today: "2026-11-25", examOn: "2026-12-01", items: lessons(40), time: HOUR });
    expect(cal.unplaced).toHaveLength(0);
    expect(cal.days.flatMap((d) => d.items)).toHaveLength(40);
    expect(cal.feasibility.factor).toBeGreaterThan(3);
    expect(cal.feasibility.level).toBe("demanding");
    const study = cal.days.filter((d) => d.phase === "study");
    expect(study).toHaveLength(5);
    for (const d of study) expect(Math.abs(d.minutes - 170)).toBeLessThanOrEqual(10);
  });

  it("rates a date from the work against the time, with the study a day it takes", () => {
    const at = (examOn: string, totalMinutes: number) => assess({ today: "2026-11-25", examOn, totalMinutes, time: HOUR });
    // 12 study days at 50 minutes of new work: 600 minutes.
    expect(at("2026-12-08", 300)).toMatchObject({ level: "comfortable", studyDays: 12, availableMinutes: 600, neededDaily: 60 });
    expect(at("2026-12-08", 500).level).toBe("on-track");
    const stretch = at("2026-12-08", 700);
    expect(stretch).toMatchObject({ level: "stretch", setDaily: 60, neededDaily: 70 });
    expect(feasibilityNote(stretch)).toMatch(/you need about 1 h 10 min on each of your 12 study days, up from the 1 h you set/);
    expect(at("2026-12-08", 1200).level).toBe("stretch"); // 1 h 50 min a day, under twice the hour set
    expect(at("2026-12-08", 1600).level).toBe("demanding");
    const no = at("2026-12-08", 3000);
    expect(no.level).toBe("unrealistic");
    expect(feasibilityNote(no)).toMatch(/earliest realistic exam date is/);
    expect(at("2026-12-08", 0).level).toBe("ready");
    expect(at("2026-11-26", 60)).toMatchObject({ level: "unrealistic", studyDays: 0 });
    expect(at("2026-11-01", 60).level).toBe("past");
  });

  it("finds the earliest realistic exam date at the set time", () => {
    // 450 minutes at 50 a day: done on the ninth day, then a rest day, then the exam.
    expect(earliestExamDate("2026-11-25", 450, HOUR)).toBe("2026-12-05");
    expect(assess({ today: "2026-11-25", examOn: "2026-12-05", totalMinutes: 450, time: HOUR }).level).toBe("on-track");
    expect(assess({ today: "2026-11-25", examOn: "2026-12-04", totalMinutes: 450, time: HOUR }).level).toBe("stretch");
    // Weekends off push it out.
    expect(earliestExamDate("2026-11-25", 450, { usual: [60, 60, 60, 60, 60, 0, 0], days: {} })).toBe("2026-12-09");
    expect(earliestExamDate("2026-11-25", 450, { usual: [0, 0, 0, 0, 0, 0, 0], days: {} })).toBeNull();
    expect(earliestExamDate("2026-11-25", 0, HOUR)).toBe("2026-11-25");
  });
});

describe("study plan", () => {
  it("finds the Monday of a week", () => {
    expect(weekStart("2026-11-25")).toBe("2026-11-23");
    expect(weekStart("2026-11-23")).toBe("2026-11-23");
    expect(weekStart("2026-11-29")).toBe("2026-11-23");
  });

  it("groups the calendar by week, from this week to the exam week", () => {
    const plan = buildPlan(input());
    expect(plan.weeks[0]!.start).toBe("2026-11-25");
    expect(plan.weeks[0]!.end).toBe("2026-11-29");
    expect(plan.weeks.at(-1)!.end).toBe("2027-01-20");
    expect(plan.weeks.at(-1)!.phase).toBe("exam");
    expect(plan.weeks.at(-1)!.tasks.map((t) => t.kind)).toEqual(["review", "rest", "exam"]);
    expect(plan.weeks[0]!.phase).toBe("learn");
    expect(plan.weeks[0]!.focus).toEqual(["Core concepts"]);
    expect(plan.weeks[0]!.tasks[0]).toMatchObject({ kind: "review", href: "/review" });
    expect(plan.weeks[0]!.tasks[1]!.label).toMatch(/^\d+ lessons in Core concepts$/);
    expect(plan.weeks.some((w) => w.phase === "prepare" && w.tasks.some((t) => t.kind === "mock"))).toBe(true);
    // Once the work is done the weeks before the exam are review only.
    expect(plan.weeks.at(-2)!.phase).toBe("review");
    expect(plan.level).toBe("comfortable");
    expect(plan.daysLeft).toBe(56);
    for (const w of plan.weeks) expect(w.minutes).toBe(plan.calendar.days.filter((d) => d.date >= w.start && d.date <= w.end).reduce((s, d) => s + d.minutes, 0));
  });

  it("says what an early date takes instead of calling the learner behind", () => {
    // 530 minutes of work and 8 study days of 50 minutes.
    const plan = buildPlan(input({ examOn: "2026-12-04" }));
    expect(plan.level).toBe("stretch");
    expect(plan.note).toMatch(/To make this date you need about 1 h 15 min on each of your 8 study days, up from the 1 h you set/);
    expect(plan.calendar.unplaced).toHaveLength(0);
  });

  it("explains a typical estimate for a cert with no lessons", () => {
    const work = buildWork(workInput({ lessons: [], lessonCount: 0, labs: [], questionsLeft: 0, mock: null }));
    const plan = buildPlan(input({ work }));
    expect(plan.basis).toBe("typical");
    expect(plan.note).toMatch(/CKA has no lessons here yet/);
    expect(plan.weeks[0]!.tasks.some((t) => t.label === "Study Troubleshooting")).toBe(true);
  });

  it("handles an exam this week and an exam today", () => {
    const soon = buildPlan(input({ examOn: "2026-11-28" }));
    expect(soon.weeks).toHaveLength(1);
    expect(soon.weeks[0]!.phase).toBe("exam");
    const today = buildPlan(input({ examOn: "2026-11-25" }));
    expect(today.weeks[0]!.minutes).toBe(0);
    expect(today.daysLeft).toBe(0);
  });

  it("flags a date in the past", () => {
    const past = buildPlan(input({ examOn: "2026-11-01" }));
    expect(past.weeks).toHaveLength(0);
    expect(past.level).toBe("past");
    expect(past.note).toMatch(/passed/);
  });

  it("estimates study minutes from activity", () => {
    expect(studyMinutes({ answers: 10, lessonMinutes: 20, sessionMinutes: 45 })).toBe(80);
  });
});

describe("reminders", () => {
  const base: ReminderContext = {
    // Monday 30 November 2026, 09:30 UTC = 11:30 in Bucharest.
    now: new Date("2026-11-30T09:30:00Z"),
    timeZone: "Europe/Bucharest",
    prefs: { weekly: true, nudge: true, exam: true, day: 1, hour: 8 },
    lastStudyDay: "2026-11-29",
    onboardedDay: "2026-11-01",
    exams: [{ cert: "CKA", examOn: "2026-12-07" }],
  };

  it("reads the weekday and hour in the learner's time zone", () => {
    expect(localClock("Europe/Bucharest", base.now)).toEqual({ weekday: 1, hour: 11 });
    expect(localClock("America/Los_Angeles", base.now)).toEqual({ weekday: 1, hour: 1 });
  });

  it("sends the weekly plan on the chosen day and the countdown a week before", () => {
    const due = dueReminders(base);
    expect(due.map((d) => d.key)).toEqual(["weekly:2026-11-30", "exam:CKA:2026-12-07:7"]);
  });

  it("waits for the chosen hour", () => {
    expect(dueReminders({ ...base, prefs: { ...base.prefs, hour: 12 } })).toEqual([]);
  });

  it("sends no weekly plan without an upcoming exam, or on another day", () => {
    expect(dueReminders({ ...base, exams: [] }).some((d) => d.kind === "weekly")).toBe(false);
    expect(dueReminders({ ...base, prefs: { ...base.prefs, day: 2 } }).some((d) => d.kind === "weekly")).toBe(false);
  });

  it("nudges once per quiet spell, after the set number of days", () => {
    const idle = { ...base, lastStudyDay: "2026-11-26" };
    const nudge = dueReminders(idle).find((d) => d.kind === "nudge");
    expect(nudge?.key).toBe("nudge:2026-11-26");
    expect(dueReminders({ ...base, lastStudyDay: "2026-11-28" }).some((d) => d.kind === "nudge")).toBe(false);
    // Never studied: counts from onboarding.
    expect(dueReminders({ ...base, lastStudyDay: null }).find((d) => d.kind === "nudge")?.key).toBe("nudge:2026-11-01");
    expect(NUDGE_AFTER_DAYS).toBe(3);
  });

  it("sends nothing that is turned off", () => {
    expect(dueReminders({ ...base, lastStudyDay: "2026-11-01", prefs: { ...base.prefs, weekly: false, nudge: false, exam: false } })).toEqual([]);
  });

  it("sends the day-before countdown", () => {
    const due = dueReminders({ ...base, exams: [{ cert: "CKA", examOn: "2026-12-01" }] });
    expect(due.some((d) => d.key === "exam:CKA:2026-12-01:1")).toBe(true);
  });
});

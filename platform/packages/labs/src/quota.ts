import type { SlotDecision } from "./capacity.ts";

/**
 * Lab allowance. Each learner has a lab time limit (N minutes per UTC day, Monday-to-Sunday UTC week or calendar
 * month, or unlimited; admins set it per user in Admin > Users, default 300 minutes a day) and one active
 * session at a time; the platform has a ceiling on concurrent sessions (local Docker capacity now, the cloud
 * spending cap later). A session counts from the moment its terminal is ready until it ends, so boot time and
 * failed boots are free.
 */

export interface UsageRow {
  readyAt: Date | null;
  endedAt: Date | null;
  expiresAt: Date | null;
}

export function monthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export function nextMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

export type LimitPeriod = "day" | "week" | "month";

export const LIMIT_PERIODS: readonly LimitPeriod[] = ["day", "week", "month"];

/**
 * A learner's allowance of something per period: lab minutes, or mock exam attempts. Admins set it per user in
 * Admin > Users; without their own, a learner has the site default.
 */
export type UsageLimit = { kind: "unlimited" } | { kind: "limited"; period: LimitPeriod; amount: number };

/** What a limit counts. */
export type LimitKind = "lab_minutes" | "mock_exams";

/** Everyone's limits until an admin changes them: 300 lab minutes and 5 mock exams a day. */
export const DEFAULT_LIMITS: Record<LimitKind, UsageLimit> = {
  lab_minutes: { kind: "limited", period: "day", amount: 300 },
  mock_exams: { kind: "limited", period: "day", amount: 5 },
};

/** The largest amount an admin can give in one period (31 days of round-the-clock labs). */
export const MAX_LIMIT_AMOUNT = 31 * 24 * 60;

/** Start of the period that contains now, in UTC. Weeks start on Monday. */
export function periodStart(period: LimitPeriod, now: Date): Date {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();
  if (period === "month") return new Date(Date.UTC(y, m, 1));
  if (period === "day") return new Date(Date.UTC(y, m, d));
  const sinceMonday = (now.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(y, m, d - sinceMonday));
}

/** When the period that contains now ends and the minutes come back. */
export function nextPeriodStart(period: LimitPeriod, now: Date): Date {
  const s = periodStart(period, now);
  if (period === "month") return new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + 1, 1));
  return new Date(s.getTime() + (period === "day" ? 1 : 7) * 86_400_000);
}

const UNITS: Record<LimitKind, [string, string]> = { lab_minutes: ["minute", "minutes"], mock_exams: ["mock exam", "mock exams"] };

/** "300 minutes a day", "5 mock exams a day", "Unlimited" */
export function describeLimit(limit: UsageLimit, what: LimitKind): string {
  if (limit.kind === "unlimited") return "Unlimited";
  const [one, many] = UNITS[what];
  return `${limit.amount} ${limit.amount === 1 ? one : many} a ${limit.period}`;
}

/** What is left of a limit given what was used in its current period; null when unlimited. */
export function amountLeft(limit: UsageLimit, used: number): number | null {
  return limit.kind === "unlimited" ? null : Math.max(0, limit.amount - used);
}

/** Start of the window usage is counted over: the limit's period, or this month when unlimited. */
export function usageWindowStart(limit: UsageLimit, now: Date): Date {
  return periodStart(limit.kind === "unlimited" ? "month" : limit.period, now);
}

/**
 * Minutes used since `from` (the start of this month unless given). A running session counts up to now (never
 * past its expiry); a session that started before `from` counts only its part after it.
 */
export function minutesUsed(rows: UsageRow[], now: Date, fromDate: Date = monthStart(now)): number {
  const from = fromDate.getTime();
  let ms = 0;
  for (const r of rows) {
    if (!r.readyAt) continue;
    let end = (r.endedAt ?? now).getTime();
    if (r.expiresAt) end = Math.min(end, r.expiresAt.getTime());
    const start = Math.max(r.readyAt.getTime(), from);
    if (end > start) ms += end - start;
  }
  return Math.ceil(ms / 60_000);
}

export type StartBlock =
  | { reason: "active-session"; sessionId: string }
  | { reason: "quota"; minutesLeft: number; resetsOn: Date; period: LimitPeriod }
  /** Every slot is taken or others are waiting: the learner can join the line (position null) or is in it. */
  | { reason: "capacity"; position: number | null; waiting: number }
  | { reason: "controller-down" };

export interface StartInput {
  labMinutes: number;
  /** Minutes used in the limit's current period. */
  minutesUsed: number;
  limit: UsageLimit;
  activeSessionId: string | null;
  /** Room on the machine for this learner now (capacity.ts slotFor). */
  slot: SlotDecision;
  now: Date;
}

/**
 * Why a learner cannot start a lab, or null when they can. A lab needs its full length in the allowance, so a
 * learner never starts a session the quota would cut short.
 */
export function startBlock(input: StartInput): StartBlock | null {
  if (input.activeSessionId) return { reason: "active-session", sessionId: input.activeSessionId };
  if (input.limit.kind === "limited") {
    const left = Math.max(0, input.limit.amount - input.minutesUsed);
    if (left < input.labMinutes) return { reason: "quota", minutesLeft: left, resetsOn: nextPeriodStart(input.limit.period, input.now), period: input.limit.period };
  }
  if (!input.slot.ok) return { reason: "capacity", position: input.slot.position, waiting: input.slot.waiting };
  return null;
}

/** The extension a learner can add once, in minutes. */
export const EXTEND_MINUTES = 15;

import { DEFAULT_LIMITS, LIMIT_PERIODS, MAX_LIMIT_AMOUNT, type LimitKind, type LimitPeriod, type UsageLimit } from "@lfct/labs";

export const LIMIT_KINDS: readonly LimitKind[] = ["lab_minutes", "mock_exams"];

/** The key of a kind's site-wide default in site_setting. */
export function defaultKey(kind: LimitKind): string {
  return `limit_default:${kind}`;
}

export type LimitRow = { period: string; amount: number | null };

export const isLimitKind = (v: unknown): v is LimitKind => typeof v === "string" && (LIMIT_KINDS as readonly string[]).includes(v);
const isPeriod = (v: unknown): v is LimitPeriod => typeof v === "string" && (LIMIT_PERIODS as readonly string[]).includes(v);

/** A stored limit (a user_limit row or a default's JSON), or null when it is not a valid one. */
export function limitFromRow(row: LimitRow | null | undefined): UsageLimit | null {
  if (!row) return null;
  if (row.period === "unlimited") return { kind: "unlimited" };
  const n = row.amount;
  if (isPeriod(row.period) && typeof n === "number" && Number.isInteger(n) && n >= 0) return { kind: "limited", period: row.period, amount: n };
  return null;
}

export function limitToRow(limit: UsageLimit): { period: LimitPeriod | "unlimited"; amount: number | null } {
  return limit.kind === "unlimited" ? { period: "unlimited", amount: null } : { period: limit.period, amount: limit.amount };
}

/** A kind's site default from its stored JSON, falling back to the built-in one (300 lab minutes, 5 mock exams a day). */
export function defaultLimitFrom(kind: LimitKind, value: unknown): UsageLimit {
  const v = value && typeof value === "object" ? (value as Partial<LimitRow>) : null;
  return limitFromRow(v ? { period: String(v.period), amount: typeof v.amount === "number" ? v.amount : null } : null) ?? DEFAULT_LIMITS[kind];
}

export type LimitChoice = { kind: "default" } | { kind: "set"; limit: UsageLimit };

/**
 * Reads an admin's form: period is "default" (for one user only), "unlimited", "day", "week" or "month"; amount is a
 * whole number for the last three.
 */
export function parseLimitForm(period: unknown, amount: unknown, allowDefault: boolean): { ok: true; choice: LimitChoice } | { ok: false; error: string } {
  if (period === "default" && allowDefault) return { ok: true, choice: { kind: "default" } };
  if (period === "unlimited") return { ok: true, choice: { kind: "set", limit: { kind: "unlimited" } } };
  if (!isPeriod(period)) return { ok: false, error: "Pick a limit." };
  const raw = String(amount ?? "").trim();
  if (!/^\d+$/.test(raw)) return { ok: false, error: "Enter the limit as a whole number." };
  const n = Number(raw);
  if (n > MAX_LIMIT_AMOUNT) return { ok: false, error: `Keep the limit at or under ${MAX_LIMIT_AMOUNT}.` };
  return { ok: true, choice: { kind: "set", limit: { kind: "limited", period, amount: n } } };
}

/** "today", "this week", "this month": the words for the current period. */
export function periodWords(period: LimitPeriod): string {
  return period === "day" ? "today" : `this ${period}`;
}

/** Heading of the learner's lab time card: "Lab time today", "Lab time this week", or "Lab time" when unlimited. */
export function labMeterTitle(limit: UsageLimit): string {
  return limit.kind === "unlimited" ? "Lab time" : `Lab time ${periodWords(limit.period)}`;
}

/** "3 of 5 mock exams left today", "Unlimited mock exams" */
export function mockLeftText(limit: UsageLimit, left: number | null): string {
  if (limit.kind === "unlimited" || left === null) return "Unlimited mock exams";
  return `${left} of ${limit.amount} mock ${limit.amount === 1 ? "exam" : "exams"} left ${periodWords(limit.period)}`;
}

/** "at 00:00 UTC on December 8": when a limit's period ends. */
export function resetWords(resetsOn: Date): string {
  const date = new Intl.DateTimeFormat("en", { day: "numeric", month: "long", timeZone: "UTC" }).format(resetsOn);
  return `at 00:00 UTC on ${date}`;
}

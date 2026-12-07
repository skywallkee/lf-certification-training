import "server-only";
import { and, eq, gte, inArray, isNull, or } from "drizzle-orm";
import { minutesUsed, periodStart, usageWindowStart, type LimitKind, type UsageLimit } from "@lfct/labs";
import { getDb } from "@/db";
import { labSession, siteSetting, userLimit } from "@/db/schema";
import { defaultKey, defaultLimitFrom, LIMIT_KINDS, limitFromRow } from "@/lib/limits";

export type Defaults = Record<LimitKind, UsageLimit>;

/** Everyone's limits unless an admin gave them their own (300 lab minutes and 5 mock exams a day until changed). */
export async function getDefaultLimits(): Promise<Defaults> {
  const rows = await getDb()
    .select({ key: siteSetting.key, value: siteSetting.value })
    .from(siteSetting)
    .where(inArray(siteSetting.key, LIMIT_KINDS.map(defaultKey)));
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  return { lab_minutes: defaultLimitFrom("lab_minutes", byKey.get(defaultKey("lab_minutes"))), mock_exams: defaultLimitFrom("mock_exams", byKey.get(defaultKey("mock_exams"))) };
}

export interface EffectiveLimit {
  limit: UsageLimit;
  /** The learner has their own limit rather than the default. */
  custom: boolean;
}

/** The limit of one kind that applies to this learner. */
export async function getLimitFor(userId: string, kind: LimitKind): Promise<EffectiveLimit> {
  const [[own], defaults] = await Promise.all([
    getDb()
      .select({ period: userLimit.period, amount: userLimit.amount })
      .from(userLimit)
      .where(and(eq(userLimit.userId, userId), eq(userLimit.kind, kind))),
    getDefaultLimits(),
  ]);
  const limit = limitFromRow(own);
  return limit ? { limit, custom: true } : { limit: defaults[kind], custom: false };
}

/** Every learner's own limits, by user then kind, for Admin > Users. */
export async function getAllCustomLimits(): Promise<Map<string, Partial<Record<LimitKind, UsageLimit>>>> {
  const rows = await getDb().select().from(userLimit);
  const out = new Map<string, Partial<Record<LimitKind, UsageLimit>>>();
  for (const r of rows) {
    const limit = limitFromRow(r);
    if (!limit) continue;
    out.set(r.userId, { ...out.get(r.userId), [r.kind]: limit });
  }
  return out;
}

/**
 * Lab minutes and mock exams each user used in the current period of their own limit (this month when unlimited),
 * for Admin > Users.
 */
export async function getUsageByUser(
  limitsOf: (userId: string) => Record<LimitKind, UsageLimit>,
  now = new Date(),
): Promise<Map<string, { labMinutes: number; mockExams: number }>> {
  // Every window starts at most a month or a week back; a day more covers labs that began just before it.
  const earliest = Math.min(periodStart("month", now).getTime(), periodStart("week", now).getTime());
  const since = new Date(earliest - 86_400_000);
  const rows = await getDb()
    .select({ userId: labSession.userId, mode: labSession.mode, readyAt: labSession.readyAt, startedAt: labSession.startedAt, endedAt: labSession.endedAt, expiresAt: labSession.expiresAt })
    .from(labSession)
    .where(or(gte(labSession.createdAt, since), isNull(labSession.endedAt)));
  const byUser = new Map<string, typeof rows>();
  for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);
  const out = new Map<string, { labMinutes: number; mockExams: number }>();
  for (const [userId, list] of byUser) {
    const limits = limitsOf(userId);
    const labFrom = usageWindowStart(limits.lab_minutes, now);
    const mockFrom = usageWindowStart(limits.mock_exams, now);
    out.set(userId, {
      labMinutes: minutesUsed(
        list.filter((r) => r.mode === "lab"),
        now,
        labFrom,
      ),
      mockExams: list.filter((r) => r.mode !== "lab" && r.startedAt && r.startedAt >= mockFrom).length,
    });
  }
  return out;
}

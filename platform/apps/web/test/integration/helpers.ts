import { randomUUID } from "node:crypto";
import { describe } from "vitest";
import { getDb } from "@/db";
import { profile, user } from "@/db/schema";
import { INTEGRATION_URL } from "./db-url.ts";

/** describe() that runs only with a database (TEST_DATABASE_URL), like the other packages' database tests. */
export const describeDb = describe.skipIf(!INTEGRATION_URL);

/** A new, onboarded learner of its own, so test files never share rows. */
export async function newLearner(opts: { role?: "user" | "admin"; timeZone?: string; onboarded?: boolean } = {}): Promise<string> {
  const id = randomUUID();
  await getDb().insert(user).values({ id, name: `Learner ${id.slice(0, 8)}`, email: `${id}@test.invalid`, emailVerified: true, role: opts.role ?? "user" });
  if (opts.onboarded !== false) {
    await getDb().insert(profile).values({ userId: id, timeZone: opts.timeZone ?? "UTC", goal: "golden", hoursPerWeek: 4, focusCert: "CKA", onboardedAt: new Date() });
  }
  return id;
}

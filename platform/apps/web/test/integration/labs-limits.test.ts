import { eq, inArray } from "drizzle-orm";
import { afterEach, expect, it } from "vitest";
import { getDb } from "@/db";
import { labQueue, labSession, quiz, siteSetting, userLimit } from "@/db/schema";
import { getActiveExam } from "@/server/discussions";
import { getLab, getSession, getUsage, leaveQueue, startOrQueue, touchQueue } from "@/server/labs";
import { getDefaultLimits, getLimitFor, getUsageByUser } from "@/server/limits";
import { canOpenMock, getMockUsage } from "@/server/mocks";
import { describeDb, newLearner } from "./helpers.ts";

/**
 * Lab sessions, the waiting line and usage limits against the database. This is the only test file that makes lab
 * sessions, because capacity counts every running session in the database.
 */
const LAB = "sample-cka-rbac-pod-reader";
const minutesAgo = (m: number, now = Date.now()) => new Date(now - m * 60_000);

describeDb("lab sessions, the waiting line and limits", () => {
  const made: string[] = [];
  async function learner() {
    const id = await newLearner();
    made.push(id);
    return id;
  }
  afterEach(async () => {
    if (made.length) {
      await getDb().delete(labSession).where(inArray(labSession.userId, made));
      await getDb().delete(labQueue).where(inArray(labQueue.userId, made));
    }
    await getDb().delete(siteSetting);
    delete process.env.LAB_MAX_ACTIVE_SESSIONS;
  });

  it("uses the site defaults (300 lab minutes and 5 mocks a day) until an admin changes them", async () => {
    const u = await learner();
    expect(await getDefaultLimits()).toEqual({
      lab_minutes: { kind: "limited", period: "day", amount: 300 },
      mock_exams: { kind: "limited", period: "day", amount: 5 },
    });
    await getDb().insert(siteSetting).values({ key: "limit_default:lab_minutes", value: { period: "week", amount: 600 } });
    expect(await getLimitFor(u, "lab_minutes")).toEqual({ limit: { kind: "limited", period: "week", amount: 600 }, custom: false });
    await getDb().insert(userLimit).values({ userId: u, kind: "lab_minutes", period: "unlimited", amount: null });
    expect(await getLimitFor(u, "lab_minutes")).toEqual({ limit: { kind: "unlimited" }, custom: true });
  });

  it("ignores a broken default in the settings table rather than locking everyone out", async () => {
    await getDb().insert(siteSetting).values({ key: "limit_default:mock_exams", value: { period: "fortnight", amount: -1 } });
    expect((await getDefaultLimits()).mock_exams).toEqual({ kind: "limited", period: "day", amount: 5 });
  });

  it("counts lab minutes from ready to end, and only lab sessions, in the limit's period", async () => {
    const u = await learner();
    // The last noon (UTC) that has passed: every session below falls in that day, whatever time the test runs at.
    const now = new Date();
    now.setUTCHours(12, 0, 0, 0);
    if (now.getTime() > Date.now()) now.setUTCDate(now.getUTCDate() - 1);
    const ago = (m: number) => minutesAgo(m, now.getTime());
    await getDb().insert(labSession).values([
      { userId: u, labId: LAB, certCode: "CKA", provider: "fake", minutes: 40, mode: "lab", status: "finished", readyAt: ago(50), startedAt: ago(50), endedAt: ago(20) },
      // A mock exam uses attempts, not minutes.
      { userId: u, labId: LAB, certCode: "CKA", provider: "fake", minutes: 120, mode: "exam", status: "finished", readyAt: ago(200), startedAt: ago(200), endedAt: ago(100) },
      // A failed boot never became ready, so it is free.
      { userId: u, labId: LAB, certCode: "CKA", provider: "fake", minutes: 40, mode: "lab", status: "failed", endedAt: ago(5) },
    ]);
    const usage = await getUsage(u, now);
    expect(usage.minutesUsed).toBe(30);
    expect(usage.minutesLeft).toBe(270);
    expect(usage.active).toBeNull();
    expect((await getMockUsage(u, now)).used).toBe(1);
    const byUser = await getUsageByUser(() => ({ lab_minutes: usage.limit, mock_exams: usage.limit }), now);
    expect(byUser.get(u)).toEqual({ labMinutes: 30, mockExams: 1 });
  });

  it("starts while there is room, then queues in order, and lets a learner leave the line", async () => {
    process.env.LAB_MAX_ACTIVE_SESSIONS = "1";
    const lab = (await getLab(LAB))!;
    const [a, b, c] = [await learner(), await learner(), await learner()];
    const first = await startOrQueue(a, lab, "lab");
    expect(first).toHaveProperty("started");
    // A session counts against capacity while it boots and runs.
    expect(await startOrQueue(b, lab, "lab")).toEqual({ queued: { position: 1, waiting: 1 } });
    expect(await startOrQueue(c, lab, "lab")).toEqual({ queued: { position: 2, waiting: 2 } });
    // Pressing Start again keeps the learner's place.
    expect(await startOrQueue(b, lab, "lab")).toEqual({ queued: { position: 1, waiting: 2 } });
    expect(await touchQueue(c)).toMatchObject({ position: 2, waiting: 2, turn: false });

    await getDb().update(labSession).set({ status: "finished", endedAt: new Date() }).where(eq(labSession.id, (first as { started: string }).started));
    expect(await touchQueue(b)).toMatchObject({ position: 1, turn: true });
    // The second in line cannot jump ahead of the first, even with room free.
    expect(await touchQueue(c)).toMatchObject({ position: 2, turn: false });
    await leaveQueue(b);
    expect(await touchQueue(b)).toBeNull();
    expect(await touchQueue(c)).toMatchObject({ position: 1, turn: true });
  });

  it("never overfills the machine when many learners press Start at once", async () => {
    process.env.LAB_MAX_ACTIVE_SESSIONS = "2";
    const lab = (await getLab(LAB))!;
    const users = await Promise.all(Array.from({ length: 6 }, () => learner()));
    const results = await Promise.all(users.map((u) => startOrQueue(u, lab, "lab")));
    expect(results.filter((r) => "started" in r)).toHaveLength(2);
    const queued = results.flatMap((r) => ("queued" in r ? [r.queued.position] : [])).sort();
    expect(queued).toEqual([1, 2, 3, 4]);
  });

  it("refuses a second active session for the same learner", async () => {
    const lab = (await getLab(LAB))!;
    const u = await learner();
    await startOrQueue(u, lab, "lab");
    await expect(startOrQueue(u, lab, "lab")).rejects.toThrow();
  });

  it("only ever returns a learner's own session", async () => {
    const lab = (await getLab(LAB))!;
    const [owner, other] = [await learner(), await learner()];
    const started = (await startOrQueue(owner, lab, "lab")) as { started: string };
    expect(await getSession(started.started, owner)).not.toBeNull();
    expect(await getSession(started.started, other)).toBeNull();
  });

  it("opens a generated mock for its owner and admins only", () => {
    const mock = { origin: "generated", published: false, examConfig: { owner: "u1" } } as never;
    expect(canOpenMock(mock, { id: "u1", role: "user" })).toBe(true);
    expect(canOpenMock(mock, { id: "u2", role: "user" })).toBe(false);
    expect(canOpenMock(mock, { id: "u3", role: "admin" })).toBe(true);
    expect(canOpenMock({ origin: "authored", published: false, examConfig: null } as never, { id: "u1", role: "user" })).toBe(false);
  });

  it("knows when a learner is sitting an exam, so discussions stay hidden from them", async () => {
    const u = await learner();
    expect(await getActiveExam(u)).toBeNull();
    await getDb().insert(quiz).values({ userId: u, kind: "mock", feedback: "end", certCode: "KCNA", questionIds: [], mockId: "sample-kcna-mock-full", expiresAt: new Date(Date.now() + 60_000) });
    expect(await getActiveExam(u)).not.toBeNull();
    await getDb().delete(quiz).where(eq(quiz.userId, u));
    // A lab in practice mode is not an exam.
    await getDb().insert(labSession).values({ userId: u, labId: "sample-cka-full-mock", certCode: "CKA", provider: "fake", minutes: 120, mode: "practice", status: "ready" });
    expect(await getActiveExam(u)).toBeNull();
  });
});

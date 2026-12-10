import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { isNotNull } from "drizzle-orm";
import { lab as labTable, mockTask, question } from "@lfct/curriculum/db";
import { getDb } from "@/db";
import { answer, quiz, reviewItem } from "@/db/schema";
import { getCatalog } from "@/server/catalog";
import { certForMock, createCustomMock, getMockPool, ownsGeneratedMock } from "@/server/custom-mocks";
import { getReviewCleared, getReviewDue, getReviewQueue, getStreak } from "@/server/progress";
import { search } from "@/server/search";
import { describeDb, newLearner } from "./helpers.ts";

describeDb("configurable mock exams against the database", () => {
  it("draws an exam for one learner, stores it unpublished, and opens it for that learner only", async () => {
    const [owner, other] = [await newLearner(), await newLearner()];
    const cert = certForMock((await getCatalog()).certs.get("CKA"))!;
    expect(cert).not.toBeNull();
    const pool = await getMockPool("CKA");
    expect(pool.length).toBeGreaterThan(0);
    const weights = Object.fromEntries(cert.domains.map((d) => [d.key, d.weight]));
    const result = await createCustomMock(owner, cert, {
      cert: "CKA", mode: "exam", timeMode: "exam", minutes: 60, minutesPerTask: 8, difficulty: "mixed", taskCount: 5, weights, hints: false, order: "by-domain", freshFirst: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.mock).toMatchObject({ origin: "generated", published: false, kind: "mock" });
    expect(result.mock.tasks.length).toBeGreaterThan(0);
    expect(result.mock.tasks.length).toBeLessThanOrEqual(5);
    expect(ownsGeneratedMock(result.mock, owner)).toBe(true);
    expect(ownsGeneratedMock(result.mock, other)).toBe(false);
    // Generated exams never show up for anyone in search.
    expect((await search("Custom CKA mock exam", { kinds: ["mock"] })).some((r) => r.href.includes(result.mock.id))).toBe(false);
    await getDb().delete(labTable).where(eq(labTable.id, result.mock.id));
  });

  it("says so when no task fits the settings, instead of making an empty exam", async () => {
    const u = await newLearner();
    const cert = certForMock((await getCatalog()).certs.get("CKA"))!;
    const weights = Object.fromEntries(cert.domains.map((d) => [d.key, 0]));
    const r = await createCustomMock(u, cert, {
      cert: "CKA", mode: "exam", timeMode: "exam", minutes: 60, minutesPerTask: 8, difficulty: "normal", taskCount: 5, weights, hints: false, order: "shuffled", freshFirst: false,
    });
    expect(r).toEqual({ ok: false, error: "empty" });
  });

  it("keeps task checks out of what the setup screen reads", async () => {
    const pool = await getMockPool("CKA");
    for (const t of pool.slice(0, 5)) expect(Object.keys(t).sort()).toEqual(["cluster", "difficulty", "domain", "exclusive", "id", "minutes"]);
    const [row] = await getDb().select({ checks: mockTask.checks }).from(mockTask).where(eq(mockTask.id, pool[0]!.id));
    expect(row!.checks.length).toBeGreaterThan(0);
  });
});

describeDb("search against the database", () => {
  it("treats LIKE wildcards and SQL as plain text", async () => {
    expect(await search("%")).toEqual([]);
    expect(await search("_")).toEqual([]);
    await expect(search("'); drop table lesson; --")).resolves.toBeInstanceOf(Array);
    expect((await search("pod")).length).toBeGreaterThan(0);
  });

  it("never returns questions with a known issue", async () => {
    const [broken] = await getDb().select({ id: question.id, stem: question.stem }).from(question).where(isNotNull(question.knownIssue)).limit(1);
    expect(broken).toBeDefined();
    // The fixture's broken item says so in its stem; few other questions use the word.
    const results = await search("broken", { kinds: ["question"], limit: 200 });
    const head = broken!.stem.replace(/\s+/g, " ").slice(0, 40);
    expect(results.some((r) => r.title.startsWith(head))).toBe(false);
  });
});

describeDb("review queue and streak against the database", () => {
  it("queues missed questions, serves the due ones, and counts cleared ones", async () => {
    const u = await newLearner();
    const [q1, q2] = (await getDb().select({ id: question.id }).from(question).limit(2)).map((r) => r.id);
    const [qz] = await getDb().insert(quiz).values({ userId: u, kind: "practice", feedback: "instant", certCode: "KCNA", questionIds: [q1!, q2!] }).returning();
    await getDb().insert(answer).values([
      { userId: u, quizId: qz!.id, questionId: q1!, certCode: "KCNA", selected: ["a"], correct: false },
      { userId: u, quizId: qz!.id, questionId: q2!, certCode: "KCNA", selected: ["a"], correct: false },
    ]);
    await getDb().insert(reviewItem).values([
      { userId: u, questionId: q1!, box: 1, dueOn: "2000-01-01", lapses: 1 },
      { userId: u, questionId: q2!, box: 2, dueOn: "2999-01-01", lapses: 1 },
    ]);
    expect((await getReviewQueue(u)).map((r) => r.questionId)).toEqual([q1, q2]);
    expect(await getReviewDue(u, "2026-01-01")).toEqual({ count: 1, ids: [q1] });
    expect(await getReviewCleared(u)).toBe(0);
    await getDb().delete(reviewItem).where(eq(reviewItem.questionId, q1!));
    expect(await getReviewCleared(u)).toBe(1);
    const today = new Date().toISOString().slice(0, 10);
    expect(await getStreak(u, "UTC", today as never)).toBe(1);
    const nobody = await newLearner();
    expect(await getReviewQueue(nobody)).toEqual([]);
  });
});

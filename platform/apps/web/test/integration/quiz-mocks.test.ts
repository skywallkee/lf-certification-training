import { and, eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { getDb } from "@/db";
import { answer, quiz, reviewItem } from "@/db/schema";
import { question as questionTable } from "@lfct/curriculum/db";
import { getQuizMock, getRunningAttempt, gradeAttempt, gradeExpired, GRACE_MS, plannedCount, startQuizMock } from "@/server/quiz-mocks";
import { describeDb, newLearner } from "./helpers.ts";

const FULL = "sample-kcna-mock-full";

async function attempt(id: string) {
  const [row] = await getDb().select().from(quiz).where(eq(quiz.id, id));
  return row!;
}

describeDb("multiple-choice mock exams against the database", () => {
  it("starts one attempt, returns it again while it runs, and times it to the questions drawn", async () => {
    const u = await newLearner();
    const mock = (await getQuizMock(FULL))!;
    const planned = await plannedCount(mock);
    const id = (await startQuizMock(u, mock))!;
    expect(await startQuizMock(u, mock)).toBe(id);
    const row = await attempt(id);
    expect(row.questionIds).toHaveLength(planned.count);
    expect(new Set(row.questionIds).size).toBe(row.questionIds.length);
    expect(row.expiresAt!.getTime() - row.createdAt.getTime()).toBe(planned.minutes * 60_000);
    // Never asks a question with a known issue (the fixtures keep one broken question on purpose).
    const broken = await getDb().select({ id: questionTable.id, issue: questionTable.knownIssue }).from(questionTable).where(eq(questionTable.certCode, "KCNA"));
    const brokenIds = broken.filter((q) => q.issue).map((q) => q.id);
    expect(row.questionIds.filter((q) => brokenIds.includes(q))).toEqual([]);
  });

  it("grades once even when submit and the expiry sweep race, and queues wrong answers for review", async () => {
    const u = await newLearner();
    const mock = (await getQuizMock(FULL))!;
    const id = (await startQuizMock(u, mock))!;
    const row = await attempt(id);
    const [q1, q2] = row.questionIds;
    const items = await getDb().select().from(questionTable);
    const options = (qid: string) => items.find((q) => q.id === qid)!.options;
    const right = options(q1!).filter((o) => o.correct).map((o) => o.id);
    const wrong = [options(q2!).find((o) => !o.correct)!.id];
    await getDb().update(quiz).set({ draft: { answers: { [q1!]: right, [q2!]: wrong }, flags: [], current: 0 } }).where(eq(quiz.id, id));

    const fresh = await attempt(id);
    await Promise.all([gradeAttempt(fresh), gradeAttempt(fresh), gradeAttempt(fresh)]);
    const graded = await attempt(id);
    expect(graded.finishedAt).toBeInstanceOf(Date);
    expect(graded.score).toBe(Math.round((1 / row.questionIds.length) * 100));
    const answers = await getDb().select().from(answer).where(eq(answer.quizId, id));
    expect(answers.map((a) => [a.questionId, a.correct]).sort()).toEqual([[q1, true], [q2, false]].sort());
    const review = await getDb().select().from(reviewItem).where(and(eq(reviewItem.userId, u), eq(reviewItem.questionId, q2!)));
    expect(review).toHaveLength(1);
    expect(await getRunningAttempt(u, FULL)).toBeNull();
  });

  it("grades an attempt left open past its time, but not one still inside the grace period", async () => {
    const u = await newLearner();
    const mock = (await getQuizMock(FULL))!;
    const t0 = new Date(Date.now() - 2 * 60 * 60_000);
    const id = (await startQuizMock(u, mock, t0))!;
    const expires = (await attempt(id)).expiresAt!;
    await gradeExpired(u, new Date(expires.getTime() + GRACE_MS / 2));
    expect((await attempt(id)).finishedAt).toBeNull();
    await gradeExpired(u, new Date(expires.getTime() + GRACE_MS + 1000));
    expect((await attempt(id)).finishedAt).not.toBeNull();
    expect((await attempt(id)).score).toBe(0);
  });

  it("keeps attempts per learner", async () => {
    const [a, b] = [await newLearner(), await newLearner()];
    const mock = (await getQuizMock(FULL))!;
    const ia = await startQuizMock(a, mock);
    const ib = await startQuizMock(b, mock);
    expect(ia).not.toBe(ib);
    expect((await getRunningAttempt(b, FULL))!.id).toBe(ib);
  });
});

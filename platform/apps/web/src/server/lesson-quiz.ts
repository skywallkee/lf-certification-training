import "server-only";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { question } from "@lfct/curriculum/db";
import { getDb } from "@/db";
import { quiz } from "@/db/schema";

/** Most questions a lesson quiz asks; a lesson with more draws a different set each time. */
export const LESSON_QUIZ_MAX = 10;

/** The published questions tied to a lesson (content/questions, `lesson:`), leaving out items with a known issue. */
export async function lessonQuestionIds(lessonId: string): Promise<string[]> {
  const rows = await getDb()
    .select({ id: question.id })
    .from(question)
    .where(and(eq(question.lessonId, lessonId), eq(question.published, true), isNull(question.knownIssue)))
    .orderBy(question.id);
  return rows.map((r) => r.id);
}

export interface LessonQuizState {
  /** Questions the quiz asks per attempt. 0 when the lesson has none: no quiz is shown. */
  count: number;
  /** An attempt the learner started and has not finished. */
  open: { id: string; answered: number; total: number } | null;
  /** The latest finished attempt. */
  last: { id: string; right: number; total: number; at: Date } | null;
}

/** What the end-of-lesson quiz card shows: how many questions, an attempt to resume, the last score. */
export async function getLessonQuizState(userId: string | null, lessonId: string): Promise<LessonQuizState> {
  const ids = await lessonQuestionIds(lessonId);
  const count = Math.min(ids.length, LESSON_QUIZ_MAX);
  if (!userId || count === 0) return { count, open: null, last: null };
  const attempts = await getDb()
    .select({
      id: quiz.id,
      finishedAt: quiz.finishedAt,
      total: sql<number>`cardinality(${quiz.questionIds})::int`,
      answered: sql<number>`(select count(*)::int from answer a where a.quiz_id = "quiz"."id")`,
      right: sql<number>`(select count(*)::int from answer a where a.quiz_id = "quiz"."id" and a.correct)`,
    })
    .from(quiz)
    .where(and(eq(quiz.userId, userId), eq(quiz.kind, "lesson"), eq(quiz.lessonId, lessonId)))
    .orderBy(desc(quiz.createdAt))
    .limit(10);
  const latest = attempts[0];
  const open = latest && !latest.finishedAt ? { id: latest.id, answered: latest.answered, total: latest.total } : null;
  const done = attempts.find((a) => a.finishedAt);
  const last = done ? { id: done.id, right: done.right, total: done.total, at: done.finishedAt! } : null;
  return { count, open, last };
}

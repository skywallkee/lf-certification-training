import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { lessonActivity, lessonProgress } from "@/db/schema";
import { completionPct, EMPTY_ACTIVITY, isFinished, mergeActivity, type ActivityPatch, type LessonActivity } from "@/lib/lesson-progress";

export interface LessonCompletion {
  pct: number;
  done: boolean;
  /** Started but not finished: some reading or watching saved. */
  started: boolean;
}

export async function getLessonActivity(userId: string, lessonId: string): Promise<LessonActivity> {
  const [row] = await getDb()
    .select()
    .from(lessonActivity)
    .where(and(eq(lessonActivity.userId, userId), eq(lessonActivity.lessonId, lessonId)));
  return row ? toActivity(row) : EMPTY_ACTIVITY;
}

/** Every lesson the learner has opened or finished, with the one completion number shown in lesson lists. */
export async function getLessonCompletion(userId: string): Promise<Map<string, LessonCompletion>> {
  const db = getDb();
  const [done, activity] = await Promise.all([
    db.select({ id: lessonProgress.lessonId }).from(lessonProgress).where(eq(lessonProgress.userId, userId)),
    db
      .select({ id: lessonActivity.lessonId, readPct: lessonActivity.readPct, videoPct: lessonActivity.videoPct })
      .from(lessonActivity)
      .where(eq(lessonActivity.userId, userId)),
  ]);
  const finished = new Set(done.map((r) => r.id));
  const out = new Map<string, LessonCompletion>();
  for (const a of activity) {
    const pct = completionPct(a, finished.has(a.id));
    out.set(a.id, { pct, done: finished.has(a.id), started: pct > 0 });
  }
  for (const id of finished) if (!out.has(id)) out.set(id, { pct: 100, done: true, started: true });
  return out;
}

/**
 * Saves one progress report and completes the lesson when the reading or the video is finished. Returns the saved
 * activity and whether the lesson is now done.
 */
export async function saveLessonActivity(userId: string, lessonId: string, patch: ActivityPatch): Promise<{ activity: LessonActivity; done: boolean }> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(lessonActivity)
      .where(and(eq(lessonActivity.userId, userId), eq(lessonActivity.lessonId, lessonId)))
      .for("update");
    const activity = mergeActivity(row ? toActivity(row) : EMPTY_ACTIVITY, patch);
    await tx
      .insert(lessonActivity)
      .values({ userId, lessonId, ...activity, updatedAt: new Date() })
      .onConflictDoUpdate({ target: [lessonActivity.userId, lessonActivity.lessonId], set: { ...activity, updatedAt: new Date() } });
    if (isFinished(activity)) await tx.insert(lessonProgress).values({ userId, lessonId }).onConflictDoNothing();
    const [completed] = await tx
      .select({ id: lessonProgress.lessonId })
      .from(lessonProgress)
      .where(and(eq(lessonProgress.userId, userId), eq(lessonProgress.lessonId, lessonId)));
    return { activity, done: Boolean(completed) };
  });
}

/** "Mark as not done": the lesson starts over, so the bar and the lists show 0% again. Resume positions stay. */
export async function resetLessonProgress(userId: string, lessonId: string): Promise<void> {
  await getDb()
    .update(lessonActivity)
    .set({ readPct: 0, videoPct: 0, videoWatched: [], updatedAt: new Date() })
    .where(and(eq(lessonActivity.userId, userId), eq(lessonActivity.lessonId, lessonId)));
}

function toActivity(row: typeof lessonActivity.$inferSelect): LessonActivity {
  return {
    readPct: row.readPct,
    readPosition: row.readPosition,
    videoPct: row.videoPct,
    videoPosition: row.videoPosition,
    videoWatched: row.videoWatched,
  };
}

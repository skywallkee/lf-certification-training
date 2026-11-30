/**
 * Lesson progress (ADR 0026): the written lesson and its video are tracked separately, and finishing either one
 * completes the lesson. Shared by the lesson page (client), the save route and the lesson lists.
 */

/** The written lesson counts as read once the end of its text has been on screen. */
export const READ_DONE = 100;
/** The video counts as watched at 95% of its narration, so a skipped sentence or two does not hold it back. */
export const VIDEO_DONE = 95;

export interface LessonActivity {
  readPct: number;
  readPosition: number;
  videoPct: number;
  videoPosition: number;
  videoWatched: number[];
}

export const EMPTY_ACTIVITY: LessonActivity = { readPct: 0, readPosition: 0, videoPct: 0, videoPosition: 0, videoWatched: [] };

/** What the page sends: any subset. Reading reports never carry video fields, so reading never moves the video. */
export type ActivityPatch = Partial<LessonActivity>;

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));

/**
 * The saved activity after a report: percentages only grow, watched sentences add up across visits, positions
 * take the latest value.
 */
export function mergeActivity(prev: LessonActivity, patch: ActivityPatch): LessonActivity {
  const watched = new Set(prev.videoWatched);
  for (const i of patch.videoWatched ?? []) if (Number.isInteger(i) && i >= 0 && i < 10_000) watched.add(i);
  return {
    readPct: Math.max(prev.readPct, clamp(patch.readPct ?? 0, 0, 100)),
    readPosition: patch.readPosition === undefined ? prev.readPosition : clamp(patch.readPosition, 0, 1000),
    videoPct: Math.max(prev.videoPct, clamp(patch.videoPct ?? 0, 0, 100)),
    videoPosition: patch.videoPosition === undefined ? prev.videoPosition : clamp(patch.videoPosition, 0, 10_000),
    videoWatched: [...watched].sort((a, b) => a - b),
  };
}

export function isFinished(a: Pick<LessonActivity, "readPct" | "videoPct">): boolean {
  return a.readPct >= READ_DONE || a.videoPct >= VIDEO_DONE;
}

/** The one number shown for a lesson: 100 when done (finished or marked as done), else the further of the two. */
export function completionPct(a: Pick<LessonActivity, "readPct" | "videoPct"> | undefined, done: boolean): number {
  if (done) return 100;
  if (!a) return 0;
  return Math.min(99, Math.max(a.readPct, a.videoPct));
}

/** Share of the narration watched, weighting each sentence by its length. */
export function watchedPct(watched: Iterable<number>, durations: number[]): number {
  const total = durations.reduce((a, b) => a + b, 0);
  if (total <= 0) return 0;
  let seen = 0;
  for (const i of new Set(watched)) seen += durations[i] ?? 0;
  return clamp((seen / total) * 100, 0, 100);
}

/**
 * Reading progress from the written lesson's box (relative to the viewport) and the viewport height: how far the
 * bottom of the screen has gone through the text, and where its top is (thousandths, for resuming).
 */
export function readingFrom(rect: { top: number; height: number }, viewport: number): { pct: number; position: number } {
  if (rect.height <= 0) return { pct: 0, position: 0 };
  const seen = viewport - rect.top;
  const pct = seen >= rect.height ? 100 : clamp((seen / rect.height) * 100, 0, 99);
  const position = clamp((-rect.top / rect.height) * 1000, 0, 1000);
  return { pct, position };
}

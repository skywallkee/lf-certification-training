/**
 * Lesson notes (ADR 0030): the shapes shared by the lesson page, the notes actions and the Saved page.
 * A note is pinned to the whole lesson, to a spot in the written lesson, or to a moment of the lesson video.
 */

export type LessonNoteKind = "lesson" | "text" | "video";

export interface LessonNoteView {
  id: string;
  lessonId: string;
  /** Optional short name for the note; a folded note shows it instead of the start of its text. */
  title: string | null;
  body: string;
  kind: LessonNoteKind;
  /** Text notes: index of the block in the lesson body, the heading above it, and the selected words (if any). */
  block: number | null;
  heading: string | null;
  quote: string | null;
  /** Video notes: the narrated sentence (counted across scenes) and its time in seconds. */
  videoSentence: number | null;
  videoSeconds: number | null;
  /** ISO timestamps. */
  createdAt: string;
  updatedAt: string;
}

export const NOTE_MAX = 5000;
export const QUOTE_MAX = 300;
export const TITLE_MAX = 120;

/** The element id of a note on its lesson page. */
export function noteAnchorId(id: string): string {
  return `note-${id}`;
}

/** Link that opens a lesson with one note in view and highlighted: `<lesson path>#note-<id>`. */
export function noteHref(lessonHref: string, id: string): string {
  return `${lessonHref}#${noteAnchorId(id)}`;
}

/** The note id a location hash points at, or null. */
export function noteIdFromHash(hash: string): string | null {
  const m = /^#?note-([A-Za-z0-9_-]{6,40})$/.exec(hash);
  return m ? m[1]! : null;
}

export function formatVideoTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** One line saying where a note is pinned, for the note card and the Saved page. */
export function noteWhere(n: Pick<LessonNoteView, "kind" | "heading" | "videoSeconds">): string {
  if (n.kind === "video") return `Video · ${formatVideoTime(n.videoSeconds ?? 0)}`;
  if (n.kind === "text") return n.heading ? n.heading : "In the text";
  return "Whole lesson";
}

export type NoteOrder = "all" | "text" | "video";

/**
 * Notes in the order of a view. "all": newest first. "text": notes pinned in the written lesson, top to bottom.
 * "video": notes pinned to the video, in playing order. Ties keep the older note first.
 */
export function orderNotes(notes: LessonNoteView[], order: NoteOrder): LessonNoteView[] {
  const byAge = (a: LessonNoteView, b: LessonNoteView) => a.createdAt.localeCompare(b.createdAt);
  if (order === "text") return notes.filter((n) => n.kind === "text").sort((a, b) => (a.block ?? 0) - (b.block ?? 0) || byAge(a, b));
  if (order === "video") return notes.filter((n) => n.kind === "video").sort((a, b) => (a.videoSentence ?? 0) - (b.videoSentence ?? 0) || byAge(a, b));
  return [...notes].sort((a, b) => byAge(b, a));
}

/**
 * Tops for notes laid out beside the text: each note wants the height of its block, and is pushed down just enough
 * not to overlap the one above. `wanted` and `heights` are in the same order; the result is too.
 */
export function stackOffsets(wanted: number[], heights: number[], gap = 12): number[] {
  const tops: number[] = [];
  let floor = 0;
  for (let i = 0; i < wanted.length; i++) {
    const top = Math.max(wanted[i] ?? 0, floor);
    tops.push(top);
    floor = top + (heights[i] ?? 0) + gap;
  }
  return tops;
}

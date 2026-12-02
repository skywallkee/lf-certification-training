import "server-only";
import { randomBytes } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { lessonNote } from "@/db/schema";
import type { LessonNoteView } from "@/lib/lesson-notes";

type Row = typeof lessonNote.$inferSelect;

export function toNoteView(r: Row): LessonNoteView {
  return {
    id: r.id,
    lessonId: r.lessonId,
    title: r.title,
    body: r.body,
    kind: r.kind,
    block: r.block,
    heading: r.heading,
    quote: r.quote,
    videoSentence: r.videoSentence,
    videoSeconds: r.videoSeconds,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/** Short, URL-safe and stable: it is the note's deep link (#note-<id>). */
export function newNoteId(): string {
  return randomBytes(9).toString("base64url");
}

/** A learner's notes on one lesson, oldest first. */
export async function getLessonNotes(userId: string, lessonId: string): Promise<LessonNoteView[]> {
  const rows = await getDb()
    .select()
    .from(lessonNote)
    .where(and(eq(lessonNote.userId, userId), eq(lessonNote.lessonId, lessonId)))
    .orderBy(lessonNote.createdAt);
  return rows.map(toNoteView);
}

/** Every lesson note of a learner, latest change first (the Saved page). Link each with noteHref(lessonPath(lesson), id). */
export async function getAllLessonNotes(userId: string): Promise<LessonNoteView[]> {
  const rows = await getDb().select().from(lessonNote).where(eq(lessonNote.userId, userId)).orderBy(desc(lessonNote.updatedAt));
  return rows.map(toNoteView);
}

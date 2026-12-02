"use server";

import { and, count, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import * as z from "zod";
import { getDb } from "@/db";
import { bookmark, lessonNote } from "@/db/schema";
import { NOTE_MAX, QUOTE_MAX, TITLE_MAX, type LessonNoteView } from "@/lib/lesson-notes";
import { getCatalog } from "@/server/catalog";
import { newNoteId, toNoteView } from "@/server/lesson-notes";
import { getUser } from "@/server/session";

/**
 * Lesson notes and the Save toggle on the lesson page (ADR 0030). Called from the notes panel and the floating bar,
 * which keep their own state, so these answer with the saved row instead of re-rendering the page.
 */

const NOTES_PER_LESSON = 200;

const Anchor = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("lesson") }),
  z.object({
    kind: z.literal("text"),
    block: z.number().int().min(0).max(5000),
    heading: z.string().trim().max(200).nullable(),
    quote: z.string().trim().max(QUOTE_MAX).nullable(),
  }),
  z.object({
    kind: z.literal("video"),
    videoSentence: z.number().int().min(0).max(10_000),
    videoSeconds: z.number().int().min(0).max(100_000),
  }),
]);
export type NoteAnchor = z.infer<typeof Anchor>;

const Body = z.string().trim().min(1).max(NOTE_MAX);
/** An empty title is no title. */
const Title = z
  .string()
  .trim()
  .max(TITLE_MAX)
  .nullish()
  .transform((t) => t || null);
const LessonId = z.string().min(1).max(100);

type Result = { ok: true; note: LessonNoteView } | { ok: false; error: string };

export async function createLessonNoteAction(input: { lessonId: string; title?: string | null; body: string; anchor: NoteAnchor }): Promise<Result> {
  const user = await getUser();
  if (!user) return { ok: false, error: "Sign in to take notes." };
  const parsed = z.object({ lessonId: LessonId, title: Title, body: Body, anchor: Anchor }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Write something before saving the note." };
  const { lessonId, title, body, anchor } = parsed.data;
  const catalog = await getCatalog();
  if (!catalog.lessonsById.has(lessonId)) return { ok: false, error: "This lesson no longer exists." };
  const db = getDb();
  const [{ n } = { n: 0 }] = await db
    .select({ n: count() })
    .from(lessonNote)
    .where(and(eq(lessonNote.userId, user.id), eq(lessonNote.lessonId, lessonId)));
  if (n >= NOTES_PER_LESSON) return { ok: false, error: `A lesson holds up to ${NOTES_PER_LESSON} notes. Delete one to add another.` };
  const [row] = await db
    .insert(lessonNote)
    .values({
      id: newNoteId(),
      userId: user.id,
      lessonId,
      title,
      body,
      kind: anchor.kind,
      block: anchor.kind === "text" ? anchor.block : null,
      heading: anchor.kind === "text" ? anchor.heading || null : null,
      quote: anchor.kind === "text" ? anchor.quote || null : null,
      videoSentence: anchor.kind === "video" ? anchor.videoSentence : null,
      videoSeconds: anchor.kind === "video" ? anchor.videoSeconds : null,
    })
    .returning();
  revalidatePath("/saved");
  return { ok: true, note: toNoteView(row!) };
}

export async function updateLessonNoteAction(input: { id: string; title?: string | null; body: string }): Promise<Result> {
  const user = await getUser();
  if (!user) return { ok: false, error: "Sign in to take notes." };
  const parsed = z.object({ id: z.string().min(1).max(40), title: Title, body: Body }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Write something before saving the note." };
  const [row] = await getDb()
    .update(lessonNote)
    .set({ title: parsed.data.title, body: parsed.data.body, updatedAt: new Date() })
    .where(and(eq(lessonNote.id, parsed.data.id), eq(lessonNote.userId, user.id)))
    .returning();
  if (!row) return { ok: false, error: "This note no longer exists." };
  revalidatePath("/saved");
  return { ok: true, note: toNoteView(row) };
}

export async function deleteLessonNoteAction(id: string): Promise<{ ok: boolean }> {
  const user = await getUser();
  if (!user || typeof id !== "string") return { ok: false };
  await getDb()
    .delete(lessonNote)
    .where(and(eq(lessonNote.id, id.slice(0, 40)), eq(lessonNote.userId, user.id)));
  revalidatePath("/saved");
  return { ok: true };
}

/** Save or unsave a lesson from the floating bar. Sets the state asked for, so a double click cannot flip it back. */
export async function setLessonSavedAction(lessonId: string, saved: boolean): Promise<{ ok: boolean; saved: boolean }> {
  const user = await getUser();
  const id = LessonId.safeParse(lessonId);
  if (!user || !id.success) return { ok: false, saved: !saved };
  const catalog = await getCatalog();
  if (!catalog.lessonsById.has(id.data)) return { ok: false, saved: !saved };
  const db = getDb();
  if (saved) await db.insert(bookmark).values({ userId: user.id, targetType: "lesson", targetId: id.data }).onConflictDoNothing();
  else await db.delete(bookmark).where(and(eq(bookmark.userId, user.id), eq(bookmark.targetType, "lesson"), eq(bookmark.targetId, id.data)));
  revalidatePath("/saved");
  return { ok: true, saved: Boolean(saved) };
}

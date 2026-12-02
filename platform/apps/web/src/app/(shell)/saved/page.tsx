import { desc, eq, inArray } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { question } from "@lfct/curriculum/db";
import { toggleBookmarkAction } from "@/app/actions/study";
import { NoteCard } from "@/components/note-card";
import { PageHeader } from "@/components/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db";
import { bookmark, note } from "@/db/schema";
import { formatShort } from "@/lib/dates";
import { competencyPath, getCatalog, lessonPath } from "@/server/catalog";
import { noteHref, noteWhere } from "@/lib/lesson-notes";
import { getAllLessonNotes } from "@/server/lesson-notes";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Saved" };

export default async function SavedPage() {
  const user = await requireUser("/saved");
  const db = getDb();
  const catalog = await getCatalog();
  // Lesson notes live in their own table (many per lesson, each with a link to its place); `note` holds question notes.
  const [marks, notes, lessonNotes] = await Promise.all([
    db.select().from(bookmark).where(eq(bookmark.userId, user.id)).orderBy(desc(bookmark.createdAt)),
    db.select().from(note).where(eq(note.userId, user.id)).orderBy(desc(note.updatedAt)),
    getAllLessonNotes(user.id),
  ]);
  const qIds = [...marks, ...notes].filter((x) => x.targetType === "question").map((x) => x.targetId);
  const qs = qIds.length ? await db.select({ id: question.id, stem: question.stem, refs: question.competencyRefs }).from(question).where(inArray(question.id, qIds)) : [];
  const qById = new Map(qs.map((q) => [q.id, q]));
  const describe = (t: "lesson" | "question", id: string) => {
    if (t === "lesson") {
      const l = catalog.lessonsById.get(id);
      return l ? { title: l.title, href: lessonPath(l), kind: `${l.certCode} lesson` } : null;
    }
    const q = qById.get(id);
    return q ? { title: q.stem.replace(/```[\s\S]*?```/g, "").replace(/[`*]/g, "").slice(0, 120), href: competencyPath(q.refs[0]!), kind: "Question" } : null;
  };
  // One sticky note per saved note, newest change first, each opening the note where it was written: a lesson note
  // at its own place in the lesson (#note-<id>), a question note on the question's topic page.
  const day = (iso: string) => formatShort(iso.slice(0, 10));
  const cards = [
    ...lessonNotes.flatMap((n) => {
      const l = catalog.lessonsById.get(n.lessonId);
      if (!l) return [];
      return [{ key: n.id, title: l.title, context: `${l.certCode} lesson · ${noteWhere(n)}`, noteTitle: n.title, body: n.body.trim(), href: noteHref(lessonPath(l), n.id), at: n.updatedAt }];
    }),
    ...notes.flatMap((n) => {
      const d = describe(n.targetType, n.targetId);
      if (!d) return [];
      const at = n.updatedAt.toISOString();
      return [{ key: `${n.targetType}-${n.targetId}`, title: d.title, context: d.kind, noteTitle: null as string | null, body: n.body.trim(), href: d.href, at }];
    }),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((c) => ({ ...c, when: day(c.at) }));
  return (
    <>
      <PageHeader title="Saved" lead="Lessons and questions you saved, and your private notes." />
      <div className="flex flex-col gap-6">
        <Card aria-labelledby="bookmarks">
          <CardTitle id="bookmarks">Saved items</CardTitle>
          {marks.length === 0 ? (
            <p className="mt-2 text-[15px] text-muted-foreground">Nothing saved yet. Use Save on a lesson to keep it here.</p>
          ) : (
            <ul className="mt-3 divide-y">
              {marks.map((m) => {
                const d = describe(m.targetType, m.targetId);
                if (!d) return null;
                return (
                  <li key={`${m.targetType}-${m.targetId}`} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                    <span className="flex flex-col">
                      <Link href={d.href}>{d.title}</Link>
                      <span className="text-sm text-muted-foreground">{d.kind}</span>
                    </span>
                    <form action={toggleBookmarkAction}>
                      <input type="hidden" name="targetType" value={m.targetType} />
                      <input type="hidden" name="targetId" value={m.targetId} />
                      <input type="hidden" name="back" value="/saved" />
                      <button type="submit" className="min-h-6 text-sm text-primary hover:underline">
                        Remove<span className="sr-only"> {d.title}</span>
                      </button>
                    </form>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <Card aria-labelledby="notes">
          <CardTitle id="notes">Notes</CardTitle>
          {cards.length === 0 ? (
            <p className="mt-2 text-[15px] text-muted-foreground">No notes yet. Notes you take on a lesson show up here.</p>
          ) : (
            <>
              <p className="mt-1 text-[13px] text-muted-foreground">Open a note to read or change it in its lesson.</p>
              <ul className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {cards.map((c) => (
                  <li key={c.key} className="transition-transform duration-150 motion-safe:odd:-rotate-[0.6deg] motion-safe:even:rotate-[0.6deg] motion-safe:hover:rotate-0">
                    <NoteCard title={c.title} context={c.context} noteTitle={c.noteTitle} body={c.body} href={c.href} when={c.when} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </div>
    </>
  );
}

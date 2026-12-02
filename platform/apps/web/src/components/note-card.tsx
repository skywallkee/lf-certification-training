import Link from "next/link";

export interface NoteCardProps {
  /** Where the note was taken: the lesson title (or the question it is on). */
  title: string;
  /** A short line under the title, e.g. "CKA lesson" or the spot in the lesson the note is pinned to. */
  context: string;
  /** The note's own title, when it has one: shown above the text. */
  noteTitle?: string | null;
  body: string;
  /** Opens the note where it was written. */
  href: string;
  /** When the note last changed, already formatted. */
  when?: string;
}

/**
 * A saved note as a sticky note: the lesson it was taken in on the top strip, the start of the note under it, and
 * the whole card is one link to the note in its lesson. Long notes are cut off here and read in full there.
 */
export function NoteCard({ title, context, noteTitle, body, href, when }: NoteCardProps) {
  return (
    <Link
      href={href}
      className="group flex h-full min-h-44 flex-col overflow-hidden rounded-sm border border-t-4 border-note-edge border-t-note-accent bg-note text-foreground no-underline shadow-[2px_3px_6px_rgb(15_23_42/0.12)] hover:no-underline"
    >
      <span className="block border-b border-note-edge bg-note-edge/40 px-4 py-2.5">
        <span className="block text-sm font-semibold leading-snug">{title}</span>
        <span className="block text-xs text-muted-foreground">{context}</span>
      </span>
      {noteTitle ? <span className="line-clamp-2 px-4 pt-3 text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{noteTitle}</span> : null}
      <span className={`whitespace-pre-line px-4 text-[15px] leading-relaxed [overflow-wrap:anywhere] ${noteTitle ? "line-clamp-4 pt-1" : "line-clamp-6 pt-3"}`}>{body}</span>
      <span className="mt-auto flex items-center justify-between gap-3 px-4 pb-3 pt-3 text-xs text-muted-foreground">
        <span>{when ?? ""}</span>
        <span className="font-medium text-primary group-hover:underline">Open note</span>
      </span>
    </Link>
  );
}

"use client";

import { Bookmark, BookmarkCheck, ChevronDown, FileText, NotebookPen, Pencil, PlayCircle, Plus, TextQuote, Trash2 } from "lucide-react";
import {
  createContext,
  type FormEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import {
  createLessonNoteAction,
  deleteLessonNoteAction,
  type NoteAnchor,
  setLessonSavedAction,
  updateLessonNoteAction,
} from "@/app/actions/lesson-notes";
import { LocalTime } from "@/components/local-time";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { FieldError, Input, Textarea } from "@/components/ui/field";
import {
  formatVideoTime,
  NOTE_MAX,
  noteAnchorId,
  noteIdFromHash,
  noteWhere,
  type NoteOrder,
  orderNotes,
  QUOTE_MAX,
  stackOffsets,
  TITLE_MAX,
  type LessonNoteView,
} from "@/lib/lesson-notes";
import { lessonVideoBus } from "@/lib/lesson-video-bus";
import { cn } from "@/lib/utils";

/**
 * Notes on the lesson page (ADR 0030). The panel sits in the space to the right of the lesson on wide screens and
 * under the lesson on narrow ones. A note is pinned to a spot in the text (select words and choose "Add note", or
 * take the spot being read), to the moment the video is at, or to the whole lesson. Three views: every note
 * together, the text notes beside the paragraphs they belong to, and the video notes in playing order. Each note
 * has the element id "note-<id>", so a link ending in #note-<id> opens it (the Saved page links that way).
 * The provider also holds the Save toggle that the floating bar shows.
 */

type TextAnchor = Extract<NoteAnchor, { kind: "text" }>;
type VideoAnchor = Extract<NoteAnchor, { kind: "video" }>;

interface Draft {
  kind: NoteAnchor["kind"];
  text: TextAnchor | null;
  video: VideoAnchor | null;
}

interface NotesValue {
  lessonId: string;
  notes: LessonNoteView[];
  hasVideo: boolean;
  saved: boolean;
  savePending: boolean;
  toggleSaved: () => void;
  draft: Draft | null;
  /** Opens the composer; with a text anchor when the learner selected words in the lesson. */
  startNote: (text?: TextAnchor) => void;
  setDraftKind: (kind: Draft["kind"]) => void;
  closeComposer: () => void;
  create: (title: string, body: string) => Promise<string | null>;
  update: (id: string, title: string, body: string) => Promise<string | null>;
  remove: (id: string) => Promise<void>;
  flash: string | null;
  setFlash: (id: string | null) => void;
}

const Ctx = createContext<NotesValue | null>(null);

/** Null for signed-out visitors and outside a lesson page. */
export function useLessonNotes(): NotesValue | null {
  return useContext(Ctx);
}

// ---- The written lesson as blocks ------------------------------------------------------------------------------

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

function proseBlocks(): HTMLElement[] {
  const prose = document.querySelector("#lesson-reading .prose-lesson");
  return prose ? (Array.from(prose.children) as HTMLElement[]) : [];
}

function headingAbove(blocks: HTMLElement[], index: number): string | null {
  for (let i = Math.min(index, blocks.length - 1); i >= 0; i--) {
    if (/^H[1-4]$/.test(blocks[i]!.tagName)) return clean(blocks[i]!.textContent ?? "").slice(0, 200) || null;
  }
  return null;
}

function blockIndexOf(node: Node | null, blocks: HTMLElement[]): number {
  let el: Node | null = node;
  while (el && el.parentElement && !el.parentElement.classList.contains("prose-lesson")) el = el.parentElement;
  return el ? blocks.indexOf(el as HTMLElement) : -1;
}

/** The block at the top of the screen, and whether the learner has reached the written lesson at all. */
function readingSpot(): { anchor: TextAnchor; reached: boolean } | null {
  const blocks = proseBlocks();
  if (blocks.length === 0) return null;
  const line = 140;
  let index = blocks.findIndex((b) => b.getBoundingClientRect().bottom > line);
  if (index < 0) index = blocks.length - 1;
  const reached = blocks[0]!.getBoundingClientRect().top < window.innerHeight * 0.6;
  return { anchor: { kind: "text", block: index, heading: headingAbove(blocks, index), quote: null }, reached };
}

/** The block a text note sits on: the one holding its quote if the lesson changed since, else its saved index. */
function blockOfNote(n: Pick<LessonNoteView, "block" | "quote">, blocks: HTMLElement[]): HTMLElement | null {
  if (blocks.length === 0) return null;
  const at = Math.max(0, Math.min(blocks.length - 1, n.block ?? 0));
  if (n.quote) {
    const has = (b: HTMLElement) => clean(b.textContent ?? "").includes(n.quote!);
    if (has(blocks[at]!)) return blocks[at]!;
    const moved = blocks.find(has);
    if (moved) return moved;
  }
  return blocks[at]!;
}

function showInText(n: LessonNoteView) {
  const el = blockOfNote(n, proseBlocks());
  if (!el) return;
  // A note inside a folded "Under the hood" box: open it first.
  if (el instanceof HTMLDetailsElement) el.open = true;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.add("note-spot");
  setTimeout(() => el.classList.remove("note-spot"), 2600);
}

// ---- Provider ---------------------------------------------------------------------------------------------------

export function LessonNotesProvider({
  lessonId,
  initialNotes,
  initialSaved,
  hasVideo,
  children,
}: {
  lessonId: string;
  initialNotes: LessonNoteView[];
  initialSaved: boolean;
  hasVideo: boolean;
  children: ReactNode;
}) {
  const [notes, setNotes] = useState(initialNotes);
  const [saved, setSaved] = useState(initialSaved);
  const [savePending, startSave] = useTransition();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [flash, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => setSaved(initialSaved), [initialSaved]);

  const setFlash = useCallback((id: string | null) => {
    clearTimeout(flashTimer.current);
    setFlashId(id);
    if (id) flashTimer.current = setTimeout(() => setFlashId(null), 3500);
  }, []);
  useEffect(() => () => clearTimeout(flashTimer.current), []);

  const toggleSaved = useCallback(() => {
    const next = !saved;
    setSaved(next);
    startSave(async () => {
      const r = await setLessonSavedAction(lessonId, next).catch(() => ({ ok: false, saved: !next }));
      if (!r.ok) setSaved(!next);
    });
  }, [saved, lessonId]);

  const startNote = useCallback(
    (text?: TextAnchor) => {
      const video = hasVideo ? lessonVideoBus.get() : null;
      const videoAnchor: VideoAnchor | null = video ? { kind: "video", videoSentence: video.sentence, videoSeconds: video.seconds } : null;
      if (text) {
        setDraft({ kind: "text", text, video: videoAnchor });
        return;
      }
      const spot = readingSpot();
      // Watching: pin to the video. Reading: pin to the spot on screen. Otherwise the note is about the lesson.
      const kind: Draft["kind"] = video?.playing ? "video" : spot?.reached ? "text" : video?.touched ? "video" : "lesson";
      setDraft({ kind, text: spot?.anchor ?? null, video: videoAnchor });
    },
    [hasVideo],
  );

  const setDraftKind = useCallback((kind: Draft["kind"]) => setDraft((d) => (d ? { ...d, kind } : d)), []);
  const closeComposer = useCallback(() => setDraft(null), []);

  const create = useCallback(
    async (title: string, body: string) => {
      if (!draft) return "Nothing to save.";
      const anchor: NoteAnchor = draft.kind === "text" && draft.text ? draft.text : draft.kind === "video" && draft.video ? draft.video : { kind: "lesson" };
      const r = await createLessonNoteAction({ lessonId, title, body, anchor }).catch(() => null);
      if (!r) return "The note could not be saved. Check your connection and try again.";
      if (!r.ok) return r.error;
      setNotes((all) => [...all, r.note]);
      setDraft(null);
      setFlash(r.note.id);
      return null;
    },
    [draft, lessonId, setFlash],
  );

  const update = useCallback(async (id: string, title: string, body: string) => {
    const r = await updateLessonNoteAction({ id, title, body }).catch(() => null);
    if (!r) return "The note could not be saved. Check your connection and try again.";
    if (!r.ok) return r.error;
    setNotes((all) => all.map((n) => (n.id === id ? r.note : n)));
    return null;
  }, []);

  const remove = useCallback(async (id: string) => {
    const r = await deleteLessonNoteAction(id).catch(() => ({ ok: false }));
    if (r.ok) setNotes((all) => all.filter((n) => n.id !== id));
  }, []);

  const value = useMemo<NotesValue>(
    () => ({ lessonId, notes, hasVideo, saved, savePending, toggleSaved, draft, startNote, setDraftKind, closeComposer, create, update, remove, flash, setFlash }),
    [lessonId, notes, hasVideo, saved, savePending, toggleSaved, draft, startNote, setDraftKind, closeComposer, create, update, remove, flash, setFlash],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <SelectionNoteButton onAdd={startNote} />
    </Ctx.Provider>
  );
}

// ---- "Add note" on selected text --------------------------------------------------------------------------------

function SelectionNoteButton({ onAdd }: { onAdd: (text: TextAnchor) => void }) {
  const [at, setAt] = useState<{ top: number; left: number; anchor: TextAnchor } | null>(null);

  useEffect(() => {
    const read = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return setAt(null);
      const quote = clean(sel.toString());
      if (quote.length < 3) return setAt(null);
      const blocks = proseBlocks();
      const range = sel.getRangeAt(0);
      const block = blockIndexOf(range.startContainer, blocks);
      if (block < 0 || blockIndexOf(range.endContainer, blocks) < 0) return setAt(null);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return setAt(null);
      // Under the end of the selection, never above it: browsers and phones put their own menu (Copy, Search,
      // Share) above the selected text. On touch screens the selection handles hang under the text, so the button
      // sits lower there. Near the bottom it stops above the floating lesson bar and the phone's tab bar.
      const rects = range.getClientRects();
      const end = rects.length > 0 ? rects[rects.length - 1]! : rect;
      const touch = window.matchMedia("(pointer: coarse)").matches;
      const lowest = window.innerHeight - (window.matchMedia("(min-width: 1024px)").matches ? 136 : 196);
      setAt({
        top: Math.max(64, Math.min(lowest, end.bottom + (touch ? 40 : 10))),
        left: Math.max(8, Math.min(window.innerWidth - 132, end.right - 124)),
        anchor: { kind: "text", block, heading: headingAbove(blocks, block), quote: quote.slice(0, QUOTE_MAX) },
      });
    };
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(read);
    };
    document.addEventListener("selectionchange", later);
    window.addEventListener("scroll", later, { passive: true });
    window.addEventListener("resize", later);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", later);
      window.removeEventListener("scroll", later);
      window.removeEventListener("resize", later);
    };
  }, []);

  if (!at) return null;
  return (
    <button
      type="button"
      style={{ top: at.top, left: at.left }}
      className="fixed z-40 inline-flex min-h-9 items-center gap-1.5 rounded-full border bg-foreground px-3 text-sm font-medium text-background shadow-lg"
      // Keep the selection while the button is pressed.
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => {
        onAdd(at.anchor);
        window.getSelection()?.removeAllRanges();
        setAt(null);
      }}
    >
      <NotebookPen aria-hidden="true" className="size-4" />
      Add note
    </button>
  );
}

// ---- Composer ---------------------------------------------------------------------------------------------------

function Composer({ className }: { className?: string }) {
  const ctx = useLessonNotes()!;
  const draft = ctx.draft!;
  const [body, setBody] = useState("");
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus({ preventScroll: true }), []);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (body.trim() === "") return setError("Write something before saving the note.");
    start(async () => setError(await ctx.create(title, body)));
  };

  const options: { kind: Draft["kind"]; label: string; detail?: string; Icon: typeof FileText }[] = [];
  if (draft.text) {
    options.push({
      kind: "text",
      label: draft.text.quote ? "The selected text" : "This spot in the text",
      detail: draft.text.quote ? `“${draft.text.quote}”` : (draft.text.heading ?? undefined),
      Icon: TextQuote,
    });
  }
  if (draft.video) options.push({ kind: "video", label: `Video at ${formatVideoTime(draft.video.videoSeconds)}`, Icon: PlayCircle });
  options.push({ kind: "lesson", label: "Whole lesson", Icon: FileText });

  return (
    <form onSubmit={submit} className={cn("flex flex-col gap-3", className)} aria-label="New note">
      <label htmlFor={id} className="text-sm font-medium">
        Your note
      </label>
      <Textarea
        ref={field}
        id={id}
        value={body}
        maxLength={NOTE_MAX}
        placeholder="Only you can see your notes."
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
          if (e.key === "Escape" && body.trim() === "") ctx.closeComposer();
        }}
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-title`} className="text-sm font-medium">
          Title <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <Input id={`${id}-title`} value={title} maxLength={TITLE_MAX} placeholder="Shown while the note is folded" onChange={(e) => setTitle(e.target.value)} />
      </div>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-[13px] font-medium text-muted-foreground">Pin it to</legend>
        {options.map((o) => (
          <label
            key={o.kind}
            className={cn(
              "flex min-h-10 cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-sm",
              draft.kind === o.kind ? "border-primary bg-primary-soft" : "hover:bg-muted",
            )}
          >
            <input type="radio" name={`${id}-pin`} className="mt-1 accent-(--color-primary)" checked={draft.kind === o.kind} onChange={() => ctx.setDraftKind(o.kind)} />
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 font-medium">
                <o.Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                {o.label}
              </span>
              {o.detail ? <span className="line-clamp-2 text-[13px] text-muted-foreground">{o.detail}</span> : null}
            </span>
          </label>
        ))}
      </fieldset>
      {error ? <FieldError>{error}</FieldError> : null}
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={ctx.closeComposer}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={pending}>
          Save note
        </Button>
      </div>
    </form>
  );
}

// ---- One note ---------------------------------------------------------------------------------------------------

function NoteCard({
  note,
  current = false,
  className,
  style,
  cardRef,
  onResize,
}: {
  note: LessonNoteView;
  current?: boolean;
  className?: string;
  style?: React.CSSProperties;
  cardRef?: (el: HTMLLIElement | null) => void;
  /** The card changed height (opened, folded, edited): the beside-the-text layout measures again. */
  onResize?: () => void;
}) {
  const ctx = useLessonNotes()!;
  // Folded by default, so a long note does not push the others away. A new note and a linked one (#note-<id>) open.
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [title, setTitle] = useState(note.title ?? "");
  const [body, setBody] = useState(note.body);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const panelId = useId();
  const flashed = ctx.flash === note.id;
  useEffect(() => {
    if (flashed) setOpen(true);
  }, [flashed]);
  useEffect(() => onResize?.(), [open, editing, confirming, error, onResize]);
  const Icon = note.kind === "video" ? PlayCircle : note.kind === "text" ? TextQuote : FileText;
  const where = noteWhere(note);
  const jump =
    note.kind === "video"
      ? () => lessonVideoBus.seekTo(note.videoSentence ?? 0)
      : note.kind === "text"
        ? () => showInText(note)
        : null;
  const chip = "inline-flex max-w-full items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground";

  return (
    <li
      ref={cardRef}
      id={noteAnchorId(note.id)}
      style={style}
      className={cn(
        "note-card flex scroll-mt-28 flex-col rounded-md border border-l-4 bg-card text-sm shadow-[0_1px_2px_rgb(15_23_42/0.05)] transition-shadow",
        flashed || current ? "ring-2 ring-primary" : "",
        className,
      )}
    >
      {/* The folded note: its title, or the start of its text, and where it is pinned. */}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open && !note.title ? `Note, ${where}` : undefined}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full min-w-0 items-start gap-2 rounded-md px-3 py-2.5 text-left hover:bg-muted/60"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          {/* Open without a title: the text is right below, so the header keeps only where the note is pinned. */}
          {open && !note.title ? null : (
            <span className={cn("text-[15px] leading-snug [overflow-wrap:anywhere]", note.title ? "font-semibold" : "", !open && "line-clamp-2")}>{note.title ?? note.body}</span>
          )}
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Icon aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="truncate">{where}</span>
          </span>
        </span>
        <ChevronDown aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} />
      </button>
      {open ? (
        <div id={panelId} className="flex flex-col gap-2 border-t px-3 pb-3 pt-2.5">
          {jump ? (
            <button
              type="button"
              onClick={jump}
              className={cn(chip, "self-start text-left hover:bg-primary-soft hover:text-primary")}
              title={note.kind === "video" ? "Play the video from here" : "Show this spot in the lesson"}
            >
              <Icon aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="truncate">{note.kind === "video" ? "Play from here" : "Show in the lesson"}</span>
            </button>
          ) : null}
          {note.quote ? <blockquote className="line-clamp-3 border-l-2 pl-2 text-[13px] italic text-muted-foreground [overflow-wrap:anywhere]">“{note.quote}”</blockquote> : null}
          {editing ? (
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (body.trim() === "") return setError("Write something, or delete the note.");
                start(async () => {
                  const err = await ctx.update(note.id, title, body);
                  setError(err);
                  if (!err) setEditing(false);
                });
              }}
            >
              <Textarea aria-label="Edit note" value={body} maxLength={NOTE_MAX} autoFocus onChange={(e) => setBody(e.target.value)} />
              <Input aria-label="Title (optional)" placeholder="Title (optional)" value={title} maxLength={TITLE_MAX} onChange={(e) => setTitle(e.target.value)} />
              {error ? <FieldError>{error}</FieldError> : null}
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setTitle(note.title ?? "");
                    setBody(note.body);
                    setError(null);
                    setEditing(false);
                  }}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={pending}>
                  Save
                </Button>
              </div>
            </form>
          ) : (
            <p className="whitespace-pre-wrap text-[15px] leading-snug [overflow-wrap:anywhere]">{note.body}</p>
          )}
          {!editing ? (
            <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-muted-foreground">
              <LocalTime value={note.updatedAt} />
              {confirming ? (
                <span className="flex items-center gap-1">
                  Delete this note?
                  <button type="button" className="min-h-6 rounded px-1.5 font-medium text-destructive hover:bg-destructive-soft" disabled={pending} onClick={() => start(() => ctx.remove(note.id))}>
                    Delete
                  </button>
                  <button type="button" className="min-h-6 rounded px-1.5 font-medium hover:bg-muted" onClick={() => setConfirming(false)}>
                    Keep
                  </button>
                </span>
              ) : (
                <span className="flex items-center">
                  <button type="button" className="inline-flex size-7 items-center justify-center rounded hover:bg-muted hover:text-foreground" aria-label="Edit note" title="Edit" onClick={() => setEditing(true)}>
                    <Pencil aria-hidden="true" className="size-3.5" />
                  </button>
                  <button type="button" className="inline-flex size-7 items-center justify-center rounded hover:bg-muted hover:text-destructive" aria-label="Delete note" title="Delete" onClick={() => setConfirming(true)}>
                    <Trash2 aria-hidden="true" className="size-3.5" />
                  </button>
                </span>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

// ---- Panel ------------------------------------------------------------------------------------------------------

const WIDE = "(min-width: 1280px)";
function useWide(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(WIDE);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

function useVideoSentence(enabled: boolean): number | null {
  return useSyncExternalStore(
    lessonVideoBus.subscribe,
    () => (enabled ? (lessonVideoBus.get()?.sentence ?? null) : null),
    () => null,
  );
}

const VIEW_KEY = "lfct-notes-view";
const VIEWS: { key: NoteOrder; label: string; hint: string }[] = [
  { key: "all", label: "All", hint: "Every note, newest first" },
  { key: "text", label: "By place", hint: "Notes beside the text they belong to" },
  { key: "video", label: "By video time", hint: "Notes in the order of the video" },
];

/** The notes column of the lesson page. */
export function LessonNotesPanel({ className }: { className?: string }) {
  const ctx = useLessonNotes();
  const wide = useWide();
  const [view, setView] = useState<NoteOrder>("all");
  const aside = useRef<HTMLElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<string, HTMLLIElement>());
  const [layout, setLayout] = useState<{ tops: Record<string, number>; height: number }>({ tops: {}, height: 0 });
  const [tick, setTick] = useState(0);
  const bump = useCallback(() => setTick((t) => t + 1), []);
  const notes = ctx?.notes;
  const setFlash = ctx?.setFlash;
  const sentence = useVideoSentence(Boolean(ctx?.hasVideo) && view === "video");

  // A link to one note (#note-<id>) shows every note, so the one asked for is there, and marks it.
  useEffect(() => {
    const open = () => {
      const id = noteIdFromHash(window.location.hash);
      if (id && notes?.some((n) => n.id === id)) {
        setView("all");
        setFlash?.(id);
        requestAnimationFrame(() => document.getElementById(noteAnchorId(id))?.scrollIntoView({ block: "center" }));
        return true;
      }
      return false;
    };
    if (!open()) {
      try {
        const stored = window.localStorage.getItem(VIEW_KEY);
        if (stored === "text" || stored === "video" || stored === "all") setView(stored);
      } catch {
        // No storage (private window): the default view stays.
      }
    }
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
    // Only when the page opens; later changes come through hashchange.
  }, []);

  const choose = (v: NoteOrder) => {
    setView(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      // Not remembered, still switched.
    }
  };

  const shown = useMemo(() => orderNotes(notes ?? [], view), [notes, view]);
  // Beside the text: each note at the height of its paragraph. Wide screens only; narrow ones list them in order.
  const beside = wide && view === "text" && shown.length > 0;

  useEffect(() => {
    if (!beside) return;
    const ro = new ResizeObserver(bump);
    const prose = document.querySelector("#lesson-reading .prose-lesson");
    if (prose) ro.observe(prose);
    if (aside.current) ro.observe(aside.current);
    // Folded boxes in the lesson open without resizing the column's width.
    document.addEventListener("toggle", bump, true);
    return () => {
      ro.disconnect();
      document.removeEventListener("toggle", bump, true);
    };
  }, [beside, bump]);

  useLayoutEffect(() => {
    if (!beside || !aside.current) return;
    const base = aside.current.getBoundingClientRect().top;
    const blocks = proseBlocks();
    const start = (head.current?.offsetHeight ?? 0) + 12;
    const wanted = shown.map((n) => {
      const el = blockOfNote(n, blocks);
      return Math.max(start, el ? el.getBoundingClientRect().top - base : start);
    });
    const heights = shown.map((n) => cards.current.get(n.id)?.offsetHeight ?? 0);
    const offsets = stackOffsets(wanted, heights);
    const tops: Record<string, number> = {};
    shown.forEach((n, i) => (tops[n.id] = Math.round(offsets[i]!)));
    const height = Math.round((offsets.at(-1) ?? 0) + (heights.at(-1) ?? 0));
    setLayout((prev) => (prev.height === height && shown.every((n) => prev.tops[n.id] === tops[n.id]) && Object.keys(prev.tops).length === shown.length ? prev : { tops, height }));
  }, [beside, shown, tick, ctx?.draft]);

  if (!ctx) return null;
  const count = ctx.notes.length;
  const counts: Record<NoteOrder, number> = {
    all: count,
    text: ctx.notes.filter((n) => n.kind === "text").length,
    video: ctx.notes.filter((n) => n.kind === "video").length,
  };
  // While the video plays, the note it last passed is marked.
  const currentVideoNote = view === "video" && sentence !== null ? [...shown].reverse().find((n) => (n.videoSentence ?? 0) <= sentence)?.id : undefined;
  const views = VIEWS.filter((v) => v.key !== "video" || ctx.hasVideo || counts.video > 0);

  const empty =
    count === 0
      ? "No notes yet. Select any words in the lesson and choose Add note, or use the button above while you read or watch."
      : view === "text"
        ? "No notes pinned in the text yet. Select words in the lesson and choose Add note."
        : view === "video"
          ? "No notes pinned to the video yet. Use Add note while the video plays to keep the moment."
          : "";

  return (
    <aside ref={aside} aria-label="Your notes" className={cn("relative", className)} style={beside ? { minHeight: layout.height } : undefined}>
      {/* Stays on screen while the lesson scrolls. Beside the text, only this header stays and the notes scroll with their paragraphs. */}
      <div className={cn("xl:sticky xl:top-[4.5rem] xl:z-10", !beside && "xl:flex xl:max-h-[calc(100vh-11rem)] xl:flex-col")}>
        <div ref={head} className="flex flex-col gap-3 bg-surface pb-3 xl:pt-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <NotebookPen aria-hidden="true" className="size-4 text-primary" />
              Your notes
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground" aria-label={`${count} note${count === 1 ? "" : "s"}`}>
                {count}
              </span>
            </h2>
            <Button type="button" size="sm" variant={ctx.draft ? "outline" : "default"} onClick={() => ctx.startNote()}>
              <Plus aria-hidden="true" />
              Add note
            </Button>
          </div>
          {ctx.draft && wide ? <Composer className="rounded-md border bg-card p-3" /> : null}
          {count > 0 ? (
            <div role="group" aria-label="Show notes" className="flex rounded-md border bg-card p-0.5 text-[13px]">
              {views.map((v) => (
                <button
                  key={v.key}
                  type="button"
                  aria-pressed={view === v.key}
                  title={v.hint}
                  onClick={() => choose(v.key)}
                  className={cn(
                    "min-h-8 flex-1 rounded px-2 font-medium",
                    view === v.key ? "bg-primary-soft text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {v.label}
                  {v.key !== "all" ? <span className="ml-1 font-normal tabular-nums">{counts[v.key]}</span> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {shown.length === 0 ? (
          <p className="rounded-md border border-dashed px-3 py-4 text-sm text-muted-foreground">{empty}</p>
        ) : beside ? null : (
          <ul aria-label="Notes" className="flex flex-col gap-3 xl:-mr-2 xl:min-h-0 xl:overflow-y-auto xl:p-0.5 xl:pr-2">
            {shown.map((n) => (
              <NoteCard key={n.id} note={n} current={n.id === currentVideoNote} />
            ))}
          </ul>
        )}
      </div>
      {beside ? (
        <ul aria-label="Notes, beside the text" className="contents">
          {shown.map((n) => (
            <NoteCard
              key={n.id}
              note={n}
              className="absolute inset-x-0"
              style={{ top: layout.tops[n.id] ?? 0, visibility: n.id in layout.tops ? "visible" : "hidden" }}
              onResize={bump}
              cardRef={(el) => {
                if (el) cards.current.set(n.id, el);
                else cards.current.delete(n.id);
              }}
            />
          ))}
        </ul>
      ) : null}
      {/* Narrow screens: the panel is further down the page, so the composer opens over the lesson. */}
      <Dialog open={Boolean(ctx.draft) && !wide} onOpenChange={(o) => (o ? undefined : ctx.closeComposer())}>
        <DialogContent>
          <DialogTitle>Add a note</DialogTitle>
          <DialogDescription className="sr-only">Write a private note on this lesson and choose what it is pinned to.</DialogDescription>
          {ctx.draft && !wide ? <Composer className="mt-4" /> : null}
        </DialogContent>
      </Dialog>
    </aside>
  );
}

// ---- Save and Add note on the floating bar ----------------------------------------------------------------------

/** Save / unsave the lesson and start a note, on the floating bar so neither needs a scroll to the end. */
export function LessonBarTools() {
  const ctx = useLessonNotes();
  if (!ctx) return null;
  const tool = "relative flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full px-2 text-sm font-medium text-foreground hover:bg-muted md:px-3";
  const count = ctx.notes.length;
  return (
    <>
      <button type="button" className={cn(tool, ctx.saved && "text-primary")} aria-pressed={ctx.saved} aria-label={ctx.saved ? "Saved lesson" : "Save lesson"} onClick={ctx.toggleSaved} title={ctx.saved ? "Saved. Click to remove from Saved" : "Save this lesson"}>
        {ctx.saved ? <BookmarkCheck aria-hidden="true" className="size-5" /> : <Bookmark aria-hidden="true" className="size-5" />}
        <span className="hidden md:inline">{ctx.saved ? "Saved" : "Save"}</span>
      </button>
      <button type="button" className={tool} onClick={() => ctx.startNote()} title="Add a note here">
        <NotebookPen aria-hidden="true" className="size-5" />
        <span className="sr-only md:not-sr-only">Note</span>
        {count > 0 ? (
          <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground md:static md:min-w-5 md:text-[11px] md:leading-5">
            {count}
          </span>
        ) : null}
        <span className="sr-only">, add a note here</span>
      </button>
    </>
  );
}

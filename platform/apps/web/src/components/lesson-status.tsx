import { BookOpen, CheckCircle2 } from "lucide-react";
import type { LessonCompletion } from "@/server/lesson-progress";

/**
 * A lesson's state in lesson lists (ADR 0026): a tick when done, a small ring with the completion when started
 * (the further of reading and watching), a book when not opened yet.
 */
export function LessonStatusIcon({ status }: { status: LessonCompletion | undefined }) {
  if (status?.done) return <CheckCircle2 aria-label="Done" className="size-4 shrink-0 translate-y-0.5 text-success" />;
  if (status?.started) {
    const c = 2 * Math.PI * 6;
    return (
      <svg viewBox="0 0 16 16" className="size-4 shrink-0 translate-y-0.5 -rotate-90" role="img" aria-label={`${status.pct}% complete`}>
        <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2.5" className="stroke-muted" />
        <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2.5" strokeLinecap="round" className="stroke-primary" strokeDasharray={`${(status.pct / 100) * c} ${c}`} />
      </svg>
    );
  }
  return <BookOpen aria-hidden="true" className="size-4 shrink-0 translate-y-0.5 text-primary" />;
}

/** "Done", "42%" or nothing, shown before the lesson's minutes. */
export function lessonStatusText(status: LessonCompletion | undefined): string | null {
  if (status?.done) return "Done";
  if (status?.started) return `${status.pct}%`;
  return null;
}

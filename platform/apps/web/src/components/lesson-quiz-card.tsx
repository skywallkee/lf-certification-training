import Link from "next/link";
import { ListChecks } from "lucide-react";
import { startLessonQuizAction } from "@/app/actions/study";
import { Button } from "@/components/ui/button";
import type { LessonQuizState } from "@/server/lesson-quiz";

/** About 30 seconds a question, rounded up to whole minutes. */
const minutesFor = (n: number) => Math.max(1, Math.ceil(n / 2));

/**
 * The short quiz at the end of a lesson: the questions tied to it in content/questions. Starting it opens the
 * quiz player; answers count toward readiness and missed ones join the review queue, like any practice quiz.
 */
export function LessonQuizCard({ lessonId, state, signedIn, back }: { lessonId: string; state: LessonQuizState; signedIn: boolean; back: string }) {
  if (state.count === 0) return null;
  const { count, open, last } = state;
  const perfect = last !== null && last.right === last.total;
  return (
    <section aria-labelledby={`quiz-${lessonId}`} className="mt-8 flex max-w-[72ch] flex-col gap-3 rounded-lg border border-primary/30 bg-primary-soft p-5" data-testid="lesson-quiz">
      <div className="flex items-start gap-3">
        <ListChecks aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-primary" />
        <div className="flex flex-col gap-1">
          <h2 id={`quiz-${lessonId}`} className="text-lg font-semibold">
            Quiz: check what you learned
          </h2>
          <p className="text-sm text-muted-foreground">
            {count} question{count === 1 ? "" : "s"} on this lesson · about {minutesFor(count)} min · instant feedback. Missed questions come back in your
            review queue.
          </p>
          {last ? (
            <p className="text-sm">
              <span className={perfect ? "font-semibold text-success" : "font-semibold"}>
                Last try: {last.right} of {last.total} right
              </span>{" "}
              · <Link href={`/quiz/${last.id}`}>see your answers</Link>
            </p>
          ) : null}
        </div>
      </div>
      {signedIn ? (
        <form action={startLessonQuizAction} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="lesson" value={lessonId} />
          <Button type="submit" variant={perfect && !open ? "outline" : "default"}>
            {open ? `Resume the quiz (${open.answered} of ${open.total} answered)` : last ? "Take the quiz again" : "Start the quiz"}
          </Button>
        </form>
      ) : (
        <p className="text-sm">
          <Link href={`/sign-in?next=${encodeURIComponent(back)}`}>Sign in to take the quiz</Link> and keep your score.
        </p>
      )}
    </section>
  );
}

import Link from "next/link";
import { FlaskConical } from "lucide-react";
import { SampleBadge } from "@/components/status-chip";
import { labFacts } from "@/lib/lab-facts";
import type { LabRow } from "@/server/labs";

type LessonLab = Pick<LabRow, "id" | "title" | "summary" | "minutes" | "labType" | "level" | "mock">;

/**
 * The hands-on labs of a lesson, at its end: content/labs files that name the lesson in `lessons`. Each link opens
 * the lab's page, where the learner reads the situation and starts a cluster.
 */
export function LessonLabsCard({ lessonId, labs }: { lessonId: string; labs: LessonLab[] }) {
  if (labs.length === 0) return null;
  return (
    <section aria-labelledby={`labs-${lessonId}`} className="mt-8 flex max-w-[72ch] flex-col gap-3 rounded-lg border bg-card p-5" data-testid="lesson-labs">
      <div className="flex items-start gap-3">
        <FlaskConical aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-primary" />
        <div className="flex flex-col gap-1">
          <h2 id={`labs-${lessonId}`} className="text-lg font-semibold">
            Practise: try it on a real cluster
          </h2>
          <p className="text-sm text-muted-foreground">
            {labs.length === 1 ? "A hands-on lab" : `${labs.length} hands-on labs`} for this lesson. You get goals, not steps: any solution that reaches them
            passes.
          </p>
        </div>
      </div>
      <ul className="flex flex-col gap-3">
        {labs.map((lab) => (
          <li key={lab.id} className="border-t pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <Link href={`/labs/${lab.id}`} className="font-semibold">
                {lab.title}
              </Link>
              {lab.mock ? <SampleBadge /> : null}
            </div>
            <p className="text-sm text-muted-foreground">{lab.summary}</p>
            <p className="text-sm">{labFacts(lab).join(" · ")}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

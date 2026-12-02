import type { Metadata } from "next";
import Link from "next/link";
import { FlaskConical } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { QuotaMeter } from "@/components/labs/quota-meter";
import { StartLab } from "@/components/labs/start-lab";
import { SampleBadge } from "@/components/status-chip";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { en } from "@/messages/en";
import { labFacts } from "@/lib/lab-facts";
import { getCatalog, lessonOutline, lessonPath, numberedTitle } from "@/server/catalog";
import { blockFor, getBootTimes, getCapacity, getHistory, getUsage, listLabs, queueEntryFor } from "@/server/labs";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Labs" };

export default async function LabsPage() {
  const user = await requireUser("/labs");
  const [labs, usage, capacity, catalog, bootTimes, history] = await Promise.all([
    listLabs(),
    getUsage(user.id),
    getCapacity(),
    getCatalog(),
    getBootTimes(),
    getHistory(user.id),
  ]);
  // Your runs per lab, newest first (getHistory's order), for "Last 75% · best 100% · 3 runs".
  const runs = new Map<string, number[]>();
  for (const s of history) if (s.score !== null) runs.set(s.labId, [...(runs.get(s.labId) ?? []), s.score]);
  // Reasons that stop every lab at once are said once above the list, not on every card.
  const shared = labs[0] ? blockFor(labs[0], usage, capacity) : null;
  const sharedBlock = shared && (shared.reason === "controller-down" || shared.reason === "capacity") ? shared : null;
  const byCert = new Map<string, typeof labs>();
  for (const lab of labs) byCert.set(lab.certCode, [...(byCert.get(lab.certCode) ?? []), lab]);
  // Within a cert, labs follow the course: grouped by the section of their first lesson, in lesson order. Labs that
  // name no lesson come last.
  const groupsOf = (cert: string, list: typeof labs) => {
    const c = catalog.certs.get(cert);
    const outline = c ? lessonOutline(catalog, c).filter((s) => s.number !== null) : [];
    const place = new Map(outline.flatMap((s) => s.lessons.map((l) => [l.lesson.id, { section: s, lesson: l }] as const)));
    const first = (lab: (typeof labs)[number]) => lab.lessons.map((id) => place.get(id)).find((p) => p !== undefined);
    const groups = outline
      .map((s) => ({
        key: s.key,
        title: `Section ${s.number}: ${s.title}`,
        labs: list
          .filter((lab) => first(lab)?.section.key === s.key)
          .sort((a, b) => (first(a)!.lesson.number ?? 0) - (first(b)!.lesson.number ?? 0) || (a.level ?? 2) - (b.level ?? 2) || a.title.localeCompare(b.title)),
      }))
      .filter((g) => g.labs.length > 0);
    const rest = list.filter((lab) => !first(lab));
    if (rest.length > 0) groups.push({ key: "more", title: groups.length > 0 ? "More labs" : "", labs: rest });
    return { groups, first };
  };

  return (
    <>
      <PageHeader
        title={en.labs.title}
        lead={en.labs.lead}
        actions={
          <Link href="/labs/history" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Lab history
          </Link>
        }
      />
      <div className="flex flex-col gap-6">
        <QuotaMeter usage={usage} capacity={capacity} />
        {sharedBlock ? (
          <p role="status" className="rounded-lg border border-warning bg-warning-soft px-4 py-3 text-sm">
            {sharedBlock.reason === "controller-down" ? en.labs.controllerDown : en.labs.capacity(sharedBlock.waiting)}
          </p>
        ) : null}
        {labs.length === 0 ? (
          <Card>
            <p className="text-[15px] text-muted-foreground">No labs yet. Labs appear here as they are written.</p>
          </Card>
        ) : (
          [...byCert].map(([cert, list]) => (
            <section key={cert} aria-labelledby={`cert-${cert}`}>
              <h2 id={`cert-${cert}`} className="mb-3 text-lg font-semibold">
                {cert} · {catalog.certs.get(cert)?.name ?? ""}
              </h2>
              {(() => {
                const { groups, first } = groupsOf(cert, list);
                return groups.map((group) => (
                  <div key={group.key} className="mb-6">
                    {group.title ? <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{group.title}</h3> : null}
              <ul className="grid gap-4 lg:grid-cols-2">
                {group.labs.map((lab) => (
                  <li key={lab.id}>
                    <Card className="flex h-full flex-col gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <FlaskConical aria-hidden="true" className="size-4 text-primary" />
                        <h4 className="text-base font-semibold">
                          <Link href={`/labs/${lab.id}`}>{lab.title}</Link>
                        </h4>
                        {lab.mock ? <SampleBadge /> : null}
                      </div>
                      <p className="text-[15px] text-muted-foreground">{lab.summary}</p>
                      <p className="text-sm">
                        {labFacts(lab).join(" · ")} · {lab.tasks.length} {lab.tasks.some((t) => t.goal) ? "goal" : "task"}
                        {lab.tasks.length === 1 ? "" : "s"}
                      </p>
                      {first(lab) ? (
                        <p className="text-sm text-muted-foreground">
                          After <Link href={lessonPath(first(lab)!.lesson.lesson)}>{numberedTitle(first(lab)!.lesson.lesson.title, first(lab)!.lesson.number)}</Link>
                        </p>
                      ) : null}
                      {runs.get(lab.id) ? (
                        <p className="text-sm text-muted-foreground">
                          Your last score {runs.get(lab.id)![0]}% · best {Math.max(...runs.get(lab.id)!)}% · {runs.get(lab.id)!.length} graded run
                          {runs.get(lab.id)!.length === 1 ? "" : "s"}
                        </p>
                      ) : null}
                      <div className="mt-auto">
                        <StartLab lab={lab} usage={usage} block={blockFor(lab, usage, capacity)} bootSeconds={bootTimes.get(lab.id)} queued={queueEntryFor(user.id, capacity)} quiet={["controller-down", "capacity"]} />
                      </div>
                    </Card>
                  </li>
                ))}
              </ul>
                  </div>
                ));
              })()}
            </section>
          ))
        )}
      </div>
    </>
  );
}

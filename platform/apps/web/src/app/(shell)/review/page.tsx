import type { Metadata } from "next";
import Link from "next/link";
import { startReviewAction } from "@/app/actions/study";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { formatShort, formatWeekday, daysBetween } from "@/lib/dates";
import { HARD_AFTER_LAPSES, INTERVAL_DAYS, isHard, reviewAreas, reviewMinutes } from "@/lib/review";
import { en } from "@/messages/en";
import { competencyPath, getCatalog, lessonPath, lessonsFor } from "@/server/catalog";
import { getReviewCleared, getReviewQueue, getReviewUpcoming } from "@/server/progress";
import { requireOnboarded } from "@/server/session";
import { learnerToday } from "@/server/today";

export const metadata: Metadata = { title: "Review" };

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function dueText(dueOn: string, today: string): string {
  const days = daysBetween(today, dueOn);
  if (days <= 0) return "due today";
  if (days === 1) return "due tomorrow";
  if (days < 7) return `due on ${formatWeekday(dueOn)}`;
  return `due on ${formatShort(dueOn)}`;
}

/** Topics listed under each area before the rest is summed up. */
const TOPICS_SHOWN = 4;

export default async function ReviewPage() {
  const { user, profile } = await requireOnboarded("/review");
  const today = learnerToday(profile);
  const [queue, upcoming, cleared, catalog] = await Promise.all([
    getReviewQueue(user.id),
    getReviewUpcoming(user.id, today),
    getReviewCleared(user.id),
    getCatalog(),
  ]);
  const due = queue.filter((q) => q.dueOn <= today);
  const dueByCert = [...due.reduce((m, q) => m.set(q.certCode, (m.get(q.certCode) ?? 0) + 1), new Map<string, number>())].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  const hard = queue.filter((q) => isHard(q)).length;
  const areas = reviewAreas(queue, today);

  return (
    <>
      <PageHeader
        title="Review"
        lead="Missed questions come back on a schedule, a little further apart each time you get them right, until they stick."
      />
      <div className="grid gap-6 md:grid-cols-2">
        <Card aria-labelledby="due">
          <CardTitle id="due">Due today</CardTitle>
          {due.length === 0 ? (
            <p className="mt-2 text-[15px] text-muted-foreground">{en.review.empty}</p>
          ) : (
            <>
              <p className="mt-2 text-[15px] text-muted-foreground">
                {plural(due.length, "question")}, about {plural(reviewMinutes(due.length), "minute")}
                {due.length > 20 ? ". Sessions take 20 at a time, most overdue first." : "."}
              </p>
              <form action={startReviewAction} className="mt-4">
                <Button type="submit">{dueByCert.length > 1 ? "Review all certs" : "Start review"}</Button>
              </form>
              {dueByCert.length > 1 ? (
                <div className="mt-4">
                  <p className="text-[13px] text-muted-foreground">Or one cert at a time:</p>
                  <ul className="mt-2 flex flex-wrap gap-2" aria-label="Review one cert">
                    {dueByCert.map(([code, n]) => (
                      <li key={code}>
                        <form action={startReviewAction}>
                          <input type="hidden" name="cert" value={code} />
                          <Button type="submit" variant="outline" size="sm" aria-label={`Review ${code}, ${plural(n, "question")} due`}>
                            {code} · {n}
                          </Button>
                        </form>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          )}
        </Card>
        <Card aria-labelledby="upcoming">
          <CardTitle id="upcoming">Next 7 days</CardTitle>
          {upcoming.length === 0 ? (
            <p className="mt-2 text-[15px] text-muted-foreground">Nothing scheduled this week.</p>
          ) : (
            <ul className="mt-2 divide-y text-sm">
              {upcoming.map((u) => (
                <li key={u.dueOn} className="flex justify-between py-2">
                  <span>{formatWeekday(u.dueOn)}</span>
                  <span className="text-muted-foreground">{plural(u.count, "question")}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[13px] text-muted-foreground">
            Intervals after each right answer: {INTERVAL_DAYS.join(", ")} days, then the question leaves the queue. A wrong answer
            starts it again from 1 day.
          </p>
        </Card>
      </div>

      <dl className="mt-6 grid grid-cols-3 gap-4 rounded-lg border bg-card p-4 text-center">
        <div>
          <dt className="text-[13px] text-muted-foreground">In the queue</dt>
          <dd className="text-[22px] font-bold">{queue.length}</dd>
        </div>
        <div>
          <dt className="text-[13px] text-muted-foreground">Hard</dt>
          <dd className="text-[22px] font-bold">{hard}</dd>
        </div>
        <div>
          <dt className="text-[13px] text-muted-foreground">Learned</dt>
          <dd className="text-[22px] font-bold">{cleared}</dd>
        </div>
      </dl>

      <Card aria-labelledby="areas" className="mt-6">
        <CardTitle id="areas">Areas to review</CardTitle>
        {areas.length === 0 ? (
          <p className="mt-2 text-[15px] text-muted-foreground">
            {cleared > 0
              ? `Nothing to review. You have learned all ${plural(cleared, "question")} you once missed.`
              : "Nothing to review. When you miss a question in a quiz, its area shows up here."}
          </p>
        ) : (
          <>
            <p className="mt-1 text-[13px] text-muted-foreground">
              Where your missed questions come from, the areas with the most due first. A question missed {HARD_AFTER_LAPSES} times or
              more counts as hard: reading the lesson again usually helps more than another try.
            </p>
            <ul className="mt-3 divide-y">
              {areas.map((a) => {
                const cert = catalog.certs.get(a.certCode);
                const domain = cert?.domains.find((d) => d.key === a.domainKey);
                const name = domain?.name ?? "Other topics";
                const topics = a.topics.slice(0, TOPICS_SHOWN).map((t) => {
                  const lesson = lessonsFor(catalog, t.ref)[0];
                  return {
                    ...t,
                    label: lesson?.title ?? catalog.competencies.get(t.ref)?.competency.statement ?? t.ref,
                    href: lesson ? lessonPath(lesson) : competencyPath(t.ref),
                  };
                });
                return (
                  <li key={`${a.certCode}-${a.domainKey ?? "other"}`} className="grid gap-3 py-4 sm:grid-cols-[1fr_auto] sm:items-start sm:gap-6">
                    <div className="min-w-0">
                      <h3 className="text-[15px] font-semibold">
                        {domain ? <Link href={`/certs/${a.certCode.toLowerCase()}/domains/${domain.key}`}>{name}</Link> : name}
                      </h3>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
                        <span className="font-semibold text-foreground">{a.certCode}</span>
                        <span aria-hidden="true">·</span>
                        <span>{plural(a.total, "question")} to review</span>
                        <span aria-hidden="true">·</span>
                        <span>{a.due > 0 ? `${a.due} due today` : `next ${dueText(a.nextDueOn, today)}`}</span>
                        {a.hard > 0 ? (
                          <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning">{a.hard} hard</span>
                        ) : null}
                      </p>
                      {topics.length > 0 ? (
                        <ul className="mt-2 flex flex-col gap-1 text-sm" aria-label={`Topics to read again in ${name}`}>
                          {topics.map((t) => (
                            <li key={t.ref}>
                              <Link href={t.href}>{t.label}</Link>
                              <span className="whitespace-nowrap text-[13px] text-muted-foreground"> · {plural(t.count, "question")}</span>
                            </li>
                          ))}
                          {a.topics.length > topics.length ? (
                            <li className="text-[13px] text-muted-foreground">and {plural(a.topics.length - topics.length, "more topic")}</li>
                          ) : null}
                        </ul>
                      ) : null}
                    </div>
                    {a.due > 0 && a.domainKey ? (
                      <form action={startReviewAction}>
                        <input type="hidden" name="cert" value={a.certCode} />
                        <input type="hidden" name="domain" value={a.domainKey} />
                        <Button type="submit" variant="outline" size="sm">
                          Review {a.due} due
                          <span className="sr-only">
                            {" "}
                            in {name}, {a.certCode}
                          </span>
                        </Button>
                      </form>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>
    </>
  );
}

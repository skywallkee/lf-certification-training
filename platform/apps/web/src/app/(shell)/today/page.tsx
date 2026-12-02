import type { Metadata } from "next";
import Link from "next/link";
import { DomainWeightBar, weakestDomain } from "@/components/domain-weight-bar";
import { NextStepCard } from "@/components/next-step-card";
import { PageHeader } from "@/components/page-header";
import { ReadinessRing } from "@/components/readiness-ring";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { formatLong, formatWeekday } from "@/lib/dates";
import { reviewMinutes } from "@/lib/review";
import { formatMinutes } from "@/lib/study-plan";
import { en } from "@/messages/en";
import { getCatalog } from "@/server/catalog";
import { getNextSteps } from "@/server/next-step";
import { getReadiness, getReviewDue, getStatusViews, getStreak, heldCerts } from "@/server/progress";
import { getPlans } from "@/server/plan";
import { requireOnboarded } from "@/server/session";
import { learnerToday } from "@/server/today";

export const metadata: Metadata = { title: "Today" };

export default async function TodayPage({ searchParams }: { searchParams: Promise<{ welcome?: string }> }) {
  const { welcome } = await searchParams;
  const { user, profile } = await requireOnboarded("/today");
  const today = learnerToday(profile);
  const catalog = await getCatalog();
  const focus = profile.focusCert ? catalog.certs.get(profile.focusCert) ?? null : null;
  const [views, due, streak, readiness, plans] = await Promise.all([
    getStatusViews(user.id, catalog, today, profile.focusCert),
    getReviewDue(user.id, today),
    getStreak(user.id, profile.timeZone, today),
    focus ? getReadiness(user.id, focus, today) : Promise.resolve(null),
    getPlans(user.id, catalog, { today, hoursPerWeek: profile.hoursPerWeek, focusCert: profile.focusCert }),
  ]);
  const nextPlan = plans.find((p) => p.plan && p.plan.daysLeft >= 0);
  const week = nextPlan?.plan?.weeks[0];
  const held = heldCerts(views);
  const total = catalog.certs.size;
  const steps = await getNextSteps(user.id, catalog, focus, readiness, today, due.count);
  const expiring = [...views].filter(([, v]) => v.status === "expiring").sort((a, b) => (a[1].daysLeft ?? 0) - (b[1].daysLeft ?? 0));
  const weakest = readiness?.sufficient ? weakestDomain(readiness.domains) : undefined;

  return (
    <>
      <PageHeader
        eyebrow={formatWeekday(today)}
        title={`Today`}
        lead={streak > 0 ? `${streak}-day study streak. Keep it going.` : "Study a little today to start a streak."}
      />

      <div className="flex flex-col gap-6">
        {welcome ? (
          <Card aria-labelledby="welcome" className="border-primary">
            <div className="flex items-baseline justify-between gap-3">
              <CardTitle id="welcome">You are set up{focus ? `: first up is ${focus.code}` : ""}</CardTitle>
              <Link href="/today" className="text-sm">
                Hide
              </Link>
            </div>
            <ul className="mt-3 grid gap-3 text-[15px] sm:grid-cols-3">
              <li>
                <span className="font-semibold">Today</span>
                <span className="block text-sm text-muted-foreground">Your next step, your readiness, this week and your review queue. Start each session here.</span>
              </li>
              <li>
                <span className="font-semibold">Certifications</span>
                <span className="block text-sm text-muted-foreground">All {total} certs in a suggested order. Add exam dates there when you book.</span>
              </li>
              <li>
                <span className="font-semibold">Labs and mocks</span>
                <span className="block text-sm text-muted-foreground">Hands-on clusters in your browser, and timed practical exams when you are ready.</span>
              </li>
            </ul>
          </Card>
        ) : null}
        {held.size === total ? (
          <section aria-labelledby="golden" className="flex flex-col gap-3 rounded-lg border-2 border-success bg-card p-6">
            <p id="golden" className="text-xs font-semibold uppercase tracking-wider text-success">
              Golden Kubestronaut
            </p>
            <h2 className="text-[22px] font-semibold">You hold all {total} certs</h2>
            <p className="text-[15px] text-muted-foreground">
              {expiring[0]
                ? `${expiring[0][0]} expires on ${formatLong(expiring[0][1].expiresOn!)}. Renew it to stay Golden.`
                : "Everything is current. Review questions keep your knowledge fresh until the next renewal."}
            </p>
            <div>
              <Link href="/certs" className={buttonVariants()}>
                See expiry dates
              </Link>
            </div>
          </section>
        ) : (
          <NextStepCard steps={steps} />
        )}

        <div className="grid gap-6 md:grid-cols-2">
          {focus && readiness ? (
            <Card aria-labelledby="readiness">
              <div className="mb-4 flex items-baseline justify-between gap-3">
                <CardTitle id="readiness">{focus.code} readiness</CardTitle>
                <Link href={`/certs/${focus.code.toLowerCase()}/readiness`} className="text-sm">
                  Details
                </Link>
              </div>
              <ReadinessRing readiness={readiness} />
              {readiness.answers > 0 ? (
                <div className="mt-5 flex flex-col gap-3">
                  {readiness.domains.map((d) => (
                    <DomainWeightBar key={d.key} domain={d} weakest={d.key === weakest?.key} />
                  ))}
                </div>
              ) : null}
            </Card>
          ) : null}

          <div className="flex flex-col gap-6">
            <Card aria-labelledby="week-plan">
              <div className="flex items-baseline justify-between gap-3">
                <CardTitle id="week-plan">{nextPlan ? `This week for ${nextPlan.cert.code}` : "Study plan"}</CardTitle>
                <Link href="/plan" className="text-sm">
                  Open plan
                </Link>
              </div>
              {nextPlan?.plan && nextPlan.date && week ? (
                <>
                  <p className="mt-2 text-sm text-muted-foreground">
                    Exam on {formatLong(nextPlan.date.examOn)}, {nextPlan.plan.daysLeft} day{nextPlan.plan.daysLeft === 1 ? "" : "s"} left
                    {week.minutes > 0 ? `. About ${formatMinutes(week.minutes)} this week.` : "."}
                  </p>
                  <ul className="mt-2 flex flex-col gap-1.5 text-[15px]">
                    {week.tasks
                      .filter((t) => t.kind !== "exam" && t.kind !== "rest")
                      .slice(0, 3)
                      .map((t) => (
                        <li key={t.label}>
                          {t.href ? <Link href={t.href}>{t.label}</Link> : t.label}
                          {t.minutes > 0 ? <span className="whitespace-nowrap text-sm text-muted-foreground"> · {formatMinutes(t.minutes)}</span> : null}
                        </li>
                      ))}
                  </ul>
                </>
              ) : (
                <p className="mt-2 text-[15px] text-muted-foreground">
                  Set an exam date{focus ? ` for ${focus.code}` : ""} and get a week-by-week plan to it. <Link href="/plan">Set a date</Link>
                </p>
              )}
            </Card>

            <Card aria-labelledby="review-queue">
              <CardTitle id="review-queue">Review queue</CardTitle>
              <p className="mt-2 text-[15px] text-muted-foreground">
                {due.count === 0
                  ? en.review.empty
                  : `${due.count} question${due.count === 1 ? " is" : "s are"} due today, about ${reviewMinutes(due.count)} minute${reviewMinutes(due.count) === 1 ? "" : "s"}.`}
              </p>
              {due.count > 0 ? (
                <Link href="/review" className={`${buttonVariants({ variant: "outline" })} mt-3`}>
                  Review now
                </Link>
              ) : null}
            </Card>

          </div>
        </div>

      </div>
    </>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen, CalendarClock, ClipboardCheck, FlaskConical, Flag, Moon, RotateCcw, Timer } from "lucide-react";
import { ExamDateForm, SendPlanNow } from "@/components/forms/plan-forms";
import { PageHeader } from "@/components/page-header";
import { LevelChip, type FeasibilityCheck } from "@/components/plan/date-feasibility";
import { PlanCalendar, StudyTimeForm } from "@/components/plan/study-calendar";
import { Card, CardTitle } from "@/components/ui/card";
import { addDays, formatLong, formatShort } from "@/lib/dates";
import { WEEKDAYS } from "@/lib/reminders";
import { formatMinutes, type PlanTask, type PlanWeek } from "@/lib/study-plan";
import { getCatalog } from "@/server/catalog";
import { getPlans, getStudyActivity, getStudyTime, getWorkMinutes, type CertPlan } from "@/server/plan";
import { requireOnboarded } from "@/server/session";
import { learnerToday } from "@/server/today";

export const metadata: Metadata = { title: "Study plan" };

const TASK_ICON: Record<PlanTask["kind"], typeof BookOpen> = {
  study: BookOpen,
  quiz: ClipboardCheck,
  lab: FlaskConical,
  review: RotateCcw,
  mock: Timer,
  rest: Moon,
  exam: Flag,
};

const PHASE: Record<PlanWeek["phase"], string> = { learn: "Learn and practise", prepare: "Mock exam and weak spots", review: "Review and keep fresh", exam: "Exam week" };

function TaskList({ tasks }: { tasks: PlanTask[] }) {
  return (
    <ul className="flex flex-col divide-y">
      {tasks
        .filter((t) => t.kind !== "exam")
        .map((t) => {
          const Icon = TASK_ICON[t.kind];
          return (
            <li key={`${t.kind}-${t.label}`} className="flex items-start gap-3 py-2.5 text-[15px]">
              <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">{t.href ? <Link href={t.href} className="inline-block min-h-6">{t.label}</Link> : t.label}</span>
              {t.minutes > 0 ? <span className="shrink-0 text-sm text-muted-foreground">{formatMinutes(t.minutes)}</span> : null}
            </li>
          );
        })}
    </ul>
  );
}

function PlanCard({ p, today, max, check }: { p: CertPlan; today: string; max: string; check: FeasibilityCheck }) {
  const code = p.cert.code;
  const id = `plan-${code.toLowerCase()}`;
  if (!p.plan || !p.date) {
    return (
      <Card aria-labelledby={id} className="flex flex-col gap-4">
        <div>
          <CardTitle id={id} className="text-lg">
            {code} <span className="ml-1 text-sm font-normal text-muted-foreground">{p.cert.name}</span>
          </CardTitle>
          <p className="mt-1 text-[15px] text-muted-foreground">
            {p.focus ? "Your focus cert has no exam date yet. " : ""}Pick a date, booked or just a target, and you get a day-by-day plan to it.
          </p>
        </div>
        <ExamDateForm cert={code} date={null} booked={false} today={today} max={max} check={check} />
      </Card>
    );
  }
  const plan = p.plan;
  const [thisWeek, ...later] = plan.weeks;
  return (
    <Card aria-labelledby={id} className="grid gap-x-8 gap-y-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="flex min-w-0 flex-col gap-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle id={id} className="text-lg">
              <Link href={`/certs/${code.toLowerCase()}`} className="text-foreground">
                {code}
              </Link>{" "}
              <span className="ml-1 text-sm font-normal text-muted-foreground">{p.cert.name}</span>
            </CardTitle>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
              <CalendarClock aria-hidden="true" className="size-4" />
              <span>
                Exam on {formatLong(p.date.examOn)} ({p.date.booked ? "booked" : "target date"})
              </span>
              <span>· {plan.daysLeft === 0 ? "today" : `${plan.daysLeft} day${plan.daysLeft === 1 ? "" : "s"} left`}</span>
            </p>
          </div>
          <LevelChip level={plan.level} />
        </div>
        <p className="text-[15px]">{plan.note}</p>

        {thisWeek ? (
          <section aria-labelledby={`${id}-week`}>
            <h3 id={`${id}-week`} className="text-sm font-semibold">
              This week{thisWeek.minutes > 0 ? `, about ${formatMinutes(thisWeek.minutes)}` : ""}
              <span className="ml-2 font-normal text-muted-foreground">{PHASE[thisWeek.phase]}</span>
            </h3>
            <TaskList tasks={thisWeek.tasks} />
          </section>
        ) : null}

        {later.length > 0 ? (
          <details className="group" open={later.length <= 4}>
            <summary className="min-h-6 cursor-pointer text-sm font-semibold">Weeks ahead ({later.length})</summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[360px] text-sm">
                <caption className="sr-only">{code} plan, week by week</caption>
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th scope="col" className="py-2 pr-3 font-medium">Week of</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Focus</th>
                    <th scope="col" className="py-2 text-right font-medium">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {later.map((w) => (
                    <tr key={w.start}>
                      <td className="py-2 pr-3 align-top whitespace-nowrap">{formatShort(w.start).replace(/ \d{4}$/, "")}</td>
                      <td className="py-2 pr-3">
                        <span className="font-medium">{PHASE[w.phase]}</span>
                        {w.focus.length > 0 ? <span className="text-muted-foreground">: {w.focus.join(", ")}</span> : null}
                        {w.tasks.some((t) => t.kind === "mock") ? <span className="text-muted-foreground"> · timed mock exam</span> : null}
                        {w.tasks.some((t) => t.kind === "lab") ? <span className="text-muted-foreground"> · {w.tasks.filter((t) => t.kind === "lab").length === 1 ? "a lab" : `${w.tasks.filter((t) => t.kind === "lab").length} labs`}</span> : null}
                        {w.phase === "exam" ? <span className="text-muted-foreground"> · exam {formatShort(w.end).replace(/ \d{4}$/, "")}</span> : null}
                      </td>
                      <td className="py-2 text-right align-top whitespace-nowrap text-muted-foreground">{w.minutes > 0 ? formatMinutes(w.minutes) : "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ) : null}

        <details className="border-t pt-4">
          <summary className="min-h-6 cursor-pointer text-sm font-semibold">Change the exam date</summary>
          <div className="mt-3">
            <ExamDateForm cert={code} date={p.date.examOn} booked={p.date.booked} today={today} max={max} check={check} />
          </div>
        </details>
      </div>

      {plan.calendar.days.length > 0 ? (
        <div className="min-w-0 border-t pt-5 xl:border-t-0 xl:border-l xl:pt-0 xl:pl-8">
          <PlanCalendar key={`${code}-${p.date.examOn}`} cert={code} today={today} examOn={p.date.examOn} days={plan.calendar.days} stretched={plan.feasibility.factor > 1} />
        </div>
      ) : null}
    </Card>
  );
}

export default async function PlanPage() {
  const { user, profile } = await requireOnboarded("/plan");
  const today = learnerToday(profile);
  const catalog = await getCatalog();
  const time = await getStudyTime(user.id, today);
  const [plans, activity] = await Promise.all([
    getPlans(user.id, catalog, { today, hoursPerWeek: profile.hoursPerWeek, focusCert: profile.focusCert, time }),
    getStudyActivity(user.id, catalog, profile.timeZone, today),
  ]);
  const max = addDays(today, 730);
  const dated = plans.filter((p) => p.plan);
  const planned = dated[0]?.plan?.weeks[0]?.minutes ?? 0;
  const reminders = [profile.remindWeekly && `weekly plan on ${WEEKDAYS[profile.remindDay]}s`, profile.remindNudge && "nudges", profile.remindExam && "exam countdown"].filter(Boolean);
  const others = [...catalog.certs.values()].filter((c) => !plans.some((p) => p.cert.code === c.code));
  // Work left per cert, so every date form can say how achievable a date is while it is picked.
  const check: FeasibilityCheck = {
    today,
    time,
    minutes: {
      ...(await getWorkMinutes(user.id, catalog, others.map((c) => c.code), today)),
      ...Object.fromEntries(plans.map((p) => [p.cert.code, p.work.items.reduce((sum, i) => sum + i.minutes, 0)])),
    },
  };

  return (
    <>
      <PageHeader
        title="Study plan"
        lead={
          <>
            Day by day to your exam date, built from the lessons, labs and practice you have left and the study time you set for each day.
          </>
        }
        actions={dated.length > 0 ? <SendPlanNow /> : undefined}
      />

      <dl className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border bg-card px-4 py-3">
          <dt className="text-[13px] text-muted-foreground">Studied this week</dt>
          <dd className="text-[22px] font-bold">
            {formatMinutes(activity.thisWeekMinutes)}
            {planned > 0 ? <span className="text-sm font-normal text-muted-foreground"> of about {formatMinutes(planned)}</span> : null}
          </dd>
        </div>
        <div className="rounded-lg border bg-card px-4 py-3">
          <dt className="text-[13px] text-muted-foreground">Last week</dt>
          <dd className="text-[22px] font-bold">{formatMinutes(activity.lastWeekMinutes)}</dd>
        </div>
        <div className="col-span-2 rounded-lg border bg-card px-4 py-3 sm:col-span-1">
          <dt className="text-[13px] text-muted-foreground">
            <Link href="/account#reminders">Email reminders</Link>
          </dt>
          <dd className="text-[15px] font-semibold">{reminders.length > 0 ? `On: ${reminders.join(", ")}` : "Off"}</dd>
        </div>
      </dl>
      <p className="-mt-3 mb-6 text-sm text-muted-foreground">
        Study time is estimated from what you do here: about 1.5 minutes a question, each lesson&apos;s length, and the time spent in labs and mock exams.
      </p>

      <Card aria-labelledby="study-time" className="mb-6">
        <CardTitle id="study-time">Your usual study time</CardTitle>
        <p className="mt-1 mb-4 text-[15px] text-muted-foreground">
          How long you usually study on each day of the week. For one day that is different, such as a day off, select it on the calendar.
        </p>
        <StudyTimeForm usual={time.usual} />
      </Card>

      <div className="flex flex-col gap-6">
        {plans.length === 0 ? (
          <Card>
            <p className="text-[15px] text-muted-foreground">
              No cert in progress. Choose a focus cert on <Link href="/certs">Certifications</Link>, or add an exam date below.
            </p>
          </Card>
        ) : (
          plans.map((p) => <PlanCard key={p.cert.code} p={p} today={today} max={max} check={check} />)
        )}

        {others.length > 0 ? (
          <details className="rounded-lg border bg-card p-6">
            <summary className="min-h-6 cursor-pointer text-base font-semibold">Plan another cert</summary>
            <p className="mt-2 text-[15px] text-muted-foreground">Add an exam date to any cert to get a plan for it too.</p>
            <div className="mt-4">
              <ExamDateForm cert={others[0]!.code} date={null} booked={false} today={today} max={max} choices={others.map((c) => ({ code: c.code, name: c.name }))} check={check} />
            </div>
          </details>
        ) : null}
      </div>
    </>
  );
}

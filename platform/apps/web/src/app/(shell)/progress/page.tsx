import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BookOpen, CheckCircle2, Circle, CircleHelp, FlaskConical, Flame, type LucideIcon, Minus, RotateCcw, Target, Timer, TrendingDown, TrendingUp } from "lucide-react";
import { weakestDomain } from "@/components/domain-weight-bar";
import { Sparkline } from "@/components/mocks/score-trend";
import { PageHeader } from "@/components/page-header";
import { ReadinessRing } from "@/components/readiness-ring";
import { StatusChip } from "@/components/status-chip";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { shownStatus } from "@/lib/cert-status";
import { formatLong } from "@/lib/dates";
import { evidenceSummary, pct, READY_AT } from "@/lib/readiness";
import { en } from "@/messages/en";
import { getCatalog } from "@/server/catalog";
import { getDashboard, type CertProgress } from "@/server/dashboard";
import { getStreak } from "@/server/progress";
import { requireOnboarded } from "@/server/session";
import { learnerToday } from "@/server/today";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Progress" };

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

const LABEL = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";

/** A thin bar for one source of readiness, with an optional tick (the mock exam's pass mark). */
function Meter({ value, mark, tone = "primary" }: { value: number | null; mark?: number | null; tone?: "primary" | "success" | "warning" }) {
  const fill = { primary: "bg-primary", success: "bg-success", warning: "bg-warning" }[tone];
  return (
    <div aria-hidden="true" className="relative mt-1.5 h-1.5 rounded-full bg-muted">
      {value !== null ? <div className={cn("h-1.5 rounded-full", fill)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /> : null}
      {mark != null ? <span className="absolute -top-1 h-3.5 w-0.5 rounded bg-foreground/70" style={{ left: `${mark}%` }} /> : null}
    </div>
  );
}

/** One thing readiness is built from: what it is, the number that matters, a bar for it, and the small print. */
function Source({
  Icon,
  label,
  value,
  detail,
  href,
  meter,
  mark,
  tone,
}: {
  Icon: LucideIcon;
  label: string;
  value: string;
  detail: string;
  href: string;
  meter: number | null;
  mark?: number | null;
  tone?: "primary" | "success" | "warning";
}) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
      <span aria-hidden="true" className="row-span-2 mt-0.5 flex size-8 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <Icon className="size-4" />
      </span>
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm">
            <Link href={href}>{label}</Link>
          </span>
          <span className="text-right text-sm font-semibold">{value}</span>
        </div>
        <Meter value={meter} mark={mark} tone={tone} />
        <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
      </div>
    </li>
  );
}

function CertCard({ p }: { p: CertProgress }) {
  const code = p.cert.code;
  const lower = code.toLowerCase();
  const r = p.readiness;
  const weakest = r.sufficient ? weakestDomain(r.domains) : undefined;
  const trend = p.history.map((h) => (h.score === null ? null : Math.round(h.score * 100)));
  const scored = trend.filter((v): v is number => v !== null);
  const change = scored.length >= 2 ? scored.at(-1)! - scored[0]! : null;
  const id = `cert-${lower}`;
  const score = pct(r.score);
  const target = Math.round(READY_AT * 100);
  const met = p.checks.filter((c) => c.met).length;
  const accuracy = p.questions.answered === 0 ? null : pct(p.questions.right / p.questions.answered);
  const TrendIcon = change === null || change === 0 ? Minus : change > 0 ? TrendingUp : TrendingDown;
  return (
    <Card aria-labelledby={id} className="scroll-mt-20 overflow-hidden p-0">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b px-5 py-4 sm:px-6">
        <div className="min-w-0">
          <CardTitle id={id} className="text-xl">
            <Link href={`/certs/${lower}`} className="text-foreground">
              {code}
            </Link>{" "}
            <span className="ml-1 text-sm font-normal text-muted-foreground">{p.cert.name}</span>
          </CardTitle>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
            {/* A booked cert in focus is being studied: it reads "Studying", as on Certifications; the exam date follows. */}
            <StatusChip status={shownStatus(p.view, p.focus)} />
            {p.focus ? (
              <span className="inline-flex items-center gap-1 font-semibold text-primary">
                <Target aria-hidden="true" className="size-3.5" />
                Focus
              </span>
            ) : null}
            {p.view.bookedFor ? <span>Exam on {formatLong(p.view.bookedFor)}</span> : null}
            <span>{p.cert.examStyle === "performance" ? "Hands-on exam" : "Multiple-choice exam"}</span>
          </p>
        </div>
        {p.bookReady ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-success-soft px-3 py-1 text-sm font-semibold text-success">
            <CheckCircle2 aria-hidden="true" className="size-4" /> Ready to book
          </span>
        ) : null}
      </div>

      <div className="grid divide-y lg:grid-cols-3 lg:divide-x lg:divide-y-0">
        {/* 1. The headline: how ready. */}
        <div className="flex flex-col gap-3 px-5 py-5 sm:px-6">
          <h3 className={LABEL}>How ready you are</h3>
          <div className="flex items-center gap-4">
            <ReadinessRing readiness={r} size={104} detail={false} />
            {r.sufficient ? (
              <div className="min-w-0">
                <p className="text-base font-semibold leading-snug">{r.ready ? "At book-ready level" : `${Math.max(1, target - score)} points to go`}</p>
                <p className="text-[13px] text-muted-foreground">{en.readiness.bookReady}</p>
              </div>
            ) : (
              <p className="text-base font-semibold leading-snug">No score yet</p>
            )}
          </div>
          {r.sufficient ? (
            <>
              <p className="text-[13px] text-muted-foreground">
                Likely between {pct(r.low)} and {pct(r.high)}%, from {evidenceSummary(r.bySource)}.
              </p>
              {scored.length > 0 ? (
                <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
                  <Sparkline values={trend} />
                  <TrendIcon aria-hidden="true" className={cn("size-4 shrink-0", change !== null && change > 0 && "text-success")} />
                  <span>
                    Last 8 weeks
                    {change !== null ? `: ${change > 0 ? "up" : change < 0 ? "down" : "no change"}${change !== 0 ? ` ${Math.abs(change)} points` : ""}` : ""}
                  </span>
                </p>
              ) : null}
            </>
          ) : (
            <p className="text-[13px] text-muted-foreground">{en.readiness.little(r.answersNeeded || 1, r.domainsNeeded)}</p>
          )}
        </div>

        {/* 2. What the number is made of. */}
        <div className="flex flex-col gap-3 px-5 py-5 sm:px-6">
          <h3 className={LABEL}>What that is built from</h3>
          <ul className="flex flex-col gap-3.5" aria-label={`What ${code} readiness is built from`}>
            <Source
              Icon={CircleHelp}
              label="Questions"
              href={`/practice?cert=${code}`}
              value={accuracy === null ? "None yet" : `${accuracy}% right`}
              meter={accuracy}
              detail={`${plural(p.questions.answered, "answer")}, ${p.questions.available} in the bank`}
            />
            <Source
              Icon={BookOpen}
              label="Lessons"
              href={`/certs/${lower}`}
              value={p.lessons.total === 0 ? "None yet" : `${p.lessons.done} of ${p.lessons.total}`}
              meter={p.lessons.total === 0 ? null : (p.lessons.done / p.lessons.total) * 100}
              detail={p.lessons.total === 0 ? "No lessons for this cert yet" : "lessons finished"}
            />
            <Source
              Icon={FlaskConical}
              label="Labs"
              href="/labs"
              value={p.labs.total === 0 ? "None yet" : `${p.labs.solved} of ${p.labs.total} solved`}
              meter={p.labs.total === 0 ? null : (p.labs.solved / p.labs.total) * 100}
              tone="success"
              detail={p.labs.total === 0 ? "No labs for this cert yet" : p.labs.tried === 0 ? "None tried yet" : p.labs.tried > p.labs.solved ? `${plural(p.labs.tried, "lab")} tried` : "every check green"}
            />
            <Source
              Icon={Timer}
              label="Mock exam"
              href="/mocks"
              value={p.mocks.available === 0 ? "None yet" : p.mocks.best === null ? "Not taken" : `Best ${p.mocks.best}%`}
              meter={p.mocks.best}
              mark={p.mocks.available === 0 ? null : p.mocks.passMark}
              tone={p.mocks.best !== null && p.mocks.passMark !== null && p.mocks.best >= p.mocks.passMark ? "success" : "primary"}
              detail={
                p.mocks.available === 0
                  ? "No mock exam for this cert yet"
                  : p.mocks.latest === null
                    ? `Pass mark ${p.mocks.passMark ?? 66}%`
                    : `Latest ${p.mocks.latest}% · pass ${p.mocks.passMark}% · ${plural(p.mocks.attempts, "attempt")}`
              }
            />
          </ul>
        </div>

        {/* 3. What still stands between the learner and booking. */}
        <div className="flex flex-col gap-3 px-5 py-5 sm:px-6">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className={cn(LABEL, "normal-case tracking-normal text-foreground text-sm")}>Before you book</h3>
            <span className="text-xs text-muted-foreground">
              {met} of {p.checks.length} done
            </span>
          </div>
          <ul className="flex flex-col gap-2.5 text-sm">
            {p.checks.map((c) => (
              <li key={c.key} className={cn("flex items-start gap-2.5 rounded-md border px-3 py-2", c.met ? "border-success/30 bg-success-soft/60" : "bg-card")}>
                {c.met ? (
                  <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
                ) : (
                  <Circle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                )}
                <span>
                  <span className="sr-only">{c.met ? "Done: " : "To do: "}</span>
                  {c.label}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* 4. One thing to do about it. */}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t bg-primary-soft/60 px-5 py-4 sm:px-6">
        <div className="min-w-0 flex-1 basis-64">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <ArrowRight aria-hidden="true" className="size-4 text-primary" />
            Next
          </h3>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {p.reviewDue > 0
              ? `${plural(p.reviewDue, "missed question")} due for review.`
              : p.reviewQueued > 0
                ? `${plural(p.reviewQueued, "question")} in review, none due today.`
                : "Nothing to review for this cert."}{" "}
            {weakest ? `Weakest domain: ${weakest.name} at ${pct(weakest.mastery)}%.` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {weakest ? (
            <Link href={`/practice?cert=${code}&domains=${weakest.key}`} className={cn(buttonVariants({ size: "sm" }), "h-auto max-w-full whitespace-normal py-1.5 text-left")}>
              Practise {weakest.name}
            </Link>
          ) : (
            <Link href={`/practice?cert=${code}`} className={buttonVariants({ size: "sm" })}>
              Practise {code}
            </Link>
          )}
          <Link href={`/certs/${lower}/readiness`} className={buttonVariants({ size: "sm", variant: "outline" })}>
            Readiness by domain
          </Link>
        </div>
      </div>
    </Card>
  );
}

export default async function ProgressPage() {
  const { user, profile } = await requireOnboarded("/progress");
  const today = learnerToday(profile);
  const catalog = await getCatalog();
  const [dash, streak] = await Promise.all([getDashboard(user.id, catalog, today, profile.focusCert), getStreak(user.id, profile.timeZone, today)]);
  const stats: { label: string; value: string; Icon: LucideIcon; href?: string }[] = [
    { label: "Study streak", value: plural(streak, "day"), Icon: Flame },
    { label: "Lessons finished", value: String(dash.totals.lessons), Icon: BookOpen },
    { label: "Labs solved", value: String(dash.totals.labsSolved), Icon: FlaskConical },
    { label: "Mock exams taken", value: String(dash.totals.mockAttempts), Icon: Timer },
    { label: "Due for review", value: String(dash.totals.reviewDue), Icon: RotateCcw, href: "/review" },
  ];
  return (
    <>
      <PageHeader
        title="Progress"
        lead="How ready you are for each cert you are working on, what that is built from, and what is left before you book."
      />
      <ul aria-label="Totals" className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map((s) => (
          <li key={s.label} className="flex items-center gap-3 rounded-lg border bg-card px-4 py-3">
            <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
              <s.Icon className="size-4" />
            </span>
            <p className="flex min-w-0 flex-col">
              <span className="text-xl font-bold leading-tight">{s.value}</span>
              <span className="text-[13px] text-muted-foreground">{s.href ? <Link href={s.href}>{s.label}</Link> : s.label}</span>
            </p>
          </li>
        ))}
      </ul>

      <section aria-labelledby="working-on" className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="working-on" className="text-lg font-semibold">
            Working on
          </h2>
          {dash.active.length > 1 ? (
            <nav aria-label="Jump to a cert" className="flex flex-wrap gap-2">
              {dash.active.map((p) => (
                <a
                  key={p.cert.code}
                  href={`#cert-${p.cert.code.toLowerCase()}`}
                  className="inline-flex min-h-8 items-center gap-2 rounded-full border bg-card px-3 text-sm font-medium text-foreground no-underline hover:bg-muted"
                >
                  {p.cert.code}
                  <span className="text-muted-foreground">{p.readiness.sufficient ? `${pct(p.readiness.score)}%` : "no score yet"}</span>
                </a>
              ))}
            </nav>
          ) : null}
        </div>
        {dash.active.length === 0 ? (
          <Card>
            <p className="text-[15px] text-muted-foreground">
              No cert in progress yet. Pick a focus cert or mark one as booked on <Link href="/certs">Certifications</Link>, then practise to see
              your readiness here.
            </p>
          </Card>
        ) : (
          dash.active.map((p) => <CertCard key={p.cert.code} p={p} />)
        )}
      </section>

      <div className="mt-8 grid gap-6 md:grid-cols-2">
        <Card aria-labelledby="held">
          <CardTitle id="held">Passed</CardTitle>
          {dash.passed.length === 0 ? (
            <p className="mt-2 text-[15px] text-muted-foreground">No passed certs recorded yet.</p>
          ) : (
            <ul className="mt-2 divide-y text-sm">
              {dash.passed.map(({ cert, view }) => (
                <li key={cert.code} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <Link href={`/certs/${cert.code.toLowerCase()}`} className="font-semibold">
                    {cert.code}
                  </Link>
                  <span className="flex items-center gap-2 text-muted-foreground">
                    {view.expiresOn ? <span>{view.status === "expired" ? "Expired" : "Valid until"} {formatLong(view.expiresOn)}</span> : null}
                    <StatusChip status={view.status} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card aria-labelledby="ahead">
          <CardTitle id="ahead">Still ahead</CardTitle>
          <p className="mt-2 text-[15px] text-muted-foreground">
            {dash.notStarted === 0
              ? "Every cert is passed or in progress."
              : `${plural(dash.notStarted, "cert")} not started yet.`}{" "}
            <Link href="/certs">See all certifications</Link>
          </p>
        </Card>
      </div>
    </>
  );
}

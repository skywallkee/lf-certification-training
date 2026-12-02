import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, FlaskConical, ListChecks, Target, Timer } from "lucide-react";
import { CoverageBadge } from "@/components/coverage-badge";
import { weakestDomain } from "@/components/domain-weight-bar";
import { ExamStatusForm } from "@/components/forms/exam-status-form";
import { setFocusAction } from "@/app/actions/study";
import { SampleBadge, StatusChip } from "@/components/status-chip";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatCourseHours, formatMinutes } from "@/lib/duration";
import { Card, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { formatLong } from "@/lib/dates";
import { shownStatus } from "@/lib/cert-status";
import { pct, evidenceSummary } from "@/lib/readiness";
import { VALIDITY_SOURCE, validityMonths } from "@/lib/validity";
import { en } from "@/messages/en";
import { certRefs, competencyPath, coverageOf, lessonOutline, lessonPath, lessonsFor, numberedTitle } from "@/server/catalog";
import { loadCert } from "@/server/cert-page";
import { getLastLesson, getLessonCompletion } from "@/server/lesson-progress";
import { LessonStatusIcon, lessonStatusText } from "@/components/lesson-status";
import { getReadiness, getReported, getStatusViews } from "@/server/progress";
import { listLabs } from "@/server/labs";
import { listMocks } from "@/server/mocks";
import { getStudyTime, getWorkMinutes } from "@/server/plan";
import { listQuizMocks } from "@/server/quiz-mocks";
import { getProfile, getUser } from "@/server/session";
import { learnerToday } from "@/server/today";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const { code } = await params;
  return { title: code.toUpperCase() };
}

export default async function CertHomePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const { catalog, cert } = await loadCert(code);
  const user = await getUser();
  const profile = user ? await getProfile(user.id) : null;
  const today = learnerToday(profile);
  const readiness = user ? await getReadiness(user.id, cert, today) : null;
  const view = user ? (await getStatusViews(user.id, catalog, today, profile?.focusCert ?? null)).get(cert.code) : undefined;
  const reported = user ? (await getReported(user.id)).get(cert.code) : undefined;
  const refs = certRefs(cert);
  const coverage = coverageOf(catalog, refs);
  const certLessons = catalog.lessons.filter((l) => l.competencyRefs.some((r) => refs.includes(r)));
  const anySample = certLessons.some((l) => l.mock) || (catalog.sampleQuestionCountByCert.get(cert.code) ?? 0) > 0;
  const weakest = readiness?.sufficient ? weakestDomain(readiness.domains) : undefined;
  const lower = cert.code.toLowerCase();
  // The course outline: numbered lessons grouped into collapsible sections (sections.yaml plus each lesson's `section`).
  const outline = lessonOutline(catalog, cert);
  const lessonCount = outline.reduce((n, sec) => n + sec.lessons.length, 0);
  // Course length: the sum of each lesson's estimated `minutes` (see lib/duration.ts), rounded to a readable figure.
  const courseMinutes = outline.reduce((n, sec) => n + sec.lessons.reduce((m, x) => m + x.lesson.minutes, 0), 0);
  const completion = user ? await getLessonCompletion(user.id) : new Map<string, never>();
  const [labCount, mockCount] = user
    ? await Promise.all([
        listLabs().then((ls) => ls.filter((l) => l.certCode === cert.code).length),
        Promise.all([listMocks(), listQuizMocks()]).then(([a, b]) => [...a, ...b].filter((m) => m.certCode === cert.code).length),
      ])
    : [0, 0];
  // For the booking form: how achievable an exam date is, from the work left and the learner's study time.
  const check = user
    ? await Promise.all([getStudyTime(user.id, today), getWorkMinutes(user.id, catalog, [cert.code], today)]).then(([time, minutes]) => ({ today, time, minutes }))
    : undefined;

  // Where "Continue" leads: the unfinished lesson touched last, else the first unfinished lesson after the one
  // finished last, else the start of the course. Nothing once every lesson is done.
  const course = outline.filter((sec) => sec.key !== "related").flatMap((sec) => sec.lessons);
  const last = user ? await getLastLesson(user.id, course.map((x) => x.lesson.id)) : null;
  const lastAt = last ? course.findIndex((x) => x.lesson.id === last.id) : -1;
  const open = (x: (typeof course)[number]) => !completion.get(x.lesson.id)?.done;
  const resume = last && !last.done ? course[lastAt] : (course.slice(lastAt + 1).find(open) ?? course.find(open));
  const resumeLabel = !last ? "Start the course" : !last.done ? "Continue where you left off" : "Continue with the next lesson";
  const lessonsDone = course.filter((x) => completion.get(x.lesson.id)?.done).length;
  const openSection = outline.find((sec) => sec.lessons.some((x) => x.lesson.id === resume?.lesson.id))?.key ?? outline[0]?.key;
  const isFocus = profile?.focusCert === cert.code;
  const held = view?.status === "passed" || view?.status === "expiring" || view?.status === "expired";
  const twoLine = "h-auto max-w-full flex-col items-start gap-0 whitespace-normal py-2 text-left sm:max-w-72";
  const jump = [
    { href: "#lessons", label: "Lessons" },
    { href: "#practise", label: "Practise" },
    { href: "#topics", label: "Exam topics" },
    ...(user ? [{ href: "#status", label: "Your exam" }] : []),
  ];

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-3 text-[13px] text-muted-foreground">
        <Link href="/certs">Certifications</Link> / <span aria-current="page">{cert.code}</span>
      </nav>
      <header className="mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className="text-sm font-bold text-primary">{cert.code}</span>
            {view ? <StatusChip status={shownStatus(view, isFocus)} /> : null}
            {isFocus ? <span className="text-xs font-semibold uppercase tracking-wide text-primary">Your focus</span> : null}
            {anySample ? <SampleBadge /> : null}
          </div>
          <h1 className="text-[30px] font-bold leading-tight">{cert.name}</h1>
          <p className="text-sm text-muted-foreground">
            {cert.examStyle === "performance" ? "Performance-based exam" : "Multiple-choice exam"}
            {cert.durationMinutes ? ` · ${cert.durationMinutes} min` : ""}
            {cert.version ? ` · Curriculum v${cert.version}` : ""}
            {lessonCount > 0 ? ` · ${lessonCount} lesson${lessonCount === 1 ? "" : "s"}, ${formatCourseHours(courseMinutes)}` : ""}
          </p>
          {cert.requiredFrom && cert.requiredFrom > today ? (
            <p className="text-[13px] font-semibold text-warning">Required for Golden Kubestronaut from {formatLong(cert.requiredFrom)}</p>
          ) : null}
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-stretch">
          {resume ? (
            <Link href={lessonPath(resume.lesson)} className={cn(buttonVariants(), twoLine)}>
              <span className="text-xs font-normal">{resumeLabel}</span>
              <span>{numberedTitle(resume.lesson.title, resume.number)}</span>
            </Link>
          ) : null}
          {user ? (
            weakest ? (
              <Link href={`/practice?cert=${cert.code}&domains=${weakest.key}`} className={cn(buttonVariants({ variant: resume ? "outline" : "default" }), twoLine)}>
                <span className="text-xs font-normal">Practise your weakest domain</span>
                <span>{weakest.name}</span>
              </Link>
            ) : (
              <Link href={`/practice?cert=${cert.code}`} className={buttonVariants({ variant: resume ? "outline" : "default" })}>
                Practise {cert.code}
              </Link>
            )
          ) : (
            <Link href={`/sign-in?next=/certs/${lower}`} className={buttonVariants({ variant: resume ? "outline" : "default" })}>
              Sign in to practise
            </Link>
          )}
        </div>
      </header>

      {user ? (
        <dl className="mb-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border bg-card p-4">
            <dt className="text-[13px] text-muted-foreground">Lessons</dt>
            <dd className="mt-1">
              <span className="text-[22px] font-bold">
                {lessonsDone} of {course.length}
              </span>{" "}
              <span className="text-[13px] text-muted-foreground">done</span>
              {course.length > 0 ? <Progress className="mt-2" value={Math.round((lessonsDone / course.length) * 100)} label={`${cert.code} lessons done`} /> : null}
            </dd>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <dt className="text-[13px] text-muted-foreground">Readiness</dt>
            <dd className="mt-1">
              {readiness?.sufficient ? (
                <>
                  <span className="text-[22px] font-bold">{pct(readiness.score)}%</span>{" "}
                  <span className="text-[13px] text-muted-foreground">
                    likely {pct(readiness.low)} to {pct(readiness.high)}%
                  </span>
                  <span className="mt-1 block text-[13px] text-muted-foreground">
                    From {evidenceSummary(readiness.bySource)} · <Link href={`/certs/${lower}/readiness`}>Details</Link>
                  </span>
                </>
              ) : (
                <span className="block text-[13px] text-muted-foreground">{readiness ? en.readiness.little(readiness.answersNeeded || 1, readiness.domainsNeeded) : null}</span>
              )}
            </dd>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <dt className="text-[13px] text-muted-foreground">Your exam</dt>
            <dd className="mt-1">
              {view?.status === "booked" && view.bookedFor ? (
                <>
                  <span className="text-[22px] font-bold">{view.daysLeft}</span>{" "}
                  <span className="text-[13px] text-muted-foreground">day{view.daysLeft === 1 ? "" : "s"} to go</span>
                  <span className="mt-1 block text-[13px] text-muted-foreground">
                    Exam on {formatLong(view.bookedFor)} · <Link href="#status">Change</Link>
                  </span>
                </>
              ) : held ? (
                <>
                  <span className="text-[22px] font-bold">{view!.status === "expired" ? "Expired" : "Passed"}</span>
                  <span className={cn("mt-1 block text-[13px]", view!.status === "passed" ? "text-muted-foreground" : "font-medium text-warning")}>
                    {view!.status === "expired" ? "Expired" : "Expires"} {formatLong(view!.expiresOn!)} · <Link href="#status">Update</Link>
                  </span>
                </>
              ) : (
                <>
                  <span className="text-[22px] font-bold">Not booked</span>
                  <span className="mt-1 block text-[13px] text-muted-foreground">
                    <Link href="#status">Set your exam date</Link> when you book.
                  </span>
                </>
              )}
            </dd>
          </div>
        </dl>
      ) : null}

      <nav aria-label="On this page" className="mb-6 flex flex-wrap items-center gap-x-1 gap-y-1 border-b pb-3 text-sm">
        <span className="mr-2 text-[13px] text-muted-foreground">On this page</span>
        {jump.map((j) => (
          <a key={j.href} href={j.href} className="rounded-md px-2.5 py-1 font-medium text-foreground no-underline hover:bg-muted hover:text-foreground">
            {j.label}
          </a>
        ))}
      </nav>

      <div className="mb-6 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)]">
        <Card id="lessons" aria-labelledby="lessons-title" className="flex scroll-mt-20 flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <CardTitle id="lessons-title">Lessons</CardTitle>
            <span className="text-[13px] text-muted-foreground">
              {lessonCount} lesson{lessonCount === 1 ? "" : "s"}
              {lessonCount > 0 ? (
                <>
                  {" · "}
                  <span title={`About ${formatMinutes(courseMinutes)} in total, from each lesson's estimated time`}>
                    {formatCourseHours(courseMinutes)}
                  </span>
                </>
              ) : null}{" "}
              · {coverage.withLessons} of {coverage.competencies} topics covered
            </span>
          </div>
          {lessonCount === 0 ? (
            <p className="text-[15px] text-muted-foreground">No lessons for {cert.code} yet. The domains below list every topic the exam covers.</p>
          ) : (
            <ul className="-mx-1 flex flex-col gap-2">
              {outline.map((sec) => {
                const label = sec.number !== null ? `Section ${sec.number}: ${sec.title}` : sec.title;
                const done = sec.lessons.filter((x) => completion.get(x.lesson.id)?.done).length;
                const minutes = sec.lessons.reduce((n, x) => n + x.lesson.minutes, 0);
                const numbers = sec.lessons.map((x) => x.number).filter((x) => x !== null);
                const range = numbers.length === 0 ? "" : numbers.length === 1 ? `Lesson ${numbers[0]}` : `Lessons ${numbers[0]} to ${numbers.at(-1)}`;
                return (
                  <li key={sec.key} id={`section-${sec.key}`} className="scroll-mt-20 rounded-md border">
                    {/* The section with the lesson to continue starts open, so the course is one click away. */}
                    <details className="group" open={sec.key === openSection}>
                      <summary className="flex cursor-pointer list-none items-start gap-2 rounded-md px-3 py-2.5 hover:bg-muted/60 [&::-webkit-details-marker]:hidden">
                        <ChevronRight aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                        <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                          <span className="font-semibold">{label}</span>
                          <span className="text-[13px] text-muted-foreground">
                            {range ? `${range} · ` : `${sec.lessons.length} lesson${sec.lessons.length === 1 ? "" : "s"} · `}
                            {formatMinutes(minutes)}{user ? ` · ${done} of ${sec.lessons.length} done` : ""}
                          </span>
                        </span>
                      </summary>
                      <ol className="flex flex-col divide-y border-t px-3">
                        {sec.lessons.map(({ lesson, number }) => (
                          <li key={lesson.id} className={cn("-mx-3 flex items-baseline justify-between gap-x-3 px-3 py-2", lesson.id === resume?.lesson.id && user ? "bg-primary-soft" : "")}>
                            <span className="flex min-w-0 items-baseline gap-2">
                              <LessonStatusIcon status={completion.get(lesson.id)} />
                              <Link href={lessonPath(lesson)} className="font-medium">
                                {number !== null ? <span className="text-muted-foreground">Lesson {number} · </span> : `${lesson.certCode} · `}
                                {lesson.title}
                              </Link>
                            </span>
                            <span className="shrink-0 text-[13px] text-muted-foreground">
                              {lessonStatusText(completion.get(lesson.id)) ? (
                                <span className={completion.get(lesson.id)?.done ? "font-medium text-success" : "font-medium text-primary"}>
                                  {lessonStatusText(completion.get(lesson.id))} ·{" "}
                                </span>
                              ) : null}
                              {lesson.id === resume?.lesson.id && user ? <span className="font-medium text-primary">Up next · </span> : null}
                              {lesson.minutes} min
                            </span>
                          </li>
                        ))}
                      </ol>
                    </details>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <div className="flex flex-col gap-4">
          <Card id="practise" aria-labelledby="practise-title" className="flex scroll-mt-20 flex-col gap-3">
            <CardTitle id="practise-title">Practise {cert.code}</CardTitle>
            <ul className="flex flex-col gap-1">
              {[
                { href: user ? `/practice?cert=${cert.code}` : `/sign-in?next=/certs/${lower}`, Icon: ListChecks, label: "Practice quiz", hint: "Short quiz across every domain" },
                ...(labCount > 0 ? [{ href: `/labs#cert-${cert.code}`, Icon: FlaskConical, label: `Labs (${labCount})`, hint: "Hands-on tasks on a real cluster" }] : []),
                ...(mockCount > 0 ? [{ href: `/mocks#cert-${cert.code}`, Icon: Timer, label: `Mock exams (${mockCount})`, hint: "Timed, like the real exam" }] : []),
              ].map(({ href, Icon, label, hint }) => (
                <li key={label}>
                  <Link href={href} className="flex items-center gap-3 rounded-md px-2 py-2 text-foreground no-underline hover:bg-muted hover:text-foreground">
                    <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
                    <span className="flex flex-1 flex-col">
                      <span className="font-medium">{label}</span>
                      <span className="text-[13px] text-muted-foreground">{hint}</span>
                    </span>
                    <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
          {user ? (
            <Card id="status" aria-labelledby="status-title" className="scroll-mt-20">
              <CardTitle id="status-title">Your {cert.code} exam</CardTitle>
              <p className="mb-4 mt-1 text-sm text-muted-foreground">
                {view?.status === "passed" || view?.status === "expiring" || view?.status === "expired"
                  ? `Passed ${formatLong(view.passedOn!)}. ${view.status === "expired" ? "Expired" : "Expires"} ${formatLong(view.expiresOn!)}.`
                  : "Tell us when your exam is booked or passed. Expiry dates are worked out for you."}{" "}
                {cert.code} stays current for {validityMonths(cert.code)} months after you pass{" "}
                <a href={VALIDITY_SOURCE.url} target="_blank" rel="noreferrer">
                  (Linux Foundation policy)
                </a>
                .
              </p>
              <ExamStatusForm cert={cert.code} state={reported?.state ?? null} date={reported?.bookedFor ?? reported?.passedOn ?? null} today={today} />
              <div className="mt-5 border-t pt-4 text-[15px]">
                {isFocus ? (
                  <p className="flex items-start gap-2 text-sm text-muted-foreground">
                    <Target aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
                    {cert.code} is your focus cert: Today and your study plan follow it.
                  </p>
                ) : (
                  <form action={setFocusAction} className="flex flex-wrap items-center gap-3">
                    <input type="hidden" name="cert" value={cert.code} />
                    <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>
                      Make {cert.code} my focus
                    </button>
                    <span className="text-[13px] text-muted-foreground">Today and your study plan follow your focus cert.</span>
                  </form>
                )}
              </div>
            </Card>
          ) : null}
        </div>
      </div>

      <Card id="topics" className="scroll-mt-20 overflow-hidden p-0" aria-labelledby="domains">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
          <div>
            <CardTitle id="domains">Exam topics: domains by official weight</CardTitle>
            <p className="mt-0.5 text-[13px] text-muted-foreground">Open a domain to see every topic the exam covers, with its lessons and questions.</p>
          </div>
          <CoverageBadge coverage={coverage} />
        </div>
        <ul>
          {cert.domains.map((d) => {
            const dm = readiness?.domains.find((x) => x.key === d.key);
            const domainRefs = d.competencies.map((c) => c.ref);
            const domainLessons = new Set(domainRefs.flatMap((r) => lessonsFor(catalog, r).map((l) => l.id)));
            const questions = domainRefs.reduce((n, r) => n + (catalog.questionsByCompetency.get(r) ?? 0), 0);
            const isWeak = weakest?.key === d.key;
            return (
              <li key={d.key} className={`border-b last:border-b-0 ${isWeak ? "bg-warning-soft" : ""}`}>
                <details className="group">
                  <summary className="grid cursor-pointer list-none grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 px-5 py-3 hover:bg-muted/60 sm:grid-cols-[minmax(0,1fr)_64px_minmax(120px,30%)_minmax(0,200px)] [&::-webkit-details-marker]:hidden">
                    <span className={`flex items-center gap-2 ${isWeak ? "font-semibold" : "font-medium"}`}>
                      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      {d.name}
                    </span>
                    <span className="text-sm">{d.weight}%</span>
                    <span className="col-span-2 flex items-center gap-2 sm:col-span-1">
                      {dm && dm.answers > 0 ? (
                        <>
                          <Progress value={pct(dm.mastery)} tone={isWeak ? "warning" : "primary"} label={`${d.name} mastery`} />
                          <span className={`w-10 text-sm ${isWeak ? "font-semibold text-warning" : ""}`}>{pct(dm.mastery)}%</span>
                        </>
                      ) : (
                        <span className="text-sm text-muted-foreground">{user ? "No answers yet" : `${d.competencies.length} competencies`}</span>
                      )}
                    </span>
                    <span className="col-span-2 text-sm text-muted-foreground sm:col-span-1">
                      {domainLessons.size} lesson{domainLessons.size === 1 ? "" : "s"} · {questions} question{questions === 1 ? "" : "s"}
                    </span>
                  </summary>
                  <ul className="flex flex-col gap-2 px-5 pb-4 pl-8 text-sm">
                    {d.competencies.length === 0 ? (
                      <li className="text-muted-foreground">Competencies for this domain are still being transcribed from the source.</li>
                    ) : null}
                    {d.competencies.map((c) => {
                      const lessons = lessonsFor(catalog, c.ref);
                      const q = catalog.questionsByCompetency.get(c.ref) ?? 0;
                      return (
                        <li key={c.ref} className="flex flex-wrap justify-between gap-2">
                          <Link href={competencyPath(c.ref)}>{c.statement}</Link>
                          <span className="text-muted-foreground">
                            {lessons.length > 0 ? "Lesson" : en.coverage.coming} · {q} question{q === 1 ? "" : "s"}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </details>
              </li>
            );
          })}
        </ul>
      </Card>
      <p className="mt-3 text-[13px] text-muted-foreground">
        Domains and competencies are transcribed from the public curriculum{cert.version ? ` for ${cert.code} v${cert.version}` : ""}
        {cert.verification === "pending" ? " and are still pending verification against the source" : ""}.{" "}
        <a href={cert.sourceUrl} target="_blank" rel="noreferrer">
          See the source
        </a>
      </p>

      {user ? (
        <Card id="status" aria-labelledby="status-title" className="mt-6">
          <CardTitle id="status-title">Your {cert.code} exam</CardTitle>
          <p className="mb-4 mt-1 text-[15px] text-muted-foreground">
            {view?.status === "passed" || view?.status === "expiring" || view?.status === "expired"
              ? `Passed ${formatLong(view.passedOn!)}. ${view.status === "expired" ? "Expired" : "Expires"} ${formatLong(view.expiresOn!)}.`
              : "Tell us when your exam is booked or passed. Expiry dates are worked out for you."}{" "}
            {cert.code} stays current for {validityMonths(cert.code)} months after you pass{" "}
            <a href={VALIDITY_SOURCE.url} target="_blank" rel="noreferrer">
              (Linux Foundation policy)
            </a>
            .
          </p>
          <ExamStatusForm cert={cert.code} state={reported?.state ?? null} date={reported?.bookedFor ?? reported?.passedOn ?? null} today={today} {...(check ? { check } : {})} />
          <div className="mt-5 border-t pt-4 text-[15px]">
            {profile?.focusCert === cert.code ? (
              <p className="text-muted-foreground">
                {cert.code} is your focus cert: Today and your study plan follow it.
              </p>
            ) : (
              <form action={setFocusAction} className="flex flex-wrap items-center gap-3">
                <input type="hidden" name="cert" value={cert.code} />
                <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>
                  Make {cert.code} my focus
                </button>
                <span className="text-[13px] text-muted-foreground">Today and your study plan follow your focus cert.</span>
              </form>
            )}
          </div>
        </Card>
      ) : null}
    </>
  );
}

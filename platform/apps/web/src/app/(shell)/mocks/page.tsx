import type { Metadata } from "next";
import { compareMockTitles } from "@/lib/mock-order";
import Link from "next/link";
import { LocalTime } from "@/components/local-time";
import { ListChecks, SlidersHorizontal, Timer } from "lucide-react";
import { examShape } from "@lfct/curriculum/custom-mock";
import { poolCerts } from "@/server/custom-mocks";
import { trendSummary } from "@lfct/labs";
import { PageHeader } from "@/components/page-header";
import { SessionStatus } from "@/components/labs/session-status";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { en } from "@/messages/en";
import { getCatalog } from "@/server/catalog";
import { getCapacity, getHistory } from "@/server/labs";
import { customSeriesId, getMockHistory, getMockUsage, listMocks, mockTitleFallback } from "@/server/mocks";
import { requireUser } from "@/server/session";
import { mockLeftText } from "@/lib/limits";
import { startQuizMockAction } from "@/app/actions/quiz-mocks";
import { getQuizMockHistory, getRunningAttempt, listQuizAttempts, listQuizMocks, plannedCount, type QuizMockRow } from "@/server/quiz-mocks";

export const metadata: Metadata = { title: "Mock exams" };

export default async function MocksPage({ searchParams }: { searchParams: Promise<{ empty?: string }> }) {
  const user = await requireUser("/mocks");
  const [mocks, used, capacity, catalog, sessions, history, quizMocks, quizHistory, quizAttempts, pools] = await Promise.all([
    listMocks(),
    getMockUsage(user.id),
    getCapacity(),
    getCatalog(),
    getHistory(user.id, "mock"),
    getMockHistory(user.id),
    listQuizMocks(),
    getQuizMockHistory(user.id),
    listQuizAttempts(user.id, 20),
    poolCerts(),
  ]);
  const { empty } = await searchParams;
  const trends = new Map([...history, ...quizHistory].map((h) => [h.mock.id, trendSummary(h.graded)]));
  const titles = new Map(mocks.map((m) => [m.id, m.title]));
  const attempts = [
    ...sessions.map((a) => ({ id: a.id, href: `/mocks/results/${a.id}`, title: titles.get(a.labId) ?? mockTitleFallback(a), mode: a.mode === "exam" ? "Exam" : "Practice", at: a.startedAt ?? a.createdAt, status: <SessionStatus status={a.status} />, score: a.score })),
    ...quizAttempts.map((a) => ({
      id: a.id,
      href: a.finished ? `/mocks/quiz-results/${a.id}` : `/mocks/quiz/${a.id}`,
      title: a.title,
      mode: "Multiple choice",
      at: a.startedAt,
      status: <span className="text-sm">{a.finished ? "Graded" : "Running"}</span>,
      score: a.score,
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  const recent = attempts.slice(0, 5);
  const quizInfo = new Map(
    await Promise.all(
      quizMocks.map(async (m) => [m.id, { planned: await plannedCount(m), running: (await getRunningAttempt(user.id, m.id))?.id ?? null }] as const),
    ),
  );
  const certs = [...new Set([...mocks, ...quizMocks].map((m) => m.certCode).concat([...pools.keys()]))].sort();

  return (
    <>
      <PageHeader
        title={en.mocks.title}
        lead={en.mocks.lead}
        actions={
          <Link href="/mocks/history" className={buttonVariants({ variant: "outline", size: "sm" })}>
            History and score trends
          </Link>
        }
      />
      <div className="flex flex-col gap-6">
        {!capacity.controllerUp ? (
          <p role="status" className="rounded-md bg-warning-soft px-4 py-3 text-[15px]">
            {en.mocks.controllerDown}
          </p>
        ) : null}
        {empty ? (
          <p role="alert" className="rounded-md bg-warning-soft px-4 py-3 text-[15px]">
            {en.quizMocks.empty}
          </p>
        ) : null}
        {certs.length === 0 ? (
          <Card>
            <p className="text-[15px] text-muted-foreground">No mock exams yet. Mock exams appear here as they are written.</p>
          </Card>
        ) : (
          certs.map((cert) => {
            const list = mocks.filter((m) => m.certCode === cert).sort((a, b) => compareMockTitles(a.title, b.title));
            const quizList = quizMocks.filter((m) => m.certCode === cert);
            return (
              <section key={cert} aria-labelledby={`cert-${cert}`}>
                <h2 id={`cert-${cert}`} className="mb-1 text-lg font-semibold">
                  {cert} · {catalog.certs.get(cert)?.name ?? ""}
                </h2>
                <p className="mb-3 text-sm text-muted-foreground">
                  {list.length > 0 || pools.has(cert)
                    ? `Hands-on, in exam or practice mode · ${mockLeftText(used.limit, used.left)}`
                    : "Multiple choice, like the real exam. No limit."}
                </p>
                <ul className="grid gap-4 lg:grid-cols-2">
                  {pools.has(cert) ? (
                    <li>
                      <Card className="flex h-full flex-col gap-3 border-primary/40">
                        <div className="flex flex-wrap items-center gap-2">
                          <SlidersHorizontal aria-hidden="true" className="size-4 text-primary" />
                          <h3 className="text-base font-semibold">
                            <Link href={`/mocks/custom/${cert.toLowerCase()}`}>{en.customMocks.cardTitle(cert)}</Link>
                          </h3>
                        </div>
                        <p className="text-[15px] text-muted-foreground">{en.customMocks.cardBody}</p>
                        <p className="text-sm">Hands-on · {pools.get(cert)} tasks in the pool · time, difficulty and domains up to you</p>
                        <MockTrendLine summary={trends.get(customSeriesId(cert))} passMark={examShape(cert).passPercent} />
                        <div className="mt-auto">
                          <Link href={`/mocks/custom/${cert.toLowerCase()}`} className={buttonVariants()}>
                            Set up an exam
                          </Link>
                        </div>
                      </Card>
                    </li>
                  ) : null}
                  {quizList.map((m) => (
                    <li key={m.id}>
                      <QuizMockCard mock={m} info={quizInfo.get(m.id)!} summary={trends.get(m.id)} />
                    </li>
                  ))}
                </ul>
                {list.length > 0 || pools.has(cert) ? (
                  <div className="mt-6">
                    <h3 id={`predefined-${cert}`} className="mb-1 text-base font-semibold">
                      {en.mocks.predefinedTitle}
                    </h3>
                    <p className="mb-3 text-sm text-muted-foreground">{en.mocks.predefinedLead}</p>
                    {list.length === 0 ? (
                      <Card>
                        <p className="text-[15px] text-muted-foreground">{en.mocks.predefinedEmpty}</p>
                      </Card>
                    ) : (
                      <ul aria-labelledby={`predefined-${cert}`} className="grid gap-4 lg:grid-cols-2">
                        {list.map((m) => (
                          <li key={m.id}>
                            <FixedMockCard mock={m} summary={trends.get(m.id)} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : null}
              </section>
            );
          })
        )}

        <Card aria-labelledby="attempts" className="relative overflow-x-auto p-0">
          <CardTitle id="attempts" className="px-5 pt-5">
            Recent attempts
          </CardTitle>
          {attempts.length === 0 ? (
            <p className="px-5 pb-5 pt-2 text-[15px] text-muted-foreground">No attempts yet.</p>
          ) : (
            <table className="mt-2 w-full min-w-[640px] text-left text-sm">
              <thead className="text-muted-foreground">
                <tr>
                  <th scope="col" className="px-5 py-3 font-semibold">Mock exam</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Mode</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Started</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Status</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Score</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((a) => (
                  <tr key={a.id} className="border-t">
                    <td className="px-5 py-3">
                      <Link href={a.href}>{a.title}</Link>
                    </td>
                    <td className="px-5 py-3">{a.mode}</td>
                    <td className="px-5 py-3"><LocalTime value={a.at} /></td>
                    <td className="px-5 py-3">{a.status}</td>
                    <td className="px-5 py-3">{a.score === null ? "–" : `${a.score}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {attempts.length > 0 ? (
            <p className="border-t px-5 py-3 text-sm">
              <Link href="/mocks/history">All {attempts.length} attempts and your score trends</Link>
            </p>
          ) : null}
        </Card>
      </div>
    </>
  );
}

/** A predefined (fixed) practical mock: always the same tasks, clusters and time. */
function FixedMockCard({ mock: m, summary }: { mock: Awaited<ReturnType<typeof listMocks>>[number]; summary: ReturnType<typeof trendSummary> | undefined }) {
  return (
    <Card className="flex h-full flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Timer aria-hidden="true" className="size-4 text-primary" />
        <h4 className="text-base font-semibold">
          <Link href={`/mocks/${m.id}`}>{m.title}</Link>
        </h4>
      </div>
      <p className="text-[15px] text-muted-foreground">{m.summary}</p>
      <p className="text-sm">
        Hands-on · {m.minutes} min · {m.tasks.length} tasks · {m.clusters.length} cluster{m.clusters.length === 1 ? "" : "s"} · pass mark {m.passPercent ?? 66}%
      </p>
      <MockTrendLine summary={summary} passMark={m.passPercent ?? 66} />
      <div className="mt-auto">
        <Link href={`/mocks/${m.id}`} className={buttonVariants({ variant: "outline" })}>
          Details and start
        </Link>
      </div>
    </Card>
  );
}

/** A multiple-choice mock: what an attempt asks now, and Start (or Resume while one runs). */
function QuizMockCard({
  mock,
  info,
  summary,
}: {
  mock: QuizMockRow;
  info: { planned: { count: number; minutes: number }; running: string | null };
  summary: ReturnType<typeof trendSummary> | undefined;
}) {
  const { count, minutes } = info.planned;
  return (
    <Card className="flex h-full flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <ListChecks aria-hidden="true" className="size-4 text-primary" />
        <h3 className="text-base font-semibold">{mock.title}</h3>
      </div>
      <p className="text-[15px] text-muted-foreground">{mock.summary}</p>
      <p className="text-sm">
        Multiple choice · {mock.minutes} min · {mock.questionCount} questions · pass mark {mock.passPercent}%
      </p>
      {count > 0 && count < mock.questionCount ? <p className="text-sm text-muted-foreground">{en.quizMocks.short(count, mock.questionCount, minutes)}</p> : null}
      <MockTrendLine summary={summary} passMark={mock.passPercent} />
      <div className="mt-auto">
        {info.running ? (
          <Link href={`/mocks/quiz/${info.running}`} className={buttonVariants()}>
            {en.quizMocks.resume}
          </Link>
        ) : count === 0 ? (
          <p className="text-sm text-muted-foreground">{en.quizMocks.empty}</p>
        ) : (
          <form action={startQuizMockAction}>
            <input type="hidden" name="mock" value={mock.id} />
            <button type="submit" className={buttonVariants({ variant: "outline" })}>
              {en.quizMocks.start}
            </button>
          </form>
        )}
      </div>
    </Card>
  );
}

/** "Last 62% (+12) · best 75% · 1 pass in 3": the mock's own trend at a glance, or nothing before a graded attempt. */
function MockTrendLine({ summary, passMark }: { summary: ReturnType<typeof trendSummary> | undefined; passMark: number }) {
  if (!summary || summary.latest === null) return null;
  const change = summary.change;
  return (
    <p className="text-sm text-muted-foreground">
      Last <strong className={summary.latest >= passMark ? "text-success" : "text-foreground"}>{summary.latest}%</strong>
      {change !== null && change !== 0 ? ` (${change > 0 ? "+" : ""}${change} vs the attempt before)` : ""} · best {summary.best}% · {summary.passed} pass
      {summary.passed === 1 ? "" : "es"} in {summary.attempts}
    </p>
  );
}

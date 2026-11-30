import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LessonStatusIcon, lessonStatusText } from "@/components/lesson-status";
import { startQuizAction } from "@/app/actions/study";
import { SampleBadge } from "@/components/status-chip";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { en } from "@/messages/en";
import { competencyPath, lessonPath, lessonPlace, lessonsFor, numberedTitle } from "@/server/catalog";
import { loadCert } from "@/server/cert-page";
import { getLessonCompletion } from "@/server/lesson-progress";
import { labsForCompetency } from "@/server/labs";
import { getUser } from "@/server/session";
import { cn } from "@/lib/utils";

type Params = { code: string; domain: string; competency: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { code, domain, competency } = await params;
  const { catalog } = await loadCert(code);
  const entry = catalog.competencies.get(`${code}/${domain}/${competency}`);
  return { title: entry ? `${entry.competency.statement} · ${code.toUpperCase()}` : "Competency" };
}

export default async function CompetencyPage({ params }: { params: Promise<Params> }) {
  const { code, domain: domainKey, competency: compKey } = await params;
  const { catalog, cert } = await loadCert(code);
  const ref = `${code}/${domainKey}/${compKey}`;
  const entry = catalog.competencies.get(ref);
  if (!entry) notFound();
  const { domain, competency } = entry;
  const user = await getUser();
  // Each lesson has its own page; this page lists the ones that cover the competency, in course order.
  const lessons = lessonsFor(catalog, ref)
    .map((lesson) => ({ lesson, number: lessonPlace(catalog, lesson).number }))
    .sort((a, b) => (a.lesson.certCode === cert.code ? 0 : 1) - (b.lesson.certCode === cert.code ? 0 : 1) || (a.number ?? 999) - (b.number ?? 999));
  const questions = catalog.questionsByCompetency.get(ref) ?? 0;
  const labs = await labsForCompetency(ref);
  const completion = user ? await getLessonCompletion(user.id) : new Map<string, never>();
  const back = competencyPath(ref);

  return (
    <article>
      <nav aria-label="Breadcrumb" className="mb-3 text-[13px] text-muted-foreground">
        <Link href="/certs">Certifications</Link> / <Link href={`/certs/${code}`}>{cert.code}</Link> /{" "}
        <Link href={`/certs/${code}/domains/${domainKey}`}>{domain.name}</Link> / <span aria-current="page">Competency</span>
      </nav>
      <header className="mb-6 flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          Official competency, {cert.code} · {domain.name} ({domain.weight}%)
        </p>
        <h1 className="border-l-4 border-primary pl-4 text-[26px] font-bold leading-snug">{competency.statement}</h1>
      </header>

      {lessons.length === 0 ? (
        <Card aria-labelledby="coming" className="mb-6">
          <CardTitle id="coming">{en.coverage.coming}</CardTitle>
          <p className="mt-2 max-w-[72ch] text-[15px] text-muted-foreground">
            No lesson covers this competency yet. Read the official curriculum and the project docs meanwhile
            {questions > 0 ? ", and practise the questions below" : ""}.
          </p>
          <p className="mt-3 text-sm">
            <a href={cert.sourceUrl} target="_blank" rel="noreferrer">
              {cert.code} curriculum (source)
            </a>
          </p>
        </Card>
      ) : null}

      {lessons.length > 0 ? (
        <Card aria-labelledby="lessons" className="mb-6 max-w-[72ch]">
          <CardTitle id="lessons">Lesson{lessons.length === 1 ? "" : "s"} for this competency</CardTitle>
          <ul className="mt-3 flex flex-col divide-y">
            {lessons.map(({ lesson: l, number }) => (
              <li key={l.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                <span className="mt-0.5">
                  <LessonStatusIcon status={completion.get(l.id)} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <Link href={lessonPath(l)} className="font-medium">
                    {numberedTitle(l.title, number)}
                  </Link>
                  <span className="text-[13px] text-muted-foreground">
                    {l.certCode !== cert.code ? `${l.certCode} lesson · ` : ""}
                    {l.minutes} min{lessonStatusText(completion.get(l.id)) ? ` · ${lessonStatusText(completion.get(l.id))}` : ""}
                  </span>
                </span>
                {l.mock ? <SampleBadge /> : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card aria-labelledby="practise" className="max-w-[72ch]">
        <CardTitle id="practise">Practise this competency</CardTitle>
        <p className="mt-2 text-[15px] text-muted-foreground">
          {questions === 0
            ? "No questions for this competency yet. Practise the whole domain instead."
            : `${questions} question${questions === 1 ? "" : "s"} tagged with this competency.`}
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          {user ? (
            questions > 0 ? (
              <form action={startQuizAction}>
                <input type="hidden" name="cert" value={cert.code} />
                <input type="hidden" name="competency" value={ref} />
                <input type="hidden" name="count" value={Math.min(5, questions)} />
                <input type="hidden" name="feedback" value="instant" />
                <Button type="submit">Practise {Math.min(5, questions)} questions</Button>
              </form>
            ) : (
              <Link href={`/practice?cert=${cert.code}&domains=${domainKey}`} className={cn(buttonVariants(), "h-auto max-w-full whitespace-normal py-2 text-left")}>
                Practise {domain.name}
              </Link>
            )
          ) : (
            <Link href={`/sign-in?next=${encodeURIComponent(back)}`} className={buttonVariants()}>
              Sign in to practise
            </Link>
          )}
        </div>
      </Card>

      {labs.length > 0 ? (
        <Card aria-labelledby="labs" className="mt-6 max-w-[72ch]">
          <CardTitle id="labs">Hands-on labs</CardTitle>
          <ul className="mt-2 flex flex-col gap-2">
            {labs.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-2 text-[15px]">
                <Link href={user ? `/labs/${l.id}` : `/sign-in?next=${encodeURIComponent(`/labs/${l.id}`)}`}>{l.title}</Link>
                <span className="text-sm text-muted-foreground">
                  · Tier {l.tier} · {l.minutes} min
                </span>
                {l.mock ? <SampleBadge /> : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </article>
  );
}

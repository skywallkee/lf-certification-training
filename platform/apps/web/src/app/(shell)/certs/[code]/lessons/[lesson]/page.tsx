import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { videoSeconds } from "@lfct/curriculum";
import { lesson as lessonTable } from "@lfct/curriculum/db";
import { completeLessonAction } from "@/app/actions/study";
import { Discussion } from "@/components/discussions/discussion";
import { FlagButton } from "@/components/item-tools";
import { LessonBody } from "@/components/lesson-body";
import { LessonNotesPanel, LessonNotesProvider } from "@/components/lesson-notes";
import { LessonLabsCard } from "@/components/lesson-labs-card";
import { LessonQuizCard } from "@/components/lesson-quiz-card";
import { labsForLesson } from "@/server/labs";
import { LessonProgressBar, LessonProgressProvider } from "@/components/lesson-progress";
import { LessonVideo } from "@/components/lesson-video";
import { SampleBadge } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { competencyPath, getCatalog, lessonPath, lessonPlace, numberedTitle } from "@/server/catalog";
import { loadCert } from "@/server/cert-page";
import { getItemState } from "@/server/items";
import { getLessonNotes } from "@/server/lesson-notes";
import { getLessonActivity } from "@/server/lesson-progress";
import { getLessonQuizState } from "@/server/lesson-quiz";
import { EMPTY_ACTIVITY } from "@/lib/lesson-progress";
import { getCompletedLessons } from "@/server/progress";
import { playerScenes } from "@/server/narration";
import { getUser } from "@/server/session";

type Params = { code: string; lesson: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { lesson: id } = await params;
  const catalog = await getCatalog();
  const meta = catalog.lessonsById.get(id);
  if (!meta) return { title: "Lesson" };
  return {
    title: `${numberedTitle(meta.title, lessonPlace(catalog, meta).number)} · ${meta.certCode}`,
  };
}

/** One lesson on its own page, numbered by its place in the cert's course (sections.yaml plus each lesson's `section`). */
export default async function LessonPage({ params }: { params: Promise<Params> }) {
  const { code, lesson: id } = await params;
  const { catalog, cert } = await loadCert(code);
  const meta = catalog.lessonsById.get(id);
  if (!meta) notFound();
  // A lesson lives under the cert it belongs to; links from another cert's page land on the right one.
  if (meta.certCode !== cert.code) permanentRedirect(lessonPath(meta));
  const [l] = await getDb().select().from(lessonTable).where(eq(lessonTable.id, id));
  if (!l) notFound();
  const user = await getUser();
  const completed = user ? await getCompletedLessons(user.id) : new Set<string>();
  const state = user ? await getItemState(user.id, "lesson", [l.id]) : null;
  const notes = user ? await getLessonNotes(user.id, l.id) : [];
  const activity = user ? await getLessonActivity(user.id, l.id) : EMPTY_ACTIVITY;
  const quizState = await getLessonQuizState(user?.id ?? null, l.id);
  const labs = await labsForLesson(l.id);
  const scenes = l.video ? playerScenes(l.id, l.video, l.diagrams) : null;
  const done = completed.has(l.id);
  const back = lessonPath(meta);
  const { number, section, previous, next } = lessonPlace(catalog, meta);
  const covers = l.competencyRefs.map((r) => catalog.competencies.get(r)).filter((x) => x !== undefined);
  const sectionLabel = section ? (section.number !== null ? `Section ${section.number}: ${section.title}` : section.title) : null;

  // Notes and the Save toggle are for signed-in learners; visitors get the plain lesson.
  const Notes = ({ children }: { children: React.ReactNode }) =>
    user ? (
      <LessonNotesProvider lessonId={l.id} initialNotes={notes} initialSaved={state!.saved.has(l.id)} hasVideo={Boolean(scenes)}>
        {children}
      </LessonNotesProvider>
    ) : (
      <>{children}</>
    );

  const neighbour = (x: typeof previous) => (x ? { href: lessonPath(x.lesson), number: x.number, title: x.lesson.title } : null);

  return (
    <LessonProgressProvider
      lessonId={l.id}
      signedIn={Boolean(user)}
      initial={activity}
      initialDone={done}
      videoDurations={scenes ? scenes.flatMap((sc) => sc.sentences.map((x) => x.est)) : []}
    >
      <Notes>
      <article>
        <nav aria-label="Breadcrumb" className="mb-3 text-[13px] text-muted-foreground">
          <Link href="/certs">Certifications</Link> / <Link href={`/certs/${code}`}>{cert.code}</Link> /{" "}
          {sectionLabel ? (
            <>
              <Link href={`/certs/${code}#section-${section!.key}`}>{sectionLabel}</Link> /{" "}
            </>
          ) : null}
          <span aria-current="page">{number !== null ? `Lesson ${number}` : "Lesson"}</span>
        </nav>
        {/* Wide screens: the lesson on the left, the learner's notes in the space to its right. */}
        <div className={user ? "xl:grid xl:grid-cols-[minmax(0,72ch)_minmax(280px,1fr)] xl:gap-x-8" : undefined}>
        <section aria-labelledby={`lesson-${l.id}`} className="mb-8 min-w-0">
          <div className="mb-4 flex flex-col gap-1">
            {number !== null ? (
              <p className="text-sm font-semibold uppercase tracking-wide text-primary">
                Lesson {number}
                {sectionLabel ? <span className="font-normal normal-case tracking-normal text-muted-foreground"> · {sectionLabel}</span> : null}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <h1 id={`lesson-${l.id}`} className="text-[30px] font-bold leading-tight">
                {number !== null ? <span className="sr-only">Lesson {number}: </span> : null}
                {l.title}
              </h1>
              {l.mock ? <SampleBadge /> : null}
            </div>
          </div>
          <p className="mb-4 max-w-[72ch] text-[15px] text-muted-foreground">
            {l.summary} · {l.minutes} min read
            {l.video ? ` · ${Math.max(1, Math.round(videoSeconds(l.video) / 60))} min video` : ""}
          </p>
          {covers.length > 0 ? (
            <div className="mb-6 max-w-[72ch] rounded-md bg-primary-soft px-4 py-2 text-sm">
              <p className="font-medium">Official competenc{covers.length === 1 ? "y" : "ies"} this lesson covers</p>
              <ul className="mt-1 flex list-disc flex-col gap-2 pl-5">
                {covers.map((c) => (
                  <li key={c.competency.ref}>
                    <Link href={competencyPath(c.competency.ref)}>
                      {c.cert.code !== cert.code ? `${c.cert.code}: ` : ""}
                      {c.competency.statement}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {scenes ? <LessonVideo title={l.title} scenes={scenes} /> : null}
          {/* The written lesson: scrolling through it is the reading progress (components/lesson-progress.tsx). */}
          <div id="lesson-reading">
            <LessonBody hash={l.contentHash} source={l.body} untrusted={l.origin === "app"} diagrams={l.diagrams} />
            {l.docs.length > 0 ? (
              <section aria-labelledby={`docs-${l.id}`} className="mt-8 max-w-[72ch]">
                <h2 id={`docs-${l.id}`} className="mb-2 text-lg font-semibold">
                  Official docs
                </h2>
                <ul className="flex list-disc flex-col gap-1 pl-6">
                  {l.docs.map((d) => (
                    <li key={d.url}>
                      <a href={d.url} target="_blank" rel="noreferrer">
                        {d.title}
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
          <LessonQuizCard lessonId={l.id} state={quizState} signedIn={Boolean(user)} back={back} />
          <LessonLabsCard lessonId={l.id} labs={labs} />
          {user ? (
            <div className="mt-8 flex max-w-[72ch] flex-col gap-4 rounded-lg border bg-card p-5">
              <div className="flex flex-wrap items-center gap-3">
                <form action={completeLessonAction}>
                  <input type="hidden" name="lesson" value={l.id} />
                  <input type="hidden" name="back" value={back} />
                  {done ? <input type="hidden" name="undo" value="1" /> : null}
                  <Button type="submit" variant={done ? "outline" : "default"}>
                    {done ? "Done · mark as not done" : "Mark as done"}
                  </Button>
                </form>
                <FlagButton targetType="lesson" targetId={l.id} />
              </div>
            </div>
          ) : null}
        </section>
        {user ? <LessonNotesPanel className="mb-8 max-w-[72ch] xl:row-span-2 xl:mb-0 xl:max-w-none" /> : null}
        <div className="min-w-0 max-w-[72ch]">
          <Discussion targetType="lesson" targetId={l.id} viewer={user} back={back} anchor={`discussion-lesson-${l.id}`} />
        </div>
        </div>
        <LessonProgressBar number={number} previous={neighbour(previous)} next={neighbour(next)} signedIn={Boolean(user)} />
      </article>
      </Notes>
    </LessonProgressProvider>
  );
}

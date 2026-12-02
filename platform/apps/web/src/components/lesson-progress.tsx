"use client";

import Link from "next/link";
import { ArrowUp, CheckCircle2, ChevronLeft, ChevronRight } from "lucide-react";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { LessonBarTools } from "@/components/lesson-notes";
import { completionPct, isFinished, readingFrom, watchedPct, type ActivityPatch, type LessonActivity } from "@/lib/lesson-progress";
import { cn } from "@/lib/utils";

/**
 * Lesson progress on the lesson page (ADR 0027). The provider follows the reading (scroll through the written lesson,
 * the element with id "lesson-reading") and the video (sentences played to their end, reported by LessonVideo), saves
 * both for signed-in learners, and puts the page back where the learner left it: the scroll position of the text and,
 * separately, the video's sentence. Reading never moves the video.
 */

interface LessonProgressValue {
  readPct: number;
  videoPct: number;
  done: boolean;
  hasVideo: boolean;
  /** Sentence the video opens at, and sentences already watched (from earlier visits). */
  videoStart: number;
  videoWatched: number[];
  /** The video reports where it is (only while it plays) and each sentence it finishes. */
  reportVideo: (position: number, finished?: number) => void;
  resumed: boolean;
  dismissResumed: () => void;
}

const Ctx = createContext<LessonProgressValue | null>(null);

/** For LessonVideo: null outside a lesson page (e.g. the admin editor's preview), where nothing is tracked. */
export function useLessonProgress(): LessonProgressValue | null {
  return useContext(Ctx);
}

export function LessonProgressProvider({
  lessonId,
  signedIn,
  initial,
  initialDone,
  videoDurations,
  children,
}: {
  lessonId: string;
  signedIn: boolean;
  initial: LessonActivity;
  initialDone: boolean;
  /** Estimated seconds of each narrated sentence, in order; empty when the lesson has no video. */
  videoDurations: number[];
  children: ReactNode;
}) {
  const [readPct, setReadPct] = useState(initial.readPct);
  const [videoPct, setVideoPct] = useState(initial.videoPct);
  const [done, setDone] = useState(initialDone);
  const [resumed, setResumed] = useState(false);
  const watched = useRef(new Set(initial.videoWatched));
  const best = useRef(initial.readPct);
  const pending = useRef<ActivityPatch>({});
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const url = `/api/lessons/${lessonId}/progress`;

  // A finished lesson can be "marked as not done" (server action): the page re-renders with the reset numbers.
  useEffect(() => {
    setDone(initialDone);
    setReadPct(initial.readPct);
    setVideoPct(initial.videoPct);
    watched.current = new Set(initial.videoWatched);
    best.current = initial.readPct;
  }, [initialDone, initial.readPct, initial.videoPct, initial.videoWatched]);

  const flush = useCallback(
    (beacon: boolean) => {
      clearTimeout(timer.current);
      const body = pending.current;
      if (!signedIn || Object.keys(body).length === 0) return;
      pending.current = {};
      const json = JSON.stringify(body);
      if (beacon && navigator.sendBeacon?.(url, new Blob([json], { type: "application/json" }))) return;
      void fetch(url, {
        method: "POST",
        body: json,
        headers: { "content-type": "application/json" },
        keepalive: true,
      })
        .then((r) => (r.ok ? (r.json() as Promise<{ done: boolean }>) : null))
        .then((r) => {
          if (r?.done) setDone(true);
        })
        .catch(() => undefined);
    },
    [signedIn, url],
  );

  const queue = useCallback(
    (patch: ActivityPatch, soon = false) => {
      pending.current = { ...pending.current, ...patch };
      clearTimeout(timer.current);
      timer.current = setTimeout(() => flush(false), soon ? 300 : 2500);
    },
    [flush],
  );

  // Send what is left when the learner leaves (tab closed, another page, app switched on a phone).
  useEffect(() => {
    const onHide = () => flush(true);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush(true);
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
      flush(true);
    };
  }, [flush]);

  // Reading: how far the bottom of the screen got through the text, and where to resume.
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const el = document.getElementById("lesson-reading");
      if (!el) return;
      const { pct, position } = readingFrom(el.getBoundingClientRect(), window.innerHeight);
      const patch: ActivityPatch = { readPosition: position };
      if (pct > best.current) {
        best.current = pct;
        setReadPct(pct);
        patch.readPct = pct;
      }
      queue(patch, pct === 100 && patch.readPct === 100);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    onScroll();
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [queue]);

  // Resume reading where the learner left it, unless the link points somewhere (a #heading) or the lesson is done.
  useEffect(() => {
    if (!signedIn || initialDone || window.location.hash || initial.readPosition < 20) return;
    const el = document.getElementById("lesson-reading");
    if (!el) return;
    const id = requestAnimationFrame(() => {
      const rect = el.getBoundingClientRect();
      window.scrollTo({
        top: window.scrollY + rect.top + (rect.height * initial.readPosition) / 1000,
        behavior: "instant",
      });
      setResumed(true);
    });
    return () => cancelAnimationFrame(id);
    // Only on the first render of this lesson.
    // (deliberately not re-run when the props change)
  }, [lessonId]);

  const dismissResumed = useCallback(() => setResumed(false), []);
  // The "picked up where you left off" note goes away by itself.
  useEffect(() => {
    if (!resumed) return;
    const t = setTimeout(dismissResumed, 8000);
    return () => clearTimeout(t);
  }, [resumed, dismissResumed]);

  const reportVideo = useCallback(
    (position: number, finished?: number) => {
      const patch: ActivityPatch = { videoPosition: position };
      if (finished !== undefined && !watched.current.has(finished)) {
        watched.current.add(finished);
        const pct = watchedPct(watched.current, videoDurations);
        setVideoPct((p) => Math.max(p, pct));
        patch.videoWatched = [...watched.current];
        patch.videoPct = pct;
      }
      queue(patch, patch.videoPct !== undefined && isFinished({ readPct: 0, videoPct: patch.videoPct }));
    },
    [queue, videoDurations],
  );

  const value = useMemo<LessonProgressValue>(
    () => ({
      readPct,
      videoPct,
      done,
      hasVideo: videoDurations.length > 0,
      videoStart: initial.videoPosition,
      videoWatched: initial.videoWatched,
      reportVideo,
      resumed,
      dismissResumed,
    }),
    [readPct, videoPct, done, videoDurations.length, initial.videoPosition, initial.videoWatched, reportVideo, resumed, dismissResumed],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

interface Neighbour {
  href: string;
  number: number | null;
  title: string;
}

/**
 * The floating bar at the bottom of the lesson: previous lesson, the lesson's completion (reading and video), next
 * lesson. It sticks to the bottom of the screen while the lesson is in view and settles at the end of the page.
 */
export function LessonProgressBar({
  number,
  previous,
  next,
  signedIn,
}: {
  number: number | null;
  previous: Neighbour | null;
  next: Neighbour | null;
  signedIn: boolean;
}) {
  const p = useLessonProgress();
  if (!p) return null;
  const pct = completionPct({ readPct: p.readPct, videoPct: p.videoPct }, p.done);
  const label = number !== null ? `Lesson ${number}` : "This lesson";
  const status = p.done ? `${label} complete` : `${label} · ${pct}% complete`;
  const detail = `Read ${p.readPct}%${p.hasVideo ? ` · Video ${p.videoPct}%` : ""}${signedIn ? "" : " · sign in to save"}`;
  const nav = "flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-full px-2 text-sm font-medium no-underline sm:px-3";

  return (
    <div className="pointer-events-none sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 mt-8 flex max-w-[72ch] flex-col items-center gap-2 lg:bottom-4">
      {p.resumed ? (
        <div role="status" className="pointer-events-auto flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-[13px] shadow-md">
          <span>
            <span className="sm:hidden">Resumed</span>
            <span className="hidden sm:inline">Picked up where you left off</span>
          </span>
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium text-primary hover:bg-muted"
            onClick={() => {
              window.scrollTo({ top: 0 });
              p.dismissResumed();
            }}
          >
            <ArrowUp aria-hidden="true" className="size-3.5" />
            <span className="sm:hidden">Top</span>
            <span className="hidden sm:inline">Start from the top</span>
          </button>
          <button type="button" aria-label="Dismiss" className="rounded-full px-1.5 text-muted-foreground hover:bg-muted" onClick={p.dismissResumed}>
            ×
          </button>
        </div>
      ) : null}
      <nav
        aria-label="Lesson progress and navigation"
        className="pointer-events-auto flex w-full items-center gap-1 rounded-full border bg-card/95 p-1.5 shadow-lg backdrop-blur sm:gap-2"
        data-testid="lesson-progress-bar"
      >
        {previous ? (
          <Link href={previous.href} className={cn(nav, "text-foreground hover:bg-muted")} title={`Previous: ${previous.title}`}>
            <ChevronLeft aria-hidden="true" className="size-5" />
            <span className="sr-only sm:not-sr-only">Previous</span>
            <span className="sr-only">{`${previous.number !== null ? ` · Lesson ${previous.number}` : ""}: ${previous.title}`}</span>
          </Link>
        ) : (
          <span className="min-w-11 sm:min-w-[6.5rem]" aria-hidden="true" />
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-1 px-1">
          <div className="flex items-baseline justify-between gap-2 text-[13px]">
            <span className="flex min-w-0 items-center gap-1 truncate font-semibold">
              {p.done ? <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" /> : null}
              <span className="truncate">{status}</span>
            </span>
            <span className="hidden shrink-0 text-muted-foreground 2xl:inline">{detail}</span>
          </div>
          <div
            role="progressbar"
            aria-label={`${label} completion`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            aria-valuetext={`${pct}% complete. ${detail}`}
            className="relative h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div
              className={cn(
                "absolute inset-y-0 left-0 rounded-full transition-[width] duration-300 motion-reduce:transition-none",
                p.done ? "bg-success" : "bg-primary",
              )}
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="truncate text-[11px] leading-tight text-muted-foreground 2xl:hidden">{detail}</span>
        </div>
        <LessonBarTools />
        {next ? (
          <Link
            href={next.href}
            className={cn(
              nav,
              p.done ? "bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground" : "text-foreground hover:bg-muted",
            )}
            title={`Next: ${next.title}`}
          >
            <span className="sr-only sm:not-sr-only">Next</span>
            <span className="sr-only">{`${next.number !== null ? ` · Lesson ${next.number}` : ""}: ${next.title}`}</span>
            <ChevronRight aria-hidden="true" className="size-5" />
          </Link>
        ) : (
          <span className="min-w-11 sm:min-w-[6.5rem]" aria-hidden="true" />
        )}
      </nav>
    </div>
  );
}

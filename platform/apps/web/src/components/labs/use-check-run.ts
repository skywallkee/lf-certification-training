"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CheckProgress } from "@lfct/labs/status";

type Started = { ok: true; progress: CheckProgress } | { ok: false; error: string };

const POLL_MS = 1500;
/** Polls that may fail in a row (a network blip, the web app restarting) before the player gives up on a run. */
const MAX_MISSES = 8;

/**
 * Follows a grading run. The lab controller grades in the background, because some checks wait a minute or more
 * for their outcome: `start` asks for a run and returns at once, and from then on this hook asks every second and
 * a half where the run stands, so the player can show each verdict as it arrives. A run that was going when the
 * page loaded (a refresh mid-check) is picked up again. With `watch` it also follows the final grading while a
 * session ends.
 */
export function useCheckRun(sessionId: string, opts: { watch?: boolean; onDone?: (progress: CheckProgress) => void } = {}) {
  const [progress, setProgress] = useState<CheckProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const onDone = useRef(opts.onDone);
  onDone.current = opts.onDone;
  /** The run whose end was already handed to onDone. */
  const reported = useRef<number | null>(null);
  const misses = useRef(0);

  const take = useCallback((next: CheckProgress) => {
    setProgress(next);
    if (next.kind !== "check" || next.state === "running" || reported.current === next.run) return;
    reported.current = next.run;
    if (next.state === "done") onDone.current?.(next);
    else setError(next.error ?? "The checks could not be run. Try again.");
  }, []);

  const poll = useCallback(async (first = false): Promise<void> => {
    const res = await fetch(`/api/labs/sessions/${sessionId}/check`, { cache: "no-store" }).catch(() => null);
    const body = res?.ok ? ((await res.json().catch(() => null)) as { progress: CheckProgress | null; active: boolean } | null) : null;
    if (!body) {
      if (++misses.current >= MAX_MISSES) {
        setProgress((p) => (p?.state === "running" ? { ...p, state: "failed" } : p));
        setError("Lost contact with the lab while checking. Try again.");
      }
      return;
    }
    misses.current = 0;
    if (body.progress) {
      // On page load only a run that is still going matters: an older one is already in what the server rendered.
      if (first && body.progress.state !== "running") reported.current = body.progress.run;
      else take(body.progress);
    } else {
      // The controller knows of no run: it restarted, or the session is over.
      setProgress((p) => {
        if (p?.state === "running" && p.kind === "check" && body.active) setError("The check was interrupted. Try again.");
        return p?.state === "running" ? { ...p, state: "failed" } : p;
      });
    }
  }, [sessionId, take]);

  // A run that is already going (the page was refreshed mid-check) shows up here.
  useEffect(() => {
    void poll(true);
  }, [poll]);

  const running = progress?.state === "running";
  useEffect(() => {
    if (!running && !opts.watch) return;
    const t = setInterval(() => void poll(), POLL_MS);
    return () => clearInterval(t);
  }, [running, opts.watch, poll]);

  const start = useCallback(
    async (begin: () => Promise<Started>) => {
      setError(null);
      setStarting(true);
      misses.current = 0;
      try {
        const out = await begin();
        if (out.ok) take(out.progress);
        else setError(out.error);
      } catch {
        setError("Checking failed. Try again.");
      } finally {
        setStarting(false);
      }
    },
    [take],
  );

  return { progress, error, start, checking: starting || (running && progress?.kind === "check") };
}

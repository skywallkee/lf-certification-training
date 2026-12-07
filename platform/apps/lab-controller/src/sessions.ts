import { EXTEND_MINUTES, START_WINDOW_MINUTES, isActive, scoreOf, type BootStepKey, type CheckProgress, type CheckResult, bootStepIndex } from "@lfct/labs";
import { and, eq, inArray, isNull, lt } from "drizzle-orm";
import { runChecks } from "./grader.ts";
import type { Db, LabRow, SessionRow } from "./db.ts";
import { schema } from "./db.ts";
import type { LabProvider, Resources } from "./provider/types.ts";

const { lab: labTable, labSession, labCheckRun } = schema;

export interface GradeOutcome {
  results: CheckResult[];
  score: number;
  runId: number;
}

type EndReason = "finished" | "expired" | "killed" | "failed";

/** A grading run the controller keeps in memory while it works and until the next one replaces it. */
interface Run {
  progress: CheckProgress;
  abort: AbortController;
  outcome: Promise<GradeOutcome>;
}

/**
 * Session lifecycle. The web app inserts `requested` rows; everything after that happens here, one operation at a
 * time per session.
 */
export class Sessions {
  private readonly locks = new Map<string, Promise<unknown>>();
  /** The newest grading run of each live session: what the player's progress display reads. */
  private readonly runs = new Map<string, Run>();
  private runCounter = 0;
  /** Per-task clock locks still grading, per session, chained so they run one after another. */
  private readonly lockChains = new Map<string, Promise<void>>();
  /** Called when a session ends, so open terminals can be closed. */
  onEnded: (sessionId: string) => void = () => undefined;

  constructor(
    private readonly db: Db,
    private readonly provider: LabProvider,
    private readonly opts: { bootTimeoutSeconds: number; checkRetryMs?: number },
  ) {}

  /** Serialises operations on one session. */
  private withLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(sessionId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.locks.set(sessionId, next);
    void next.finally(() => {
      if (this.locks.get(sessionId) === next) this.locks.delete(sessionId);
    }).catch(() => undefined);
    return next;
  }

  async get(sessionId: string): Promise<{ session: SessionRow; lab: LabRow } | null> {
    const [session] = await this.db.select().from(labSession).where(eq(labSession.id, sessionId));
    if (!session) return null;
    const [lab] = await this.db.select().from(labTable).where(eq(labTable.id, session.labId));
    if (!lab) return null;
    return { session, lab };
  }

  /** Starts provisioning in the background. Returns false if the session is not waiting to be provisioned. */
  async startProvisioning(sessionId: string): Promise<boolean> {
    const found = await this.get(sessionId);
    if (!found || found.session.status !== "requested") return false;
    void this.withLock(sessionId, () => this.provision(found.session, found.lab)).catch((err) => {
      console.error(`[lab ${sessionId}] provisioning crashed`, err);
    });
    return true;
  }

  private async provision(session: SessionRow, lab: LabRow): Promise<void> {
    const sessionId = session.id;
    const moved = await this.db
      .update(labSession)
      .set({ status: "booting", bootStep: 0, statusMessage: "Starting" })
      .where(and(eq(labSession.id, sessionId), eq(labSession.status, "requested")))
      .returning({ id: labSession.id });
    if (moved.length === 0) return;
    // Resources outlive the session by its length, one extension, the boot timeout and a margin, then the
    // sweeper deletes them whatever the database says.
    // A mock exam's extra is the window it waits for Start instead of an extension.
    const extra = session.mode === "lab" ? EXTEND_MINUTES : START_WINDOW_MINUTES;
    const deleteAfter = new Date(Date.now() + (session.minutes + extra + 30) * 60_000 + this.opts.bootTimeoutSeconds * 1000);
    const started = Date.now();
    try {
      const resources = await this.provider.provision({
        sessionId,
        lab,
        deleteAfter,
        onStep: async (step: BootStepKey, message?: string) => {
          console.log(`[lab ${sessionId}] ${step}${message ? `: ${message}` : ""}`);
          await this.db
            .update(labSession)
            .set({ bootStep: bootStepIndex(step), statusMessage: message ?? null })
            .where(and(eq(labSession.id, sessionId), eq(labSession.status, "booting")));
        },
      });
      const now = new Date();
      // A lab's clock starts now. A mock exam waits on the prepare screen until the learner presses Start (the
      // web app then sets startedAt and the real deadline); until then expiresAt is the end of the start window.
      const mock = session.mode !== "lab";
      const ready = await this.db
        .update(labSession)
        .set({
          status: "ready",
          resources,
          readyAt: now,
          expiresAt: new Date(now.getTime() + (mock ? START_WINDOW_MINUTES : session.minutes) * 60_000),
          statusMessage: `Ready in ${Math.round((Date.now() - started) / 1000)} s`,
        })
        .where(and(eq(labSession.id, sessionId), eq(labSession.status, "booting")))
        .returning({ id: labSession.id });
      if (ready.length === 0) {
        // Finished or killed while booting: nothing should be left behind.
        await this.provider.destroy(sessionId);
      }
    } catch (err) {
      const message = (err as Error).message;
      console.error(`[lab ${sessionId}] boot failed: ${message}`);
      await this.provider.destroy(sessionId).catch(() => undefined);
      await this.db
        .update(labSession)
        .set({ status: "failed", statusMessage: `The lab could not start: ${message}`.slice(0, 1000), endedAt: new Date() })
        .where(eq(labSession.id, sessionId));
      this.onEnded(sessionId);
    }
  }

  /**
   * Starts a grading run in the background and returns it at once. The run takes its turn behind whatever the
   * session is doing; its progress is in `runs` from the first moment.
   */
  private startRun(session: SessionRow, lab: LabRow, kind: "check" | "final", onlyTask?: string): Run {
    const abort = new AbortController();
    const total = lab.tasks.filter((t) => onlyTask === undefined || t.id === onlyTask).reduce((n, t) => n + t.checks.length, 0);
    const progress: CheckProgress = { run: ++this.runCounter, kind, ...(onlyTask !== undefined ? { taskId: onlyTask } : {}), state: "running", total, done: 0, results: [], waiting: [] };
    const outcome = (async (): Promise<GradeOutcome> => {
      try {
        // Per-task clocks: a task whose clock ran out (or that the learner moved on from) was graded then, and keeps
        // that grade; the final grading only checks the tasks still open.
        const locked: CheckResult[] = [];
        if (kind === "final" && lab.examConfig?.timeMode === "per-task") {
          const locks = await this.db
            .select({ results: labCheckRun.results })
            .from(labCheckRun)
            .where(and(eq(labCheckRun.sessionId, session.id), eq(labCheckRun.kind, "lock")));
          for (const lock of locks) {
            const taskId = lock.results[0]?.taskId;
            if (taskId && !locked.some((r) => r.taskId === taskId)) locked.push(...lock.results);
          }
        }
        const lockedIds = new Set(locked.map((r) => r.taskId));
        const open = lockedIds.size > 0 ? { ...lab, tasks: lab.tasks.filter((t) => !lockedIds.has(t.id)) } : lab;
        progress.total = open.tasks.filter((t) => onlyTask === undefined || t.id === onlyTask).reduce((n, t) => n + t.checks.length, 0);
        const checked = await runChecks(this.provider, session.id, session.resources as Resources, open, onlyTask, {
          signal: abort.signal,
          retryMs: this.opts.checkRetryMs,
          onProgress: (p) => {
            progress.done = p.results.length;
            // A final grading tells how far it is, never what passed or failed: results show once the session has ended.
            progress.waiting = kind === "check" ? p.waiting : p.waiting.map(({ message: _message, ...w }) => w);
            if (kind === "check") progress.results = p.results;
          },
        });
        const results = [...checked, ...locked];
        const score = scoreOf(lab.tasks, results);
        const [row] = await this.db.insert(labCheckRun).values({ sessionId: session.id, kind, results, score }).returning({ id: labCheckRun.id });
        progress.state = "done";
        progress.done = results.length;
        progress.waiting = [];
        if (kind === "check") {
          progress.results = results;
          progress.score = score;
        }
        return { results, score, runId: row!.id };
      } catch (err) {
        progress.state = "failed";
        progress.waiting = [];
        progress.error = abort.signal.aborted ? "The lab ended before the checks were done." : "The checks could not be run. Try again.";
        throw err;
      }
    })();
    // Whoever awaits the outcome sees the error; nobody has to.
    outcome.catch((err) => {
      if (!abort.signal.aborted) console.error(`[lab ${session.id}] ${kind} grading failed`, err);
    });
    const run = { progress, abort, outcome };
    this.runs.set(session.id, run);
    return run;
  }

  /**
   * "Check my work": starts grading the cluster as it is now and returns the run's progress at once; the checks
   * go on in the background (see checkProgress). Pressed again while a run is going, it returns that run. Mock
   * exams: refused in exam mode (no feedback until the end, enforced here and not only in the player); practice
   * mode checks one task at a time.
   */
  async startCheck(sessionId: string, taskId?: string): Promise<CheckProgress> {
    return this.snapshot(await this.beginCheck(sessionId, taskId));
  }

  /** Starts a check as startCheck does and waits for its outcome. */
  async check(sessionId: string, taskId?: string): Promise<GradeOutcome> {
    return (await this.beginCheck(sessionId, taskId)).outcome;
  }

  private async beginCheck(sessionId: string, taskId?: string): Promise<Run> {
    const found = await this.get(sessionId);
    if (!found) throw new HttpError(404, "no such session");
    const { session, lab } = found;
    if (session.status !== "ready" || session.endingAt) throw new HttpError(409, "the lab is not running");
    if (session.mode === "exam") throw new HttpError(403, "exam mode gives no feedback until the end");
    if (session.mode === "practice") {
      if (!session.startedAt) throw new HttpError(409, "the mock exam has not started");
      if (!taskId || !lab.tasks.some((t) => t.id === taskId)) throw new HttpError(400, "practice mode checks one task: name it");
    }
    // No await between here and startRun, so two presses cannot start two runs.
    const current = this.runs.get(sessionId);
    if (current?.progress.state === "running") {
      if (current.progress.kind === "check" && current.progress.taskId === taskId) return current;
      throw new HttpError(409, "another check is still running");
    }
    return this.startRun(session, lab, "check", taskId);
  }

  /**
   * Per-task clocks: grades one task as it is now and keeps that grade for the final score (a "lock" run), because
   * the learner has moved on from it. Locks queue behind each other and never show their results; the final
   * grading waits for them. Refused unless the exam has per-task clocks.
   */
  async lockTask(sessionId: string, taskId: string): Promise<void> {
    const found = await this.get(sessionId);
    if (!found) throw new HttpError(404, "no such session");
    const { session, lab } = found;
    if (session.status !== "ready" || session.endingAt || !session.startedAt) throw new HttpError(409, "the exam is not running");
    if (lab.examConfig?.timeMode !== "per-task") throw new HttpError(403, "only exams with a clock per task lock tasks");
    if (!lab.tasks.some((t) => t.id === taskId)) throw new HttpError(400, "no such task");
    const prev = this.lockChains.get(sessionId) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        const done = await this.db
          .select({ id: labCheckRun.id, results: labCheckRun.results })
          .from(labCheckRun)
          .where(and(eq(labCheckRun.sessionId, sessionId), eq(labCheckRun.kind, "lock")));
        if (done.some((r) => r.results[0]?.taskId === taskId)) return;
        const results = await runChecks(this.provider, sessionId, session.resources as Resources, lab, taskId, { retryMs: this.opts.checkRetryMs });
        await this.db.insert(labCheckRun).values({ sessionId, kind: "lock", results, score: scoreOf(lab.tasks, results) });
      });
    this.lockChains.set(sessionId, next);
    void next
      .catch((err) => console.error(`[lab ${sessionId}] locking task ${taskId} failed`, err))
      .finally(() => {
        if (this.lockChains.get(sessionId) === next) this.lockChains.delete(sessionId);
      });
  }

  /** Where the session's newest grading run stands, or null if there has been none since the controller started. */
  checkProgress(sessionId: string): CheckProgress | null {
    const run = this.runs.get(sessionId);
    return run ? this.snapshot(run) : null;
  }

  private snapshot(run: Run): CheckProgress {
    return { ...run.progress, results: [...run.progress.results], waiting: [...run.progress.waiting] };
  }

  /**
   * Finish, from the learner: marks the session as ending and returns at once; grading and deleting go on in the
   * background, and the player follows them through the session's status. Returns false when there is nothing
   * to end.
   */
  async startEnd(sessionId: string, reason: EndReason, message?: string): Promise<boolean> {
    const found = await this.get(sessionId);
    if (!found || !isActive(found.session.status)) return false;
    await this.db.update(labSession).set({ endingAt: new Date() }).where(and(eq(labSession.id, sessionId), isNull(labSession.endingAt)));
    void this.end(sessionId, reason, message).catch((err) => console.error(`[lab ${sessionId}] ending failed`, err));
    return true;
  }

  /**
   * Ends a session: grades it one last time if it was running, deletes its resources and records the outcome.
   * Safe to call twice.
   */
  end(sessionId: string, reason: EndReason, message?: string): Promise<{ score: number | null }> {
    // A "Check my work" that is still waiting for its checks would hold the session up for minutes: stop it.
    const interim = this.runs.get(sessionId);
    if (interim?.progress.kind === "check" && interim.progress.state === "running") interim.abort.abort();
    return this.withLock(sessionId, async () => {
      const found = await this.get(sessionId);
      if (!found) {
        await this.provider.destroy(sessionId);
        return { score: null };
      }
      const { session, lab } = found;
      if (!isActive(session.status)) {
        this.runs.delete(sessionId);
        return { score: session.score };
      }
      const mock = session.mode !== "lab";
      // Tell players opened from now on (a refresh, another tab) that the session is ending.
      await this.db.update(labSession).set({ endingAt: new Date() }).where(eq(labSession.id, sessionId));
      // No check starts from here on; one that slipped in before is stopped, and its last attempt awaited.
      const running = this.runs.get(sessionId);
      if (running?.progress.state === "running") {
        running.abort.abort();
        await running.outcome.catch(() => undefined);
      }
      // Mock exams freeze the terminal before grading, so no command runs while the checks do.
      if (mock) this.onEnded(sessionId);
      // Tasks locked by their clock are graded before the end: wait for those grades.
      await this.lockChains.get(sessionId)?.catch(() => undefined);
      let score: number | null = null;
      // A mock attempt that never started is not graded (and does not count against the quota).
      const gradable = session.status === "ready" && reason !== "killed" && (!mock || session.startedAt !== null);
      if (gradable) {
        try {
          score = (await this.startRun(session, lab, "final").outcome).score;
        } catch (err) {
          console.error(`[lab ${sessionId}] final grading failed`, err);
        }
      }
      await this.provider.destroy(sessionId).catch((err) => console.error(`[lab ${sessionId}] destroy failed`, err));
      await this.db
        .update(labSession)
        .set({ status: reason, endedAt: new Date(), score, statusMessage: message ?? null })
        .where(eq(labSession.id, sessionId));
      this.runs.delete(sessionId);
      this.onEnded(sessionId);
      return { score };
    });
  }

  /** Sessions left half-booted by a previous controller process cannot resume: fail them and clean up. */
  async recoverAfterRestart(): Promise<number> {
    const stuck = await this.db
      .select({ id: labSession.id })
      .from(labSession)
      .where(inArray(labSession.status, ["requested", "booting"]));
    for (const { id } of stuck) await this.end(id, "failed", "The lab controller restarted while this lab was starting. Start it again.");
    return stuck.length;
  }

  /** One sweep: expire timed-out sessions, fail stuck boots, remove resources nobody owns. */
  async sweep(now = new Date()): Promise<{ expired: number; failed: number; orphans: number }> {
    const expired = await this.db
      .select({ id: labSession.id, mode: labSession.mode, startedAt: labSession.startedAt })
      .from(labSession)
      .where(and(eq(labSession.status, "ready"), lt(labSession.expiresAt, now)));
    for (const { id, mode, startedAt } of expired) {
      const message =
        mode === "lab"
          ? "Time ran out. The lab was graded and deleted."
          : startedAt
            ? "Time is up. The exam was graded and the clusters deleted."
            : "The exam was not started in time, so the clusters were deleted. It does not count against your attempts.";
      await this.end(id, "expired", message);
    }

    const bootCutoff = new Date(now.getTime() - this.opts.bootTimeoutSeconds * 1000);
    const stuck = await this.db
      .select({ id: labSession.id })
      .from(labSession)
      .where(and(eq(labSession.status, "booting"), lt(labSession.createdAt, bootCutoff)));
    for (const { id } of stuck) await this.end(id, "failed", "The lab took too long to start and was removed. Start it again.");

    let orphans = 0;
    const live = await this.provider.listSessions();
    if (live.length > 0) {
      const rows = await this.db
        .select({ id: labSession.id, status: labSession.status })
        .from(labSession)
        .where(inArray(labSession.id, live.map((l) => l.sessionId)));
      const status = new Map(rows.map((r) => [r.id, r.status]));
      for (const l of live) {
        const s = status.get(l.sessionId);
        const pastDeadline = l.expiresAt !== null && l.expiresAt < now;
        if ((!s || !isActive(s)) && !this.locks.has(l.sessionId)) {
          await this.provider.destroy(l.sessionId);
          orphans++;
        } else if (pastDeadline) {
          await this.end(l.sessionId, "expired", "The lab passed its hard time limit and was deleted.");
          orphans++;
        }
      }
    }
    return { expired: expired.length, failed: stuck.length, orphans };
  }
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

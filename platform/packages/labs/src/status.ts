/** Lab session states. The web app writes `requested`; the lab controller owns every later change. */
export const SESSION_STATUSES = ["requested", "booting", "ready", "finished", "expired", "failed", "killed"] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

/** States that hold resources and count as the learner's one active session. */
export const ACTIVE_STATUSES = ["requested", "booting", "ready"] as const satisfies readonly SessionStatus[];

export function isActive(status: string): boolean {
  return (ACTIVE_STATUSES as readonly string[]).includes(status);
}

/**
 * Boot steps, in order. The controller stores the index of the step it is on; the player shows them all with
 * the task text readable meanwhile.
 */
export const BOOT_STEPS = [
  { key: "images", label: "Preparing images" },
  { key: "cluster", label: "Starting the cluster" },
  { key: "api", label: "Waiting for the Kubernetes API" },
  { key: "load-images", label: "Loading images into the cluster" },
  { key: "setup", label: "Setting up the task" },
  { key: "terminal", label: "Opening your terminal" },
] as const;
export type BootStepKey = (typeof BOOT_STEPS)[number]["key"];

export function bootStepIndex(key: BootStepKey): number {
  return BOOT_STEPS.findIndex((s) => s.key === key);
}

export interface CheckResult {
  taskId: string;
  checkId: string;
  passed: boolean;
  message: string;
  detail?: string;
  /** True for a guard check: it must stay true, and voids the task while it fails. */
  guard?: boolean;
}

/**
 * A grading run as the lab controller reports it while it works in the background: "Check my work", one task's
 * check in a practice mock exam, or the final grading when a session ends. The web app starts a run and then asks
 * for this every second or two, so no request ever waits for the checks themselves.
 */
export interface CheckProgress {
  /** Counts up with every run the controller starts, so a client can tell a new run from the one it saw. */
  run: number;
  kind: "check" | "final";
  /** The one task a practice-mode check is about. */
  taskId?: string;
  state: "running" | "done" | "failed";
  /** Checks in this run, and how many of them have their verdict. */
  total: number;
  done: number;
  /** Verdicts so far, in the lab's order. Always empty for a final grading: its results show once the lab has ended. */
  results: CheckResult[];
  /**
   * Checks that are not true yet and are still being tried: the seconds each has left and, for a learner's own
   * check (never for a final grading), what to say about it meanwhile.
   */
  waiting: { taskId: string; checkId: string; secondsLeft: number; message?: string }[];
  /** Set when the run is done. */
  score?: number;
  /** Set when the run failed as a whole (the checks could not be run). */
  error?: string;
}

export interface TaskWeight {
  id: string;
  weight: number;
  /** A guard check earns nothing and, while it fails, voids the task. */
  checks: { id: string; guard?: boolean | undefined }[];
}

/**
 * The share of a task's weight that is earned, 0 to 1: the share of its scored checks that passed (partial credit, as
 * in the real exams' per-task scoring), or 0 while any of its guard checks fails. A guard states what must stay true
 * (no access to Secrets, the other app still runs), so it earns nothing by itself.
 */
export function taskShare(task: TaskWeight, results: CheckResult[]): { share: number; passed: number; scored: number; guardFailed: boolean } {
  const mine = new Map(results.filter((r) => r.taskId === task.id).map((r) => [r.checkId, r.passed]));
  const scoredChecks = task.checks.filter((c) => !c.guard);
  const passed = scoredChecks.filter((c) => mine.get(c.id) === true).length;
  const guardFailed = task.checks.some((c) => c.guard && mine.get(c.id) === false);
  const share = scoredChecks.length === 0 || guardFailed ? 0 : passed / scoredChecks.length;
  return { share, passed, scored: scoredChecks.length, guardFailed };
}

/** Score in percent: each task contributes its weight times its earned share (see taskShare). */
export function scoreOf(tasks: TaskWeight[], results: CheckResult[]): number {
  let score = 0;
  for (const task of tasks) score += task.weight * taskShare(task, results).share;
  return Math.round(score);
}

/**
 * How long a lesson lab's session runs for a target time: twice the target, 20 minutes at least. The target is a soft
 * goal shown to the learner; the session length is what counts against the monthly allowance, by minutes used.
 */
export function labSessionMinutes(targetMinutes: number): number {
  return Math.max(20, targetMinutes * 2);
}

/** Per-task summary for the task panel: passed, failed (some checks failing) or not checked yet. */
export function taskStates(tasks: TaskWeight[], results: CheckResult[] | undefined): Record<string, "passed" | "failed" | "unchecked"> {
  const out: Record<string, "passed" | "failed" | "unchecked"> = {};
  for (const task of tasks) {
    const mine = (results ?? []).filter((r) => r.taskId === task.id);
    out[task.id] = mine.length === 0 ? "unchecked" : mine.every((r) => r.passed) ? "passed" : "failed";
  }
  return out;
}

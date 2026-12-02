import type { CheckResult } from "@lfct/labs";
import { stringify } from "yaml";
import type { LabRow } from "./db.ts";
import type { LabProvider, Resources } from "./provider/types.ts";

/** Seconds Chainsaw waits for an assertion to become true in one attempt; short, because the learner is waiting. */
const ASSERT_TIMEOUT = "5s";
const DETAIL_LIMIT = 2000;
/** One attempt of one check may take this long, plus what is left of the check's `wait`. */
const ATTEMPT_TIMEOUT_MS = 30_000;
/** A check that is waiting for its outcome is tried again this often. */
const RETRY_MS = 2000;

type Check = LabRow["tasks"][number]["checks"][number];

/**
 * The shell script and stdin that evaluate one check once against the task's cluster: kubectl and Chainsaw see
 * only that cluster's kubeconfig. A check's `wait` is not in here: runChecks tries the check again until the
 * time is up. Exported for tests.
 */
export function checkCommand(check: Check, cluster?: string): { script: string; stdin?: string } {
  const env = cluster ? `export KUBECONFIG="$HOME/.kube/clusters/${cluster}.yaml"\n` : "";
  if (check.assert) {
    const ns = check.namespace ? ` --namespace ${check.namespace}` : "";
    return {
      script: `${env}f=$(mktemp --suffix=.yaml) && cat > "$f" && chainsaw assert --file "$f" --timeout ${ASSERT_TIMEOUT} --no-color${ns}`,
      stdin: stringify(check.assert),
    };
  }
  return { script: `${env}set -eo pipefail\n${check.script ?? "false"}` };
}

/** Seconds in a check's `wait` ("60s"). */
export function waitSeconds(wait: string | undefined): number {
  return wait ? Number.parseInt(wait, 10) : 0;
}

function failMessage(check: Check): string {
  return check.failMessage ?? `Not yet: ${check.description}.`;
}

/** Where a run stands: told to `onProgress` after every verdict and every round of attempts. */
export interface GradingProgress {
  total: number;
  /** Verdicts so far, in the lab's order. */
  results: CheckResult[];
  /** Checks that failed their last attempt and are tried again until their waiting time is up. */
  waiting: { taskId: string; checkId: string; secondsLeft: number; message: string }[];
}

export interface RunChecksOptions {
  /** Skips the checks' waiting time: the self-test uses it where it expects a check to fail. */
  noWait?: boolean;
  onProgress?: (progress: GradingProgress) => void;
  /** Stops the run between two attempts (the session is ending); runChecks then throws. */
  signal?: AbortSignal;
  /** Pause between two rounds of attempts. Tests shorten it. */
  retryMs?: number;
}

/**
 * Runs every check of a lab (or of one task) and returns one result per check, in the lab's order.
 *
 * Inside a task the checks run in order, as written: a check starts once the one before it has its verdict, and
 * a check with `wait` is tried again every two seconds until it passes or its time is up (the last attempt's
 * output is kept). The tasks wait side by side: while one task's check is waiting, the other tasks' checks are
 * tried, so a run lasts as long as its slowest task and not the sum of every wait in the lab. Attempts never
 * overlap, so two checks cannot get in each other's way.
 */
export async function runChecks(provider: LabProvider, sessionId: string, resources: Resources, lab: LabRow, onlyTask?: string, opts: RunChecksOptions = {}): Promise<CheckResult[]> {
  const tasks = lab.tasks.filter((t) => onlyTask === undefined || t.id === onlyTask);
  const total = tasks.reduce((n, t) => n + t.checks.length, 0);
  // Per task: the verdicts so far, and the deadline of the check being tried (set at its first attempt).
  const state = tasks.map((task) => ({ task, results: [] as CheckResult[], deadline: undefined as number | undefined }));
  const report = () => {
    const now = Date.now();
    opts.onProgress?.({
      total,
      results: state.flatMap((s) => s.results),
      waiting: state.flatMap((s) => {
        const check = s.task.checks[s.results.length];
        if (!check || s.deadline === undefined) return [];
        return [{ taskId: s.task.id, checkId: check.id, secondsLeft: Math.max(0, Math.ceil((s.deadline - now) / 1000)), message: failMessage(check) }];
      }),
    });
  };

  report();
  for (;;) {
    const roundStarted = Date.now();
    for (const s of state) {
      // Keep going through this task's checks until one has to wait.
      while (s.results.length < s.task.checks.length) {
        opts.signal?.throwIfAborted();
        const check = s.task.checks[s.results.length]!;
        s.deadline ??= Date.now() + (opts.noWait ? 0 : waitSeconds(check.wait) * 1000);
        const { script, stdin } = checkCommand(check, s.task.cluster ?? lab.clusters[0]);
        let passed = false;
        let detail: string;
        try {
          const out = await provider.exec(sessionId, resources, check.assert ? "grader" : check.runIn, script, {
            ...(stdin !== undefined ? { stdin } : {}),
            // A slow script (one that waits by itself) may use what is left of its waiting time as well.
            timeoutMs: ATTEMPT_TIMEOUT_MS + Math.max(0, s.deadline - Date.now()),
          });
          passed = out.exitCode === 0;
          detail = out.output.trim().slice(-DETAIL_LIMIT);
        } catch (err) {
          detail = `grader error: ${(err as Error).message}`;
        }
        if (!passed && Date.now() < s.deadline) break;
        s.results.push({
          taskId: s.task.id,
          checkId: check.id,
          passed,
          message: passed ? check.description : failMessage(check),
          ...(detail ? { detail } : {}),
          ...(check.guard ? { guard: true } : {}),
        });
        s.deadline = undefined;
        report();
      }
    }
    if (state.every((s) => s.results.length === s.task.checks.length)) break;
    report();
    const pause = (opts.retryMs ?? RETRY_MS) - (Date.now() - roundStarted);
    if (pause > 0) await new Promise((r) => setTimeout(r, pause));
  }
  return state.flatMap((s) => s.results);
}

/** Marker the fake provider recognises; harmless as a shell comment. */
export const SOLUTION_MARKER = "# lfct:solution";

/** Runs a solution script (a reference solution, or a wrong answer in the self-test) as the learner would, in the workstation. */
export async function runSolution(provider: LabProvider, sessionId: string, resources: Resources, script: string) {
  return provider.exec(sessionId, resources, "workstation", `${SOLUTION_MARKER}\nset -e\ncd ~\n${script}`, {
    asCandidate: true,
    timeoutMs: 300_000,
  });
}

import type { CheckResult } from "@lfct/labs";
import { stringify } from "yaml";
import type { LabRow } from "./db.ts";
import type { LabProvider, Resources } from "./provider/types.ts";

/** Seconds Chainsaw waits for an assertion to become true; short, because the learner is waiting. */
const ASSERT_TIMEOUT = "5s";
const DETAIL_LIMIT = 2000;

type Check = LabRow["tasks"][number]["checks"][number];

/**
 * The shell script and stdin that evaluate one check against the task's cluster: kubectl and Chainsaw see
 * only that cluster's kubeconfig. Exported for tests.
 */
export function checkCommand(check: Check, cluster?: string, opts: { noWait?: boolean } = {}): { script: string; stdin?: string } {
  if (opts.noWait && check.wait) check = { ...check, wait: undefined };
  const env = cluster ? `export KUBECONFIG="$HOME/.kube/clusters/${cluster}.yaml"\n` : "";
  if (check.assert) {
    const ns = check.namespace ? ` --namespace ${check.namespace}` : "";
    return {
      script: `${env}f=$(mktemp --suffix=.yaml) && cat > "$f" && chainsaw assert --file "$f" --timeout ${check.wait ?? ASSERT_TIMEOUT} --no-color${ns}`,
      stdin: stringify(check.assert),
    };
  }
  const body = `set -eo pipefail\n${check.script ?? "false"}`;
  if (!check.wait) return { script: `${env}${body}` };
  // A script check with `wait` is tried again every two seconds until it passes or the time is up; only the
  // last attempt's output is kept. The script arrives quoted on a here-document, so it runs unchanged.
  const seconds = waitSeconds(check.wait);
  return {
    script: `${env}s=$(mktemp) && cat > "$s" <<'LFCT_CHECK'\n${body}\nLFCT_CHECK\nend=$(( $(date +%s) + ${seconds} ))\nwhile true; do out=$(bash "$s" 2>&1) && { printf '%s\\n' "$out"; exit 0; }; [ "$(date +%s)" -ge "$end" ] && { printf '%s\\n' "$out"; exit 1; }; sleep 2; done`,
  };
}

/** Seconds in a check's `wait` ("60s"). */
export function waitSeconds(wait: string | undefined): number {
  return wait ? Number.parseInt(wait, 10) : 0;
}

/**
 * Runs every check of a lab (or of one task), in order, and returns one result per check. `noWait` skips the
 * checks' waiting time: the self-test uses it where it expects a check to fail.
 */
export async function runChecks(provider: LabProvider, sessionId: string, resources: Resources, lab: LabRow, onlyTask?: string, opts: { noWait?: boolean } = {}): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for (const task of lab.tasks) {
    if (onlyTask !== undefined && task.id !== onlyTask) continue;
    for (const check of task.checks) {
      const { script, stdin } = checkCommand(check, task.cluster ?? lab.clusters[0], opts);
      const where = check.assert ? "grader" : check.runIn;
      let passed = false;
      let detail: string;
      try {
        const out = await provider.exec(sessionId, resources, where, script, {
          ...(stdin !== undefined ? { stdin } : {}),
          timeoutMs: 30_000 + waitSeconds(check.wait) * 1000,
        });
        passed = out.exitCode === 0;
        detail = out.output.trim().slice(-DETAIL_LIMIT);
      } catch (err) {
        detail = `grader error: ${(err as Error).message}`;
      }
      results.push({
        taskId: task.id,
        checkId: check.id,
        passed,
        message: passed ? check.description : (check.failMessage ?? `Not yet: ${check.description}.`),
        ...(detail ? { detail } : {}),
        ...(check.guard ? { guard: true } : {}),
      });
    }
  }
  return results;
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

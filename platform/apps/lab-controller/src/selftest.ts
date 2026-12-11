/**
 * Lab self-test: for every lab under content/labs, mock exam and mock pool task under content/mocks (or the ids given as arguments), boot a real session with the
 * local Docker provider, grade it before anything is done (some checks must fail, so they are not vacuous),
 * apply the reference solution as the learner, grade again (every check must pass), and delete the session.
 *
 *   pnpm --filter @lfct/lab-controller selftest [lab-id ...] [--files-from <list>] [--wrong-files-from <list>]
 *     [--cluster-type <type>] [--smoke] [--shard <i>/<n>] [--units <n>] [--list | --cluster-types]
 *
 * `--files-from` keeps only the labs whose file is named in a list of repository paths, one per line (CI passes
 * the files a pull request changed). `--shard 2/4` keeps every fourth lab, starting at the second, so that a full
 * run can be split over parallel jobs; the split balances the labs' estimated cost, so the jobs end together.
 * `--units 3` runs attempts side by side while their clusters fit in 3 capacity units (a k3s node is 1, a two-node
 * kubeadm cluster 3); each attempt's output is printed in one block once it ends. `--wrong-files-from` tests the
 * wrong answers only of the labs whose file it lists (the others run their reference solutions only).
 * `--cluster-type kubeadm` keeps the labs that boot such a cluster, and `--smoke` the cheapest lab with wrong answers
 * per cluster type; both keep the labs `--wrong-files-from` lists.
 *
 * A wrong answer is graded as before, but each check waits about twice as long as the first reference solution
 * needed to pass it (never more than its own `wait`): a check the solution passes in 5 s does not need two minutes
 * to show that a wrong answer fails it. `--list` prints the chosen lab ids and stops; `--cluster-types` prints the kinds of
 * cluster they boot (k3s, kubeadm) and stops. With either filter, choosing
 * no lab is not an error.
 *
 * Needs Docker and the lab tools image (docker compose build lab-tools), plus the kubeadm node image for labs on
 * a kubeadm cluster (docker compose build kubeadm-node). No database.
 */
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { capacityUnits, type ClusterSpec, clusterSpecs, labColumns, labSolutions, loadContent, loadCurriculum, mockTaskAsLab } from "@lfct/curriculum";
import { loadConfig } from "./config.ts";
import { labInFiles, narrowLabs, parseSelftestArgs, selectLabs, UnitPool, wrongAnswerWait } from "./selftest-select.ts";
import type { LabRow } from "./db.ts";
import { runChecks, runSolution, waitSeconds } from "./grader.ts";
import { DockerProvider } from "./provider/docker.ts";
import { FakeProvider } from "./provider/fake.ts";
import type { LabProvider } from "./provider/types.ts";

process.env.LAB_TOKEN_SECRET ??= "selftest-".padEnd(40, "x");
process.env.LAB_CONTROLLER_SECRET ??= "selftest";
process.env.DATABASE_URL ??= "postgres://unused";
const config = loadConfig();
const provider: LabProvider = config.provider === "fake" ? new FakeProvider(0) : new DockerProvider(config.docker);

const args = parseSelftestArgs(process.argv.slice(2));
// The real labs in content/labs, and the fixture labs and mock exams next to them; ids never clash.
const content = await loadContent(await loadCurriculum(), { testFixtures: true });
const changed = args.filesFrom === undefined ? undefined : (await readFile(args.filesFrom, "utf8")).split("\n");
const wrongFiles = args.wrongFilesFrom === undefined ? undefined : (await readFile(args.wrongFilesFrom, "utf8")).split("\n");
type LabInput = (typeof content.labs)[number];
/** Whether this run tests the lab's wrong answers. The fake provider cannot tell answers apart. */
const testsWrong = (l: LabInput) => config.provider !== "fake" && (wrongFiles === undefined || labInFiles(l, wrongFiles));
/** Rough seconds one boot of the lab's clusters takes on a CI runner (measured: k3s about 15 s, kubeadm about 65 s). */
const bootSeconds = (specs: ClusterSpec[]) => specs.reduce((sum, s) => sum + (s.type === "kubeadm" ? 65 + (s.vm ? 30 : 0) + 20 * s.workers : 15 + 5 * s.workers), 0);
/** Estimated seconds to test a lab: a boot per attempt, plus the script and the grading. */
const labCost = (l: LabInput) => {
  const boot = bootSeconds(Object.values(clusterSpecs(l)));
  return labSolutions(l).length * (boot + 30) + (testsWrong(l) ? l.wrong.length * (boot + 45) : 0);
};
// Mock exam pool tasks are tested one by one, each as a lab of one task on its own cluster.
const narrowed = narrowLabs([...content.labs, ...content.mockTasks.map(mockTaskAsLab)], {
  ...(args.clusterType ? { clusterType: args.clusterType } : {}),
  smoke: args.smoke,
  types: (l) => Object.values(clusterSpecs(l)).map((s) => s.type),
  cost: labCost,
  ...(wrongFiles ? { always: (l: LabInput) => labInFiles(l, wrongFiles) } : {}),
});
const labs = selectLabs(narrowed, { ...args, ...(changed ? { files: changed } : {}), cost: labCost });
if (args.list) {
  for (const l of labs) console.log(l.id);
  process.exit(0);
}
if (args.clusterTypes) {
  // "kubeadm-vm" as well when a kubeadm cluster boots microVM nodes, whose image CI builds only then.
  for (const type of new Set(labs.flatMap((l) => Object.values(clusterSpecs(l)).flatMap((s) => (s.vm ? [s.type, "kubeadm-vm"] : [s.type]))))) console.log(type);
  process.exit(0);
}
if (labs.length === 0) {
  if (changed || args.shard || args.smoke || args.clusterType) {
    console.log("No lab to test here.");
    process.exit(0);
  }
  console.error(args.ids.length > 0 ? `No lab matches ${args.ids.join(", ")}` : "No labs found");
  process.exit(1);
}

/** Pause between a wrong answer's script and its grading (see attempt). */
const WRONG_ANSWER_SETTLE_MS = 10_000;
const pool = new UnitPool(args.units);
const started = Date.now();
const outcomes = await Promise.all(labs.map((l) => testLab(l)));
const failed = labs.filter((_, i) => !outcomes[i]);

/** Every attempt of one lab: the first reference solution, then the other solutions and the wrong answers side by side. */
async function testLab(l: LabInput): Promise<boolean> {
  const lab: LabRow = {
    id: l.id,
    certCode: l.cert,
    ...labColumns(l),
    kind: l.kind,
    origin: "file",
    published: true,
    file: l.file,
    contentHash: l.hash,
    examConfig: null,
    updatedAt: new Date(),
  };
  const units = capacityUnits(clusterSpecs(l));
  const solutions = labSolutions(l);
  // Every reference solution, on a cluster of its own, must turn every check green. The first one also says how
  // long each check needs to pass, which bounds the wait of the wrong answers.
  const timings = new Map<string, number>();
  const [first, ...others] = solutions;
  const firstOk = first ? await pool.run(units, () => attempt(lab, `solution 1/${solutions.length}: ${first.title}`, first.script, { first: true, timings })) : true;
  const rest = await Promise.all([
    ...others.map((solution, i) => pool.run(units, () => attempt(lab, `solution ${i + 2}/${solutions.length}: ${solution.title}`, solution.script, {}))),
    // Every wrong answer must leave the check it names failing.
    ...(testsWrong(l) ? l.wrong : []).map((wrong) =>
      pool.run(units, () => attempt(boundedWaits(lab, firstOk ? timings : undefined), `wrong answer: ${wrong.title}`, wrong.script, { fails: wrong.fails })),
    ),
  ]);
  const skipped = testsWrong(l) || l.wrong.length === 0 ? "" : ` (${l.wrong.length} wrong answer(s) left for the full run)`;
  const ok = firstOk && rest.every(Boolean);
  console.log(`== ${lab.id}: ${ok ? "ok" : "FAILED"}${skipped}`);
  return ok;
}

/**
 * The lab as a wrong answer is graded: every check in its usual order (the checks before the named one also give
 * the cluster time to settle, so a passing moment while a policy is being applied does not count), each check's
 * wait bounded by how long the first reference solution needed to pass it.
 */
function boundedWaits(lab: LabRow, timings: Map<string, number> | undefined): LabRow {
  return {
    ...lab,
    tasks: lab.tasks.map((t) => ({
      ...t,
      checks: t.checks.map((c) => (c.wait ? { ...c, wait: `${wrongAnswerWait(waitSeconds(c.wait), timings?.get(c.id))}s` } : c)),
    })),
  };
}

/**
 * Boots a fresh session, runs the script as the learner and grades. A reference solution passes when every check
 * passes (and, for the first one, not every check passed before it ran); a wrong answer passes when the check it
 * names fails. The attempt's output is printed in one block when it ends, so side-by-side attempts stay readable.
 */
async function attempt(lab: LabRow, label: string, script: string, expect: { first?: boolean; fails?: string; timings?: Map<string, number> }): Promise<boolean> {
  const sessionId = randomUUID();
  const begun = Date.now();
  const lines: string[] = [];
  const log = (line: string): void => void lines.push(line);
  let ok = true;
  log(`\n== ${lab.id}\n   -- ${label} (session ${sessionId})`);
  try {
    const resources = await provider.provision({
      sessionId,
      lab,
      deleteAfter: new Date(Date.now() + 30 * 60_000),
      onStep: async (step, message) => log(`      ${step}: ${message ?? ""}`),
    });
    log(`      ready in ${Math.round((Date.now() - begun) / 1000)} s`);
    if (expect.first) {
      // Unsolved, the lab must not already pass: a scored check that is green from the start proves nothing.
      const before = await runChecks(provider, sessionId, resources, lab, undefined, { noWait: true });
      const scored = before.filter((r) => !r.guard);
      const vacuous = scored.filter((r) => r.passed);
      if (vacuous.length === scored.length) {
        log("      FAIL: every scored check passes before the solution is applied");
        ok = false;
      } else if (vacuous.length > 0) {
        log(`      note: ${vacuous.length} check(s) pass before the solution: ${vacuous.map((r) => r.checkId).join(", ")}`);
      }
      const brokenGuards = before.filter((r) => r.guard && !r.passed);
      if (brokenGuards.length > 0) {
        log(`      FAIL: guard check(s) fail on the untouched lab: ${brokenGuards.map((r) => r.checkId).join(", ")}`);
        ok = false;
      }
    }
    const run = await runSolution(provider, sessionId, resources, script);
    if (run.exitCode !== 0) log(`      script exited ${run.exitCode}: ${run.output.slice(-500)}`);
    // A wrong answer is graded once the cluster settled: while k3s's network policy controller rebuilds its rules
    // after a change, traffic can pass for a moment, and a check that passes then would accept the wrong answer.
    if (expect.fails) await new Promise((r) => setTimeout(r, WRONG_ANSWER_SETTLE_MS));
    // Checks keep their waiting time here too: a wrong answer is rejected only if the check still fails once things settled.
    const grading = Date.now();
    const timings = expect.timings;
    const after = await runChecks(provider, sessionId, resources, lab, undefined, {
      ...(timings ? { onProgress: (p) => p.results.forEach((r) => timings.has(r.checkId) || timings.set(r.checkId, (Date.now() - grading) / 1000)) } : {}),
    });
    if (expect.fails) {
      const target = after.find((r) => r.checkId === expect.fails);
      const rejected = target !== undefined && !target.passed;
      log(`      ${rejected ? "PASS" : "FAIL"} check ${expect.fails} ${rejected ? "rejects it" : "accepts this wrong answer"}`);
      if (!rejected) ok = false;
    } else {
      for (const r of after) {
        log(`      ${r.passed ? "PASS" : "FAIL"} ${r.taskId}/${r.checkId}${r.passed ? "" : `\n           ${(r.detail ?? "").split("\n").slice(-6).join("\n           ")}`}`);
      }
      if (after.some((r) => !r.passed)) ok = false;
    }
  } catch (err) {
    log(`      FAIL: ${(err as Error).message}`);
    ok = false;
  } finally {
    await provider.destroy(sessionId);
    log(`      done in ${Math.round((Date.now() - begun) / 1000)} s`);
    console.log(lines.join("\n"));
  }
  return ok;
}

const minutes = Math.round((Date.now() - started) / 60_000);
console.log(
  failed.length === 0
    ? `\nAll ${labs.length} lab(s) pass with their reference solutions and reject their wrong answers (${minutes} min).`
    : `\n${failed.length} lab(s) failed: ${failed.map((l) => l.id).join(", ")} (${minutes} min).`,
);
process.exit(failed.length === 0 ? 0 : 1);

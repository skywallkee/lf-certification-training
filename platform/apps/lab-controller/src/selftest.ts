/**
 * Lab self-test: for every lab under content/labs, mock exam and mock pool task under content/mocks (or the ids given as arguments), boot a real session with the
 * local Docker provider, grade it before anything is done (some checks must fail, so they are not vacuous),
 * apply the reference solution as the learner, grade again (every check must pass), and delete the session.
 *
 *   pnpm --filter @lfct/lab-controller selftest [lab-id ...] [--files-from <list>] [--shard <i>/<n>] [--list | --cluster-types]
 *
 * `--files-from` keeps only the labs whose file is named in a list of repository paths, one per line (CI passes
 * the files a pull request changed). `--shard 2/4` keeps every fourth lab, starting at the second, so that a full
 * run can be split over parallel jobs. `--list` prints the chosen lab ids and stops; `--cluster-types` prints the kinds of
 * cluster they boot (k3s, kubeadm) and stops. With either filter, choosing
 * no lab is not an error.
 *
 * Needs Docker and the lab tools image (docker compose build lab-tools), plus the kubeadm node image for labs on
 * a kubeadm cluster (docker compose build kubeadm-node). No database.
 */
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { clusterSpecs, labColumns, labSolutions, loadContent, loadCurriculum, mockTaskAsLab } from "@lfct/curriculum";
import { loadConfig } from "./config.ts";
import { parseSelftestArgs, selectLabs } from "./selftest-select.ts";
import type { LabRow } from "./db.ts";
import { runChecks, runSolution } from "./grader.ts";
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
// Mock exam pool tasks are tested one by one, each as a lab of one task on its own cluster.
const labs = selectLabs([...content.labs, ...content.mockTasks.map(mockTaskAsLab)], { ...args, ...(changed ? { files: changed } : {}) });
if (args.list) {
  for (const l of labs) console.log(l.id);
  process.exit(0);
}
if (args.clusterTypes) {
  for (const type of new Set(labs.flatMap((l) => Object.values(clusterSpecs(l)).map((s) => s.type)))) console.log(type);
  process.exit(0);
}
if (labs.length === 0) {
  if (changed || args.shard) {
    console.log("No lab to test here.");
    process.exit(0);
  }
  console.error(args.ids.length > 0 ? `No lab matches ${args.ids.join(", ")}` : "No labs found");
  process.exit(1);
}

let failures = 0;
for (const l of labs) {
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
  console.log(`\n== ${lab.id}`);
  const solutions = labSolutions(l);
  let ok = true;
  // Every reference solution, on a cluster of its own, must turn every check green.
  for (const [i, solution] of solutions.entries()) {
    ok = (await attempt(lab, `solution ${i + 1}/${solutions.length}: ${solution.title}`, solution.script, { first: i === 0 })) && ok;
  }
  // Every wrong answer must leave the check it names failing. The fake provider cannot tell answers apart.
  for (const wrong of config.provider === "fake" ? [] : l.wrong) {
    ok = (await attempt(lab, `wrong answer: ${wrong.title}`, wrong.script, { fails: wrong.fails })) && ok;
  }
  if (!ok) failures++;
}

/**
 * Boots a fresh session, runs the script as the learner and grades. A reference solution passes when every check
 * passes (and, for the first one, not every check passed before it ran); a wrong answer passes when the check it
 * names fails.
 */
async function attempt(lab: LabRow, label: string, script: string, expect: { first?: boolean; fails?: string }): Promise<boolean> {
  const sessionId = randomUUID();
  const started = Date.now();
  let ok = true;
  console.log(`   -- ${label} (session ${sessionId})`);
  try {
    const resources = await provider.provision({
      sessionId,
      lab,
      deleteAfter: new Date(Date.now() + 30 * 60_000),
      onStep: async (step, message) => console.log(`      ${step}: ${message ?? ""}`),
    });
    console.log(`      ready in ${Math.round((Date.now() - started) / 1000)} s`);
    if (expect.first) {
      // Unsolved, the lab must not already pass: a scored check that is green from the start proves nothing.
      const before = await runChecks(provider, sessionId, resources, lab, undefined, { noWait: true });
      const scored = before.filter((r) => !r.guard);
      const vacuous = scored.filter((r) => r.passed);
      if (vacuous.length === scored.length) {
        console.log("      FAIL: every scored check passes before the solution is applied");
        ok = false;
      } else if (vacuous.length > 0) {
        console.log(`      note: ${vacuous.length} check(s) pass before the solution: ${vacuous.map((r) => r.checkId).join(", ")}`);
      }
      const brokenGuards = before.filter((r) => r.guard && !r.passed);
      if (brokenGuards.length > 0) {
        console.log(`      FAIL: guard check(s) fail on the untouched lab: ${brokenGuards.map((r) => r.checkId).join(", ")}`);
        ok = false;
      }
    }
    const run = await runSolution(provider, sessionId, resources, script);
    if (run.exitCode !== 0) console.log(`      script exited ${run.exitCode}: ${run.output.slice(-500)}`);
    // Checks keep their waiting time here too: a wrong answer is rejected only if the check still fails once things settled.
    const after = await runChecks(provider, sessionId, resources, lab);
    if (expect.fails) {
      const target = after.find((r) => r.checkId === expect.fails);
      const rejected = target !== undefined && !target.passed;
      console.log(`      ${rejected ? "PASS" : "FAIL"} check ${expect.fails} ${rejected ? "rejects it" : "accepts this wrong answer"}`);
      if (!rejected) ok = false;
    } else {
      for (const r of after) {
        console.log(`      ${r.passed ? "PASS" : "FAIL"} ${r.taskId}/${r.checkId}${r.passed ? "" : `\n           ${(r.detail ?? "").split("\n").slice(-6).join("\n           ")}`}`);
      }
      if (after.some((r) => !r.passed)) ok = false;
    }
  } catch (err) {
    console.log(`      FAIL: ${(err as Error).message}`);
    ok = false;
  } finally {
    await provider.destroy(sessionId);
  }
  return ok;
}

console.log(failures === 0 ? `\nAll ${labs.length} lab(s) pass with their reference solutions and reject their wrong answers.` : `\n${failures} lab(s) failed.`);
process.exit(failures === 0 ? 0 : 1);

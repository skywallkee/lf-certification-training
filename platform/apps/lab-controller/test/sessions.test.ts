import path from "node:path";
import { loadContent, loadCurriculum } from "@lfct/curriculum";
import { migrateAndIngest } from "@lfct/curriculum/ingest";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, schema, type Db } from "../src/db.ts";
import type { CheckProgress } from "@lfct/labs";
import { checkCommand, runChecks, runSolution, type GradingProgress } from "../src/grader.ts";
import type { LabRow } from "../src/db.ts";
import type { LabProvider } from "../src/provider/types.ts";
import { FakeProvider } from "../src/provider/fake.ts";
import { Sessions } from "../src/sessions.ts";

describe("check commands", () => {
  it("feeds assertion trees to chainsaw on stdin, with the namespace when given", () => {
    const cmd = checkCommand({ id: "c", description: "d", runIn: "grader", assert: { kind: "Role", metadata: { name: "x" } }, namespace: "team-a" });
    expect(cmd.script).toContain("chainsaw assert --file");
    expect(cmd.script).toContain("--namespace team-a");
    expect(cmd.stdin).toContain("kind: Role");
  });

  it("points kubectl and chainsaw at the task's cluster only", () => {
    const cmd = checkCommand({ id: "c", description: "d", runIn: "grader", script: "kubectl get ns" }, "c2");
    expect(cmd.script.split("\n")[0]).toBe('export KUBECONFIG="$HOME/.kube/clusters/c2.yaml"');
  });

  it("runs a check once per attempt: the waiting is the grader's, not the script's", () => {
    const assert = checkCommand({ id: "c", description: "d", runIn: "grader", assert: { kind: "Pod" }, wait: "60s" });
    expect(assert.script).toContain("--timeout 5s");
    expect(checkCommand({ id: "c", description: "d", runIn: "grader", script: "kubectl get pod web", wait: "30s" }).script).toBe("set -eo pipefail\nkubectl get pod web");
  });

  it("runs scripts with errexit and pipefail so every line counts", () => {
    expect(checkCommand({ id: "c", description: "d", runIn: "grader", script: "a\nb" }).script).toBe("set -eo pipefail\na\nb");
  });
});

describe("running checks", () => {
  /** A provider whose checks are scripts named after what they do: "pass", "fail", or "pass-after:<ms>". */
  function scripted(log: string[] = []): LabProvider {
    const started = Date.now();
    return {
      name: "scripted",
      exec: async (_id: string, _r: unknown, _where: string, script: string) => {
        const body = script.split("\n").at(-1)!;
        log.push(body);
        const after = /^pass-after:(\d+)$/.exec(body);
        const passed = body === "pass" || (after !== null && Date.now() - started >= Number(after[1]));
        return { exitCode: passed ? 0 : 1, output: body };
      },
    } as unknown as LabProvider;
  }
  const lab = (tasks: { id: string; checks: { id: string; script: string; wait?: string }[] }[]) =>
    ({
      clusters: ["k8s"],
      tasks: tasks.map((t) => ({ ...t, title: t.id, weight: 1, hints: [], checks: t.checks.map((c) => ({ description: c.id, runIn: "grader", ...c })) })),
    }) as unknown as LabRow;

  it("returns one verdict per check in the lab's order, and tries a waiting check again until it passes", async () => {
    const results = await runChecks(
      scripted(),
      "s",
      { provider: "x" },
      lab([
        { id: "a", checks: [{ id: "a1", script: "pass-after:60", wait: "5s" }, { id: "a2", script: "pass" }] },
        { id: "b", checks: [{ id: "b1", script: "fail" }] },
      ]),
      undefined,
      { retryMs: 20 },
    );
    expect(results.map((r) => [r.checkId, r.passed])).toEqual([["a1", true], ["a2", true], ["b1", false]]);
  });

  it("lets the tasks wait side by side: a run lasts as long as its slowest task, not the sum of the waits", async () => {
    const started = Date.now();
    const results = await runChecks(
      scripted(),
      "s",
      { provider: "x" },
      lab([
        { id: "a", checks: [{ id: "a1", script: "fail", wait: "1s" }] },
        { id: "b", checks: [{ id: "b1", script: "fail", wait: "1s" }] },
        { id: "c", checks: [{ id: "c1", script: "fail", wait: "1s" }] },
      ]),
      undefined,
      { retryMs: 20 },
    );
    expect(results.every((r) => !r.passed)).toBe(true);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("keeps a task's checks in order: the next one starts only when the one before has its verdict", async () => {
    const log: string[] = [];
    await runChecks(scripted(log), "s", { provider: "x" }, lab([{ id: "a", checks: [{ id: "a1", script: "pass-after:80", wait: "5s" }, { id: "a2", script: "pass" }] }]), undefined, { retryMs: 20 });
    expect(log.indexOf("pass")).toBe(log.length - 1);
    expect(log.length).toBeGreaterThan(2);
  });

  it("reports progress as verdicts arrive, with the checks still waiting", async () => {
    const seen: GradingProgress[] = [];
    await runChecks(
      scripted(),
      "s",
      { provider: "x" },
      lab([
        { id: "a", checks: [{ id: "a1", script: "pass-after:80", wait: "5s" }] },
        { id: "b", checks: [{ id: "b1", script: "pass" }] },
      ]),
      undefined,
      { retryMs: 20, onProgress: (p) => seen.push(structuredClone(p)) },
    );
    expect(seen[0]).toMatchObject({ total: 2, results: [], waiting: [] });
    const midway = seen.find((p) => p.results.length === 1 && p.waiting.length === 1)!;
    expect(midway.results[0]!.checkId).toBe("b1");
    expect(midway.waiting[0]).toMatchObject({ taskId: "a", checkId: "a1" });
    expect(seen.at(-1)!.results.map((r) => r.checkId)).toEqual(["a1", "b1"]);
  });

  it("skips the waiting with noWait, and stops between attempts when aborted", async () => {
    const waiting = lab([{ id: "a", checks: [{ id: "a1", script: "fail", wait: "60s" }] }]);
    const started = Date.now();
    expect((await runChecks(scripted(), "s", { provider: "x" }, waiting, undefined, { noWait: true }))[0]!.passed).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 50);
    await expect(runChecks(scripted(), "s", { provider: "x" }, waiting, undefined, { retryMs: 20, signal: abort.signal })).rejects.toThrow();
  });
});

/** Uses a database of its own next to TEST_DATABASE_URL (other packages reset that one in parallel). */
const base = process.env.TEST_DATABASE_URL;

describe.skipIf(!base)("session lifecycle with the fake provider", () => {
  let db: Db;
  let pool: pg.Pool;
  let sessions: Sessions;
  let provider: FakeProvider;
  const url = base ? `${base.replace(/\/[^/]*$/, "")}/lfct_test_labs` : "";

  beforeAll(async () => {
    const admin = new pg.Pool({ connectionString: base });
    await admin.query("DROP DATABASE IF EXISTS lfct_test_labs WITH (FORCE)");
    await admin.query("CREATE DATABASE lfct_test_labs");
    await admin.end();
    const curriculum = await loadCurriculum();
    await migrateAndIngest(url, curriculum, await loadContent(curriculum, { testFixtures: true }), { testFixtures: true });
    ({ db, pool } = connect(url));
    await migrate(db, {
      migrationsFolder: path.resolve(import.meta.dirname, "../../web/drizzle"),
      migrationsTable: "__drizzle_migrations_web",
    });
    await db.insert(schema.user).values({ id: "u1", name: "Learner", email: "learner@example.com", emailVerified: true });
    provider = new FakeProvider(0);
    sessions = new Sessions(db, provider, { bootTimeoutSeconds: 600, checkRetryMs: 20 });
  });
  afterAll(async () => pool?.end());

  async function waitForStatus(id: string, status: string) {
    for (let i = 0; i < 100; i++) {
      const [row] = await db.select().from(schema.labSession).where(eq(schema.labSession.id, id));
      if (row?.status === status) return row;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`session never reached ${status}`);
  }

  async function newSession(labId = "sample-cka-rbac-pod-reader", mode: "lab" | "exam" | "practice" = "lab", minutes = 20) {
    const [row] = await db
      .insert(schema.labSession)
      .values({ userId: "u1", labId, certCode: "CKA", provider: "fake", minutes, mode })
      .returning();
    return row!;
  }

  it("boots, grades with partial credit, and finishes with a final grading", async () => {
    const s = await newSession();
    expect(await sessions.startProvisioning(s.id)).toBe(true);
    const ready = await waitForStatus(s.id, "ready");
    expect(ready.expiresAt!.getTime() - ready.readyAt!.getTime()).toBe(20 * 60_000);

    const first = await sessions.check(s.id);
    expect(first.score).toBe(0);
    expect(first.results.every((r) => !r.passed)).toBe(true);
    expect(first.results[0]!.message).toMatch(/missing|Not yet/);

    const found = await sessions.get(s.id);
    await runSolution(provider, s.id, found!.session.resources as never, found!.lab.solution);
    const second = await sessions.check(s.id);
    expect(second.score).toBe(100);

    expect(await sessions.end(s.id, "finished")).toEqual({ score: 100 });
    const [row] = await db.select().from(schema.labSession).where(eq(schema.labSession.id, s.id));
    expect(row).toMatchObject({ status: "finished", score: 100 });
    // Marked as ending before grading started, so a player opened meanwhile shows the grading screen.
    expect(row!.endingAt).toBeInstanceOf(Date);
    const runs = await db.select().from(schema.labCheckRun).where(eq(schema.labCheckRun.sessionId, s.id));
    expect(runs.map((r) => r.kind).sort()).toEqual(["check", "check", "final"]);
    expect(await provider.listSessions()).toEqual([]);
  });

  it("checks in the background: starting returns at once, progress follows, and Finish does not wait behind a check", async () => {
    const s = await newSession();
    await sessions.startProvisioning(s.id);
    await waitForStatus(s.id, "ready");
    expect(sessions.checkProgress(s.id)).toBeNull();

    // A check that will be waiting for a long time (the fake provider never passes unsolved).
    const found = (await sessions.get(s.id))!;
    const slow = { ...found.lab, tasks: found.lab.tasks.map((t) => ({ ...t, checks: t.checks.map((c) => ({ ...c, wait: "120s" })) })) };
    await db.update(schema.lab).set({ tasks: slow.tasks }).where(eq(schema.lab.id, found.lab.id));
    try {
      const started = await sessions.startCheck(s.id);
      expect(started).toMatchObject({ kind: "check", state: "running", done: 0 });
      // Pressed again: the same run, not a second one.
      expect((await sessions.startCheck(s.id)).run).toBe(started.run);
      let progress: CheckProgress | null = null;
      for (let i = 0; i < 100 && !progress?.waiting.length; i++) {
        await new Promise((r) => setTimeout(r, 20));
        progress = sessions.checkProgress(s.id);
      }
      expect(progress).toMatchObject({ run: started.run, state: "running" });
      expect(progress!.waiting[0]!.secondsLeft).toBeGreaterThan(100);

      // Finish: marked as ending at once, the waiting check is stopped, the final grading runs.
      await db.update(schema.lab).set({ tasks: found.lab.tasks }).where(eq(schema.lab.id, found.lab.id));
      const before = Date.now();
      expect(await sessions.startEnd(s.id, "finished")).toBe(true);
      expect((await sessions.get(s.id))!.session.endingAt).toBeInstanceOf(Date);
      await expect(sessions.startCheck(s.id)).rejects.toMatchObject({ status: 409 });
      const row = await waitForStatus(s.id, "finished");
      expect(Date.now() - before).toBeLessThan(5000);
      expect(row.score).toBe(0);
      expect(sessions.checkProgress(s.id)).toBeNull();
      const runs = await db.select().from(schema.labCheckRun).where(eq(schema.labCheckRun.sessionId, s.id));
      expect(runs.map((r) => r.kind)).toEqual(["final"]);
      expect(await sessions.startEnd(s.id, "finished")).toBe(false);
    } finally {
      await db.update(schema.lab).set({ tasks: found.lab.tasks }).where(eq(schema.lab.id, found.lab.id));
    }
  });

  it("allows one active session per learner", async () => {
    const s = await newSession();
    await expect(newSession()).rejects.toThrow();
    await sessions.end(s.id, "killed");
  });

  it("expires sessions past their time, and removes resources nobody owns", async () => {
    const s = await newSession("sample-ckne-default-deny");
    await sessions.startProvisioning(s.id);
    await waitForStatus(s.id, "ready");
    await db.update(schema.labSession).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.labSession.id, s.id));
    await provider.provision({ sessionId: "00000000-0000-0000-0000-000000000000", lab: (await sessions.get(s.id))!.lab, deleteAfter: new Date(), onStep: async () => undefined });

    const result = await sessions.sweep();
    expect(result.expired).toBe(1);
    expect(result.orphans).toBe(1);
    const [row] = await db.select().from(schema.labSession).where(eq(schema.labSession.id, s.id));
    expect(row).toMatchObject({ status: "expired", score: 0 });
    expect(await provider.listSessions()).toEqual([]);
  });

  it("fails sessions left half-booted by a restart", async () => {
    const s = await newSession();
    await db.update(schema.labSession).set({ status: "booting" }).where(eq(schema.labSession.id, s.id));
    expect(await sessions.recoverAfterRestart()).toBe(1);
    const [row] = await db.select().from(schema.labSession).where(eq(schema.labSession.id, s.id));
    expect(row?.status).toBe("failed");
  });

  it("mock exam mode: waits for Start, refuses checks, and grades only at the end", async () => {
    const s = await newSession("sample-cka-mock-half", "exam", 60);
    await sessions.startProvisioning(s.id);
    const ready = await waitForStatus(s.id, "ready");
    // Ready but not started: the expiry is the start window, not the exam length.
    expect(ready.expiresAt!.getTime() - ready.readyAt!.getTime()).toBe(15 * 60_000);
    await db
      .update(schema.labSession)
      .set({ startedAt: new Date(), expiresAt: new Date(Date.now() + 60 * 60_000) })
      .where(eq(schema.labSession.id, s.id));
    await expect(sessions.check(s.id)).rejects.toMatchObject({ status: 403 });
    let closed = 0;
    sessions.onEnded = () => closed++;
    expect(await sessions.end(s.id, "finished")).toEqual({ score: 0 });
    expect(closed).toBeGreaterThan(0);
    const runs = await db.select().from(schema.labCheckRun).where(eq(schema.labCheckRun.sessionId, s.id));
    expect(runs.map((r) => r.kind)).toEqual(["final"]);
    expect(runs[0]!.results.length).toBe(11);
    sessions.onEnded = () => undefined;
  });

  it("mock practice mode checks one task at a time", async () => {
    const s = await newSession("sample-cka-mock-half", "practice", 60);
    await sessions.startProvisioning(s.id);
    await waitForStatus(s.id, "ready");
    await expect(sessions.check(s.id, "rbac")).rejects.toMatchObject({ status: 409 });
    await db.update(schema.labSession).set({ startedAt: new Date() }).where(eq(schema.labSession.id, s.id));
    await expect(sessions.check(s.id)).rejects.toMatchObject({ status: 400 });
    const out = await sessions.check(s.id, "rbac");
    expect(out.results.map((r) => r.taskId)).toEqual(["rbac", "rbac"]);
    await sessions.end(s.id, "finished");
  });

  it("removes a mock attempt that was never started without grading it", async () => {
    const s = await newSession("sample-cka-mock-half", "exam", 60);
    await sessions.startProvisioning(s.id);
    await waitForStatus(s.id, "ready");
    await db.update(schema.labSession).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.labSession.id, s.id));
    await sessions.sweep();
    const [row] = await db.select().from(schema.labSession).where(eq(schema.labSession.id, s.id));
    expect(row).toMatchObject({ status: "expired", score: null, startedAt: null });
    expect(row!.statusMessage).toMatch(/not started/);
    const runs = await db.select().from(schema.labCheckRun).where(eq(schema.labCheckRun.sessionId, s.id));
    expect(runs).toEqual([]);
  });
});

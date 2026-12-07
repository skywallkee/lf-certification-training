"use server";

import { and, eq, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as z from "zod";
import { MOCK_MODES, type CheckProgress, type MockMode } from "@lfct/labs";
import { getDb } from "@/db";
import { labSession } from "@/db/schema";
import { callController, ControllerError, getCapacity, getSession, getUsage, publicProgress, startOrQueue, type StartOrQueue } from "@/server/labs";
import { canOpenMock, getMock, getMockAttemptsUsed, mockBlockFor } from "@/server/mocks";
import { certForMock, createCustomMock } from "@/server/custom-mocks";
import { getCatalog } from "@/server/catalog";
import { parseMockConfig } from "@lfct/curriculum/custom-mock";
import type { LabRow } from "@/server/labs";
import type { TaskClockJson as TaskClock } from "@/db/schema";
import { requireUser } from "@/server/session";

const SessionId = z.uuid();

/**
 * Prepare: checks the attempt allowance and capacity, records the attempt and asks the controller to boot its
 * clusters. The clock does not start yet: the learner presses Start on the prepare screen.
 */
export async function startMockAction(form: FormData): Promise<void> {
  const mockId = z.string().min(1).max(64).parse(form.get("mock"));
  const mode = z.enum(MOCK_MODES).catch("exam").parse(form.get("mode"));
  const user = await requireUser(`/mocks/${mockId}`);
  const mock = await getMock(mockId);
  if (!mock || !canOpenMock(mock, user)) redirect("/mocks");
  await prepareMock(user.id, mock, mode);
}

/**
 * Configurable mock exam: draws the tasks for the learner's settings from the cert's pool, stores the exam, then
 * prepares it like any mock (allowance, capacity, boot).
 */
export async function startCustomMockAction(form: FormData): Promise<void> {
  const certCode = z.string().regex(/^[A-Z][A-Z0-9]{1,7}$/).parse(String(form.get("cert") ?? "").toUpperCase());
  const back = `/mocks/custom/${certCode.toLowerCase()}`;
  const user = await requireUser(back);
  const cert = certForMock((await getCatalog()).certs.get(certCode));
  if (!cert) redirect("/mocks");
  let raw: unknown = {};
  try {
    raw = JSON.parse(String(form.get("config") ?? "{}"));
  } catch {
    // Bad input: the cert's defaults.
  }
  const config = parseMockConfig(raw, cert);
  // Check the allowance and capacity before writing an exam that could not start.
  const [used, usage, capacity] = await Promise.all([getMockAttemptsUsed(user.id), getUsage(user.id), getCapacity()]);
  const block = mockBlockFor({ certCode: cert.code, capacityUnits: 1 }, config.mode, used, usage, capacity);
  if (block?.reason === "active-session") redirect(`/labs/sessions/${block.sessionId}`);
  if (block && block.reason !== "capacity") redirect(`${back}?blocked=${block.reason}&mode=${config.mode}`);
  const created = await createCustomMock(user.id, cert, config);
  if (!created.ok) redirect(`${back}?error=${created.error}`);
  await prepareMock(user.id, created.mock, config.mode);
}

async function prepareMock(userId: string, mock: LabRow, mode: MockMode): Promise<never> {
  const [used, usage, capacity] = await Promise.all([getMockAttemptsUsed(userId), getUsage(userId), getCapacity()]);
  const block = mockBlockFor(mock, mode, used, usage, capacity);
  // The lab session page sends a mock attempt on to the mock player.
  if (block?.reason === "active-session") redirect(`/labs/sessions/${block.sessionId}`);
  if (block && block.reason !== "capacity") redirect(`/mocks/${mock.id}?blocked=${block.reason}&mode=${mode}`);

  let result: StartOrQueue;
  try {
    result = await startOrQueue(userId, mock, mode);
  } catch {
    // The one-active-session index: another tab started a lab or mock a moment ago.
    redirect("/mocks");
  }
  if ("queued" in result) redirect(`/mocks/${mock.id}?mode=${mode}`);
  const sessionId = result.started;
  try {
    await callController(`/sessions/${sessionId}/provision`, { timeoutMs: 10_000 });
  } catch (err) {
    await getDb()
      .update(labSession)
      .set({ status: "failed", endedAt: new Date(), statusMessage: (err as Error).message })
      .where(eq(labSession.id, sessionId));
  }
  redirect(`/mocks/attempts/${sessionId}`);
}

export type BeginState = { ok: true; expiresAt: string; startedAt: string; taskClock: TaskClock | null } | { ok: false; error: string };

/** Start: the clusters are ready; the exam clock starts now and the terminal opens. */
export async function beginMockAction(sessionId: string): Promise<BeginState> {
  const id = SessionId.parse(sessionId);
  const user = await requireUser(`/mocks/attempts/${id}`);
  const [row] = await getDb()
    .update(labSession)
    .set({
      startedAt: sql`now()`,
      expiresAt: sql`now() + make_interval(mins => ${labSession.minutes})`,
      statusMessage: "Exam started",
      // Exams with a clock per task start the first task's clock now (ignored by the others).
      taskClock: sql`jsonb_build_object('index', 0, 'openedAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'locked', '[]'::jsonb)`,
    })
    .where(
      and(
        eq(labSession.id, id),
        eq(labSession.userId, user.id),
        eq(labSession.status, "ready"),
        isNull(labSession.startedAt),
        sql`${labSession.mode} <> 'lab'`,
        sql`${labSession.expiresAt} > now()`,
      ),
    )
    .returning({ expiresAt: labSession.expiresAt, startedAt: labSession.startedAt, taskClock: labSession.taskClock });
  if (!row?.expiresAt || !row.startedAt) {
    const s = await getSession(id, user.id);
    if (s?.startedAt && s.expiresAt) return { ok: true, expiresAt: s.expiresAt.toISOString(), startedAt: s.startedAt.toISOString(), taskClock: s.taskClock ?? null };
    return { ok: false, error: "This attempt cannot start: it is not ready, or its start window has passed." };
  }
  return { ok: true, expiresAt: row.expiresAt.toISOString(), startedAt: row.startedAt.toISOString(), taskClock: row.taskClock ?? null };
}

export type TaskCheckState = { ok: true; progress: CheckProgress } | { ok: false; error: string };

/**
 * Practice mode only: asks the controller to grade one task now; the player follows the run through
 * /api/labs/sessions/<id>/check. The controller refuses it in exam mode.
 */
export async function checkMockTaskAction(sessionId: string, taskId: string): Promise<TaskCheckState> {
  const id = SessionId.parse(sessionId);
  const task = z.string().min(1).max(64).parse(taskId);
  const user = await requireUser(`/mocks/attempts/${id}`);
  const session = await getSession(id, user.id);
  if (!session || session.status !== "ready" || !session.startedAt) return { ok: false, error: "This attempt is not running." };
  if (session.mode !== "practice") return { ok: false, error: "Exam mode gives no feedback until the end." };
  try {
    const out = await callController<{ progress: CheckProgress }>(`/sessions/${id}/check?task=${encodeURIComponent(task)}`, { timeoutMs: 15_000 });
    return { ok: true, progress: publicProgress(out.progress) };
  } catch (err) {
    return { ok: false, error: err instanceof ControllerError ? err.message : "Checking failed. Try again." };
  }
}

/**
 * Submit (or time up): the controller freezes the terminal, grades every task and deletes the clusters, in the
 * background. The player shows "Grading" meanwhile and opens the results when the attempt has ended.
 */
export async function submitMockAction(form: FormData): Promise<void> {
  const id = SessionId.parse(form.get("session"));
  const user = await requireUser(`/mocks/attempts/${id}`);
  const session = await getSession(id, user.id);
  if (!session || session.mode === "lab") redirect("/mocks");
  try {
    await callController(`/sessions/${id}/finish`, { timeoutMs: 15_000 });
  } catch (err) {
    // The controller is gone: end the row so the learner is not stuck; the sweeper removes leftovers later.
    await getDb()
      .update(labSession)
      .set({ status: "finished", endedAt: new Date(), statusMessage: (err as Error).message })
      .where(and(eq(labSession.id, id), sql`${labSession.status} in ('requested', 'booting', 'ready')`));
  }
  revalidatePath("/mocks");
  // The attempt page shows the grading and moves on to the results by itself.
  redirect(`/mocks/attempts/${id}`);
}

export type LockState = { ok: true; taskClock: TaskClock; done: boolean } | { ok: false; error: string };

/**
 * Exams with a clock per task: closes the task on screen (its clock ran out, or the learner moved on). The task is
 * graded as it is now and keeps that grade; the next task's clock starts. Locking the last task submits the exam.
 */
export async function lockMockTaskAction(sessionId: string, taskId: string): Promise<LockState> {
  const id = SessionId.parse(sessionId);
  const task = z.string().min(1).max(64).parse(taskId);
  const user = await requireUser(`/mocks/attempts/${id}`);
  const session = await getSession(id, user.id);
  if (!session || session.status !== "ready" || !session.startedAt || session.endingAt) return { ok: false, error: "This attempt is not running." };
  const mock = await getMock(session.labId);
  if (!mock || mock.examConfig?.timeMode !== "per-task") return { ok: false, error: "This exam has one clock for all tasks." };
  const clock = session.taskClock ?? { index: 0, openedAt: session.startedAt.toISOString(), locked: [] };
  const current = mock.tasks[clock.index];
  // Pressed twice, or from a stale tab: the task is already closed, so report where things stand.
  if (!current || current.id !== task || clock.locked.includes(task)) return { ok: true, taskClock: clock, done: clock.index >= mock.tasks.length };
  const next: TaskClock = { index: clock.index + 1, openedAt: new Date().toISOString(), locked: [...clock.locked, task] };
  const [updated] = await getDb()
    .update(labSession)
    .set({ taskClock: next })
    .where(and(eq(labSession.id, id), sql`coalesce(${labSession.taskClock}->>'index', '0')::int = ${clock.index}`))
    .returning({ id: labSession.id });
  if (!updated) {
    const fresh = await getSession(id, user.id);
    return { ok: true, taskClock: fresh?.taskClock ?? clock, done: (fresh?.taskClock?.index ?? 0) >= mock.tasks.length };
  }
  try {
    await callController(`/sessions/${id}/lock?task=${encodeURIComponent(task)}`, { timeoutMs: 10_000 });
  } catch {
    // The grade falls back to the final grading for this task; the exam goes on.
  }
  return { ok: true, taskClock: next, done: next.index >= mock.tasks.length };
}

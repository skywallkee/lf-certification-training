"use client";

import { useState, type ReactNode } from "react";
import { CheckCircle2, ChevronLeft, ChevronRight, CircleDashed, Copy, Flag, Lightbulb, Loader2, XCircle } from "lucide-react";
import type { CheckProgress, CheckResult } from "@lfct/labs/status";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { en } from "@/messages/en";
import { CopyCode } from "@/components/copy-code";
import type { PlayerTask } from "./lab-player";

type TaskState = "passed" | "failed" | "unchecked" | "checking";

/**
 * One exercise at a time, as in the exams: a numbered navigator with each exercise's state and flag, the
 * current exercise with its cluster context, checks and hints, and Previous/Next. The player owns the
 * current exercise and the flags and saves them on the server, so a refresh resumes at the same place.
 */
export function ExercisePanel(props: {
  sessionId: string;
  tasks: PlayerTask[];
  bodies: Record<string, ReactNode>;
  states: Record<string, TaskState | undefined>;
  results: CheckResult[];
  /** Checks that are not true yet and are still being tried while a check runs. */
  waiting?: CheckProgress["waiting"];
  hints: Record<string, string[]>;
  multiCluster: boolean;
  canAct: boolean;
  onShowHint: (taskId: string) => void;
  /** The exercise on screen and the flagged ones: the player owns them and saves them for resuming. */
  current: number;
  flags: string[];
  onCurrentChange: (index: number) => void;
  onFlagsChange: (taskIds: string[]) => void;
  /** Extra controls under the current exercise, such as practice mode's Check button. */
  renderActions?: (task: PlayerTask) => ReactNode;
  /** Exam mode: no pass/fail states anywhere (there is no feedback until the end). */
  hideStates?: boolean;
  /** Word for one task in the navigator and headings: "Exercise" (labs) or "Task" (mock exams). */
  noun?: string;
  /**
   * Mock exams with a clock per task: only this task can be open. Earlier tasks are closed and later ones not open
   * yet; `footer` replaces Previous and Next.
   */
  lockedTo?: number;
  footer?: ReactNode;
}) {
  const { tasks, flags } = props;
  const rawCurrent = props.lockedTo ?? props.current;
  const noun = props.noun ?? "Exercise";
  const current = Math.min(Math.max(0, rawCurrent), tasks.length - 1);
  const setCurrent = (next: number | ((c: number) => number)) => props.onCurrentChange(typeof next === "function" ? next(current) : next);
  const [copied, setCopied] = useState(false);

  const task = tasks[current]!;
  const flagged = flags.includes(task.id);
  const results = props.results.filter((r) => r.taskId === task.id);
  const waiting = (props.waiting ?? []).filter((w) => w.taskId === task.id);
  const shown = props.hints[task.id] ?? [];
  const contextCommand = `kubectl config use-context ${task.cluster}`;
  const unsolved = tasks.filter((t) => props.states[t.id] !== "passed").length;

  const toggleFlag = () => props.onFlagsChange(flags.includes(task.id) ? flags.filter((x) => x !== task.id) : [...flags, task.id]);
  const copyContext = async () => {
    await navigator.clipboard.writeText(contextCommand).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <nav aria-label={`${noun}s`}>
        <ol className="flex flex-wrap gap-1.5">
          {tasks.map((t, i) => {
            const st = props.states[t.id] ?? "unchecked";
            const isFlagged = flags.includes(t.id);
            const closed = props.lockedTo !== undefined && i !== props.lockedTo;
            const label = closed
              ? `${noun} ${i + 1}: ${i < props.lockedTo! ? "closed" : "not open yet"}`
              : `${noun} ${i + 1}: ${t.title}. ${stateLabel(st)}${isFlagged ? ", flagged" : ""}`;
            return (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => setCurrent(i)}
                  disabled={closed}
                  aria-current={i === current ? "step" : undefined}
                  aria-label={label}
                  title={label}
                  className={cn(
                    "relative inline-flex size-9 items-center justify-center rounded-md border text-sm font-semibold transition-colors",
                    i === current ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
                    i !== current && st === "passed" && "border-success text-success",
                    i !== current && st === "failed" && "border-destructive/60",
                    closed && "cursor-not-allowed opacity-50 hover:bg-card",
                  )}
                >
                  {i + 1}
                  {isFlagged ? (
                    <Flag aria-hidden="true" className="absolute -right-1.5 -top-1.5 size-3.5 fill-warning text-warning" />
                  ) : st === "passed" ? (
                    <CheckCircle2 aria-hidden="true" className="absolute -right-1.5 -top-1.5 size-3.5 rounded-full bg-card text-success" />
                  ) : null}
                </button>
              </li>
            );
          })}
        </ol>
        <p className="mt-2 text-[13px] text-muted-foreground">
          {props.hideStates
            ? `${tasks.length} ${noun.toLowerCase()}s`
            : unsolved === 0
              ? `Every ${noun.toLowerCase()} passed its checks.`
              : `${unsolved} of ${tasks.length} not passed yet`}
          {flags.length > 0 ? ` · ${flags.length} flagged` : ""}
        </p>
      </nav>

      <article aria-labelledby="exercise-title" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">
              {noun} {current + 1} of {tasks.length} · {task.weight}%
            </p>
            <h2 id="exercise-title" className="text-lg font-semibold">
              {task.title}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {props.hideStates ? null : <TaskChip state={props.states[task.id] ?? "unchecked"} />}
            <Button type="button" size="sm" variant="outline" aria-pressed={flagged} onClick={toggleFlag}>
              <Flag aria-hidden="true" className={cn(flagged && "fill-warning text-warning")} />
              Flag for later
            </Button>
          </div>
        </div>

        {props.multiCluster ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary-soft px-3 py-2 text-sm">
            <span>
              Cluster <strong>{task.cluster}</strong>. Switch first: <CopyCode className="font-mono text-[13px]">{contextCommand}</CopyCode>
            </span>
            <Button type="button" size="sm" variant="ghost" onClick={copyContext} aria-label={`Copy ${contextCommand}`}>
              <Copy aria-hidden="true" />
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        ) : null}

        <div className="text-[15px]">{props.bodies[task.id]}</div>

        {results.length + waiting.length > 0 ? (
          <ul className="flex flex-col gap-1.5" aria-label={`Checks for ${noun.toLowerCase()} ${current + 1}`}>
            {results.map((r) => (
              <li key={r.checkId} className="flex items-start gap-2 text-sm">
                {r.passed ? (
                  <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
                ) : (
                  <XCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
                )}
                <span>
                  <span className="sr-only">{r.passed ? "Passed: " : "Failed: "}</span>
                  {r.guard && !r.passed ? <span className="font-medium">This voids the task: </span> : null}
                  {r.message}
                </span>
              </li>
            ))}
            {waiting.map((w) => (
              <li key={w.checkId} className="flex items-start gap-2 text-sm">
                <Loader2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" />
                <span>
                  {w.message ? `${w.message} ` : null}
                  <span className="text-muted-foreground">{en.labs.checkStillTrying(w.secondsLeft)}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : null}

        {props.states[task.id] === "checking" && waiting.length === 0 ? (
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <Loader2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 animate-spin motion-reduce:animate-none" />
            {en.labs.checkTaskRunning}
          </p>
        ) : null}

        {props.renderActions?.(task)}

        {task.hintsTotal > 0 ? (
          <div>
            {shown.length > 0 ? (
              <ol className="mb-2 flex flex-col gap-1.5">
                {shown.map((h, j) => (
                  <li key={j} className="flex items-start gap-2 rounded-md bg-primary-soft px-3 py-2 text-sm">
                    <Lightbulb aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      <span className="font-semibold">Hint {j + 1}: </span>
                      <InlineCode text={h} />
                    </span>
                  </li>
                ))}
              </ol>
            ) : null}
            {shown.length < task.hintsTotal ? (
              <Button type="button" size="sm" variant="ghost" disabled={!props.canAct} onClick={() => props.onShowHint(task.id)}>
                <Lightbulb aria-hidden="true" />
                Show hint {shown.length + 1} of {task.hintsTotal}
              </Button>
            ) : null}
          </div>
        ) : null}
      </article>

      {props.footer !== undefined ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">{props.footer}</div>
      ) : (
      <div className="flex items-center justify-between gap-2 border-t pt-3">
        <Button type="button" size="sm" variant="outline" disabled={current === 0} onClick={() => setCurrent((c) => Math.max(0, c - 1))}>
          <ChevronLeft aria-hidden="true" />
          Previous
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={current === tasks.length - 1}
          onClick={() => setCurrent((c) => Math.min(tasks.length - 1, c + 1))}
        >
          Next
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
      )}
    </div>
  );
}

function stateLabel(state: TaskState): string {
  return { passed: "Passed", failed: "Not yet", unchecked: "Not checked", checking: "Checking" }[state];
}

function TaskChip({ state }: { state: TaskState }) {
  const map = {
    passed: { cls: "bg-success-soft text-success", Icon: CheckCircle2 },
    failed: { cls: "bg-destructive-soft text-destructive", Icon: XCircle },
    unchecked: { cls: "bg-muted text-muted-foreground", Icon: CircleDashed },
    checking: { cls: "bg-primary-soft text-primary", Icon: Loader2 },
  }[state];
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold", map.cls)}>
      <map.Icon aria-hidden="true" className={cn("size-3.5", state === "checking" && "animate-spin motion-reduce:animate-none")} />
      {stateLabel(state)}
    </span>
  );
}

/** Hints are short plain text where `backticks` mark values and commands: those copy when clicked. */
function InlineCode({ text }: { text: string }) {
  const parts = text.split(/`([^`]+)`/);
  return (
    <>
      {parts.map((part, i) => (i % 2 === 1 ? <CopyCode key={i} className="copy-code-plain">{part}</CopyCode> : part))}
    </>
  );
}

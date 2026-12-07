"use client";

import { useEffect, useMemo, useState } from "react";
import { Clock, Gauge, Layers, Play, RotateCcw, Settings2 } from "lucide-react";
import {
  MAX_EXAM_MINUTES,
  MAX_TASK_MINUTES,
  MAX_TASKS,
  MIN_EXAM_MINUTES,
  MIN_TASK_MINUTES,
  UNLIMITED_MINUTES,
  defaultMockConfig,
  domainQuota,
  examMinutes,
  parseMockConfig,
  poolCounts,
  type CertForMock,
  type DifficultyChoice,
  type MockExamConfig,
  type PoolTask,
  type TimeMode,
} from "@lfct/curriculum/custom-mock";
import { startCustomMockAction } from "@/app/actions/mocks";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/field";
import { cn } from "@/lib/utils";

export interface ModeInfo {
  mode: "exam" | "practice";
  left: string;
  /** Why this mode cannot start now (its allowance is used up), or null. */
  blocked: string | null;
}

const storageKey = (cert: string) => `lfct:custom-mock:${cert}`;

/**
 * The setup screen of a configurable mock exam: time, difficulty, domains and their weights, task count, mode and a
 * few extras, with a live preview of what the draw will give from the pool. The settings are kept in this browser
 * for next time; the server cleans them again before it draws.
 */
export function CustomMockSetup(props: {
  cert: CertForMock;
  pool: PoolTask[];
  passPercent: number;
  modes: ModeInfo[];
  /** Settings of an earlier exam to start from ("New exam with these settings"). */
  initial?: MockExamConfig | null;
  /** A capacity or controller message to show by the Start button. */
  notice?: string | null;
}) {
  const defaults = useMemo(() => defaultMockConfig(props.cert), [props.cert]);
  const [config, setConfig] = useState<MockExamConfig>(props.initial ?? defaults);
  const [loaded, setLoaded] = useState(Boolean(props.initial));

  // Settings from the last visit, unless the page was opened from an earlier exam.
  useEffect(() => {
    if (loaded) return;
    try {
      const saved = window.localStorage.getItem(storageKey(props.cert.code));
      if (saved) setConfig(parseMockConfig(JSON.parse(saved), props.cert));
    } catch {
      // Private mode or bad JSON: keep the defaults.
    }
    setLoaded(true);
  }, [loaded, props.cert]);
  useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(storageKey(props.cert.code), JSON.stringify(config));
    } catch {
      // Storage full or blocked: nothing to do.
    }
  }, [config, loaded, props.cert.code]);

  const set = (patch: Partial<MockExamConfig>) => setConfig((c) => ({ ...c, ...patch }));
  const setWeight = (key: string, weight: number) => setConfig((c) => ({ ...c, weights: { ...c.weights, [key]: Math.max(0, Math.min(100, Math.round(weight))) } }));

  const counts = useMemo(() => poolCounts(props.pool, config.difficulty), [props.pool, config.difficulty]);
  const domains = props.cert.domains;
  const on = domains.filter((d) => (config.weights[d.key] ?? 0) > 0);
  const quota = domainQuota(
    on.map((d) => ({ key: d.key, weight: config.weights[d.key] ?? 0 })),
    counts,
    config.taskCount,
  );
  const planned = [...quota.values()].reduce((a, b) => a + b, 0);
  const totalWeight = on.reduce((n, d) => n + (config.weights[d.key] ?? 0), 0);
  const minutes = examMinutes(config, Math.max(1, planned));
  const modeInfo = props.modes.find((m) => m.mode === config.mode);
  const canStart = planned > 0 && !modeInfo?.blocked;

  const difficultyCount = (d: DifficultyChoice) => [...poolCounts(props.pool, d).values()].reduce((a, b) => a + b, 0);

  const presets: { label: string; apply: () => void }[] = [
    { label: "Exam-like", apply: () => setConfig({ ...defaults, mode: config.mode }) },
    {
      label: "Quick round",
      apply: () => setConfig({ ...defaults, mode: config.mode, taskCount: 6, minutes: 45, minutesPerTask: 7 }),
    },
    { label: "Hard mode", apply: () => setConfig({ ...defaults, mode: config.mode, difficulty: "difficult" }) },
    {
      label: "Per-task sprint",
      apply: () => setConfig({ ...defaults, mode: config.mode, timeMode: "per-task", minutesPerTask: 6, taskCount: 10 }),
    },
  ];

  return (
    <form action={startCustomMockAction} className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <input type="hidden" name="cert" value={props.cert.code} />
      <input type="hidden" name="config" value={JSON.stringify(config)} />
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Presets">
          <span className="text-sm font-semibold">Presets:</span>
          {presets.map((p) => (
            <Button key={p.label} type="button" size="sm" variant="outline" onClick={p.apply}>
              {p.label}
            </Button>
          ))}
        </div>

        <Card aria-labelledby="time">
          <CardTitle id="time" className="flex items-center gap-2">
            <Clock aria-hidden="true" className="size-4 text-primary" /> Time
          </CardTitle>
          <fieldset className="mt-3 grid gap-2 sm:grid-cols-3">
            <legend className="sr-only">How the exam is timed</legend>
            {(
              [
                ["exam", "Whole exam", "One clock for all tasks, as in the real exam."],
                ["per-task", "Per task", "Each task has its own clock. When it runs out the task closes and the next one opens."],
                ["unlimited", "Unlimited", `No clock. The clusters still close after ${UNLIMITED_MINUTES / 60} hours.`],
              ] as [TimeMode, string, string][]
            ).map(([value, label, hint]) => (
              <Choice key={value} name="timeMode" checked={config.timeMode === value} onChange={() => set({ timeMode: value })} label={label} hint={hint} />
            ))}
          </fieldset>
          {config.timeMode === "exam" ? (
            <NumberSlider
              id="minutes"
              label="Exam length"
              unit="minutes"
              min={MIN_EXAM_MINUTES}
              max={MAX_EXAM_MINUTES}
              step={5}
              value={config.minutes}
              onChange={(minutes) => set({ minutes })}
              note={`The real ${props.cert.code} exam: ${defaults.minutes} minutes for about ${defaults.taskCount} tasks.`}
            />
          ) : config.timeMode === "per-task" ? (
            <NumberSlider
              id="per-task"
              label="Time per task"
              unit="minutes"
              min={MIN_TASK_MINUTES}
              max={MAX_TASK_MINUTES}
              step={1}
              value={config.minutesPerTask}
              onChange={(minutesPerTask) => set({ minutesPerTask })}
              note={`About ${defaults.minutesPerTask} minutes per task in the real exam. ${planned} tasks: ${minutes} minutes in all.`}
            />
          ) : null}
        </Card>

        <Card aria-labelledby="difficulty">
          <CardTitle id="difficulty" className="flex items-center gap-2">
            <Gauge aria-hidden="true" className="size-4 text-primary" /> Difficulty
          </CardTitle>
          <fieldset className="mt-3 grid gap-2 sm:grid-cols-3">
            <legend className="sr-only">Task difficulty</legend>
            {(
              [
                ["normal", "Normal", "Exam-like tasks."],
                ["difficult", "Difficult", "A step harder than the exam: more parts, more to find out."],
                ["mixed", "Mixed", "Both, in the proportions the pool has."],
              ] as [DifficultyChoice, string, string][]
            ).map(([value, label, hint]) => (
              <Choice
                key={value}
                name="difficulty"
                checked={config.difficulty === value}
                onChange={() => set({ difficulty: value })}
                label={`${label} · ${difficultyCount(value)} tasks`}
                hint={hint}
              />
            ))}
          </fieldset>
        </Card>

        <Card aria-labelledby="domains">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle id="domains" className="flex items-center gap-2">
              <Layers aria-hidden="true" className="size-4 text-primary" /> Domains and weights
            </CardTitle>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => set({ weights: defaults.weights })}>
                <RotateCcw aria-hidden="true" /> Exam weights
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => set({ weights: Object.fromEntries(domains.map((d) => [d.key, 1])) })}>
                Equal weights
              </Button>
            </div>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Weights decide how the tasks split over the domains. Turn a domain off to leave it out, or keep one on to drill it.
          </p>
          <table className="mt-3 w-full text-left text-sm">
            <thead className="text-muted-foreground">
              <tr>
                <th scope="col" className="py-2 font-semibold">Domain</th>
                <th scope="col" className="py-2 font-semibold">Weight</th>
                <th scope="col" className="py-2 text-right font-semibold">Tasks</th>
              </tr>
            </thead>
            <tbody>
              {domains.map((d) => {
                const w = config.weights[d.key] ?? 0;
                const share = totalWeight > 0 && w > 0 ? Math.round((w / totalWeight) * 100) : 0;
                const inPool = counts.get(d.key) ?? 0;
                return (
                  <tr key={d.key} className="border-t align-middle">
                    <td className="py-2 pr-3">
                      <label className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={w > 0}
                          onChange={(e) => setWeight(d.key, e.target.checked ? (defaults.weights[d.key] ?? 10) || 10 : 0)}
                          className="mt-1 accent-[var(--primary)]"
                        />
                        <span>
                          <span className="font-medium">{d.name}</span>
                          <span className="block text-[13px] text-muted-foreground">
                            Exam {d.weight}% · {inPool} in the pool ·{" "}
                            <button
                              type="button"
                              className="underline underline-offset-2"
                              onClick={() => set({ weights: Object.fromEntries(domains.map((x) => [x.key, x.key === d.key ? 100 : 0])) })}
                            >
                              only this
                            </button>
                          </span>
                        </span>
                      </label>
                    </td>
                    <td className="py-2 pr-3">
                      <div className="flex items-center gap-2">
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={w}
                          aria-label={`${d.name} weight`}
                          onChange={(e) => setWeight(d.key, Number(e.target.value))}
                          className="w-28 accent-[var(--primary)]"
                        />
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={w}
                          aria-label={`${d.name} weight, number`}
                          onChange={(e) => setWeight(d.key, Number(e.target.value))}
                          className="min-h-9 w-16 px-2"
                        />
                        <span className="w-10 text-[13px] text-muted-foreground">{share}%</span>
                      </div>
                    </td>
                    <td className="py-2 text-right font-semibold tabular-nums">{quota.get(d.key) ?? 0}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>

        <Card aria-labelledby="more">
          <CardTitle id="more" className="flex items-center gap-2">
            <Settings2 aria-hidden="true" className="size-4 text-primary" /> Tasks and extras
          </CardTitle>
          <NumberSlider
            id="count"
            label="Number of tasks"
            unit="tasks"
            min={1}
            max={MAX_TASKS}
            step={1}
            value={config.taskCount}
            onChange={(taskCount) => set({ taskCount })}
            note={`The real exam has about ${defaults.taskCount}.`}
          />
          <fieldset className="mt-4 grid gap-2 sm:grid-cols-2">
            <legend className="mb-1 text-sm font-semibold">Mode</legend>
            {props.modes.map((m) => (
              <Choice
                key={m.mode}
                name="mode"
                checked={config.mode === m.mode}
                disabled={Boolean(m.blocked)}
                onChange={() => set({ mode: m.mode })}
                label={`${m.mode === "exam" ? "Exam mode" : "Practice mode"} · ${m.left}`}
                hint={m.blocked ?? (m.mode === "exam" ? "No feedback until you submit, as in the exam." : "A Check button on every task.")}
              />
            ))}
          </fieldset>
          <div className="mt-4 flex flex-col gap-3">
            <Toggle checked={config.hints} onChange={(hints) => set({ hints })} label="Allow hints" hint="Tasks that have hints show them on request. Hints you open are noted in your results." />
            <Toggle
              checked={config.freshFirst}
              onChange={(freshFirst) => set({ freshFirst })}
              label="New tasks first"
              hint="Prefer tasks you have not had in an earlier mock exam."
            />
            <Toggle
              checked={config.order === "by-domain"}
              onChange={(v) => set({ order: v ? "by-domain" : "shuffled" })}
              label="Group tasks by domain"
              hint="Off: tasks come in a random order, as in the exam."
            />
          </div>
        </Card>
      </div>

      <aside className="lg:sticky lg:top-4 lg:self-start">
        <Card aria-labelledby="summary" className="flex flex-col gap-3">
          <CardTitle id="summary">Your exam</CardTitle>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Tasks</dt>
            <dd className="font-semibold">{planned}</dd>
            <dt className="text-muted-foreground">Time</dt>
            <dd className="font-semibold">
              {config.timeMode === "unlimited" ? "No limit" : config.timeMode === "per-task" ? `${config.minutesPerTask} min per task (${minutes} min)` : `${config.minutes} min`}
            </dd>
            <dt className="text-muted-foreground">Difficulty</dt>
            <dd className="font-semibold capitalize">{config.difficulty}</dd>
            <dt className="text-muted-foreground">Domains</dt>
            <dd className="font-semibold">{on.length === domains.length ? "All" : on.length === 0 ? "None" : on.map((d) => d.name).join(", ")}</dd>
            <dt className="text-muted-foreground">Pass mark</dt>
            <dd className="font-semibold">{props.passPercent}%</dd>
          </dl>
          {planned < config.taskCount ? (
            <p role="status" className="rounded-md bg-warning-soft px-3 py-2 text-sm">
              {planned === 0
                ? "The pool has no task for these settings yet. Pick another difficulty or more domains."
                : `The pool has ${planned} matching task${planned === 1 ? "" : "s"} for these settings, so the exam will have ${planned}.`}
            </p>
          ) : null}
          <Button type="submit" disabled={!canStart}>
            <Play aria-hidden="true" /> Prepare the exam
          </Button>
          <p className="text-[13px] text-muted-foreground">The clusters start first. The clock starts only when you press Start, and nothing counts until then.</p>
          {props.notice ? <p className="rounded-md bg-warning-soft px-3 py-2 text-sm">{props.notice}</p> : null}
        </Card>
      </aside>
    </form>
  );
}

function Choice(props: { name: string; checked: boolean; disabled?: boolean; onChange: () => void; label: string; hint: string }) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-md border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary-soft",
        props.disabled && "cursor-not-allowed opacity-60",
      )}
    >
      <input type="radio" name={`ui-${props.name}`} checked={props.checked} disabled={props.disabled} onChange={props.onChange} className="mt-1 accent-[var(--primary)]" />
      <span className="flex flex-col gap-0.5">
        <span className="text-sm font-semibold">{props.label}</span>
        <span className="text-[13px] text-muted-foreground">{props.hint}</span>
      </span>
    </label>
  );
}

function Toggle(props: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} className="mt-1 accent-[var(--primary)]" />
      <span className="flex flex-col gap-0.5">
        <span className="text-sm font-semibold">{props.label}</span>
        <span className="text-[13px] text-muted-foreground">{props.hint}</span>
      </span>
    </label>
  );
}

function NumberSlider(props: { id: string; label: string; unit: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void; note: string }) {
  const clamp = (v: number) => Math.min(props.max, Math.max(props.min, Number.isFinite(v) ? Math.round(v) : props.min));
  return (
    <div className="mt-4 flex flex-col gap-1.5">
      <label htmlFor={props.id} className="text-sm font-semibold">
        {props.label}
      </label>
      <div className="flex items-center gap-3">
        <input
          type="range"
          min={props.min}
          max={props.max}
          step={props.step}
          value={props.value}
          aria-label={`${props.label} slider`}
          onChange={(e) => props.onChange(clamp(Number(e.target.value)))}
          className="w-full max-w-sm accent-[var(--primary)]"
        />
        <Input id={props.id} type="number" min={props.min} max={props.max} value={props.value} onChange={(e) => props.onChange(clamp(Number(e.target.value)))} className="min-h-9 w-20 px-2" />
        <span className="text-sm text-muted-foreground">{props.unit}</span>
      </div>
      <p className="text-[13px] text-muted-foreground">{props.note}</p>
    </div>
  );
}

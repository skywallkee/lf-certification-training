/**
 * Configurable practical mock exams: the settings a learner picks on the setup screen, their defaults per cert, and
 * the draw of an attempt's tasks from the cert's pool. Pure functions with no Node or database imports, so the setup
 * screen in the browser, the server and the tests share them. Turning drawn tasks into an exam the lab controller
 * can boot is in custom-mock-assemble.ts.
 */
import { domainQuota, shuffle, type DomainWeight } from "./quiz-mock.ts";

export const TIME_MODES = ["exam", "per-task", "unlimited"] as const;
/** "exam": one clock for the whole exam. "per-task": every task has its own clock and locks when it runs out. "unlimited": no clock. */
export type TimeMode = (typeof TIME_MODES)[number];

export const DIFFICULTY_CHOICES = ["normal", "difficult", "mixed"] as const;
/** "normal": exam-like tasks. "difficult": a step harder than the exam. "mixed": both. */
export type DifficultyChoice = (typeof DIFFICULTY_CHOICES)[number];

export const TASK_ORDERS = ["shuffled", "by-domain"] as const;
export type TaskOrder = (typeof TASK_ORDERS)[number];

export const MOCK_ATTEMPT_MODES = ["exam", "practice"] as const;

/** An "unlimited" exam shows no clock, but its clusters still close after this long. */
export const UNLIMITED_MINUTES = 240;
export const MIN_EXAM_MINUTES = 10;
export const MAX_EXAM_MINUTES = 240;
export const MIN_TASK_MINUTES = 2;
export const MAX_TASK_MINUTES = 30;
export const MAX_TASKS = 25;
/** Tasks that need a cluster of their own; with the shared cluster that makes the three clusters a lab can boot. */
export const MAX_EXCLUSIVE_TASKS = 2;

export interface MockExamConfig {
  cert: string;
  /** "exam": no feedback until the end. "practice": a Check button per task. */
  mode: (typeof MOCK_ATTEMPT_MODES)[number];
  timeMode: TimeMode;
  /** The whole exam's clock, when timeMode is "exam". */
  minutes: number;
  /** Each task's clock, when timeMode is "per-task". */
  minutesPerTask: number;
  difficulty: DifficultyChoice;
  taskCount: number;
  /** Domain key → weight. 0 leaves the domain out; the rest share the tasks in proportion. */
  weights: Record<string, number>;
  /** Show the tasks' hints (using one is recorded on the results page). */
  hints: boolean;
  order: TaskOrder;
  /** Draw tasks this learner has not had in an earlier mock exam first. */
  freshFirst: boolean;
  /** Set on the stored exam: the learner it was put together for (only they can open it). */
  owner?: string;
}

/** The real exam's shape per cert: tasks per exam and pass mark. */
const EXAM_SHAPE: Record<string, { tasks: number; passPercent: number }> = {
  CKA: { tasks: 16, passPercent: 66 },
  CKAD: { tasks: 16, passPercent: 66 },
  CKS: { tasks: 16, passPercent: 67 },
};

export function examShape(cert: string): { tasks: number; passPercent: number } {
  return EXAM_SHAPE[cert] ?? { tasks: 15, passPercent: 66 };
}

export interface CertForMock {
  code: string;
  durationMinutes: number;
  domains: { key: string; name: string; weight: number }[];
}

/** The settings of the real exam: its task count, its length, its domain weights, normal tasks, one clock, exam mode. */
export function defaultMockConfig(cert: CertForMock): MockExamConfig {
  const shape = examShape(cert.code);
  return {
    cert: cert.code,
    mode: "exam",
    timeMode: "exam",
    minutes: cert.durationMinutes,
    minutesPerTask: Math.max(MIN_TASK_MINUTES, Math.round(cert.durationMinutes / shape.tasks)),
    difficulty: "normal",
    taskCount: shape.tasks,
    weights: Object.fromEntries(cert.domains.map((d) => [d.key, d.weight])),
    hints: false,
    order: "shuffled",
    freshFirst: true,
  };
}

const clampInt = (v: unknown, min: number, max: number, fallback: number) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);

/**
 * Cleans untrusted settings (a form, localStorage) against the cert: unknown domains dropped, numbers clamped, and
 * the cert's defaults wherever a value is missing or invalid. Never throws.
 */
export function parseMockConfig(raw: unknown, cert: CertForMock): MockExamConfig {
  const d = defaultMockConfig(cert);
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const rawWeights = o.weights && typeof o.weights === "object" ? (o.weights as Record<string, unknown>) : {};
  const weights = Object.fromEntries(cert.domains.map((dom) => [dom.key, clampInt(rawWeights[dom.key], 0, 100, d.weights[dom.key] ?? 0)]));
  return {
    cert: cert.code,
    mode: oneOf(o.mode, MOCK_ATTEMPT_MODES, d.mode),
    timeMode: oneOf(o.timeMode, TIME_MODES, d.timeMode),
    minutes: clampInt(o.minutes, MIN_EXAM_MINUTES, MAX_EXAM_MINUTES, d.minutes),
    minutesPerTask: clampInt(o.minutesPerTask, MIN_TASK_MINUTES, MAX_TASK_MINUTES, d.minutesPerTask),
    difficulty: oneOf(o.difficulty, DIFFICULTY_CHOICES, d.difficulty),
    taskCount: clampInt(o.taskCount, 1, MAX_TASKS, d.taskCount),
    weights,
    hints: typeof o.hints === "boolean" ? o.hints : o.hints === "on" || o.hints === "true",
    order: oneOf(o.order, TASK_ORDERS, d.order),
    freshFirst: typeof o.freshFirst === "boolean" ? o.freshFirst : o.freshFirst === undefined ? d.freshFirst : o.freshFirst === "on" || o.freshFirst === "true",
  };
}

/** The clock of an attempt in minutes: the session's length. Per-task: every task's clock end to end. */
export function examMinutes(config: Pick<MockExamConfig, "timeMode" | "minutes" | "minutesPerTask">, taskCount: number): number {
  if (config.timeMode === "unlimited") return UNLIMITED_MINUTES;
  if (config.timeMode === "per-task") return Math.min(MAX_EXAM_MINUTES, Math.max(MIN_EXAM_MINUTES, config.minutesPerTask * taskCount));
  return config.minutes;
}

/** What the draw needs to know about a pool task. */
export interface PoolTask {
  id: string;
  domain: string;
  difficulty: "normal" | "difficult";
  exclusive: boolean;
  minutes: number;
  cluster: { type: "k3s" | "kubeadm"; workers: number };
}

export function matchesDifficulty(t: Pick<PoolTask, "difficulty">, choice: DifficultyChoice): boolean {
  return choice === "mixed" || t.difficulty === choice;
}

/** Pool tasks per domain for the chosen difficulty: what the setup screen shows next to each domain. */
export function poolCounts(pool: readonly PoolTask[], difficulty: DifficultyChoice): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of pool) if (matchesDifficulty(t, difficulty)) out.set(t.domain, (out.get(t.domain) ?? 0) + 1);
  return out;
}

/** Room a cluster takes on the machine (as clusterUnits in content.ts): k3s node 1, kubeadm control plane 2, half a unit per worker. */
function units(spec: { type: "k3s" | "kubeadm"; workers: number }): number {
  return Math.ceil((spec.type === "kubeadm" ? 2 : 1) + spec.workers / 2);
}

/** The cluster that shared tasks run on: kubeadm if any of them needs it, with the most workers any of them needs. */
export function sharedClusterSpec(tasks: readonly Pick<PoolTask, "exclusive" | "cluster">[]): { type: "k3s" | "kubeadm"; workers: number } | null {
  const shared = tasks.filter((t) => !t.exclusive);
  if (shared.length === 0) return null;
  return {
    type: shared.some((t) => t.cluster.type === "kubeadm") ? "kubeadm" : "k3s",
    workers: Math.max(...shared.map((t) => t.cluster.workers)),
  };
}

/** The machine room an exam made of these tasks takes, in the units LAB_MAX_CLUSTERS counts. */
export function examUnits(tasks: readonly Pick<PoolTask, "exclusive" | "cluster">[]): number {
  const shared = sharedClusterSpec(tasks);
  return (shared ? units(shared) : 0) + tasks.filter((t) => t.exclusive).reduce((n, t) => n + units(t.cluster), 0);
}

export interface DrawResult<T> {
  tasks: T[];
  /** Tasks asked for but not found in the pool for these settings (0 when the pool had enough). */
  missing: number;
}

/**
 * The tasks of a new attempt: `taskCount` tasks of the chosen difficulty, split over the domains by weight (largest
 * remainder, capped at what each domain holds, the seats a short domain cannot fill passed on to the others), the
 * learner's unseen tasks first when freshFirst is on. At most MAX_EXCLUSIVE_TASKS tasks with a cluster of their own,
 * and never more machine room than `maxUnits`. Ordered shuffled, or by domain in curriculum order.
 */
export function drawMockTasks<T extends PoolTask>(opts: {
  pool: readonly T[];
  config: Pick<MockExamConfig, "taskCount" | "weights" | "difficulty" | "order" | "freshFirst">;
  /** Curriculum order of the cert's domains. */
  domainOrder: readonly string[];
  /** Task ids the learner had in earlier attempts. */
  seen?: ReadonlySet<string>;
  maxUnits?: number;
  random?: () => number;
}): DrawResult<T> {
  const random = opts.random ?? Math.random;
  const domains: DomainWeight[] = opts.domainOrder.map((key) => ({ key, weight: opts.config.weights[key] ?? 0 })).filter((d) => d.weight > 0);
  const candidates = opts.pool.filter((t) => matchesDifficulty(t, opts.config.difficulty) && domains.some((d) => d.key === t.domain));
  // Per domain: unseen first (when asked), each group in a random order.
  const ranked = new Map<string, T[]>();
  for (const d of domains) {
    const list = shuffle(
      candidates.filter((t) => t.domain === d.key),
      random,
    );
    ranked.set(d.key, opts.config.freshFirst ? [...list.filter((t) => !opts.seen?.has(t.id)), ...list.filter((t) => opts.seen?.has(t.id))] : list);
  }
  const picked: T[] = [];
  const fits = (t: T) => {
    if (!t.exclusive) return opts.maxUnits === undefined || examUnits([...picked, t]) <= opts.maxUnits;
    if (picked.filter((p) => p.exclusive).length >= MAX_EXCLUSIVE_TASKS) return false;
    return opts.maxUnits === undefined || examUnits([...picked, t]) <= opts.maxUnits;
  };
  // Rounds: split the seats still open by weight over what each domain can still give; a task that does not fit (a
  // third exclusive one, or too much room) is skipped, and its seat goes round again.
  for (let round = 0; round < 4 && picked.length < opts.config.taskCount; round++) {
    const takenIds = new Set(picked.map((p) => p.id));
    const available = new Map(domains.map((d) => [d.key, (ranked.get(d.key) ?? []).filter((t) => !takenIds.has(t.id)).length]));
    const quota = domainQuota(domains, available, opts.config.taskCount - picked.length);
    let added = 0;
    for (const d of domains) {
      let want = quota.get(d.key) ?? 0;
      for (const t of ranked.get(d.key) ?? []) {
        if (want === 0) break;
        if (takenIds.has(t.id) || !fits(t)) continue;
        picked.push(t);
        takenIds.add(t.id);
        want -= 1;
        added += 1;
      }
      // Tasks that never fit are dropped from the domain so the next round does not count them.
      ranked.set(
        d.key,
        (ranked.get(d.key) ?? []).filter((t) => takenIds.has(t.id) || fits(t)),
      );
    }
    if (added === 0) break;
  }
  const rank = (key: string) => opts.domainOrder.indexOf(key);
  const ordered = opts.config.order === "by-domain" ? [...picked].sort((a, b) => rank(a.domain) - rank(b.domain)) : shuffle(picked, random);
  return { tasks: ordered, missing: Math.max(0, opts.config.taskCount - picked.length) };
}

/** Task weights in percent from their points, adding up to exactly 100 (largest remainder, at least 1 each). */
export function percentWeights(points: readonly number[]): number[] {
  if (points.length === 0) return [];
  const total = points.reduce((a, b) => a + b, 0);
  const exact = points.map((p) => (p / total) * 100);
  const out = exact.map((e) => Math.max(1, Math.floor(e)));
  let left = 100 - out.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, rest: e - Math.floor(e) })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k]!.i]! += 1;
  // Rounding a tiny share up to 1 can overshoot: take it back from the largest weights.
  while (left < 0) {
    const i = out.indexOf(Math.max(...out));
    out[i]! -= 1;
    left += 1;
  }
  return out;
}

/** Short words for the settings, for the exam's title and the results page. */
export function describeMockConfig(config: MockExamConfig, domainNames: ReadonlyMap<string, string>, taskCount: number): string {
  const time =
    config.timeMode === "unlimited" ? "no time limit" : config.timeMode === "per-task" ? `${config.minutesPerTask} min per task` : `${config.minutes} min`;
  const on = Object.entries(config.weights).filter(([, w]) => w > 0);
  const scope = on.length === Object.keys(config.weights).length ? "all domains" : on.map(([k]) => domainNames.get(k) ?? k).join(", ");
  return `${taskCount} ${config.difficulty === "mixed" ? "mixed" : config.difficulty} tasks · ${time} · ${scope}`;
}
export { domainQuota } from "./quiz-mock.ts";

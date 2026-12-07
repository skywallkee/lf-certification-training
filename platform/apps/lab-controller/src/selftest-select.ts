/** Which labs a self-test run covers: by id, by changed file, and by shard. Kept apart from selftest.ts so tests can import it. */

export interface SelftestArgs {
  ids: string[];
  /** A file listing repository paths, one per line: only labs defined in one of them are tested. */
  filesFrom?: string;
  /** This run's share of the labs: shard `index` (from 1) of `total`. */
  shard?: { index: number; total: number };
  list: boolean;
  /** Print the cluster types the chosen labs boot (k3s, kubeadm), one per line, and stop: CI builds the kubeadm node image only when asked for. */
  clusterTypes: boolean;
  /** Clusters that may run at once, in capacity units (a k3s node is 1, a two-node kubeadm cluster 3). Default 1: one at a time. */
  units: number;
  /**
   * A file listing repository paths: only the labs defined in one of them have their wrong answers tested; the
   * others run their reference solutions only. CI passes the changed lab files when a pull request changes the lab
   * engine, so every lab still boots and passes while the slow wrong answers wait for the nightly run.
   */
  wrongFilesFrom?: string;
  /** Keep only the labs that boot a cluster of this type (k3s, kubeadm), plus those named by --wrong-files-from. */
  clusterType?: string;
  /**
   * Keep, for each cluster type, the cheapest lab that has wrong answers, plus those named by --wrong-files-from:
   * enough to show that a change to the self-test itself still boots, grades and rejects.
   */
  smoke: boolean;
}

export function parseSelftestArgs(argv: string[]): SelftestArgs {
  const args: SelftestArgs = { ids: [], list: false, clusterTypes: false, units: 1, smoke: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--list") args.list = true;
    else if (a === "--cluster-types") args.clusterTypes = true;
    else if (a === "--files-from") {
      const file = argv[++i];
      if (!file) throw new Error("--files-from needs a file");
      args.filesFrom = file;
    } else if (a === "--wrong-files-from") {
      const file = argv[++i];
      if (!file) throw new Error("--wrong-files-from needs a file");
      args.wrongFilesFrom = file;
    } else if (a === "--smoke") args.smoke = true;
    else if (a === "--cluster-type") {
      const type = argv[++i];
      if (!type) throw new Error("--cluster-type needs a type, for example kubeadm");
      args.clusterType = type;
    } else if (a === "--units") {
      const units = Number(argv[++i]);
      if (!Number.isInteger(units) || units < 1) throw new Error("--units needs a whole number of 1 or more");
      args.units = units;
    } else if (a === "--shard") {
      const m = /^(\d+)\/(\d+)$/.exec(argv[++i] ?? "");
      const index = Number(m?.[1]);
      const total = Number(m?.[2]);
      if (!m || index < 1 || index > total) throw new Error("--shard needs <index>/<total>, for example 2/4");
      args.shard = { index, total };
    } else if (a.startsWith("--")) throw new Error(`Unknown option ${a}`);
    else args.ids.push(a);
  }
  return args;
}

/** True when a lab's file is one of the repository paths listed (content/labs/cka/43-x.yaml, or a fixture under the curriculum package). */
export function labInFiles(lab: { file: string }, files: string[]): boolean {
  const tail = `/${lab.file.replace(/^test-fixtures\//, "")}`;
  return files.some((f) => f.trim() !== "" && `/${f.trim()}`.endsWith(tail));
}

/**
 * The labs to test, in a stable order. `files` are repository paths (content/labs/cka/43-x.yaml, or a fixture under
 * the curriculum package); a lab's own `file` is relative to its content root, with fixtures under "test-fixtures/".
 *
 * With `cost` (the lab's estimated seconds), shards are balanced: the costliest lab goes to the shard with the least
 * work so far, so that every job ends at about the same time. Without it, every n-th lab goes to the same shard.
 */
export function selectLabs<L extends { id: string; file: string }>(
  labs: L[],
  opts: { ids?: string[]; files?: string[]; shard?: { index: number; total: number }; cost?: (lab: L) => number },
): L[] {
  const files = opts.files?.map((f) => f.trim()).filter(Boolean);
  const chosen = labs
    .filter((l) => !opts.ids?.length || opts.ids.includes(l.id))
    .filter((l) => !files || labInFiles(l, files))
    .sort((a, b) => a.id.localeCompare(b.id));
  const shard = opts.shard;
  if (!shard) return chosen;
  if (!opts.cost) return chosen.filter((_, i) => i % shard.total === shard.index - 1);
  const cost = opts.cost;
  const load = Array.from({ length: shard.total }, () => 0);
  const mine = new Set<string>();
  // Costliest first; ties keep the id order, so every job computes the same split.
  for (const l of [...chosen].sort((a, b) => cost(b) - cost(a) || a.id.localeCompare(b.id))) {
    const target = load.indexOf(Math.min(...load));
    load[target]! += cost(l);
    if (target === shard.index - 1) mine.add(l.id);
  }
  return chosen.filter((l) => mine.has(l.id));
}

/**
 * Narrows the labs before they are split over shards: `clusterType` keeps the labs that boot such a cluster, `smoke`
 * keeps the cheapest lab with wrong answers per cluster type. Labs in `always` (the changed ones) are kept either way.
 */
export function narrowLabs<L extends { id: string; wrong: unknown[] }>(
  labs: L[],
  opts: { clusterType?: string; smoke?: boolean; types: (lab: L) => string[]; cost: (lab: L) => number; always?: (lab: L) => boolean },
): L[] {
  const always = opts.always ?? (() => false);
  let kept = labs;
  if (opts.clusterType) kept = kept.filter((l) => always(l) || opts.types(l).includes(opts.clusterType!));
  if (opts.smoke) {
    const picks = new Set<string>();
    for (const type of new Set(kept.flatMap(opts.types))) {
      const cheapest = kept
        .filter((l) => l.wrong.length > 0 && opts.types(l).includes(type))
        .sort((a, b) => opts.cost(a) - opts.cost(b) || a.id.localeCompare(b.id))[0];
      if (cheapest) picks.add(cheapest.id);
    }
    kept = kept.filter((l) => always(l) || picks.has(l.id));
  }
  return kept;
}

/**
 * The waiting time a wrong answer's check gets: about twice what the reference solution needed to pass that check,
 * never more than the check's own `wait`, and never under `floor` seconds. A check the solution passed at once still
 * gets the floor, so a wrong answer that is merely slow cannot slip through as rejected.
 */
export function wrongAnswerWait(declared: number, solutionSeconds: number | undefined, floor = 20): number {
  if (declared <= 0) return 0;
  if (solutionSeconds === undefined) return declared;
  return Math.min(declared, Math.max(floor, Math.ceil(solutionSeconds * 2 + 10)));
}

/**
 * Lets work run side by side while the units it takes fit in `capacity`. A job bigger than the whole capacity
 * runs alone. Jobs start in the order they asked, so a big one is not starved by small ones.
 */
export class UnitPool {
  private used = 0;
  private readonly queue: { units: number; start: () => void }[] = [];

  constructor(readonly capacity: number) {}

  async run<T>(units: number, job: () => Promise<T>): Promise<T> {
    const need = Math.min(Math.max(1, units), this.capacity);
    await new Promise<void>((start) => {
      this.queue.push({ units: need, start });
      this.next();
    });
    try {
      return await job();
    } finally {
      this.used -= need;
      this.next();
    }
  }

  private next() {
    while (this.queue.length > 0 && this.used + this.queue[0]!.units <= this.capacity) {
      const head = this.queue.shift()!;
      this.used += head.units;
      head.start();
    }
  }
}

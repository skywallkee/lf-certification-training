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
}

export function parseSelftestArgs(argv: string[]): SelftestArgs {
  const args: SelftestArgs = { ids: [], list: false, clusterTypes: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--list") args.list = true;
    else if (a === "--cluster-types") args.clusterTypes = true;
    else if (a === "--files-from") {
      const file = argv[++i];
      if (!file) throw new Error("--files-from needs a file");
      args.filesFrom = file;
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

/**
 * The labs to test, in a stable order. `files` are repository paths (content/labs/cka/43-x.yaml, or a fixture under
 * the curriculum package); a lab's own `file` is relative to its content root, with fixtures under "test-fixtures/".
 */
export function selectLabs<L extends { id: string; file: string }>(labs: L[], opts: { ids?: string[]; files?: string[]; shard?: { index: number; total: number } }): L[] {
  const files = opts.files?.map((f) => f.trim()).filter(Boolean);
  const inFiles = (l: L) => {
    const tail = `/${l.file.replace(/^test-fixtures\//, "")}`;
    return files!.some((f) => `/${f}`.endsWith(tail));
  };
  const chosen = labs
    .filter((l) => !opts.ids?.length || opts.ids.includes(l.id))
    .filter((l) => !files || inFiles(l))
    .sort((a, b) => a.id.localeCompare(b.id));
  const shard = opts.shard;
  return shard ? chosen.filter((_, i) => i % shard.total === shard.index - 1) : chosen;
}

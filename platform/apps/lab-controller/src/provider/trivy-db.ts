/**
 * The shared Trivy vulnerability database (ADR 0040). Trivy's database is about 150 MB to download and 2 GB on disk,
 * too big to put in every image or fetch in every session. The controller keeps one copy in the `lfct-trivy-db`
 * volume and mounts it read-only at /var/lib/trivy in the grader, the workstation and every kubeadm node of a lab
 * that uses Trivy. The images point Trivy at /var/lib/trivy/current and tell it never to update the database and to
 * keep its scan cache in memory, so that any number of scans read the same files at once.
 *
 * Layout of the volume: one folder per download (named by its Unix time) and a symlink `current` to the newest. A
 * refresh downloads into a new folder and then moves the link, so a scan that is running keeps its files.
 */

export const TRIVY_DB_VOLUME = "lfct-trivy-db";
/** Where labs see the volume. */
export const TRIVY_DB_MOUNT = "/var/lib/trivy";

type LabText = {
  setup?: string | null;
  workstationSetup?: string | null;
  scenario?: string | null;
  solution?: string | null;
  solutions?: unknown;
  wrong?: unknown;
  tasks?: unknown;
};

/**
 * Whether a lab uses Trivy: its setup, story, tasks, solutions or wrong answers name it. Mock exams assembled from
 * pool tasks carry their tasks' text, so they are covered too, and no lab needs a field for it.
 */
export function usesTrivy(lab: LabText): boolean {
  const text = [lab.setup, lab.workstationSetup, lab.scenario, lab.solution, JSON.stringify(lab.solutions ?? []), JSON.stringify(lab.wrong ?? []), JSON.stringify(lab.tasks ?? [])].join("\n");
  return /\btrivy\b/i.test(text);
}

/**
 * Shell for the helper container that fills the volume (mounted at /store): nothing when `current` is younger than
 * `maxAgeHours`; otherwise a fresh download, then `current` moves to it and older downloads are removed. Exits 0 when
 * the volume holds a usable database afterwards, and prints "stale" when a refresh failed but an older one is there.
 */
export function refreshScript(maxAgeHours: number): string {
  const minutes = Math.max(1, Math.round(maxAgeHours * 60));
  return [
    "set -u",
    "cd /store",
    'have() { [ -s current/db/trivy.db ] && [ -s current/db/metadata.json ]; }',
    `if have && [ -z "$(find current/ -maxdepth 0 -mmin +${minutes} 2>/dev/null)" ] && [ -n "$(find current/ -maxdepth 0 2>/dev/null)" ]; then echo fresh; exit 0; fi`,
    'new=".new-$$"',
    'rm -rf "$new"',
    // The image says "never update"; this one run is the update.
    'if TRIVY_SKIP_DB_UPDATE=false TRIVY_CACHE_DIR="/store/$new" trivy image --download-db-only --no-progress -q; then',
    '  ts=$(date +%s)',
    '  mv "$new" "$ts" && touch "$ts"',
    '  ln -sfn "$ts" current.tmp && mv -T current.tmp current',
    '  for d in [0-9]*; do [ "$d" = "$ts" ] || rm -rf "$d"; done',
    "  echo downloaded",
    "  exit 0",
    "fi",
    'rm -rf "$new"',
    "if have; then echo stale; exit 0; fi",
    'echo "could not download the Trivy vulnerability database" >&2',
    "exit 1",
  ].join("\n");
}

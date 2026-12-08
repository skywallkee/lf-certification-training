/**
 * The "Mock exams" entry of a cert page's Practise card. A cert has mock exams when it has fixed mocks
 * (practical or multiple-choice) OR a configurable mock exam, which draws its tasks from the cert's pool
 * (content/mocks/<cert>/tasks, ADR 0038). The configurable exam counts as one mock exam, as on /mocks.
 */
export interface PractiseMocksEntry {
  label: string;
  hint: string;
  off: boolean;
}

export function practiseMocksEntry(certCode: string, fixedMocks: number, poolTasks: number): PractiseMocksEntry {
  const count = fixedMocks + (poolTasks > 0 ? 1 : 0);
  if (count === 0) return { label: "Mock exams", hint: `No mock exams for ${certCode} yet`, off: true };
  return {
    label: `Mock exams (${count})`,
    hint: poolTasks > 0 ? `Timed, like the real exam · build your own from ${poolTasks} tasks` : "Timed, like the real exam",
    off: false,
  };
}

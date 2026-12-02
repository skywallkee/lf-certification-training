import { labSessionMinutes } from "@lfct/labs";

/** How lesson labs describe themselves: what the learner does, how hard it is, and the target time. */

export const LAB_TYPE_LABEL = { build: "Build", fix: "Fix", investigate: "Investigate" } as const;
export const LAB_TYPE_HINT = {
  build: "You create something that meets the goals.",
  fix: "Something is broken in the starting state. You find it and repair it.",
  investigate: "You find facts about the cluster and write them down.",
} as const;
export const LAB_LEVEL_LABEL: Record<number, string> = { 1: "Level 1 · warm-up", 2: "Level 2 · standard", 3: "Level 3 · challenge" };

interface LabFacts {
  labType: keyof typeof LAB_TYPE_LABEL | null;
  level: number | null;
  minutes: number;
}

/** "Build · Level 2 · standard · target 15 min": the short facts line of a lab card. */
export function labFacts(lab: LabFacts): string[] {
  return [
    ...(lab.labType ? [LAB_TYPE_LABEL[lab.labType]] : []),
    ...(lab.level && LAB_LEVEL_LABEL[lab.level] ? [LAB_LEVEL_LABEL[lab.level]!] : []),
    `target ${lab.minutes} min`,
  ];
}

/** "15 minutes is the target. The lab stays open for 30, so you can finish at your own pace." */
export function timeNote(targetMinutes: number): string {
  return `${targetMinutes} minutes is the target. The lab stays open for ${labSessionMinutes(targetMinutes)}, so you can finish at your own pace.`;
}

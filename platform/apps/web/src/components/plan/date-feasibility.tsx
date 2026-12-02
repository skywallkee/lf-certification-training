"use client";

import { formatLong, isIsoDate, type IsoDate } from "@/lib/dates";
import { assess, earliestExamDate, feasibilityNote, LEVEL_LABEL, type Level, type StudyTime } from "@/lib/study-calendar";
import { formatMinutes } from "@/lib/study-plan";
import { cn } from "@/lib/utils";

/** What a date form needs to say how achievable a date is: the learner's study time and the work left per cert. */
export interface FeasibilityCheck {
  today: IsoDate;
  time: StudyTime;
  /** Minutes of work left, by cert code. */
  minutes: Record<string, number>;
}

const LEVEL_CLASS: Record<Level, string> = {
  ready: "bg-success-soft text-success",
  comfortable: "bg-success-soft text-success",
  "on-track": "bg-success-soft text-success",
  stretch: "bg-warning-soft text-warning",
  demanding: "bg-warning-soft text-warning",
  unrealistic: "bg-destructive-soft text-destructive",
  past: "bg-destructive-soft text-destructive",
};

export function LevelChip({ level, className }: { level: Level; className?: string }) {
  return <span className={cn("inline-block rounded-full px-3 py-1 text-sm font-semibold", LEVEL_CLASS[level], className)}>{LEVEL_LABEL[level]}</span>;
}

/**
 * Under an exam date field: how achievable the chosen date is, updated as the date changes. With no date yet it
 * gives the earliest realistic one and offers to fill it in.
 */
export function DateFeasibility({ cert, date, check, onUse }: { cert: string; date: string; check: FeasibilityCheck; onUse?: (date: IsoDate) => void }) {
  const total = check.minutes[cert];
  if (total === undefined) return null;
  if (!isIsoDate(date) || date < check.today) {
    const earliest = earliestExamDate(check.today, total, check.time);
    return (
      <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span>
          {total > 0 ? `About ${formatMinutes(Math.round(total / 5) * 5)} of study left for ${cert}. ` : `Nothing is left on the ${cert} plan. `}
          {earliest && total > 0 ? `At the study time you set, the earliest realistic exam date is ${formatLong(earliest)}.` : null}
        </span>
        {earliest && total > 0 && onUse ? (
          <button type="button" onClick={() => onUse(earliest)} className="font-medium text-primary underline underline-offset-4 hover:text-primary-hover">
            Use this date
          </button>
        ) : null}
      </div>
    );
  }
  const f = assess({ today: check.today, examOn: date, totalMinutes: total, time: check.time });
  return (
    <div role="status" className="flex flex-col items-start gap-1.5 text-sm">
      <LevelChip level={f.level} className="px-2.5 py-0.5 text-[13px]" />
      <p className="text-muted-foreground">{feasibilityNote(f)}</p>
    </div>
  );
}

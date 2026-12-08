import { Progress } from "@/components/ui/progress";
import { labMeterTitle, periodWords } from "@/lib/limits";
import type { Capacity, LabUsage } from "@/server/labs";

/** "2 of 3 lab slots in use (4 of 6 clusters), 1 waiting" */
export function capacitySummary(c: Capacity): string {
  const clusters = c.maxClusters !== null ? ` (${c.clusters} of ${c.maxClusters} clusters)` : "";
  const waiting = c.queue.length > 0 ? `, ${c.queue.length} waiting` : "";
  return `${c.sessions} of ${c.maxSessions} lab slots in use${clusters}${waiting}`;
}

const dateFmt = new Intl.DateTimeFormat("en", { day: "numeric", month: "long", timeZone: "UTC" });
const timeFmt = new Intl.DateTimeFormat("en", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });

/**
 * Lab minutes used of the learner's limit for its period (day, week or month; or no limit), the one-active-session
 * rule and the platform's capacity.
 */
export function QuotaMeter({ usage, capacity }: { usage: LabUsage; capacity: Capacity }) {
  const { limit } = usage;
  const limited = limit.kind === "limited";
  const pct = limited ? (limit.amount > 0 ? Math.min(100, Math.round((usage.minutesUsed / limit.amount) * 100)) : 100) : 0;
  const state = !capacity.controllerUp ? "paused" : !limited ? "no limit" : usage.minutesLeft === 0 ? "used up" : pct >= 80 ? "low" : "plenty";
  return (
    <section aria-labelledby="quota" className="rounded-lg border bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="quota" className="text-base font-semibold">
          {labMeterTitle(limit)}
        </h2>
        {usage.resetsOn ? (
          <span className="text-sm text-muted-foreground">
            Resets {limited && limit.period === "day" ? `${timeFmt.format(usage.resetsOn)} UTC` : `on ${dateFmt.format(usage.resetsOn)}`}
          </span>
        ) : null}
      </div>
      {limited ? (
        <>
          <p className="mt-2 text-[15px]">
            <strong>{usage.minutesLeft}</strong> of {limit.amount} minutes left {periodWords(limit.period)}
            <span className="text-muted-foreground"> · {state}</span>
          </p>
          <Progress value={pct} label={`${usage.minutesUsed} of ${limit.amount} lab minutes used ${periodWords(limit.period)}`} className="mt-2 h-2" />
        </>
      ) : (
        <p className="mt-2 text-[15px]">
          <strong>Unlimited</strong> · {usage.minutesUsed} minutes used this month
          {capacity.controllerUp ? null : <span className="text-muted-foreground"> · {state}</span>}
        </p>
      )}
      <ul className="mt-3 flex flex-col gap-1 text-sm text-muted-foreground">
        <li>One lab at a time. Time counts from when your terminal is ready until you finish.</li>
        <li>
          {capacity.controllerUp
            ? `Runs on ${capacity.provider === "local-docker" ? "local Docker" : capacity.provider}: ${capacitySummary(capacity)}.`
            : "Lab controller offline: labs are paused."}
        </li>
      </ul>
    </section>
  );
}

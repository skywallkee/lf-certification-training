import { describeLimit, type LimitKind, type UsageLimit } from "@lfct/labs";
import { setDefaultLimitAction, setUserLimitAction } from "@/app/actions/users";
import { Button } from "@/components/ui/button";

const control = "min-h-9 rounded-md border border-input bg-card px-2 text-sm text-foreground";

const NOUN: Record<LimitKind, string> = { lab_minutes: "Lab time", mock_exams: "Mock exams" };
const UNIT: Record<LimitKind, string> = { lab_minutes: "minutes", mock_exams: "exams" };

function PeriodOptions({ fallback, kind, withDefault }: { fallback: UsageLimit; kind: LimitKind; withDefault: boolean }) {
  return (
    <>
      {withDefault ? <option value="default">Default ({describeLimit(fallback, kind).toLowerCase()})</option> : null}
      <option value="day">Per day</option>
      <option value="week">Per week</option>
      <option value="month">Per month</option>
      <option value="unlimited">Unlimited</option>
    </>
  );
}

/**
 * One limit as a small form: a period (or the default, or unlimited) and an amount. Works without JavaScript; the
 * amount is ignored for "default" and "unlimited".
 */
export function UserLimitForm({
  userId,
  email,
  kind,
  own,
  fallback,
  usage,
}: {
  userId: string;
  email: string;
  kind: LimitKind;
  /** The user's own limit, or undefined when they have the default. */
  own: UsageLimit | undefined;
  fallback: UsageLimit;
  /** "45 used today" */
  usage: string;
}) {
  const id = `${kind}-${userId}`;
  const shown = own ?? fallback;
  return (
    <form action={setUserLimitAction} className="flex flex-col gap-1">
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="kind" value={kind} />
      <div className="flex flex-wrap items-center gap-1.5">
        <label htmlFor={`${id}-period`} className="sr-only">
          {NOUN[kind]} limit for {email}
        </label>
        <select id={`${id}-period`} name="period" defaultValue={own ? (own.kind === "unlimited" ? "unlimited" : own.period) : "default"} className={control}>
          <PeriodOptions fallback={fallback} kind={kind} withDefault />
        </select>
        <label htmlFor={`${id}-amount`} className="sr-only">
          {UNIT[kind]} for {email}
        </label>
        <input
          id={`${id}-amount`}
          name="amount"
          type="number"
          min={0}
          max={44640}
          step={1}
          inputMode="numeric"
          defaultValue={shown.kind === "limited" ? shown.amount : ""}
          className={`${control} w-20`}
        />
        <Button type="submit" variant="outline" size="sm">
          Save<span className="sr-only"> {NOUN[kind].toLowerCase()} limit for {email}</span>
        </Button>
      </div>
      <span className="text-[13px] text-muted-foreground">{usage}</span>
    </form>
  );
}

/** The default limit of one kind, with the option to also replace every user's own limit of that kind. */
export function DefaultLimitForm({ kind, current }: { kind: LimitKind; current: UsageLimit }) {
  const id = `default-${kind}`;
  return (
    <form action={setDefaultLimitAction} className="flex flex-col gap-2 rounded-md border p-4">
      <input type="hidden" name="kind" value={kind} />
      <h3 className="text-sm font-semibold">{NOUN[kind]}</h3>
      <p className="text-sm text-muted-foreground">Now: {describeLimit(current, kind).toLowerCase()}</p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-amount`} className="text-[13px] font-medium">
            {kind === "lab_minutes" ? "Minutes" : "Mock exams"}
          </label>
          <input
            id={`${id}-amount`}
            name="amount"
            type="number"
            min={0}
            max={44640}
            step={1}
            inputMode="numeric"
            defaultValue={current.kind === "limited" ? current.amount : kind === "lab_minutes" ? 300 : 5}
            className={`${control} w-24`}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-period`} className="text-[13px] font-medium">
            Period
          </label>
          <select id={`${id}-period`} name="period" defaultValue={current.kind === "unlimited" ? "unlimited" : current.period} className={control}>
            <PeriodOptions fallback={current} kind={kind} withDefault={false} />
          </select>
        </div>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="everyone" value="1" className="mt-1 accent-[var(--primary)]" />
        <span>Also replace users&apos; own {NOUN[kind].toLowerCase()} limits, so this applies to everyone</span>
      </label>
      <Button type="submit" size="sm" className="self-start">
        Save {NOUN[kind].toLowerCase()} default
      </Button>
    </form>
  );
}

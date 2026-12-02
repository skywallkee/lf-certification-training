"use client";

import Link from "next/link";
import { useActionState, useState, useTransition, type DragEvent } from "react";
import { BookOpen, ChevronLeft, ChevronRight, ClipboardCheck, Flag, FlaskConical, ListOrdered, Moon, RotateCcw, Timer } from "lucide-react";
import { moveItemAction, setStudyDayAction, setStudyTimeAction, type PlanFormState } from "@/app/actions/plan";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label, Select } from "@/components/ui/field";
import { addDays, addMonths, daysBetween, formatWeekday, type IsoDate } from "@/lib/dates";
import { MAX_DAY_MINUTES, weekdayIndex, type CalendarDay, type PlacedItem, type WorkKind } from "@/lib/study-calendar";
import { formatMinutes } from "@/lib/study-plan";
import { cn } from "@/lib/utils";

const ICON: Record<WorkKind, typeof BookOpen> = { lesson: BookOpen, study: BookOpen, practice: ClipboardCheck, lab: FlaskConical, mock: Timer };
const CHIP: Record<WorkKind, string> = { lesson: "bg-primary-soft", study: "bg-primary-soft", practice: "bg-muted", lab: "bg-success-soft", mock: "bg-warning-soft" };
const KIND: Record<WorkKind, string> = { lesson: "Lesson", study: "Study", practice: "Practice", lab: "Lab", mock: "Mock exam" };
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** The same choices on every time field; any other number of minutes goes through "Custom". */
const TIME_OPTIONS = [0, 15, 20, 30, 35, 45, 60, 75, 90, 120, 150, 180, 240, 300, 360];
/** Items shown in a day's cell before "+N more". */
const CELL_ITEMS = 2;

const MONTH = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const SHORT_DAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

function shortDay(date: IsoDate): string {
  return SHORT_DAY.format(new Date(`${date}T00:00:00Z`)).replace(",", "");
}

/** "45m", "1h", "1h 05": a day's time in a cell. */
function compact(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  return minutes % 60 === 0 ? `${minutes / 60}h` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * A study time: the common choices in a list, and "Custom" for any other number of minutes, typed in a field next
 * to it. `commit` says when a typed value is passed on: at once ("change", for a form saved with a button) or when
 * the field is left or Enter is pressed ("leave", when passing it on saves it).
 */
function TimeField(props: { id: string; label: string; name?: string; value: number; disabled?: boolean; commit: "change" | "leave"; onChange: (minutes: number) => void }) {
  const { id, value } = props;
  const [custom, setCustom] = useState(!TIME_OPTIONS.includes(value));
  const [draft, setDraft] = useState(String(value));
  const parse = (text: string) => (/^\d{1,3}$/.test(text.trim()) && Number(text) <= MAX_DAY_MINUTES ? Number(text) : null);
  const leave = () => {
    const minutes = parse(draft);
    if (minutes === null) setDraft(String(value));
    else if (minutes !== value) props.onChange(minutes);
  };
  return (
    <div className="flex flex-wrap gap-2">
      <Select
        id={id}
        className="min-w-28 flex-1"
        value={custom ? "custom" : String(value)}
        disabled={props.disabled}
        onChange={(e) => {
          if (e.target.value === "custom") {
            setCustom(true);
            setDraft(String(value));
          } else {
            setCustom(false);
            props.onChange(Number(e.target.value));
          }
        }}
      >
        {TIME_OPTIONS.map((m) => (
          <option key={m} value={m}>
            {timeLabel(m)}
          </option>
        ))}
        <option value="custom">Custom…</option>
      </Select>
      {custom ? (
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          max={MAX_DAY_MINUTES}
          step={1}
          className="w-20 flex-1 px-2"
          aria-label={`${props.label}, minutes`}
          title="Minutes"
          value={draft}
          disabled={props.disabled}
          onChange={(e) => {
            setDraft(e.target.value);
            const minutes = parse(e.target.value);
            if (props.commit === "change" && minutes !== null) props.onChange(minutes);
          }}
          onBlur={leave}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            leave();
          }}
        />
      ) : null}
      {props.name ? <input type="hidden" name={props.name} value={value} /> : null}
    </div>
  );
}

function timeLabel(minutes: number): string {
  return minutes === 0 ? "Day off" : formatMinutes(minutes);
}

function fields(values: Record<string, string>): FormData {
  const form = new FormData();
  for (const [k, v] of Object.entries(values)) form.set(k, v);
  return form;
}

/**
 * The plan as a month calendar: what to study each day, with the day's time. Items can be dragged to another
 * study day; selecting a day opens it below, where its time can be changed, it can be marked as a day off, and
 * items can be moved without dragging (keyboard and touch).
 */
export function PlanCalendar({ cert, today, examOn, days, stretched }: { cert: string; today: IsoDate; examOn: IsoDate; days: CalendarDay[]; stretched: boolean }) {
  const [month, setMonth] = useState(`${today.slice(0, 7)}-01`);
  const [picked, setPicked] = useState<IsoDate>(today);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<IsoDate | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [target, setTarget] = useState("");
  const [message, setMessage] = useState<{ error?: string; ok?: string }>({});
  const [pending, start] = useTransition();

  const byDate = new Map(days.map((d) => [d.date, d]));
  const selected = byDate.get(picked) ?? days[0];
  const lastMonth = `${examOn.slice(0, 7)}-01`;
  const firstMonth = `${today.slice(0, 7)}-01`;
  const lead = weekdayIndex(month);
  const length = daysBetween(month, addMonths(month, 1));
  const anyMoved = days.some((d) => d.items.some((i) => i.pinned));
  const lastWorkDay = addDays(examOn, -2);

  function run(action: (form: FormData) => Promise<PlanFormState>, values: Record<string, string>, ok?: string) {
    start(async () => {
      const result = await action(fields(values));
      setMessage(result.error ? { error: result.error } : ok ? { ok } : {});
    });
  }

  function move(key: string, label: string, day: IsoDate) {
    const to = byDate.get(day);
    if (!to || (to.phase !== "study" && to.phase !== "off")) {
      setMessage({ error: "Pick a day before the exam and the rest day in front of it." });
      return;
    }
    setMoving(null);
    run(moveItemAction, { cert, key, day }, `Moved ${label} to ${formatWeekday(day)}.`);
  }

  function drop(e: DragEvent, day: IsoDate) {
    e.preventDefault();
    setOver(null);
    const key = e.dataTransfer.getData("text/plain") || dragging;
    setDragging(null);
    const item = days.flatMap((d) => d.items).find((i) => i.key === key);
    if (item && !byDate.get(day)?.items.some((i) => i.key === key)) move(item.key, item.label, day);
  }

  function summary(d: CalendarDay): string {
    if (d.phase === "exam") return `${cert} exam`;
    if (d.phase === "off") return "day off";
    if (d.phase === "rest") return "rest and review";
    return `${formatMinutes(d.minutes)} planned, ${d.items.length} item${d.items.length === 1 ? "" : "s"}`;
  }

  return (
    <div className="flex flex-col gap-3" aria-busy={pending}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold" aria-live="polite">
          {MONTH.format(new Date(`${month}T00:00:00Z`))}
        </h3>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mr-1"
            disabled={pending}
            title="Put every item back in course order, to fit the time set for each day. This undoes your own moves."
            onClick={() => run(moveItemAction, { cert, intent: "reset" }, anyMoved ? "Reordered: everything is back in course order, and your moves are undone." : "Everything is already in course order.")}
          >
            <ListOrdered aria-hidden="true" />
            Reorder
          </Button>
          <Button type="button" variant="outline" size="icon" className="size-9" aria-label="Previous month" disabled={month <= firstMonth} onClick={() => setMonth(addMonths(month, -1))}>
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button type="button" variant="outline" size="icon" className="size-9" aria-label="Next month" disabled={month >= lastMonth} onClick={() => setMonth(addMonths(month, 1))}>
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className={cn("grid grid-cols-7 gap-1 transition-opacity", pending && "opacity-60")}>
        {WEEKDAYS.map((w) => (
          <div key={w} className="pb-1 text-center text-[11px] font-medium text-muted-foreground">
            <span aria-hidden="true">{w.slice(0, 3)}</span>
            <span className="sr-only">{w}</span>
          </div>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <div key={`lead-${i}`} />
        ))}
        {Array.from({ length }, (_, i) => {
          const date = addDays(month, i);
          const d = byDate.get(date);
          const number = i + 1;
          if (!d) {
            return (
              <div key={date} className="min-h-14 rounded-md p-1 text-xs text-muted-foreground sm:min-h-[104px]">
                <span className="grid size-6 place-items-center opacity-60">{number}</span>
              </div>
            );
          }
          const isPicked = selected?.date === date;
          const canDrop = d.phase === "study" || d.phase === "off";
          const more = d.items.length - CELL_ITEMS;
          return (
            <div
              key={date}
              data-day={date}
              onClick={() => setPicked(date)}
              onDragOver={(e) => {
                if (!canDrop || !dragging) return;
                e.preventDefault();
                setOver(date);
              }}
              onDragLeave={() => setOver((o) => (o === date ? null : o))}
              onDrop={(e) => drop(e, date)}
              className={cn(
                "relative flex min-h-14 cursor-pointer flex-col gap-1 rounded-md border bg-card p-1 sm:min-h-[104px]",
                d.phase === "off" && "border-dashed bg-muted",
                d.phase === "exam" && "border-primary bg-primary-soft",
                isPicked && "outline-2 outline-offset-1 outline-primary",
                over === date && "bg-primary-soft",
              )}
            >
              <button type="button" aria-pressed={isPicked} className="absolute inset-0 rounded-md">
                <span className="sr-only">
                  {formatWeekday(date)}: {summary(d)}
                </span>
              </button>
              <div className="relative flex items-center justify-between gap-1 text-xs" aria-hidden="true">
                <span className={cn("grid size-6 shrink-0 place-items-center rounded-full font-semibold", date === today && "bg-primary text-primary-foreground")}>{number}</span>
                {d.phase === "study" && d.minutes > 0 ? (
                  <span className={cn("hidden truncate text-[11px] sm:inline", stretched && d.minutes > d.set ? "font-semibold text-warning" : "text-muted-foreground")}>{compact(d.minutes)}</span>
                ) : null}
              </div>
              {d.phase === "exam" ? (
                <span className="relative flex items-center gap-1 text-[11px] font-semibold">
                  <Flag aria-hidden="true" className="size-3 shrink-0" />
                  <span className="truncate">Exam</span>
                </span>
              ) : d.phase === "off" || d.phase === "rest" ? (
                <span className="relative flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Moon aria-hidden="true" className="size-3 shrink-0" />
                  <span className="hidden truncate sm:inline">{d.phase === "off" ? "Day off" : "Rest"}</span>
                </span>
              ) : (
                <>
                  <ul className="relative hidden flex-col gap-0.5 sm:flex" aria-hidden="true">
                    {d.items.slice(0, CELL_ITEMS).map((item) => {
                      const Icon = ICON[item.kind];
                      return (
                        <li
                          key={item.key}
                          draggable
                          data-item={item.key}
                          title={`${item.label} (${formatMinutes(item.minutes)})`}
                          onDragStart={(e) => {
                            e.dataTransfer.setData("text/plain", item.key);
                            e.dataTransfer.effectAllowed = "move";
                            setDragging(item.key);
                          }}
                          onDragEnd={() => {
                            setDragging(null);
                            setOver(null);
                          }}
                          className={cn(
                            "flex cursor-grab items-start gap-1 rounded px-1 py-0.5 text-[11px] leading-[14px] text-foreground active:cursor-grabbing",
                            CHIP[item.kind],
                            item.pinned && "ring-1 ring-primary",
                            dragging === item.key && "opacity-50",
                          )}
                        >
                          {item.kind === "lesson" || item.kind === "study" ? null : <Icon className="mt-px size-3 shrink-0" />}
                          <span className="line-clamp-2 min-w-0 break-words">{item.label}</span>
                        </li>
                      );
                    })}
                    {more > 0 ? <li className="px-1 text-[11px] leading-4 text-muted-foreground">+{more} more</li> : null}
                  </ul>
                  {d.items.length > 0 ? (
                    <span className="relative flex flex-wrap gap-0.5 sm:hidden" aria-hidden="true">
                      {d.items.slice(0, 4).map((item) => (
                        <span key={item.key} className="size-1.5 rounded-full bg-primary" />
                      ))}
                    </span>
                  ) : null}
                </>
              )}
            </div>
          );
        })}
      </div>

      <p className="text-[13px] text-muted-foreground">
        Drag an item to another day, or select a day to change its time, take it off or move its items. A day keeps what you put there; Reorder puts everything back in course order.
        {stretched ? " Times in orange are above what you set: this exam date takes more study a day." : ""}
      </p>
      {message.error ? <FieldError>{message.error}</FieldError> : null}
      {message.ok ? (
        <p role="status" className="text-sm font-medium text-success">
          {message.ok}
        </p>
      ) : null}

      {selected ? (
        <section aria-label={`Plan for ${formatWeekday(selected.date)}`} className="rounded-md border bg-surface p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h4 className="text-[15px] font-semibold">
              {selected.date === today ? "Today, " : ""}
              {formatWeekday(selected.date)}
            </h4>
            <span className="text-sm text-muted-foreground">{summary(selected)}</span>
          </div>

          {selected.phase === "exam" ? <p className="mt-2 text-[15px]">Exam day. You have done the work: read each task twice and keep an eye on the clock.</p> : null}
          {selected.phase === "rest" ? <p className="mt-2 text-[15px]">The day before the exam: no new material. A short review, then check your ID and the exam check-in steps.</p> : null}
          {selected.phase === "off" ? <p className="mt-2 text-[15px] text-muted-foreground">A day off. Nothing is planned.</p> : null}
          {selected.phase === "study" && selected.items.length === 0 ? (
            <p className="mt-2 text-[15px] text-muted-foreground">Nothing new today: clear your review queue, or pull an item here from another day.</p>
          ) : null}

          {selected.phase === "study" || selected.phase === "rest" ? (
            <ul className="mt-2 flex flex-col divide-y">
              {selected.items.map((item) => (
                <DayItem
                  key={item.key}
                  item={item}
                  day={selected.date}
                  min={today}
                  max={lastWorkDay}
                  open={moving === item.key}
                  target={target}
                  pending={pending}
                  onOpen={() => {
                    setMoving(moving === item.key ? null : item.key);
                    setTarget(selected.date);
                  }}
                  onTarget={setTarget}
                  onMove={() => move(item.key, item.label, target)}
                  onBack={() => run(moveItemAction, { cert, key: item.key, intent: "back" }, `${item.label} is back in order.`)}
                />
              ))}
              {selected.review > 0 ? (
                <li className="flex items-start gap-3 py-2.5 text-[15px]">
                  <RotateCcw aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <Link href="/review" className="inline-block min-h-6">Review queue</Link>
                  </span>
                  <span className="shrink-0 text-sm text-muted-foreground">{formatMinutes(selected.review)}</span>
                </li>
              ) : null}
            </ul>
          ) : null}

          {selected.phase === "study" || selected.phase === "off" ? (
            <div className="mt-3 flex flex-wrap items-end gap-3 border-t pt-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`day-time-${cert}`}>Study time on this day</Label>
                <TimeField
                  key={`${selected.date}-${selected.set}`}
                  id={`day-time-${cert}`}
                  label="Study time on this day"
                  value={selected.set}
                  disabled={pending}
                  commit="leave"
                  onChange={(minutes) => run(setStudyDayAction, { day: selected.date, minutes: String(minutes) }, `Study time for ${formatWeekday(selected.date)} saved.`)}
                />
              </div>
              {selected.set > 0 ? (
                <Button type="button" variant="outline" disabled={pending} onClick={() => run(setStudyDayAction, { day: selected.date, minutes: "0" }, `${formatWeekday(selected.date)} is a day off.`)}>
                  <Moon aria-hidden="true" />
                  Take this day off
                </Button>
              ) : null}
              {selected.custom ? (
                <Button type="button" variant="link" size="sm" disabled={pending} onClick={() => run(setStudyDayAction, { day: selected.date, intent: "usual" }, `${formatWeekday(selected.date)} is back to your usual time.`)}>
                  Back to my usual time
                </Button>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function DayItem(props: {
  item: PlacedItem;
  day: IsoDate;
  min: IsoDate;
  max: IsoDate;
  open: boolean;
  target: string;
  pending: boolean;
  onOpen: () => void;
  onTarget: (value: string) => void;
  onMove: () => void;
  onBack: () => void;
}) {
  const { item } = props;
  const Icon = ICON[item.kind];
  const id = `move-${item.key.replace(/[^A-Za-z0-9_-]/g, "-")}`;
  return (
    <li className="flex flex-col gap-2 py-2.5 text-[15px]">
      <div className="flex items-start gap-3">
        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="sr-only">{KIND[item.kind]}: </span>
          {item.href ? <Link href={item.href} className="inline-block min-h-6">{item.label}</Link> : item.label}
          {item.pinned ? <span className="ml-2 whitespace-nowrap text-[13px] text-muted-foreground">moved here by you</span> : null}
        </span>
        <span className="shrink-0 text-sm text-muted-foreground">{formatMinutes(item.minutes)}</span>
        <Button type="button" variant="outline" size="sm" className="min-h-8 shrink-0 px-2" aria-expanded={props.open} aria-label={`Move ${item.label}`} onClick={props.onOpen}>
          Move
        </Button>
      </div>
      {props.open ? (
        <div className="flex flex-wrap items-end gap-2 pl-7">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={id}>Move to</Label>
            <Input id={id} type="date" className="w-44" min={props.min} max={props.max} value={props.target} onChange={(e) => props.onTarget(e.target.value)} />
          </div>
          <Button type="button" size="sm" className="min-h-11" disabled={props.pending || !props.target || props.target === props.day} onClick={props.onMove}>
            Move{props.target && props.target !== props.day ? ` to ${shortDay(props.target)}` : ""}
          </Button>
          {item.pinned ? (
            <Button type="button" variant="link" size="sm" disabled={props.pending} onClick={props.onBack}>
              Put it back in order
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** The learner's usual week: study time for each weekday. Single days are changed on the calendar. */
export function StudyTimeForm({ usual }: { usual: number[] }) {
  const [state, action, pending] = useActionState<PlanFormState, FormData>(setStudyTimeAction, {});
  const [values, setValues] = useState(usual);
  const total = values.reduce((s, m) => s + m, 0);
  const days = values.filter((m) => m > 0).length;
  return (
    <form action={action} className="flex flex-col gap-3">
      <fieldset>
        <legend className="sr-only">Study time for each day of a usual week</legend>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
          {WEEKDAYS.map((w, i) => (
            <div key={w} className="flex flex-col gap-1.5">
              <Label htmlFor={`usual-${i}`}>{w}</Label>
              <TimeField id={`usual-${i}`} label={w} name={`d${i}`} value={values[i] ?? 0} commit="change" onChange={(minutes) => setValues(values.map((v, j) => (j === i ? minutes : v)))} />
            </div>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="submit" variant="outline" disabled={pending}>
          Save study time
        </Button>
        <p className="text-sm text-muted-foreground" role="status">
          {formatMinutes(total)} a week over {days} day{days === 1 ? "" : "s"}.
        </p>
        {state.error ? <FieldError>{state.error}</FieldError> : null}
        {state.ok ? <p className="text-sm font-medium text-success">{state.ok}</p> : null}
      </div>
    </form>
  );
}

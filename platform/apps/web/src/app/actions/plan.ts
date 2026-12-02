"use server";

import { and, eq, lt } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as z from "zod";
import { getDb } from "@/db";
import { certStatus, profile, studyDay, studyPin, studyTarget } from "@/db/schema";
import { addDays, isIsoDate } from "@/lib/dates";
import { HORIZON_DAYS, MAX_DAY_MINUTES } from "@/lib/study-calendar";
import { getCatalog } from "@/server/catalog";
import { sendPlanNow } from "@/server/reminders";
import { getProfile, requireUser } from "@/server/session";
import { learnerToday } from "@/server/today";
import { unsubscribe, unsubscribeKind, verifyUnsubscribe } from "@/server/unsubscribe";

const CertCode = z.string().regex(/^[A-Z]{2,6}$/);

export interface PlanFormState {
  error?: string;
  ok?: string;
}

/**
 * Sets the exam date a plan counts down to. "Booked" records the exam as booked on the path (cert_status), so the
 * Path and Progress pages show it too; otherwise it is a target date, kept apart (study_target). Clearing removes
 * the target, or the booking.
 */
export async function setExamDateAction(_prev: PlanFormState, form: FormData): Promise<PlanFormState> {
  const user = await requireUser("/plan");
  const parsed = CertCode.safeParse(form.get("cert"));
  const catalog = await getCatalog();
  if (!parsed.success || !catalog.certs.has(parsed.data)) return { error: "Unknown cert." };
  const code = parsed.data;
  const db = getDb();
  const mine = (t: typeof studyTarget | typeof certStatus) => and(eq(t.userId, user.id), eq(t.certCode, code));
  if (form.get("intent") === "clear") {
    await db.delete(studyTarget).where(mine(studyTarget));
    await db.delete(certStatus).where(and(mine(certStatus), eq(certStatus.state, "booked")));
    revalidatePath("/", "layout");
    return { ok: `${code} exam date removed.` };
  }
  const date = String(form.get("date") ?? "");
  if (!isIsoDate(date)) return { error: "Enter the exam date." };
  const today = learnerToday(await getProfile(user.id));
  if (date < today) return { error: "Pick a date from today on." };
  if (date > `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`) return { error: "Pick a date within the next two years." };
  const booked = form.get("booked") === "on";
  await db.transaction(async (tx) => {
    if (booked) {
      await tx.delete(studyTarget).where(mine(studyTarget));
      await tx
        .insert(certStatus)
        .values({ userId: user.id, certCode: code, state: "booked", bookedFor: date })
        .onConflictDoUpdate({ target: [certStatus.userId, certStatus.certCode], set: { state: "booked", bookedFor: date, passedOn: null, updatedAt: new Date() } });
    } else {
      // Unticking "booked" turns a booking back into a target date.
      await tx.delete(certStatus).where(and(mine(certStatus), eq(certStatus.state, "booked")));
      await tx
        .insert(studyTarget)
        .values({ userId: user.id, certCode: code, examOn: date })
        .onConflictDoUpdate({ target: [studyTarget.userId, studyTarget.certCode], set: { examOn: date, updatedAt: new Date() } });
    }
  });
  revalidatePath("/", "layout");
  return { ok: booked ? `${code} exam booked. Your plan is updated.` : `${code} target date saved. Your plan is updated.` };
}

const Minutes = z.coerce.number().int().min(0).max(MAX_DAY_MINUTES);

function refreshPlan() {
  revalidatePath("/plan");
  revalidatePath("/today");
}

/**
 * The learner's usual week: study minutes for each weekday, Monday first (fields d0 to d6). Hours a week, which
 * onboarding and the account page show, follows from the total.
 */
export async function setStudyTimeAction(_prev: PlanFormState, form: FormData): Promise<PlanFormState> {
  const user = await requireUser("/plan");
  const parsed = z.array(Minutes).length(7).safeParse(Array.from({ length: 7 }, (_, i) => form.get(`d${i}`)));
  if (!parsed.success) return { error: "Choose a study time for each day." };
  const total = parsed.data.reduce((s, m) => s + m, 0);
  if (total === 0) return { error: "Keep study time on at least one day of the week." };
  const values = { studyMinutes: parsed.data, hoursPerWeek: Math.min(40, Math.max(1, Math.round(total / 60))), updatedAt: new Date() };
  await getDb().insert(profile).values({ userId: user.id, ...values }).onConflictDoUpdate({ target: profile.userId, set: values });
  revalidatePath("/", "layout");
  return { ok: "Study time saved. Your plan is updated." };
}

/** Study time for one date: minutes (0 is a day off), or intent "usual" to go back to the usual week. */
export async function setStudyDayAction(form: FormData): Promise<PlanFormState> {
  const user = await requireUser("/plan");
  const day = String(form.get("day") ?? "");
  const today = learnerToday(await getProfile(user.id));
  if (!isIsoDate(day) || day < today || day > addDays(today, HORIZON_DAYS)) return { error: "Pick a day from today on." };
  const db = getDb();
  if (form.get("intent") === "usual") {
    await db.delete(studyDay).where(and(eq(studyDay.userId, user.id), eq(studyDay.day, day)));
  } else {
    const minutes = Minutes.safeParse(form.get("minutes"));
    if (!minutes.success) return { error: "Choose a study time." };
    await db
      .insert(studyDay)
      .values({ userId: user.id, day, minutes: minutes.data })
      .onConflictDoUpdate({ target: [studyDay.userId, studyDay.day], set: { minutes: minutes.data } });
  }
  refreshPlan();
  return {};
}

const ItemKey = z.string().regex(/^[a-z-]+(:[A-Za-z0-9._-]+){0,2}$/).max(200);

/**
 * Moves one plan item to a day the learner chose (intent "back" puts it back in line, "reset" puts every moved
 * item of the cert back). The plan checks the day when it is built, so a move to a day off simply does not hold.
 */
export async function moveItemAction(form: FormData): Promise<PlanFormState> {
  const user = await requireUser("/plan");
  const cert = CertCode.safeParse(form.get("cert"));
  if (!cert.success) return { error: "Unknown cert." };
  const db = getDb();
  const mine = and(eq(studyPin.userId, user.id), eq(studyPin.certCode, cert.data));
  const intent = form.get("intent");
  if (intent === "reset") {
    await db.delete(studyPin).where(mine);
    refreshPlan();
    return {};
  }
  const key = ItemKey.safeParse(form.get("key"));
  if (!key.success) return { error: "Unknown plan item." };
  if (intent === "back") {
    await db.delete(studyPin).where(and(mine, eq(studyPin.itemKey, key.data)));
    refreshPlan();
    return {};
  }
  const day = String(form.get("day") ?? "");
  const today = learnerToday(await getProfile(user.id));
  if (!isIsoDate(day) || day < today || day > addDays(today, HORIZON_DAYS)) return { error: "Pick a day from today on." };
  await db
    .insert(studyPin)
    .values({ userId: user.id, certCode: cert.data, itemKey: key.data, day })
    .onConflictDoUpdate({ target: [studyPin.userId, studyPin.certCode, studyPin.itemKey], set: { day } });
  // Moves for days that have passed no longer do anything.
  await db.delete(studyPin).where(and(eq(studyPin.userId, user.id), lt(studyPin.day, today)));
  refreshPlan();
  return {};
}

export interface RemindersState {
  error?: string;
  ok?: boolean;
}

export async function updateRemindersAction(_prev: RemindersState, form: FormData): Promise<RemindersState> {
  const user = await requireUser("/account");
  const day = z.coerce.number().int().min(0).max(6).safeParse(form.get("day"));
  const hour = z.coerce.number().int().min(0).max(23).safeParse(form.get("hour"));
  if (!day.success || !hour.success) return { error: "Choose a day and a time." };
  const values = {
    remindWeekly: form.get("weekly") === "on",
    remindNudge: form.get("nudge") === "on",
    remindExam: form.get("exam") === "on",
    remindDay: day.data,
    remindHour: hour.data,
    updatedAt: new Date(),
  };
  await getDb().insert(profile).values({ userId: user.id, ...values }).onConflictDoUpdate({ target: profile.userId, set: values });
  revalidatePath("/account");
  revalidatePath("/plan");
  return { ok: true };
}

/** "Email me this week's plan": sends it now so the learner can see what the weekly email looks like. */
export async function sendPlanNowAction(_prev: PlanFormState, _form: FormData): Promise<PlanFormState> {
  const user = await requireUser("/plan");
  const p = await getProfile(user.id);
  const sent = await sendPlanNow({
    id: user.id,
    name: user.name,
    email: user.email,
    timeZone: p?.timeZone ?? "UTC",
    hoursPerWeek: p?.hoursPerWeek ?? null,
    focusCert: p?.focusCert ?? null,
  });
  return sent ? { ok: `Sent to ${user.email}.` } : { error: "Set an exam date first; the email is built from your plan." };
}

/** The unsubscribe page's button. Works signed out; the signed link proves whose reminders to stop. */
export async function unsubscribeAction(form: FormData): Promise<void> {
  const u = String(form.get("u") ?? "");
  const t = String(form.get("t") ?? "");
  const kind = unsubscribeKind(String(form.get("k") ?? ""));
  const k = kind === "discussions" ? "&k=discussions" : "";
  const userId = verifyUnsubscribe(u, t, kind);
  if (!userId) redirect(`/unsubscribe?invalid=1${k}`);
  await unsubscribe(userId, kind);
  redirect(`/unsubscribe?done=1${k}`);
}

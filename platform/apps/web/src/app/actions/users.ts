"use server";

import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { APIError } from "better-auth/api";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as z from "zod";
import { getDb } from "@/db";
import { siteSetting, user as userTable, userLimit } from "@/db/schema";
import { getAuth } from "@/lib/auth";
import { defaultKey, isLimitKind, limitToRow, parseLimitForm } from "@/lib/limits";
import { checkAccessChange, INVITE_SUBJECT, INVITE_TTL_SECONDS, inviteEmailText, type AccessChange, type Notice } from "@/lib/user-admin";
import { sendEmail } from "@/server/email";
import { requireAdmin } from "@/server/session";

const PAGE = "/admin/users";

export interface CreateUserValues {
  name: string;
  email: string;
  role: "user" | "admin";
  access: "invite" | "password";
}

export interface CreateUserState {
  error?: string;
  /** What the admin typed, so a failed submit does not clear the form (the password is never sent back). */
  values?: CreateUserValues;
  /** Bumped on each failed submit so the form remounts with `values`. */
  attempt?: number;
}

const CreateUser = z
  .object({
    name: z.string().trim().min(1, "Enter a name.").max(100, "Keep the name under 100 characters."),
    email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")),
    role: z.enum(["user", "admin"]),
    access: z.enum(["invite", "password"]),
    password: z.string().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.access !== "password") return;
    const p = v.password ?? "";
    if (p.length < 10) ctx.addIssue({ code: "custom", path: ["password"], message: "The password needs at least 10 characters." });
    if (p.length > 128) ctx.addIssue({ code: "custom", path: ["password"], message: "Keep the password under 128 characters." });
  });

function notice(n: Notice): never {
  revalidatePath(PAGE);
  redirect(`${PAGE}?notice=${n}`);
}

/** Emails a one-time link that lands on the choose-a-password page. It reuses Better Auth's reset-password token. */
async function sendInvite(target: { id: string; name: string; email: string }, invitedBy: string): Promise<void> {
  const ctx = await getAuth().$context;
  const token = randomBytes(18).toString("base64url");
  await ctx.internalAdapter.createVerificationValue({
    identifier: `reset-password:${token}`,
    value: target.id,
    expiresAt: new Date(Date.now() + INVITE_TTL_SECONDS * 1000),
  });
  const url = `${ctx.baseURL}/reset-password/${token}?callbackURL=${encodeURIComponent("/reset-password?invite=1")}`;
  await sendEmail({ to: target.email, subject: INVITE_SUBJECT, text: inviteEmailText(target.name, invitedBy, url) });
}

/**
 * Adds a user from Admin > Users. The admin vouches for the address, so the account starts verified. With "invite",
 * the account has no password until the person opens the emailed link and chooses one.
 */
export async function createUserAction(prev: CreateUserState, form: FormData): Promise<CreateUserState> {
  const admin = await requireAdmin();
  const raw = {
    name: String(form.get("name") ?? ""),
    email: String(form.get("email") ?? ""),
    role: form.get("role") === "admin" ? ("admin" as const) : ("user" as const),
    access: form.get("access") === "password" ? ("password" as const) : ("invite" as const),
  };
  const fail = (error: string): CreateUserState => ({ error, values: raw, attempt: (prev.attempt ?? 0) + 1 });
  const parsed = CreateUser.safeParse({ ...raw, password: form.get("password") ?? undefined });
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Check the form.");
  const { name, email, role, access, password } = parsed.data;

  let created: { id: string };
  try {
    const res = await getAuth().api.createUser({
      body: { name, email, role, password: access === "password" ? password : undefined, data: { emailVerified: true } },
      headers: await headers(),
    });
    created = res.user;
  } catch (err) {
    if (err instanceof APIError) {
      if (/already exists/i.test(err.message)) return fail("A user with this email already exists.");
      return fail(err.message || "Could not add the user.");
    }
    throw err;
  }
  if (access === "invite") {
    await sendInvite({ id: created.id, name, email }, admin.name);
    notice("invited");
  }
  notice("created");
}

async function allAccess() {
  return getDb().select({ id: userTable.id, role: userTable.role, banned: userTable.banned }).from(userTable);
}

async function findUser(userId: string) {
  const [row] = await getDb()
    .select({ id: userTable.id, name: userTable.name, email: userTable.email, role: userTable.role })
    .from(userTable)
    .where(eq(userTable.id, userId));
  if (!row) throw new Error("No such user.");
  return row;
}

/** Makes a user an admin or a learner. Admins may demote themselves, as long as another active admin remains. */
export async function setUserRoleAction(form: FormData): Promise<void> {
  const admin = await requireAdmin();
  const userId = z.string().min(1).parse(form.get("userId"));
  const role = z.enum(["admin", "user"]).parse(form.get("role"));
  await findUser(userId);
  const change: AccessChange = { kind: "role", role };
  if (checkAccessChange(await allAccess(), userId, change)) notice("last-admin");
  await getDb().update(userTable).set({ role }).where(eq(userTable.id, userId));
  if (userId === admin.id && role !== "admin") {
    revalidatePath(PAGE);
    redirect("/today");
  }
  notice("role");
}

/** Disables (bans) or re-enables a user through Better Auth's admin plugin, which also ends their sessions. */
export async function setUserDisabledAction(form: FormData): Promise<void> {
  const admin = await requireAdmin();
  const userId = z.string().min(1).parse(form.get("userId"));
  if (userId === admin.id) notice("self");
  const disable = form.get("disable") === "1";
  const auth = getAuth();
  const h = await headers();
  if (disable) {
    if (checkAccessChange(await allAccess(), userId, { kind: "disable" })) notice("last-admin");
    await auth.api.banUser({ body: { userId, banReason: "Disabled by an admin" }, headers: h });
    notice("disabled");
  }
  await auth.api.unbanUser({ body: { userId }, headers: h });
  notice("enabled");
}

/** Sends a fresh invite to someone who has not chosen a password yet. */
export async function resendInviteAction(form: FormData): Promise<void> {
  const admin = await requireAdmin();
  const userId = z.string().min(1).parse(form.get("userId"));
  const target = await findUser(userId);
  await sendInvite(target, admin.name);
  notice("reinvited");
}

/**
 * Sets one learner's lab time or mock exam limit: back to the default, unlimited, or a number per day, week or month.
 * Usage so far in the period still counts, so lowering a limit can leave nothing for the rest of it.
 */
export async function setUserLimitAction(form: FormData): Promise<void> {
  const admin = await requireAdmin();
  const userId = z.string().min(1).parse(form.get("userId"));
  const kind = form.get("kind");
  if (!isLimitKind(kind)) notice("limit-invalid");
  const parsed = parseLimitForm(form.get("period"), form.get("amount"), true);
  if (!parsed.ok) notice("limit-invalid");
  await findUser(userId);
  const db = getDb();
  if (parsed.choice.kind === "default") {
    await db.delete(userLimit).where(and(eq(userLimit.userId, userId), eq(userLimit.kind, kind)));
  } else {
    const row = { ...limitToRow(parsed.choice.limit), updatedAt: new Date(), updatedBy: admin.id };
    await db
      .insert(userLimit)
      .values({ userId, kind, ...row })
      .onConflictDoUpdate({ target: [userLimit.userId, userLimit.kind], set: row });
  }
  notice("limit");
}

/**
 * Sets the default lab time or mock exam limit, which applies to everyone without their own. With "everyone" ticked,
 * users' own limits of that kind are removed too, so the new limit applies to every user.
 */
export async function setDefaultLimitAction(form: FormData): Promise<void> {
  const admin = await requireAdmin();
  const kind = form.get("kind");
  if (!isLimitKind(kind)) notice("limit-invalid");
  const parsed = parseLimitForm(form.get("period"), form.get("amount"), false);
  if (!parsed.ok || parsed.choice.kind !== "set") notice("limit-invalid");
  const value = limitToRow(parsed.choice.limit);
  const everyone = form.get("everyone") === "1";
  await getDb().transaction(async (tx) => {
    await tx
      .insert(siteSetting)
      .values({ key: defaultKey(kind), value, updatedBy: admin.id })
      .onConflictDoUpdate({ target: siteSetting.key, set: { value, updatedAt: new Date(), updatedBy: admin.id } });
    if (everyone) await tx.delete(userLimit).where(eq(userLimit.kind, kind));
  });
  notice(everyone ? "limit-everyone" : "limit-default");
}

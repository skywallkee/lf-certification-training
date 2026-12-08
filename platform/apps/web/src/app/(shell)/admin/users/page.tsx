import { desc, sql } from "drizzle-orm";
import type { LimitKind, UsageLimit } from "@lfct/labs";
import type { Metadata } from "next";
import Link from "next/link";
import { resendInviteAction, setUserDisabledAction, setUserRoleAction } from "@/app/actions/users";
import { CreateUserForm } from "@/components/admin/create-user-form";
import { DefaultLimitForm, UserLimitForm } from "@/components/admin/limit-form";
import { PageHeader } from "@/components/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db";
import { account, user as userTable } from "@/db/schema";
import { env } from "@/env";
import { periodWords } from "@/lib/limits";
import { isNotice, NOTICES } from "@/lib/user-admin";
import { getAllCustomLimits, getDefaultLimits, getUsageByUser } from "@/server/limits";
import { requireAdmin } from "@/server/session";

export const metadata: Metadata = { title: "Users" };

const linkButton = "min-h-6 text-primary hover:underline";

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const admin = await requireAdmin();
  const { notice } = await searchParams;
  const users = await getDb()
    .select({
      id: userTable.id,
      name: userTable.name,
      email: userTable.email,
      role: userTable.role,
      banned: userTable.banned,
      createdAt: userTable.createdAt,
      // No account row yet means an invited user who has not chosen a password (or signed in with GitHub).
      accounts: sql<number>`(select count(*)::int from ${account} where ${account.userId} = ${userTable.id})`,
    })
    .from(userTable)
    .orderBy(desc(userTable.createdAt))
    .limit(500);
  const shown = isNotice(notice) ? NOTICES[notice] : null;
  const [defaults, custom] = await Promise.all([getDefaultLimits(), getAllCustomLimits()]);
  const limitsOf = (userId: string): Record<LimitKind, UsageLimit> => ({ ...defaults, ...custom.get(userId) });
  const usage = await getUsageByUser(limitsOf);
  const usedText = (userId: string, kind: LimitKind): string => {
    const limit = limitsOf(userId)[kind];
    const u = usage.get(userId);
    const n = kind === "lab_minutes" ? (u?.labMinutes ?? 0) : (u?.mockExams ?? 0);
    const unit = kind === "lab_minutes" ? "min" : n === 1 ? "exam" : "exams";
    return `${n} ${unit} used ${limit.kind === "unlimited" ? "this month" : periodWords(limit.period)}`;
  };
  return (
    <>
      <PageHeader
        title="Users"
        eyebrow={<Link href="/admin">Admin</Link>}
        lead="Add people, make them admins, set their lab time and mock exam limits, and disable accounts. The site always keeps at least one active admin."
      />
      <div className="flex flex-col gap-6">
        {shown ? (
          <p
            role={shown.tone === "error" ? "alert" : "status"}
            className={`rounded-md border p-3 text-sm ${shown.tone === "error" ? "border-destructive text-destructive" : "border-success bg-success-soft"}`}
          >
            {shown.text}
          </p>
        ) : null}

        <Card aria-labelledby="add-user">
          <CardTitle id="add-user">Add a user</CardTitle>
          <CreateUserForm mailInbox={env.mail.inboxUrl ?? null} />
        </Card>

        <Card aria-labelledby="limits">
          <CardTitle id="limits">Limits for everyone</CardTitle>
          <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">
            The default applies to every user without their own limit, which you set per user below. Days, weeks (from Monday) and months are in UTC.
            Mock exams count both modes and every cert, from the moment the learner presses Start; multiple-choice mocks have no limit.
          </p>
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            <DefaultLimitForm kind="lab_minutes" current={defaults.lab_minutes} />
            <DefaultLimitForm kind="mock_exams" current={defaults.mock_exams} />
          </div>
        </Card>

        <Card aria-labelledby="users">
          <CardTitle id="users">All users ({users.length})</CardTitle>
          <div className="relative mt-3 overflow-x-auto">
            <table className="w-full min-w-[1180px] text-left text-sm">
              <thead className="text-muted-foreground">
                <tr>
                  <th scope="col" className="py-2 font-semibold">Name</th>
                  <th scope="col" className="py-2 font-semibold">Email</th>
                  <th scope="col" className="py-2 font-semibold">Role</th>
                  <th scope="col" className="py-2 font-semibold">Joined</th>
                  <th scope="col" className="py-2 font-semibold">Lab time</th>
                  <th scope="col" className="py-2 font-semibold">Mock exams</th>
                  <th scope="col" className="py-2 font-semibold">Access</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const isAdmin = u.role === "admin";
                  const isMe = u.id === admin.id;
                  return (
                    <tr key={u.id} className="border-t align-top">
                      <td className="py-2">
                        {u.name}
                        {isMe ? <span className="text-muted-foreground"> (you)</span> : null}
                      </td>
                      <td className="py-2">{u.email}</td>
                      <td className="py-2">
                        <form action={setUserRoleAction} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <input type="hidden" name="userId" value={u.id} />
                          <input type="hidden" name="role" value={isAdmin ? "user" : "admin"} />
                          <span className={isAdmin ? "font-medium" : undefined}>{isAdmin ? "Admin" : "Learner"}</span>
                          <button type="submit" className={linkButton}>
                            {isAdmin ? "Make learner" : "Make admin"}
                            <span className="sr-only"> {u.email}</span>
                          </button>
                        </form>
                      </td>
                      <td className="py-2">{u.createdAt.toISOString().slice(0, 10)}</td>
                      <td className="py-2 pr-3">
                        <UserLimitForm userId={u.id} email={u.email} kind="lab_minutes" own={custom.get(u.id)?.lab_minutes} fallback={defaults.lab_minutes} usage={usedText(u.id, "lab_minutes")} />
                      </td>
                      <td className="py-2 pr-3">
                        <UserLimitForm userId={u.id} email={u.email} kind="mock_exams" own={custom.get(u.id)?.mock_exams} fallback={defaults.mock_exams} usage={usedText(u.id, "mock_exams")} />
                      </td>
                      <td className="py-2">
                        <div className="flex flex-col gap-1">
                          {isMe ? (
                            <span className="text-success">Active</span>
                          ) : (
                            <form action={setUserDisabledAction} className="flex items-center gap-3">
                              <input type="hidden" name="userId" value={u.id} />
                              <input type="hidden" name="disable" value={u.banned ? "0" : "1"} />
                              <span className={u.banned ? "font-medium text-destructive" : "text-success"}>{u.banned ? "Disabled" : "Active"}</span>
                              <button type="submit" className={linkButton}>
                                {u.banned ? "Enable" : "Disable"}
                                <span className="sr-only"> {u.email}</span>
                              </button>
                            </form>
                          )}
                          {u.accounts === 0 ? (
                            <form action={resendInviteAction} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              <input type="hidden" name="userId" value={u.id} />
                              <span className="text-muted-foreground">Invite pending</span>
                              <button type="submit" className={linkButton}>
                                Send a new invite
                                <span className="sr-only"> to {u.email}</span>
                              </button>
                            </form>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  );
}

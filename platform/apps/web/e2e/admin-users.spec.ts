import { expect, test, type Page } from "@playwright/test";
import { expectAccessible, query, signIn, signOut } from "./helpers";

/** The link in the last invite emailed to this address (the e2e server has no SMTP, only the outbox). */
async function inviteLink(to: string): Promise<string> {
  const rows = await query<{ subject: string; text: string }>("select subject, text from outbox_email where \"to\" = $1 order by id desc", [to]);
  const link = rows.find((r) => /invited/i.test(r.subject))?.text.match(/https?:\/\/\S+/)?.[0];
  expect(link, `an invite to ${to}`).toBeTruthy();
  return link!;
}

const unique = (prefix: string) => `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}@example.com`;

async function addUser(page: Page, opts: { name: string; email: string; role?: "Learner" | "Admin"; password?: string }) {
  await page.goto("/admin/users");
  await page.getByLabel("Name", { exact: true }).fill(opts.name);
  await page.getByLabel("Email", { exact: true }).fill(opts.email);
  if (opts.role) await page.getByLabel("Role").selectOption({ label: opts.role });
  if (opts.password) {
    await page.getByLabel("Set a password now").check();
    await page.getByLabel("Password", { exact: true }).fill(opts.password);
  }
  await page.getByRole("button", { name: "Add user" }).click();
}

test("the admin invites a learner, who chooses a password from the emailed link and signs in", async ({ page }) => {
  const email = unique("invited");
  await signIn(page, "admin@example.com");
  await page.goto("/admin");
  await page.getByRole("link", { name: /Users: add and manage/ }).click();
  await expect(page.getByRole("heading", { name: "Users", level: 1 })).toBeVisible();
  await expectAccessible(page, "/admin/users");

  await addUser(page, { name: "Ivy Invited", email });
  await expect(page.getByRole("status").filter({ hasText: /invite emailed/ })).toBeVisible();
  const row = page.getByRole("row", { name: new RegExp(email) });
  await expect(row).toContainText("Learner");
  await expect(row).toContainText("Invite pending");
  await signOut(page);

  await page.goto(await inviteLink(email));
  await expect(page).toHaveURL(/\/reset-password\?invite=1&token=/);
  await expect(page.getByRole("heading", { name: "Welcome! Choose your password" })).toBeVisible();
  await expectAccessible(page, "invite page");
  await page.getByLabel("Password", { exact: true }).fill("invited-password-1");
  await page.getByLabel("Repeat the password").fill("invited-password-1");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page).toHaveURL("/sign-in?invited=1");
  await expect(page.getByText("Your password is set.")).toBeVisible();

  // The admin vouched for the address, so no verification email is needed.
  await signIn(page, email, "invited-password-1");
  await expect(page).toHaveURL(/\/onboarding/);
  const [u] = await query<{ role: string; email_verified: boolean }>('select role, email_verified from "user" where email = $1', [email]);
  expect(u).toEqual({ role: "user", email_verified: true });

  // The link works only once.
  await page.context().clearCookies();
  await page.goto(await inviteLink(email));
  await expect(page.getByRole("heading", { name: "This invite no longer works" })).toBeVisible();
});

test("the admin adds an admin with a password, and the last-admin guard holds", async ({ page }) => {
  const email = unique("second-admin");
  await signIn(page, "admin@example.com");

  // While Ada is the only admin she cannot step down.
  await page.goto("/admin/users");
  await page.getByRole("button", { name: "Make learner admin@example.com" }).click();
  await expect(page.getByText(/Keep at least one active admin/)).toBeVisible();
  await expect(page.getByRole("row", { name: /admin@example\.com/ })).toContainText("Admin");

  await addUser(page, { name: "Sam Second", email, role: "Admin", password: "short" });
  await expect(page.getByText("The password needs at least 10 characters.")).toBeVisible();
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue(email);
  await page.getByLabel("Password", { exact: true }).fill("second-admin-pass");
  await page.getByRole("button", { name: "Add user" }).click();
  await expect(page.getByRole("status").filter({ hasText: /sign in with the password you set/ })).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(email) })).toContainText("Admin");

  await addUser(page, { name: "Dup", email });
  await expect(page.getByText("A user with this email already exists.")).toBeVisible();

  // The new admin can reach Admin straight away.
  await signOut(page);
  await signIn(page, email, "second-admin-pass");
  await page.goto("/admin/users");
  await expect(page.getByRole("heading", { name: "Users", level: 1 })).toBeVisible();

  // With two admins, Sam can step down and loses Admin at once.
  await page.getByRole("button", { name: `Make learner ${email}` }).click();
  await expect(page).not.toHaveURL(/\/admin/);
  await page.goto("/admin/users");
  await expect(page).not.toHaveURL(/\/admin/);
  await page.context().clearCookies();

  // Ada is the only admin again, so she still cannot be demoted or disabled.
  await signIn(page, "admin@example.com");
  await page.goto("/admin/users");
  await page.getByRole("button", { name: `Make admin ${email}` }).click();
  await expect(page.getByRole("status").filter({ hasText: "Role changed." })).toBeVisible();
  await page.getByRole("button", { name: `Disable ${email}` }).click();
  await expect(page.getByRole("status").filter({ hasText: /disabled/ })).toBeVisible();
  await page.getByRole("button", { name: "Make learner admin@example.com" }).click();
  await expect(page.getByText(/Keep at least one active admin/)).toBeVisible();
  await page.getByRole("button", { name: `Make learner ${email}` }).click();
  await expect(page.getByRole("status").filter({ hasText: "Role changed." })).toBeVisible();
});

test("a pending invite can be sent again", async ({ page }) => {
  const email = unique("reinvite");
  await signIn(page, "admin@example.com");
  await addUser(page, { name: "Rae Resend", email });
  await expect(page.getByRole("status").filter({ hasText: /invite emailed/ })).toBeVisible();
  await page.getByRole("button", { name: `Send a new invite to ${email}` }).click();
  await expect(page.getByRole("status").filter({ hasText: /A new invite is on its way/ })).toBeVisible();
  const rows = await query("select id from outbox_email where \"to\" = $1", [email]);
  expect(rows).toHaveLength(2);
});

test("learners cannot open the users page", async ({ page }) => {
  await signIn(page, "mid@example.com");
  await page.goto("/admin/users");
  await expect(page).toHaveURL("/today");
});

test("admins set lab time and mock exam limits per user and for everyone", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await page.goto("/admin/users");
  await expect(page.getByText("Now: 300 minutes a day")).toBeVisible();
  await expect(page.getByText("Now: 5 mock exams a day")).toBeVisible();

  // One learner: 90 minutes a week of lab time, unlimited mock exams.
  await page.getByLabel("Lab time limit for golden@example.com").selectOption("week");
  await page.getByLabel("minutes for golden@example.com").fill("90");
  await page.getByRole("button", { name: "Save lab time limit for golden@example.com" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Limit saved." })).toBeVisible();
  await expect(page.getByLabel("Lab time limit for golden@example.com")).toHaveValue("week");
  await page.getByLabel("Mock exams limit for golden@example.com").selectOption("unlimited");
  await page.getByRole("button", { name: "Save mock exams limit for golden@example.com" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Limit saved." })).toBeVisible();
  let rows = await query<{ kind: string; period: string; amount: number | null }>(
    `select kind, period, amount from user_limit l join "user" u on u.id = l.user_id where u.email = 'golden@example.com' order by kind`,
  );
  expect(rows).toEqual([
    { kind: "lab_minutes", period: "week", amount: 90 },
    { kind: "mock_exams", period: "unlimited", amount: null },
  ]);

  // The learner sees their own limit and period.
  await page.context().clearCookies();
  await signIn(page, "golden@example.com");
  await page.goto("/labs");
  await expect(page.getByRole("heading", { name: "Lab time this week" })).toBeVisible();
  await expect(page.getByText(/of 90 minutes left this week/)).toBeVisible();
  await page.context().clearCookies();

  // A new default for everyone, replacing users' own lab limits.
  await signIn(page, "admin@example.com");
  await page.goto("/admin/users");
  const form = page.locator("form").filter({ hasText: "Save lab time default" });
  await form.getByLabel("Minutes").fill("120");
  await form.getByLabel("Period").selectOption("month");
  await form.getByLabel(/so this applies to everyone/).check();
  await form.getByRole("button", { name: "Save lab time default" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Limit saved for everyone." })).toBeVisible();
  await expect(page.getByText("Now: 120 minutes a month")).toBeVisible();
  rows = await query(`select kind from user_limit l join "user" u on u.id = l.user_id where u.email = 'golden@example.com'`);
  expect(rows).toEqual([{ kind: "mock_exams" }]);

  await page.context().clearCookies();
  await signIn(page, "golden@example.com");
  await page.goto("/labs");
  await expect(page.getByRole("heading", { name: "Lab time this month" })).toBeVisible();
  await expect(page.getByText(/of 120 minutes left this month/)).toBeVisible();

  // Back to the shipped defaults so other tests see them.
  await query(`delete from user_limit; delete from site_setting`);
});

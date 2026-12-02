import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { expectAccessible, query, signIn } from "./helpers";

// Same derivation as src/lib/cron-secret.ts, with the e2e server's BETTER_AUTH_SECRET (playwright.config.ts).
const RUN_TOKEN = createHmac("sha256", "e2e-secret-0123456789abcdefghijklmnopqrstuvwxyz").update("reminders-run").digest("base64url");

async function midId(): Promise<string> {
  const [row] = await query<{ id: string }>(`select id from "user" where email = 'mid@example.com'`);
  return row!.id;
}

function isoIn(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

test("a learner sees a weekly plan to their booked exam and adds a target date for another cert", async ({ page }) => {
  await signIn(page, "mid@example.com");
  await page.goto("/plan");
  await expect(page.getByRole("heading", { name: "Study plan", level: 1 })).toBeVisible();
  const cka = page.getByRole("region", { name: /^CKA/ });
  await expect(cka.getByText(/\(booked\)/)).toBeVisible();
  await expect(cka.getByRole("heading", { name: /^This week/ })).toBeVisible();
  await expect(cka.getByRole("link", { name: "Clear your review queue, a few minutes a day" })).toBeVisible();
  await expect(cka.getByText(/^(Ready|Comfortable|On track|Doable with more time|Very demanding|Not realistic)$/).first()).toBeVisible();
  await cka.getByText(/^Weeks ahead/).click();
  await expect(cka.getByRole("table", { name: "CKA plan, week by week" })).toBeVisible();
  // The calendar opens on today, with what to study and the day's time.
  await expect(cka.getByRole("heading", { name: /^Today, / })).toBeVisible();
  await expect(cka.getByLabel("Study time on this day")).toBeVisible();
  await expectAccessible(page, "plan page");

  // A target date (not booked) for a cert with no plan yet.
  await page.getByText("Plan another cert").click();
  await page.getByLabel("Cert", { exact: true }).selectOption("CKS");
  // The form says how achievable a date is before it is saved.
  await expect(page.getByText(/of study left for CKS\. At the study time you set, the earliest realistic exam date is/)).toBeVisible();
  await page.getByLabel("Exam date", { exact: true }).fill(isoIn(3));
  await expect(page.getByText("Not realistic")).toBeVisible();
  await page.getByLabel("Exam date", { exact: true }).fill(isoIn(70));
  await page.getByRole("button", { name: "Build my plan" }).click();
  await expect(page.getByText("CKS target date saved. Your plan is updated.")).toBeVisible();
  const cks = page.getByRole("region", { name: /^CKS/ });
  await expect(cks.getByText(/\(target date\)/)).toBeVisible();
  const rows = await query<{ exam_on: string }>("select exam_on::text from study_target where user_id = $1 and cert_code = 'CKS'", [await midId()]);
  expect(rows[0]?.exam_on).toBe(isoIn(70));

  // Today links to this week's plan for the soonest exam.
  await page.goto("/today");
  await expect(page.getByRole("heading", { name: "This week for CKA" })).toBeVisible();

  // Removing the date takes the plan away again.
  await page.goto("/plan");
  await cks.getByText("Change the exam date").click();
  await cks.getByRole("button", { name: "Remove the CKS exam date" }).click();
  await expect(page.getByRole("region", { name: /^CKS/ })).toHaveCount(0);
});

test("a learner sets study time, takes a day off and moves an item on the calendar", async ({ page }) => {
  const id = await midId();
  // A retry starts from the seeded plan too, whatever a failed run left behind.
  await query("delete from study_pin where user_id = $1", [id]);
  await query("delete from study_day where user_id = $1", [id]);
  await signIn(page, "mid@example.com");
  await page.goto("/plan");
  const cka = page.getByRole("region", { name: /^CKA/ });

  // Usual week: an hour a day, weekends off. Hours a week follows.
  for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]) await page.getByLabel(day, { exact: true }).selectOption("60");
  for (const day of ["Saturday", "Sunday"]) await page.getByLabel(day, { exact: true }).selectOption("0");
  await expect(page.getByText("5 h a week over 5 days.")).toBeVisible();
  // Every day offers the same list, and any other number of minutes through "Custom".
  const optionsOf = (day: string) => page.getByLabel(day, { exact: true }).locator("option").allTextContents();
  expect(await optionsOf("Monday")).toEqual(await optionsOf("Sunday"));
  await page.getByLabel("Saturday", { exact: true }).selectOption("custom");
  await page.getByLabel("Saturday, minutes").fill("50");
  await expect(page.getByText("5 h 50 min a week over 6 days.")).toBeVisible();
  await page.getByLabel("Saturday", { exact: true }).selectOption("0");
  await expect(page.getByText("5 h a week over 5 days.")).toBeVisible();
  await page.getByRole("button", { name: "Save study time" }).click();
  await expect(page.getByText("Study time saved. Your plan is updated.")).toBeVisible();
  const [prefs] = await query<{ m: number[]; h: number }>("select study_minutes m, hours_per_week h from profile where user_id = $1", [id]);
  expect(prefs).toEqual({ m: [60, 60, 60, 60, 60, 0, 0], h: 5 });

  // The calendar shows one month, and each cell its first items in plan order. Near the end of a month too few
  // study days are left in it, so the test moves on to the next month (the exam is 55 days out).
  const busyDays = () =>
    cka
      .locator("[data-day]")
      .evaluateAll((els) => els.map((e) => ({ day: e.getAttribute("data-day")!, items: [...e.querySelectorAll("[data-item]")].map((i) => i.getAttribute("data-item")!) })))
      .then((days) => days.filter((d) => d.items.length > 0));
  let busy = await busyDays();
  if (busy.length < 6) {
    await cka.getByRole("button", { name: "Next month" }).click();
    busy = await busyDays();
  }
  expect(busy.length).toBeGreaterThan(5);

  // A day off: the second study day shown that has items.
  const [, off, from, to] = busy as [unknown, (typeof busy)[number], (typeof busy)[number], (typeof busy)[number]];
  await cka.locator(`[data-day="${off.day}"]`).click({ position: { x: 12, y: 12 } });
  await cka.getByRole("button", { name: "Take this day off" }).click();
  await expect(cka.getByText(/is a day off\.$/)).toBeVisible();
  await expect(cka.locator(`[data-day="${off.day}"] [data-item]`)).toHaveCount(0);
  expect(await query("select minutes from study_day where user_id = $1 and day = $2", [id, off.day])).toEqual([{ minutes: 0 }]);

  // Drag an item to another day.
  const key = await cka.locator(`[data-day="${from.day}"] [data-item]`).first().getAttribute("data-item");
  await cka.locator(`[data-day="${from.day}"] [data-item]`).first().dragTo(cka.locator(`[data-day="${to.day}"]`));
  await expect(cka.getByText(/^Moved /)).toBeVisible();
  await expect(cka.locator(`[data-day="${to.day}"] [data-item="${key}"]`)).toBeVisible();
  expect(await query("select day::text from study_pin where user_id = $1 and item_key = $2", [id, key])).toEqual([{ day: to.day }]);

  // More than the day would take on its own: a second item pulled in stays next to the first, and nothing the
  // day held is pushed out. The items stay when the day's time changes, too.
  // The item pulled in is the second in line after the day. Not the first: the day stops filling at the item next
  // in line, so moving that one away lets the item behind it move up into the day when it is short enough, which
  // is the plan ending sooner rather than an item pushed out, and would make the day's count depend on the content.
  const held = await cka.locator(`[data-day="${to.day}"]`).click({ position: { x: 12, y: 12 } }).then(() => cka.getByRole("button", { name: /^Move / }).count());
  const inLine = (await busyDays()).filter((d) => d.day > to.day).flatMap((d) => d.items.map((item) => ({ day: d.day, item })));
  const { day: farDay, item: extra } = inLine[1]!;
  await cka.locator(`[data-day="${farDay}"] [data-item="${extra}"]`).dragTo(cka.locator(`[data-day="${to.day}"]`));
  await expect(cka.getByRole("button", { name: /^Move / })).toHaveCount(held + 1);
  await cka.getByLabel("Study time on this day").selectOption("15");
  await expect(cka.getByText(/^Study time for .* saved\.$/)).toBeVisible();
  expect((await query<{ item_key: string }>("select item_key from study_pin where user_id = $1 order by item_key", [id])).map((r) => r.item_key)).toEqual([key, extra].sort());
  await expect(cka.getByText("moved here by you")).toHaveCount(2);
  await cka.getByRole("button", { name: "Back to my usual time" }).click();
  await expect(cka.getByText(/is back to your usual time\.$/)).toBeVisible();

  // The same move without dragging: open the day, move its first item back by date.
  await cka.locator(`[data-day="${to.day}"]`).click({ position: { x: 12, y: 12 } });
  await cka.getByRole("button", { name: /^Move / }).first().click();
  await cka.getByLabel("Move to").fill(from.day);
  await cka.getByRole("button", { name: /^Move to / }).click();
  await expect(cka.locator(`[data-day="${from.day}"] [data-item="${key}"]`)).toBeVisible();
  await expectAccessible(page, "plan page with an open day");

  // Undo everything, so later tests see the seeded plan.
  await cka.getByRole("button", { name: "Reorder" }).click();
  await expect(cka.getByText(/^Reordered: /)).toBeVisible();
  expect(await query("select 1 from study_pin where user_id = $1", [id])).toEqual([]);
  await cka.locator(`[data-day="${off.day}"]`).click({ position: { x: 12, y: 12 } });
  await cka.getByRole("button", { name: "Back to my usual time" }).click();
  await expect(cka.getByText(/is back to your usual time\.$/)).toBeVisible();
  await query("update profile set study_minutes = null, hours_per_week = 4 where user_id = $1", [id]);
  await query("delete from study_day where user_id = $1", [id]);
});

test("a learner turns on reminders, gets the weekly plan once, and unsubscribes from the email link", async ({ page, request }) => {
  const id = await midId();
  await signIn(page, "mid@example.com");
  await page.goto("/account#reminders");
  await page.getByLabel(/This week's study plan/).check();
  await page.getByLabel(/A nudge when I have not studied/).check();
  await page.getByLabel(/Exam countdown/).check();
  await page.getByRole("button", { name: "Save reminders" }).click();
  await expect(page.getByText("Reminder settings saved.")).toBeVisible();
  await expectAccessible(page, "account with reminders");

  // Make the weekly email due now: today's weekday in the learner's time zone, from midnight.
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
    new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Bucharest", weekday: "short" }).format(new Date()),
  );
  await query("update profile set remind_day = $2, remind_hour = 0, remind_nudge = false where user_id = $1", [id, weekday]);
  await query("delete from reminder_sent where user_id = $1", [id]);

  expect((await request.post("/api/reminders/run")).status()).toBe(401);
  const run = await request.post("/api/reminders/run", { headers: { authorization: `Bearer ${RUN_TOKEN}` } });
  expect(run.ok()).toBe(true);
  const mails = await query<{ subject: string; text: string }>(
    `select subject, text from outbox_email where "to" = 'mid@example.com' and subject like 'Your study plan for the week of%' order by id desc`,
  );
  expect(mails).toHaveLength(1);
  expect(mails[0]!.text).toContain("CKA exam on");
  // A second run sends nothing new.
  await request.post("/api/reminders/run", { headers: { authorization: `Bearer ${RUN_TOKEN}` } });
  const again = await query(`select id from outbox_email where "to" = 'mid@example.com' and subject like 'Your study plan for the week of%'`);
  expect(again).toHaveLength(1);

  // The link at the bottom stops every reminder, without signing in.
  const link = mails[0]!.text.match(/Stop all study reminders: (\S+)/)?.[1];
  expect(link).toBeTruthy();
  await page.context().clearCookies();
  await page.goto(new URL(link!).pathname + new URL(link!).search);
  await expect(page.getByRole("heading", { name: "Stop study reminders?" })).toBeVisible();
  await expectAccessible(page, "unsubscribe page");
  await page.getByRole("button", { name: "Stop all reminders" }).click();
  await expect(page.getByRole("heading", { name: "Reminders stopped" })).toBeVisible();
  const [prefs] = await query<{ w: boolean; n: boolean; e: boolean }>("select remind_weekly w, remind_nudge n, remind_exam e from profile where user_id = $1", [id]);
  expect(prefs).toEqual({ w: false, n: false, e: false });

  await page.goto("/unsubscribe?u=bad&t=bad");
  await expect(page.getByRole("heading", { name: "This link does not work" })).toBeVisible();
});

test("the plan page emails this week's plan on request", async ({ page }) => {
  await signIn(page, "mid@example.com");
  await page.goto("/plan");
  await page.getByRole("button", { name: "Email me this week's plan" }).click();
  await expect(page.getByText("Sent to mid@example.com.")).toBeVisible();
});

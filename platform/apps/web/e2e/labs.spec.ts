import { expect, test } from "@playwright/test";
import { expectAccessible, query, signIn } from "./helpers";

// The lab controller runs with the fake provider: boots take a second and typing "solve" passes every check.
const LAB = "sample-cka-rbac-pod-reader";

test("a learner runs a lab: boot, terminal, hint, check, extend, finish and results", async ({
  page,
}) => {
  // The page's Content-Security-Policy must allow the terminal socket and the docs frame.
  const cspViolations: string[] = [];
  page.on("console", (m) => {
    if (/Content.Security.Policy/i.test(m.text())) cspViolations.push(m.text());
  });
  await signIn(page, "mid@example.com");
  await page.goto("/labs");
  await expect(
    page.getByRole("heading", { name: "Labs", level: 1 }),
  ).toBeVisible();
  await expectAccessible(page, "Lab catalogue");

  await page.goto(`/labs/${LAB}`);
  await expectAccessible(page, "Lab detail");
  await page.getByRole("button", { name: "Start lab" }).click();
  await expect(page).toHaveURL(/\/labs\/sessions\//);

  const terminal = page.locator("[data-region=terminal][data-state=connected]");
  await terminal.waitFor({ timeout: 30_000 });
  await expect(page.getByTestId("terminal")).toContainText("Fake lab terminal");
  await expectAccessible(page, "Lab player");

  await page.getByRole("button", { name: "Check my work" }).click();
  await expect(page.getByText("0 of 4 checks passed")).toBeVisible();

  await page
    .getByRole("button", { name: /Show hint 1 of/ })
    .first()
    .click();
  await expect(page.getByText("Hint 1:").first()).toBeVisible();

  // One exercise at a time: move on, flag it, come back.
  await expect(page.getByText("Exercise 1 of 3")).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("Exercise 2 of 3")).toBeVisible();
  await page.getByRole("button", { name: "Flag for later" }).click();
  await expect(
    page.getByRole("button", { name: "Flag for later" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: /^Exercise 2: .*flagged$/ }),
  ).toBeVisible();
  // A refresh resumes where the learner was: same exercise, same flag, terminal back.
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByText("Exercise 2 of 3")).toBeVisible();
  await expect(page.getByRole("button", { name: "Flag for later" })).toHaveAttribute("aria-pressed", "true");
  await page.locator("[data-region=terminal][data-state=connected]").waitFor({ timeout: 30_000 });
  await expect(page.getByText("0 of 4 checks passed")).toBeVisible();
  await expect(page).toHaveTitle(/left · Lab/);

  // The banner on every other page leads back to the running lab.
  await page.goto("/today");
  await expect(page.getByText("Your lab is running:")).toBeVisible();
  await page.getByRole("link", { name: "Back to the lab" }).click();
  await expect(page.getByText("Exercise 2 of 3")).toBeVisible();

  await page.getByRole("button", { name: "Previous" }).click();
  await expect(page.getByText("Exercise 1 of 3")).toBeVisible();

  // The docs tab shows the official docs through the controller's docs viewer.
  await page.getByRole("tab", { name: "Documentation" }).click();
  await expect(page.locator("iframe")).toHaveAttribute(
    "src",
    /^http:\/\/kubernetes\.io\.localhost:\d+\/docs\//,
  );
  await page.waitForTimeout(500);
  expect(cspViolations).toEqual([]);
  await page.getByRole("tab", { name: "Exercises" }).click();

  await page.getByTestId("terminal").click();
  await page.keyboard.type("solve");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("terminal")).toContainText(
    "Applied the reference solution",
  );
  await page.getByRole("button", { name: "Check my work" }).click();
  await expect(page.getByText("4 of 4 checks passed")).toBeVisible();

  await page.getByRole("button", { name: "Extend 15 min" }).click();
  await expect(page.getByRole("button", { name: "Extend 15 min" })).toHaveCount(
    0,
  );

  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("button", { name: "Finish and delete cluster" }).click();
  await expect(page).toHaveURL(/\/labs\/history\//, { timeout: 30_000 });
  await expect(page.getByText("100%")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Reference solution" }),
  ).toBeVisible();
  await expectAccessible(page, "Lab results");

  await page.goto("/labs/history");
  await expectAccessible(page, "Lab history");
});

test("an admin sees live lab sessions and can kill one", async ({
  browser,
}) => {
  const learner = await (await browser.newContext()).newPage();
  await signIn(learner, "golden@example.com");
  await learner.goto(`/labs/${LAB}`);
  await learner.getByRole("button", { name: "Start lab" }).click();
  await learner
    .locator("[data-region=terminal][data-state=connected]")
    .waitFor({ timeout: 30_000 });

  const admin = await (await browser.newContext()).newPage();
  await signIn(admin, "admin@example.com");
  await admin.goto("/admin/labs");
  await expectAccessible(admin, "Admin labs");
  await admin
    .getByRole("button", { name: "Kill the lab of golden@example.com" })
    .click();
  await expect(
    admin.getByRole("button", { name: "Kill the lab of golden@example.com" }),
  ).toHaveCount(0);

  // The player notices the session ended and moves to its results page.
  await expect(learner).toHaveURL(/\/labs\/history\//, { timeout: 30_000 });
  await expect(learner.getByText("Ended by an admin")).toBeVisible();
});

test("a full server puts the learner in line and starts their lab on their turn", async ({ page }) => {
  // Fill all three slots with sessions of other learners (rows only; the fake controller has nothing to delete).
  const others = await query<{ id: string }>(`SELECT id FROM "user" WHERE email LIKE '%@cohort.example.com' ORDER BY email LIMIT 3`);
  expect(others).toHaveLength(3);
  const fillers = await query<{ id: string }>(
    `INSERT INTO lab_session (user_id, lab_id, cert_code, provider, minutes, status, ready_at, expires_at)
     SELECT u, $2, 'CKA', 'fake', 30, 'ready', now(), now() + interval '1 hour' FROM unnest($1::text[]) AS u RETURNING id`,
    [others.map((o) => o.id), LAB],
  );
  try {
    await signIn(page, "mid@example.com");
    await page.goto(`/labs/${LAB}`);
    await expect(page.getByText(/Every lab slot on this server is in use/).first()).toBeVisible();
    await page.getByRole("button", { name: "Join the line" }).first().click();
    await expect(page.getByText("You're next. Your lab starts as soon as a slot frees up.")).toBeVisible();
    await expect(page).toHaveTitle(/^#1 in line · /);
    await expectAccessible(page, "Waiting in line");
    expect(await query(`SELECT 1 FROM lab_queue`)).toHaveLength(1);

    // A slot frees up: the waiting page presses Start by itself.
    await query(`UPDATE lab_session SET status = 'finished', ended_at = now() WHERE id = $1`, [fillers[0]!.id]);
    await expect(page).toHaveURL(/\/labs\/sessions\//, { timeout: 20_000 });
    expect(await query(`SELECT 1 FROM lab_queue`)).toHaveLength(0);
    await page.locator("[data-region=terminal][data-state=connected]").waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: "Finish" }).click();
    await page.getByRole("button", { name: "Finish and delete cluster" }).click();
    await expect(page).toHaveURL(/\/labs\/history\//, { timeout: 30_000 });
  } finally {
    await query(`UPDATE lab_session SET status = 'finished', ended_at = now() WHERE id = ANY($1::uuid[]) AND ended_at IS NULL`, [fillers.map((f) => f.id)]);
    await query(`DELETE FROM lab_queue`);
  }
});

test("a lesson lab: found on its lesson, a scenario and goals, several reference solutions", async ({ page }) => {
  await signIn(page, "mid@example.com");
  // The lesson ends with a Practise card that lists the labs naming it.
  await page.goto("/certs/cka/lessons/cka-role-based-access-controls");
  const card = page.getByTestId("lesson-labs");
  await expect(card.getByRole("heading", { name: "Practise: try it on a real cluster" })).toBeVisible();
  await expect(card).toContainText("Build · Level 2 · standard · target 15 min");
  await card.getByRole("link", { name: "Let the CI bot roll out the shop" }).click();

  // The lab page tells the story, states goals and links back to the lesson.
  await expect(page).toHaveURL(/\/labs\/cka-rbac-ci-bot-rollouts$/);
  await expect(page.getByRole("heading", { name: "The situation" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your goals" })).toBeVisible();
  await expect(page.getByText("15 minutes is the target. The lab stays open for 30")).toBeVisible();
  await expect(page.getByRole("link", { name: /Role-based access control/ })).toBeVisible();
  await expectAccessible(page, "Lesson lab detail");

  // The Labs page lists it under its lesson's course section.
  await page.goto("/labs");
  await expect(page.getByRole("heading", { name: /Section \d+: Security/ })).toBeVisible();

  await page.goto("/labs/cka-rbac-ci-bot-rollouts");
  await page.getByRole("button", { name: "Start lab" }).click();
  await expect(page).toHaveURL(/\/labs\/sessions\//);
  await page.locator("[data-region=terminal][data-state=connected]").waitFor({ timeout: 30_000 });
  // The scenario stays above the goal, and the session runs for twice the target.
  await expect(page.getByText("The situation · target 15 min")).toBeVisible();
  const [session] = await query<{ minutes: number }>("select minutes from lab_session order by created_at desc limit 1");
  expect(session?.minutes).toBe(30);
  await expectAccessible(page, "Lesson lab player");

  await page.getByTestId("terminal").click();
  await page.keyboard.type("solve");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("terminal")).toContainText("Applied the reference solution");
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("button", { name: "Finish and delete cluster" }).click();
  await expect(page).toHaveURL(/\/labs\/history\//, { timeout: 30_000 });
  // One scored check and two guards: the guards are conditions, not points.
  await expect(page.getByText("100%", { exact: true })).toBeVisible();
  await expect(page.getByText("1 of 1 checks passed")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Reference solutions" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "2. A reusable ClusterRole, bound only in shop" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Review the lesson" })).toBeVisible();
  await expectAccessible(page, "Lesson lab results");

  // Scrolling to the Practise card read the lesson to its end, which finishes it (the page reports reading as it
  // leaves). Other tests count this learner's finished lessons, so take that reading back.
  for (const table of ["lesson_progress", "lesson_activity"]) await query(`delete from ${table} where lesson_id = 'cka-role-based-access-controls'`);
});

test("the lab player says what is wrong when the terminal cannot connect, and recovers when it can", async ({ page }) => {
  // Stands in for a browser whose terminal WebSocket never gets through (the bug seen on a Windows PC): every
  // attempt closes without an answer. After three in a row the player explains instead of "Reconnecting" forever.
  let refuse = true;
  await page.routeWebSocket(/\/terminal\/[0-9a-f-]{36}/, (ws) => (refuse ? ws.close() : ws.connectToServer()));
  await signIn(page, "golden@example.com");
  await page.goto(`/labs/${LAB}`);
  await page.getByRole("button", { name: "Start lab" }).click();
  await expect(page).toHaveURL(/\/labs\/sessions\//);
  try {
    await expect(page.getByText(/This browser cannot open the terminal connection to localhost:\d+/)).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-region=terminal]")).toHaveAttribute("data-state", "reconnecting");
    // Check my work still works: grading does not need the browser's terminal.
    await page.getByRole("button", { name: "Check my work" }).click();
    await expect(page.getByText("0 of 4 checks passed")).toBeVisible();

    refuse = false;
    await page.locator("[data-region=terminal][data-state=connected]").waitFor({ timeout: 30_000 });
    await expect(page.getByTestId("terminal")).toContainText("Fake lab terminal");
    await expect(page.getByText(/This browser cannot open the terminal connection/)).toHaveCount(0);
  } finally {
    await page.getByRole("button", { name: "Finish" }).click();
    await page.getByRole("button", { name: "Finish and delete cluster" }).click();
    await expect(page).toHaveURL(/\/labs\/history\//, { timeout: 30_000 });
  }
});

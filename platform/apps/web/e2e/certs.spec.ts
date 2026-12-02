import { expect, test } from "@playwright/test";
import { expectAccessible, query, signIn } from "./helpers";

test("the Certifications list shows Studying for a booked focus cert and opens a cert from anywhere on its tile", async ({ page }) => {
  await signIn(page, "mid@example.com");
  await page.goto("/certs");
  // The legend of status pills is gone: each tile says its own status.
  await expect(page.getByRole("list", { name: "Legend" })).toHaveCount(0);
  const cka = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "CKA", exact: true }) });
  // CKA is booked and the focus cert: it reads Studying, with the exam date next to it.
  await expect(cka.getByText("Studying", { exact: true })).toBeVisible();
  await expect(cka.getByText("Booked", { exact: true })).toHaveCount(0);
  await expect(cka.getByText(/^Exam \d/)).toBeVisible();
  await expect(cka.getByRole("link", { name: /^Open CKA\b/ })).toBeVisible();
  // A click on the tile itself, not on the link text, opens the cert page.
  await cka.click({ position: { x: 24, y: 24 } });
  await expect(page).toHaveURL("/certs/cka");
});

test("a learner switches between Kubestronaut and Golden Kubestronaut and the choice is kept", async ({ page }) => {
  await signIn(page, "mid@example.com");
  await page.goto("/certs");
  const picker = page.getByRole("group", { name: "Title to aim for" });
  await expect(picker.getByRole("button", { name: /^Golden Kubestronaut/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "Linux and networking" })).toBeVisible();

  await picker.getByRole("button", { name: /^Kubestronaut/ }).click();
  await expect(picker.getByRole("button", { name: /^Kubestronaut/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "Linux and networking" })).toHaveCount(0);
  const core = page.getByRole("region", { name: "Kubestronaut core" });
  await expect(core.getByRole("link", { name: /^Open [A-Z]+\b/ })).toHaveCount(5);
  // Certs outside the five that the learner already started stay in sight, in their own group.
  await expect(page.getByRole("region", { name: "Your other certs, outside Kubestronaut" }).getByRole("link", { name: /^Open [A-Z]+\b/ })).toHaveCount(1);
  await expect(page.getByText(/^Kubestronaut: \d of 5 passed/)).toBeVisible();
  await expectAccessible(page, "/certs (Kubestronaut)");

  // Kept on the profile, so it holds after a reload and on another device.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Linux and networking" })).toHaveCount(0);
  const [row] = await query<{ goal: string }>("select goal from profile p join \"user\" u on u.id = p.user_id where u.email = 'mid@example.com'");
  expect(row!.goal).toBe("kubestronaut");

  // Back to Golden for the tests that follow.
  await page.getByRole("group", { name: "Title to aim for" }).getByRole("button", { name: /^Golden Kubestronaut/ }).click();
  await expect(page.getByRole("heading", { name: "Linux and networking" })).toBeVisible();
  await expect(page.locator("main li").getByRole("link", { name: /^Open [A-Z]+\b/ })).toHaveCount(17);
});

test("visitors can narrow the catalogue to the five Kubestronaut exams", async ({ page }) => {
  await page.goto("/certs");
  await expect(page.getByRole("link", { name: /Open [A-Z]+$/ })).toHaveCount(17);
  await page.getByRole("navigation", { name: "Title to aim for" }).getByRole("link", { name: /^Kubestronaut/ }).click();
  await expect(page).toHaveURL("/certs?view=kubestronaut");
  await expect(page.getByRole("link", { name: /Open [A-Z]+$/ })).toHaveCount(5);
});

test("the cert page continues from the last lesson and offers the weakest domain next to it", async ({ page }) => {
  await signIn(page, "mid@example.com");
  await page.goto("/certs/cka");
  await expect(page.getByText("Studying", { exact: true }).first()).toBeVisible();
  // The seed marks the first three CKA lessons read, so the course continues after them (or at a lesson an earlier
  // test left half read).
  const resume = page.getByRole("link", { name: /^Continue (with the next lesson|where you left off)\s*Lesson \d+ · / });
  await expect(resume).toBeVisible();
  await expect(page.getByRole("link", { name: /^Practise your weakest domain/ })).toBeVisible();
  const jump = page.getByRole("navigation", { name: "On this page" });
  for (const name of ["Lessons", "Practise", "Exam topics", "Your exam"]) await expect(jump.getByRole("link", { name, exact: true })).toBeVisible();
  // The lesson to continue is marked in the list, and its section starts open.
  await expect(page.locator("#lessons").getByText("Up next")).toBeVisible();
  await resume.click();
  await expect(page).toHaveURL(/\/certs\/cka\/lessons\/cka-/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("a visitor can start the course from the cert page", async ({ page }) => {
  await page.goto("/certs/cka");
  await expect(page.getByRole("link", { name: /^Start the course\s*Lesson 1 · / })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in to practise" })).toBeVisible();
});

test("the Practise card always lists labs and mock exams, greyed out when a cert has none", async ({ page }) => {
  await signIn(page, "mid@example.com");
  await page.goto("/certs/cka");
  const cka = page.getByRole("region", { name: "Practise CKA" });
  await expect(cka.getByRole("link", { name: /^Practice quiz/ })).toBeVisible();
  await expect(cka.getByRole("link", { name: /^Labs \(\d+\)/ })).toHaveAttribute("href", "/labs#cert-CKA");
  await expect(cka.getByRole("link", { name: /^Mock exams \(\d+\)/ })).toHaveAttribute("href", "/mocks#cert-CKA");

  // A cert with no labs or mock exams: both are shown, disabled, and lead nowhere.
  const code = "LFCS";
  await page.goto(`/certs/${code.toLowerCase()}`);
  const card = page.getByRole("region", { name: `Practise ${code}` });
  const labs = card.getByRole("link", { name: /^Labs/ });
  await expect(labs).toHaveAttribute("aria-disabled", "true");
  await expect(labs).not.toHaveAttribute("href");
  await expect(labs).toContainText(`No labs for ${code} yet`);
  await expect(card.getByRole("link", { name: /^Mock exams/ })).toHaveAttribute("aria-disabled", "true");
  await expectAccessible(page, `/certs/${code.toLowerCase()} with disabled practice entries`);
});

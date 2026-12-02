import { expect, test, type Page } from "@playwright/test";
import { expectAccessible, signIn } from "./helpers";

/** Scrolls so the top of the screen is at `share` of the written lesson (the #lesson-reading element). */
async function scrollReading(page: Page, share: number) {
  await page.evaluate((s) => {
    const r = document.getElementById("lesson-reading")!.getBoundingClientRect();
    window.scrollTo(0, window.scrollY + r.top + r.height * s);
  }, share);
}

const LESSON = "/certs/cka/lessons/cka-kubelet";

test("the floating bar follows reading, saves it, resumes it and completes the lesson", async ({ page }) => {
  await signIn(page, "golden@example.com");
  await page.goto(LESSON);
  const bar = page.getByRole("navigation", { name: "Lesson progress and navigation" });
  await expect(bar.getByRole("link", { name: /Previous · Lesson 12/ })).toBeVisible();
  await expect(bar.getByRole("link", { name: /Next · Lesson 14/ })).toBeVisible();
  await expect(bar.getByRole("progressbar")).toHaveAttribute("aria-valuenow", /^[0-9]$/);

  const saved = page.waitForResponse((r) => r.url().includes("/api/lessons/cka-kubelet/progress") && r.ok());
  await scrollReading(page, 0.3);
  await expect(bar).toContainText(/Lesson 13 · [3-5]\d% complete/);
  await expect(bar).toContainText("Video 0%");
  await saved;

  // Coming back opens the text where the learner left it; the video stays at its start.
  await page.goto("/certs/cka");
  await page.goto(LESSON);
  await expect(page.getByText("Picked up where you left off")).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(500);
  await expect(page.getByRole("button", { name: /Watch the lesson/ })).toBeAttached();
  await expectAccessible(page, "lesson page with the progress bar");

  // The end of the text completes the lesson.
  const done = page.waitForResponse(async (r) => r.url().includes("/api/lessons/cka-kubelet/progress") && (await r.json()).done === true);
  await scrollReading(page, 1);
  await expect(bar).toContainText("Lesson 13 complete");
  await done;

  await page.goto("/certs/cka");
  // The section with the lesson to continue (lesson 14) is already open.
  const row = page.locator("#section-core-concepts li").filter({ hasText: "Lesson 13 ·" });
  await expect(row).toContainText("Done");
  await expect(row.getByLabel("Done")).toBeVisible();
});

test("the left menu collapses to icons and stays collapsed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, "golden@example.com");
  await page.goto("/certs");
  const aside = page.locator("aside[data-collapsed]");
  await page.getByRole("button", { name: "Collapse the menu" }).click();
  await expect(aside).toHaveAttribute("data-collapsed", "true");
  await page.reload();
  await expect(aside).toHaveAttribute("data-collapsed", "true");
  await expect(page.getByRole("link", { name: "Certifications" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Expand the menu" }).click();
  await expect(aside).toHaveAttribute("data-collapsed", "false");
});

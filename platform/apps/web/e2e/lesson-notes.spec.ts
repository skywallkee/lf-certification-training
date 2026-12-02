import { expect, test } from "@playwright/test";
import { expectAccessible, query, signIn } from "./helpers";

const LESSON = "/certs/cka/lessons/cka-kube-scheduler";

test("notes on a lesson: pinned to selected text, to the video and to the whole lesson, with a link from Saved", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, "golden@example.com");
  await query("delete from lesson_note where lesson_id = 'cka-kube-scheduler'");
  await page.goto(LESSON);
  const panel = page.getByRole("complementary", { name: "Your notes" });
  await expect(panel.getByText(/No notes yet/)).toBeVisible();

  // The panel sits to the right of the lesson text on a wide screen.
  const text = (await page.locator("#lesson-reading").boundingBox())!;
  const side = (await panel.boundingBox())!;
  expect(side.x).toBeGreaterThan(text.x + text.width - 1);

  // A note about the whole lesson, from the top of the page.
  await panel.getByRole("button", { name: "Add note" }).click();
  await page.getByRole("radio", { name: /Whole lesson/ }).check();
  await page.getByRole("textbox", { name: "Your note" }).fill("Overall: filter, then score.");
  await page.getByRole("textbox", { name: /^Title/ }).fill("Scheduler in one line");
  await page.getByRole("button", { name: "Save note" }).click();
  // A new note opens; folding it leaves its title.
  await expect(panel.getByText("Overall: filter, then score.")).toBeVisible();
  await panel.getByRole("button", { name: /^Scheduler in one line/ }).click();
  await expect(panel.getByText("Overall: filter, then score.")).toBeHidden();
  await expect(panel.getByText("Scheduler in one line")).toBeVisible();

  // Select words in the lesson: "Add note" appears next to them and the note keeps the quote.
  const para = page.locator("#lesson-reading .prose-lesson > p").nth(1);
  await para.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await para.selectText();
  // The button sits under the selected text, clear of the browser's own selection menu, which opens above it.
  const add = page.locator("button.fixed", { hasText: "Add note" });
  const selected = await page.evaluate(() => window.getSelection()!.getRangeAt(0).getBoundingClientRect().bottom);
  expect((await add.boundingBox())!.y).toBeGreaterThanOrEqual(selected);
  await add.click();
  await expect(page.getByRole("radio", { name: /The selected text/ })).toBeChecked();
  await page.getByRole("textbox", { name: "Your note" }).fill("Pinned to a paragraph.");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(panel.getByText("Pinned to a paragraph.")).toBeVisible();
  await expect(panel.locator("blockquote")).toBeVisible();

  // While the video plays, the bar's Note button pins the note to the video's time.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole("button", { name: /Watch the lesson|Resume/ }).click();
  const bar = page.getByRole("navigation", { name: "Lesson progress and navigation" });
  await bar.getByRole("button", { name: /^Note.*add a note here/ }).click();
  await expect(page.getByRole("radio", { name: /Video at \d+:\d\d/ })).toBeChecked();
  await page.getByRole("textbox", { name: "Your note" }).fill("Seen in the video.");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(bar.getByRole("button", { name: /^Note\s*3\b/ })).toBeVisible();

  // Three views: all together, beside the text, in video order.
  await panel.getByRole("button", { name: /^By video time/ }).click();
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  await expect(panel.getByRole("button", { name: /Video · \d+:\d\d/ })).toBeVisible();
  await panel.getByRole("button", { name: /^By place/ }).click();
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  await para.scrollIntoViewIfNeeded();
  const card = (await panel.getByRole("listitem").boundingBox())!;
  const spot = (await para.boundingBox())!;
  expect(Math.abs(card.y - spot.y)).toBeLessThan(40);
  await panel.getByRole("button", { name: "All", exact: true }).click();
  await expect(panel.getByRole("listitem")).toHaveCount(3);
  // Notes are folded by default: one with no title shows the start of its text, and opens on a click.
  const folded = panel.getByRole("button", { name: /^Pinned to a paragraph\./ });
  await expect(folded).toHaveAttribute("aria-expanded", "false");
  await folded.click();
  await expect(panel.locator("blockquote")).toBeVisible();
  await expectAccessible(page, "lesson page with notes");

  // Edit and delete.
  const whole = panel.getByRole("listitem").filter({ hasText: "Scheduler in one line" });
  await whole.getByRole("button", { name: /^Scheduler in one line/ }).click();
  await whole.getByRole("button", { name: "Edit note" }).click();
  const editing = panel.getByRole("listitem").filter({ has: page.getByRole("textbox", { name: "Edit note" }) });
  await editing.getByRole("textbox", { name: "Edit note" }).fill("Overall: filter, score, bind.");
  await editing.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel.getByText("Overall: filter, score, bind.")).toBeVisible();
  const video = panel.getByRole("listitem").filter({ hasText: "Seen in the video." });
  // It was just written, so it may still be open.
  const fold = video.getByRole("button").first();
  if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
  await video.getByRole("button", { name: "Delete note" }).click();
  await video.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(panel.getByRole("listitem")).toHaveCount(2);

  // Saved lists the notes; each links to its note on the lesson page.
  const [row] = await query<{ id: string }>("select id from lesson_note where body = 'Pinned to a paragraph.'");
  await page.goto("/saved");
  await expect(page.getByText("Pinned to a paragraph.")).toBeVisible();
  await page.goto(`${LESSON}#note-${row!.id}`);
  const linked = page.locator(`#note-${row!.id}`);
  await expect(linked).toBeInViewport();
  await expect(linked).toContainText("Pinned to a paragraph.");
});

test("on a phone the Save and Note buttons stay on the floating bar and the page does not scroll sideways", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signIn(page, "golden@example.com");
  await page.goto(LESSON);
  const bar = page.getByRole("navigation", { name: "Lesson progress and navigation" });
  const save = bar.getByRole("button", { name: /^Saved? lesson$/ });
  const was = await save.getAttribute("aria-pressed");
  await save.click();
  await expect(save).toHaveAttribute("aria-pressed", was === "true" ? "false" : "true");
  await save.click();
  await expect(save).toHaveAttribute("aria-pressed", was ?? "false");
  await bar.getByRole("button", { name: /^Note.*add a note here/ }).click();
  await expect(page.getByRole("dialog", { name: "Add a note" })).toBeVisible();
  await page.keyboard.press("Escape");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

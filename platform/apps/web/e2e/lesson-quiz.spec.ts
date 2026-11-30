import { expect, test, type Page } from "@playwright/test";
import { expectAccessible, query, signIn } from "./helpers";

const LESSON = "/certs/cka/lessons/cka-pods";

/** Answers the current question with its first option (and the second when it asks for several), then moves on. */
async function answerOne(page: Page, n: number, total: number) {
  await expect(page.getByRole("heading", { name: `Question ${n} of ${total}`, level: 1 })).toBeVisible();
  await page.keyboard.press("1");
  if (await page.getByText("Choose all that apply.", { exact: true }).isVisible()) await page.keyboard.press("2");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^(Correct\.|Not quite\. Here is why\.)$/)).toBeVisible();
  await page.keyboard.press("Enter");
}

test.afterAll(async () => {
  // Leave the golden learner as the other tests expect: no lesson quizzes, no review items from them.
  await query(
    `delete from review_item r using "user" u where r.user_id = u.id and u.email = 'golden@example.com'
       and r.question_id in (select id from question where lesson_id = 'cka-pods')`,
  );
  await query(`delete from quiz q using "user" u where q.user_id = u.id and u.email = 'golden@example.com' and q.kind = 'lesson'`);
});

test("a signed-out visitor sees the lesson quiz and is asked to sign in", async ({ page }) => {
  await page.goto(LESSON);
  const card = page.getByRole("region", { name: "Quiz: check what you learned" });
  await expect(card).toContainText("5 questions on this lesson");
  await card.getByRole("link", { name: "Sign in to take the quiz" }).click();
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fcerts%2Fcka%2Flessons%2Fcka-pods/);
});

test("the end-of-lesson quiz asks the lesson's questions, can be resumed, and keeps the last score", async ({ page }) => {
  await signIn(page, "golden@example.com");
  await page.goto(LESSON);
  const card = page.getByRole("region", { name: "Quiz: check what you learned" });
  await expect(card).toContainText("5 questions on this lesson");
  await expectAccessible(page, "lesson page with its quiz");
  await card.getByRole("button", { name: "Start the quiz" }).click();
  await expect(page).toHaveURL(/\/quiz\//);
  await expect(page.getByText(/Lesson 15 quiz: Pods/)).toBeVisible();

  // Leave after one answer: the lesson offers to resume, and Resume opens the same attempt.
  await answerOne(page, 1, 5);
  const attempt = page.url();
  await page.getByRole("link", { name: "Exit quiz" }).click();
  await expect(page).toHaveURL(LESSON);
  await card.getByRole("button", { name: "Resume the quiz (1 of 5 answered)" }).click();
  await expect(page).toHaveURL(attempt);

  for (let i = 2; i <= 5; i++) await answerOne(page, i, 5);
  await expect(page.getByRole("heading", { name: /of 5 right/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Next: Lesson 16 · Pods with YAML/ })).toBeVisible();
  await expectAccessible(page, "lesson quiz results");

  // Every question came from this lesson's bank.
  const asked = await query<{ lesson_id: string | null }>(
    `select q.lesson_id from quiz z cross join unnest(z.question_ids) as u(qid) join question q on q.id = u.qid where z.id = $1`,
    [attempt.split("/quiz/")[1]],
  );
  expect(asked.map((r) => r.lesson_id)).toEqual(Array(5).fill("cka-pods"));

  await page.getByRole("link", { name: "Back to the lesson" }).click();
  await expect(card).toContainText(/Last try: \d of 5 right/);
  await expect(card.getByRole("button", { name: "Take the quiz again" })).toBeVisible();
});

test("a lesson without questions shows no quiz", async ({ page }) => {
  await signIn(page, "golden@example.com");
  await query(`update question set published = false where lesson_id = 'cka-kubectl-explain'`);
  try {
    await page.goto("/certs/cka/lessons/cka-kubectl-explain");
    await expect(page.getByRole("heading", { name: /kubectl explain/, level: 1 })).toBeVisible();
    await expect(page.getByTestId("lesson-quiz")).toHaveCount(0);
  } finally {
    await query(`update question set published = true where lesson_id = 'cka-kubectl-explain'`);
  }
});

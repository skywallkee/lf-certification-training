import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { PASSWORD, query, signIn } from "./helpers";

/**
 * Text that learners write (discussion posts, their display name, lesson notes) is shown to other learners. None of
 * it may run as script, whatever Markdown or HTML it contains.
 */
const PAYLOADS = [
  `<script>window.__xss = "script"</script>`,
  `<img src=x onerror="window.__xss='img'">`,
  `[click me](javascript:window.__xss='link')`,
  `<a href="javascript:window.__xss='a'">a</a>`,
  `![pic](javascript:window.__xss='md-img')`,
  `<svg onload="window.__xss='svg'"></svg>`,
  `<iframe src="javascript:window.__xss='iframe'"></iframe>`,
  `[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)`,
  '<div style="background:url(javascript:alert(1))">styled</div>',
  "```\n</code><script>window.__xss='fence'</script>\n```",
];

/** A learner of its own (seeded learners may be sitting a mock exam, which hides discussions). */
async function newViewer(): Promise<{ id: string; email: string }> {
  const id = randomUUID();
  const email = `xss-viewer-${id.slice(0, 8)}@example.com`;
  await query(`insert into "user" (id, name, email, email_verified, created_at, updated_at) values ($1, 'XSS viewer', $2, true, now(), now())`, [id, email]);
  await query(`insert into account (id, account_id, provider_id, user_id, password, created_at, updated_at) values ($1, $2, 'credential', $2, $3, now(), now())`, [randomUUID(), id, await hashPassword(PASSWORD)]);
  await query(`insert into profile (user_id, time_zone, goal, hours_per_week, focus_cert, onboarded_at) values ($1, 'UTC', 'golden', 4, 'CKA', now())`, [id]);
  return { id, email };
}

/** Fails on anything that ran or that could run on a click. */
async function expectInert(page: Page) {
  const dialogs: string[] = [];
  page.on("dialog", (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  expect(await page.evaluate(() => (window as unknown as { __xss?: string }).__xss)).toBeUndefined();
  const main = page.locator("main");
  expect(await main.locator("script, iframe, object, embed, svg[onload]").count()).toBe(0);
  const bad = await main.evaluate((root) =>
    [...root.querySelectorAll("*")].flatMap((el) => [
      ...[...el.attributes].filter((a) => /^on/i.test(a.name)).map((a) => `${el.tagName} ${a.name}`),
      ...["href", "src", "action", "formaction"].flatMap((attr) => {
        const v = el.getAttribute(attr) ?? "";
        return /^\s*(javascript|data|vbscript):/i.test(v) ? [`${el.tagName} ${attr}=${v.slice(0, 40)}`] : [];
      }),
    ]),
  );
  expect(bad).toEqual([]);
  // Click every link a payload made: none may run script.
  for (const link of await main.getByRole("link", { name: /click me|^a$|^x$/ }).all()) await link.click({ trial: true });
  expect(dialogs).toEqual([]);
}

test("discussion posts and author names render as text, never as script", async ({ page }) => {
  const id = randomUUID();
  await query(`insert into "user" (id, name, email, email_verified, created_at, updated_at) values ($1, $2, $3, true, now(), now())`, [
    id,
    `<img src=x onerror="window.__xss='name'">`,
    `xss-${id.slice(0, 8)}@example.com`,
  ]);
  for (const body of PAYLOADS) {
    await query(`insert into discussion_post (target_type, target_id, user_id, body) values ('lesson', 'cka-dns', $1, $2)`, [id, body]);
  }
  const viewer = await newViewer();
  try {
    await signIn(page, viewer.email);
    await page.goto("/discuss/lesson/cka-dns");
    await expect(page.getByText("styled")).toBeVisible();
    await expectInert(page);
  } finally {
    await query(`delete from "user" where id = any($1)`, [[id, viewer.id]]);
  }
});

test("lesson notes render as text on the Saved page", async ({ page }) => {
  const viewer = await newViewer();
  const id = viewer.id;
  const noteIds = PAYLOADS.map(() => randomUUID().slice(0, 12));
  for (const [i, body] of PAYLOADS.entries()) {
    await query(`insert into lesson_note (id, user_id, lesson_id, body, title) values ($1, $2, 'cka-dns', $3, $4)`, [noteIds[i], id, body, i === 0 ? `<b onmouseover="window.__xss='t'">t</b>` : null]);
  }
  try {
    await signIn(page, viewer.email);
    await page.goto("/saved");
    await expectInert(page);
    await page.goto("/certs/cka/lessons/cka-dns");
    await expectInert(page);
  } finally {
    await query(`delete from "user" where id = $1`, [id]);
  }
});

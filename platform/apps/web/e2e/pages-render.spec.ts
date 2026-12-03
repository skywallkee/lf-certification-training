import { expect, test, type Page } from "@playwright/test";
import { query, signIn } from "./helpers";

/**
 * Every page learners can reach renders: each cert, each published lesson, each lab and practical mock exam. A
 * lesson whose MDX breaks, a lab with a bad field or a page that throws shows up here, one line per broken page,
 * instead of in a learner's browser. Fetches the server-rendered HTML (no browser rendering), so the whole
 * catalogue takes seconds.
 */

/** Problems with one page, or null when it rendered. Next answers a thrown page with 500 or an error document. */
async function renderProblem(page: Page, path: string, expectText: string): Promise<string | null> {
  const res = await page.request.get(path, { maxRedirects: 0, failOnStatusCode: false });
  if (res.status() !== 200) return `${path}: HTTP ${res.status()}`;
  const html = await res.text();
  if (html.includes('id="__next_error__"') || html.includes("Application error")) return `${path}: rendered the error page`;
  const plain = html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
  if (!plain.includes(expectText)) return `${path}: missing "${expectText}"`;
  return null;
}

async function expectAllRender(page: Page, pages: { path: string; text: string }[]) {
  expect(pages.length).toBeGreaterThan(0);
  const problems: string[] = [];
  // A few at a time: fast, without flooding the server.
  for (let i = 0; i < pages.length; i += 6) {
    const batch = await Promise.all(pages.slice(i, i + 6).map((p) => renderProblem(page, p.path, p.text)));
    problems.push(...batch.filter((p): p is string => p !== null));
  }
  expect(problems, `${problems.length} of ${pages.length} pages did not render`).toEqual([]);
}

test("every cert page and every published lesson renders", async ({ page }) => {
  test.setTimeout(180_000);
  const certs = await query<{ code: string; name: string }>("select code, name from certification order by code");
  const lessons = await query<{ id: string; cert_code: string; title: string }>(
    "select id, cert_code, title from lesson where published order by cert_code, id",
  );
  expect(lessons.length).toBeGreaterThan(100);
  await expectAllRender(page, [
    ...certs.map((c) => ({ path: `/certs/${c.code.toLowerCase()}`, text: c.name })),
    ...lessons.map((l) => ({ path: `/certs/${l.cert_code.toLowerCase()}/lessons/${l.id}`, text: l.title })),
  ]);
});

test("every published lab and practical mock exam page renders for a learner", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, "golden@example.com");
  const items = await query<{ id: string; kind: string; title: string }>("select id, kind, title from lab where published order by kind, id");
  expect(items.some((i) => i.kind === "lab")).toBe(true);
  expect(items.some((i) => i.kind === "mock")).toBe(true);
  await expectAllRender(page, items.map((i) => ({ path: `/${i.kind === "mock" ? "mocks" : "labs"}/${i.id}`, text: i.title })));
});

test("the main pages load in the browser without script errors", async ({ page }) => {
  test.setTimeout(120_000);
  // Uncaught exceptions and console errors (a hydration mismatch, a failed chunk) on pages that otherwise look fine.
  // Failed network requests are left out: the narrator is not running here, and those are covered elsewhere.
  // Signed in, it stays off lesson pages: opening one records reading progress that other tests count.
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`${page.url()}: ${err.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(`${page.url()}: ${m.text()}`);
  });
  const visit = async (path: string) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    // Let client components mount and effects run.
    await page.waitForLoadState("networkidle").catch(() => undefined);
  };
  for (const path of ["/", "/certs", "/certs/cka", "/certs/cka/lessons/cka-course-introduction", "/search?q=pod"]) await visit(path);
  await signIn(page, "mid@example.com");
  for (const path of ["/today", "/certs/cka", "/plan", "/review", "/saved", "/progress", "/practice", "/labs", "/mocks", "/account"]) {
    await visit(path);
  }
  expect(errors).toEqual([]);
});

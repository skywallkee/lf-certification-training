import { randomUUID } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { expect, request, test, type APIRequestContext } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { PASSWORD, query } from "./helpers";

/**
 * Who can reach what. Every page and API route under src/app is listed below with who may open it, and a test
 * fails when a new route is added without an entry, so access rules are decided for every route rather than
 * assumed. Requests go straight to the server (no browser), signed in through the auth API.
 */

type Access = "public" | "signed-in" | "admin" | "own";
const U = "00000000-0000-4000-8000-000000000000";

/** Route file (relative to src/app, route groups removed) → a URL to try and who may open it. */
const ROUTES: Record<string, { url: string; access: Access; method?: "GET" | "POST" } | { skip: string }> = {
  "page.tsx": { url: "/", access: "public" },
  "forgot-password/page.tsx": { url: "/forgot-password", access: "public" },
  "reset-password/page.tsx": { url: "/reset-password", access: "public" },
  "sign-in/page.tsx": { url: "/sign-in", access: "public" },
  "sign-up/page.tsx": { url: "/sign-up", access: "public" },
  "unsubscribe/page.tsx": { url: "/unsubscribe", access: "public" },
  "verify-email/page.tsx": { url: "/verify-email", access: "public" },
  "certs/page.tsx": { url: "/certs", access: "public" },
  "certs/[code]/page.tsx": { url: "/certs/cka", access: "public" },
  "certs/[code]/domains/[domain]/page.tsx": { url: "/certs/kcna/domains/kubernetes-fundamentals", access: "public" },
  "certs/[code]/domains/[domain]/competencies/[competency]/page.tsx": { url: "/certs/kcna/domains/kubernetes-fundamentals/competencies/administration", access: "public" },
  "certs/[code]/lessons/[lesson]/page.tsx": { url: "/certs/cka/lessons/cka-course-introduction", access: "public" },
  "search/page.tsx": { url: "/search?q=pod", access: "public" },
  "path/page.tsx": { skip: "a permanent redirect to /certs" },
  "api/health/route.ts": { url: "/api/health", access: "public" },
  "api/search/route.ts": { url: "/api/search?q=pod", access: "public" },
  "api/auth/[...all]/route.ts": { skip: "Better Auth's own endpoints; sign-in and its origin check are tested below" },
  "api/unsubscribe/route.ts": { skip: "works without an account by design; its signed token is tested in the integration tests" },
  "api/narration/[lesson]/[hash]/route.ts": { skip: "public audio of published lessons; the admin-only preview is tested below" },
  "api/reminders/run/route.ts": { skip: "bearer token, tested below" },
  "api/narration/prewarm/route.ts": { skip: "bearer token, tested below" },

  "onboarding/page.tsx": { url: "/onboarding", access: "signed-in" },
  "account/page.tsx": { url: "/account", access: "signed-in" },
  "certs/[code]/readiness/page.tsx": { url: "/certs/cka/readiness", access: "signed-in" },
  "discuss/[type]/[...id]/page.tsx": { url: "/discuss/lesson/cka-course-introduction", access: "signed-in" },
  "labs/page.tsx": { url: "/labs", access: "signed-in" },
  "labs/[id]/page.tsx": { url: "/labs/sample-cka-rbac-pod-reader", access: "signed-in" },
  "labs/history/page.tsx": { url: "/labs/history", access: "signed-in" },
  "labs/history/[id]/page.tsx": { url: "/labs/history/:lab", access: "own" },
  "mocks/page.tsx": { url: "/mocks", access: "signed-in" },
  "mocks/[id]/page.tsx": { url: "/mocks/sample-cka-mock-full", access: "signed-in" },
  "mocks/custom/[cert]/page.tsx": { url: "/mocks/custom/cka", access: "signed-in" },
  "mocks/history/page.tsx": { url: "/mocks/history", access: "signed-in" },
  "plan/page.tsx": { url: "/plan", access: "signed-in" },
  "practice/page.tsx": { url: "/practice", access: "signed-in" },
  "progress/page.tsx": { url: "/progress", access: "signed-in" },
  "review/page.tsx": { url: "/review", access: "signed-in" },
  "saved/page.tsx": { url: "/saved", access: "signed-in" },
  "today/page.tsx": { url: "/today", access: "signed-in" },
  "api/labs/queue/route.ts": { url: "/api/labs/queue", access: "signed-in", method: "POST" },
  "api/lessons/[lesson]/progress/route.ts": { url: "/api/lessons/cka-course-introduction/progress", access: "signed-in", method: "POST" },

  "labs/sessions/[id]/page.tsx": { url: "/labs/sessions/:lab", access: "own" },
  "mocks/attempts/[id]/page.tsx": { url: "/mocks/attempts/:exam", access: "own" },
  "mocks/results/[id]/page.tsx": { url: "/mocks/results/:exam", access: "own" },
  "mocks/quiz/[id]/page.tsx": { url: "/mocks/quiz/:quiz", access: "own" },
  "mocks/quiz-results/[id]/page.tsx": { url: "/mocks/quiz-results/:quiz", access: "own" },
  "quiz/[id]/page.tsx": { url: "/quiz/:practice", access: "own" },
  "api/labs/sessions/[id]/route.ts": { url: "/api/labs/sessions/:lab", access: "own" },
  "api/labs/sessions/[id]/check/route.ts": { url: "/api/labs/sessions/:lab/check", access: "own" },
  "api/labs/sessions/[id]/state/route.ts": { url: "/api/labs/sessions/:lab/state", access: "own", method: "POST" },
  "api/labs/sessions/[id]/terminal-token/route.ts": { url: "/api/labs/sessions/:lab/terminal-token", access: "own", method: "POST" },
  "api/labs/sessions/[id]/window-leave/route.ts": { skip: "a beacon that only ever counts on the caller's own running exam; tested below" },

  "admin/page.tsx": { url: "/admin", access: "admin" },
  "admin/analytics/page.tsx": { url: "/admin/analytics", access: "admin" },
  "admin/content/page.tsx": { url: "/admin/content", access: "admin" },
  "admin/content/[type]/new/page.tsx": { url: "/admin/content/lesson/new", access: "admin" },
  "admin/content/[type]/[id]/page.tsx": { url: "/admin/content/lesson/cka-course-introduction", access: "admin" },
  "admin/discussions/page.tsx": { url: "/admin/discussions", access: "admin" },
  "admin/health/page.tsx": { url: "/admin/health", access: "admin" },
  "admin/labs/page.tsx": { url: "/admin/labs", access: "admin" },
  "admin/users/page.tsx": { url: "/admin/users", access: "admin" },
  "api/admin/content/[type]/[id]/route.ts": { url: "/api/admin/content/lesson/cka-course-introduction", access: "admin" },
};

function routeFiles(dir: string, rel = ""): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    // Route groups like (shell) do not appear in URLs.
    const next = /^\(.*\)$/.test(name) ? rel : rel ? `${rel}/${name}` : name;
    if (statSync(full).isDirectory()) return routeFiles(full, next);
    return name === "page.tsx" || name === "route.ts" ? [rel ? `${rel}/${name}` : name] : [];
  });
}

test("every page and API route has an access rule", () => {
  const files = routeFiles(path.resolve(import.meta.dirname, "../src/app")).sort();
  expect(files.filter((f) => !(f in ROUTES)), "routes without an entry in ROUTES").toEqual([]);
  expect(Object.keys(ROUTES).filter((f) => !files.includes(f)), "entries for routes that no longer exist").toEqual([]);
});

const BASE = `http://localhost:${process.env.E2E_PORT ?? 4100}`;

async function newUser(label: string, role: "user" | "admin" = "user") {
  const id = randomUUID();
  const email = `access-${label}-${id.slice(0, 8)}@example.com`;
  await query(`insert into "user" (id, name, email, email_verified, role, created_at, updated_at) values ($1, $2, $3, true, $4, now(), now())`, [id, `Access ${label}`, email, role]);
  await query(`insert into account (id, account_id, provider_id, user_id, password, created_at, updated_at) values ($1, $2, 'credential', $2, $3, now(), now())`, [randomUUID(), id, await hashPassword(PASSWORD)]);
  await query(`insert into profile (user_id, time_zone, goal, hours_per_week, focus_cert, onboarded_at) values ($1, 'UTC', 'golden', 4, 'CKA', now())`, [id]);
  return { id, email };
}

/** Posts a sign-in, waiting out Better Auth's limit of a few sign-ins per address every 10 seconds. */
async function postSignIn(ctx: APIRequestContext, email: string) {
  for (let attempt = 0; ; attempt++) {
    const res = await ctx.post("/api/auth/sign-in/email", { data: { email, password: PASSWORD } });
    if (res.status() !== 429 || attempt === 5) return res;
    const wait = Number(res.headers()["x-retry-after"] ?? 5);
    await new Promise((r) => setTimeout(r, (Math.min(Math.max(wait, 1), 15) + 0.5) * 1000));
  }
}

/** A request context signed in as this user (or anonymous), that does not follow redirects. */
async function as(email?: string): Promise<APIRequestContext> {
  const ctx = await request.newContext({ baseURL: BASE, maxRedirects: 0, extraHTTPHeaders: { origin: BASE } });
  if (email) expect((await postSignIn(ctx, email)).status(), `sign in as ${email}`).toBe(200);
  return ctx;
}

test.describe("access by role", () => {
  let anon: APIRequestContext, learner: APIRequestContext, admin: APIRequestContext, other: APIRequestContext, owner: APIRequestContext;
  const ids: Record<string, string> = {};

  test.beforeAll(async () => {
    // Five sign-ins, spaced out by Better Auth's sign-in limit.
    test.setTimeout(120_000);
    const [o, x, a] = [await newUser("owner"), await newUser("other"), await newUser("admin", "admin")];
    // The owner's finished lab, finished practical mock, finished multiple-choice mock and practice quiz.
    const [lab] = await query<{ id: string }>(
      `insert into lab_session (user_id, lab_id, cert_code, provider, minutes, mode, status, ready_at, started_at, ended_at, score)
       values ($1, 'sample-cka-rbac-pod-reader', 'CKA', 'fake', 20, 'lab', 'finished', now() - interval '30 min', now() - interval '30 min', now() - interval '10 min', 50) returning id`,
      [o.id],
    );
    const [exam] = await query<{ id: string }>(
      `insert into lab_session (user_id, lab_id, cert_code, provider, minutes, mode, status, ready_at, started_at, ended_at, score)
       values ($1, 'sample-cka-mock-full', 'CKA', 'fake', 120, 'exam', 'finished', now() - interval '3 hours', now() - interval '3 hours', now() - interval '1 hour', 70) returning id`,
      [o.id],
    );
    const [mcq] = await query<{ id: string }>(
      `insert into quiz (user_id, kind, feedback, cert_code, question_ids, mock_id, expires_at, finished_at, score, draft)
       values ($1, 'mock', 'end', 'KCNA', '{}', 'sample-kcna-mock-full', now() - interval '1 hour', now() - interval '1 hour', 0, '{"answers":{},"flags":[],"current":0}') returning id`,
      [o.id],
    );
    const [practice] = await query<{ id: string }>(`insert into quiz (user_id, kind, feedback, cert_code, question_ids) values ($1, 'practice', 'instant', 'KCNA', '{}') returning id`, [o.id]);
    Object.assign(ids, { lab: lab!.id, exam: exam!.id, quiz: mcq!.id, practice: practice!.id });
    anon = await as();
    learner = await as("mid@example.com");
    admin = await as(a.email);
    other = await as(x.email);
    owner = await as(o.email);
  });
  test.afterAll(async () => {
    await Promise.all([anon, learner, admin, other, owner].map((c) => c?.dispose()));
    // Leave no extra admins or learners behind for the specs that count users (last-admin guard, analytics).
    await query(`delete from lab where id like 'custom-cka-access-%'`);
    await query(`delete from "user" where email like 'access-%@example.com'`);
  });

  const fill = (url: string) => url.replace(/:(\w+)/g, (_, k: string) => ids[k] ?? U);
  const call = (ctx: APIRequestContext, method: string | undefined, url: string) =>
    method === "POST" ? ctx.post(fill(url), { data: {} }) : ctx.get(fill(url));
  const where = (res: { headers(): Record<string, string> }) => res.headers()["location"]?.replace(BASE, "") ?? "";

  for (const [file, rule] of Object.entries(ROUTES)) {
    if ("skip" in rule) continue;
    test(`${rule.access}: ${rule.method ?? "GET"} ${rule.url} (${file})`, async () => {
      const api = rule.url.startsWith("/api/");
      const res = await call(anon, rule.method, rule.url);
      if (rule.access === "public") {
        expect(res.status()).toBe(200);
        return;
      }
      // Anonymous: pages send to sign-in and come back; APIs answer 401 (or 404 for admin APIs, which hide themselves).
      if (api) expect([401, 404]).toContain(res.status());
      else {
        expect(res.status()).toBe(307);
        expect(where(res)).toMatch(/^\/sign-in\?next=%2F/);
      }

      if (rule.access === "admin") {
        const asLearner = await call(learner, rule.method, rule.url);
        if (api) expect(asLearner.status()).toBe(404);
        else expect([asLearner.status(), where(asLearner)]).toEqual([307, "/today"]);
        expect((await call(admin, rule.method, rule.url)).status()).toBe(200);
      }

      if (rule.access === "own") {
        // Another learner cannot tell the item exists; its owner can open it.
        expect((await call(other, rule.method, rule.url)).status()).toBe(404);
        expect((await call(admin, rule.method, rule.url)).status(), "admins open learners' sessions only from Admin > Labs").toBe(404);
        expect((await call(owner, rule.method, rule.url)).status()).not.toBe(404);
      }

      if (rule.access === "signed-in") expect((await call(learner, rule.method, rule.url)).status()).toBeLessThan(500);
    });
  }

  test("a generated mock exam opens only for the learner it was made for", async () => {
    const [row] = await query<{ id: string }>(`select user_id as id from lab_session where id = $1`, [ids.lab]);
    const ownerId = row!.id;
    const mockId = `custom-cka-access-${Date.now()}`;
    // A copy of a fixture mock, made for the owner the way the setup screen stores one.
    await query(
      `insert into lab select (jsonb_populate_record(null::lab, to_jsonb(l) || jsonb_build_object(
         'id', $1::text, 'origin', 'generated', 'published', false, 'title', 'Custom CKA mock exam', 'exam_config', $2::jsonb))).*
       from lab l where id = 'sample-cka-mock-full'`,
      [mockId, JSON.stringify({ owner: ownerId })],
    );
    expect((await owner.get(`/mocks/${mockId}`)).status()).toBe(200);
    expect((await other.get(`/mocks/${mockId}`)).status()).toBe(404);
  });

  test("the exam window beacon never counts on another learner's attempt", async () => {
    const [running] = await query<{ id: string }>(
      `insert into lab_session (user_id, lab_id, cert_code, provider, minutes, mode, status, ready_at, started_at)
       select user_id, 'sample-cka-mock-full', 'CKA', 'fake', 120, 'exam', 'ready', now(), now() from lab_session where id = $1 returning id`,
      [ids.lab],
    );
    try {
      const res = await other.post(`/api/labs/sessions/${running!.id}/window-leave`);
      expect(await res.json()).toEqual({ counted: false });
      expect(await (await owner.post(`/api/labs/sessions/${running!.id}/window-leave`)).json()).toEqual({ counted: true });
      const [row] = await query<{ n: number }>(`select window_leaves as n from lab_session where id = $1`, [running!.id]);
      expect(row!.n).toBe(1);
    } finally {
      await query(`update lab_session set status = 'finished', ended_at = now() where id = $1`, [running!.id]);
    }
  });

  test("the editor's narration preview is for admins only", async () => {
    expect((await learner.get(`/api/narration/preview/${"0".repeat(32)}?t=hi&v=af_heart&s=1`)).status()).toBe(403);
    expect((await anon.get(`/api/narration/preview/${"0".repeat(32)}?t=hi&v=af_heart&s=1`)).status()).toBe(403);
  });

  test("scheduler endpoints need their bearer token", async () => {
    for (const url of ["/api/reminders/run", "/api/narration/prewarm"]) {
      expect((await anon.post(url)).status()).toBe(401);
      expect((await anon.post(url, { headers: { authorization: "Bearer wrong" } })).status()).toBe(401);
      expect((await learner.post(url)).status(), "a session cookie is not the token").toBe(401);
    }
  });
});

test.describe("sign-in hardening", () => {
  // Each test signs in, spaced out by Better Auth's sign-in limit.
  test.describe.configure({ timeout: 90_000 });
  test("refuses a sign-in posted from another site", async () => {
    const ctx = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { origin: "https://evil.example" } });
    const res = await postSignIn(ctx, "mid@example.com");
    expect(res.status()).toBe(403);
    expect(res.headers()["set-cookie"] ?? "").not.toContain("session_token");
    await ctx.dispose();
  });

  test("the session cookie is HttpOnly and SameSite", async () => {
    const ctx = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { origin: BASE } });
    const res = await postSignIn(ctx, "mid@example.com");
    const cookie = res.headersArray().find((h) => h.name.toLowerCase() === "set-cookie" && h.value.includes("session_token"))?.value ?? "";
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=(Lax|Strict)/i);
    await ctx.dispose();
  });

  test("next= never sends a signed-in learner to another site", async () => {
    const ctx = await as("mid@example.com");
    for (const next of ["https://evil.example", "//evil.example", "/\\evil.example", "/\t/evil.example", "/%5Cevil.example"]) {
      const res = await ctx.get(`/sign-in?next=${encodeURIComponent(next)}`);
      expect(res.status()).toBe(307);
      const target = new URL(res.headers()["location"]!, BASE);
      expect(target.origin, `next=${JSON.stringify(next)} went to ${res.headers()["location"]}`).toBe(BASE);
    }
    await ctx.dispose();
  });
});

test.describe("response headers", () => {
  test("pages and APIs send the security headers, and nothing names the framework", async () => {
    const ctx = await as();
    for (const url of ["/", "/sign-in", "/certs/cka", "/api/health", "/api/search?q=pod"]) {
      const h = (await ctx.get(url)).headers();
      expect(h["x-content-type-options"], url).toBe("nosniff");
      expect(h["x-frame-options"], url).toBe("DENY");
      expect(h["referrer-policy"], url).toBe("strict-origin-when-cross-origin");
      expect(h["cross-origin-opener-policy"], url).toBe("same-origin");
      expect(h["x-powered-by"], url).toBeUndefined();
      if (!url.startsWith("/api/")) {
        expect(h["content-security-policy"], url).toContain("object-src 'none'");
        expect(h["content-security-policy"], url).toContain("frame-ancestors 'none'");
        expect(h["content-security-policy"], url).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
      }
    }
    const api = (await ctx.get("/api/search?q=pod")).headers();
    expect(api["cache-control"]).toContain("no-store");
    await ctx.dispose();
  });
});

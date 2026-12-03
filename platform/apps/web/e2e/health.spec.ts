import { expect, test } from "@playwright/test";
import { expectAccessible, signIn } from "./helpers";

// Health checks: what the monitor, scripts/smoke.sh and the admin's System health page rely on.

test("the health endpoint says the app is up and reaches its database", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toContain("no-store");
  expect(await res.json()).toEqual({ ok: true, database: "up" });
});

test("the lab controller's terminal probe upgrades for the app's address and refuses others", async ({ page }) => {
  // The probe is the health check of the terminal path: it passes the same origin check as a real terminal.
  await page.goto("/sign-in");
  const fromApp = await page.evaluate(async (controller) => {
    return await new Promise<string>((resolve) => {
      const ws = new WebSocket(`${controller}/terminal/probe`);
      let msg = "";
      ws.onmessage = (e) => (msg = String(e.data));
      ws.onclose = (e) => resolve(`${e.code} ${msg}`);
    });
  }, `ws://localhost:${process.env.E2E_CONTROLLER_PORT ?? 4101}`);
  expect(fromApp).toBe('1000 {"type":"probe","ok":true}');

  const other = await page.request.get(`http://localhost:${process.env.E2E_CONTROLLER_PORT ?? 4101}/terminal/probe`, {
    headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==", Origin: "http://evil.example" },
    failOnStatusCode: false,
  });
  expect(other.status()).toBe(403);
  expect(await other.text()).toContain("http://evil.example is not allowed");
});

test("the admin's System health page checks the services and the terminal from this browser", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await page.goto("/admin");
  await page.getByRole("link", { name: "System health" }).click();
  await expect(page.getByRole("heading", { name: "System health", level: 1 })).toBeVisible();
  await expect(page.getByTestId("health-summary")).toHaveText("Everything the app needs is working.", { timeout: 15_000 });

  const check = (id: string) => page.locator(`[data-check="${id}"]`);
  await expect(check("database")).toHaveAttribute("data-status", "ok");
  await expect(check("content")).toHaveAttribute("data-status", "ok");
  await expect(check("content")).toContainText(/\d+ certs, \d+ lessons, \d+ questions, \d+ labs, \d+ mock exams\./);
  await expect(check("lab-controller")).toHaveAttribute("data-status", "ok");
  await expect(check("lab-controller")).toContainText("fake provider");
  await expect(check("address")).toHaveAttribute("data-status", "ok");
  await expect(check("terminal")).toHaveAttribute("data-status", "ok");
  // The e2e server runs without the narrator and SMTP: reported, but not failures.
  await expect(check("narrator")).toHaveAttribute("data-status", "warn");
  await expect(check("email")).toHaveAttribute("data-status", "warn");
  await expectAccessible(page, "System health");
});

test("System health explains a terminal connection this browser cannot open", async ({ page }) => {
  // Stands in for a browser whose WebSockets to the controller are refused (an origin the controller does not
  // allow, an extension or a proxy): the connection closes without ever answering.
  let refuse = true;
  await page.routeWebSocket(/\/terminal\/probe/, (ws) => (refuse ? ws.close() : ws.connectToServer()));
  await signIn(page, "admin@example.com");
  await page.goto("/admin/health");
  await expect(page.getByTestId("health-summary")).toHaveText("1 check failing.", { timeout: 15_000 });
  const terminal = page.locator('[data-check="terminal"]');
  await expect(terminal).toHaveAttribute("data-status", "fail");
  await expect(terminal).toContainText("This browser cannot open the terminal connection");
  await expect(terminal).toContainText("LAB_ALLOWED_ORIGINS");

  // Once the cause is gone, running the checks again turns it green.
  refuse = false;
  await page.getByRole("button", { name: "Run the browser checks again" }).click();
  await expect(terminal).toHaveAttribute("data-status", "ok", { timeout: 15_000 });
});

test("learners cannot open System health", async ({ page }) => {
  await signIn(page, "mid@example.com");
  await page.goto("/admin/health");
  await expect(page).toHaveURL(/\/today/);
});

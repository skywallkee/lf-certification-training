import { createServer as netServer, type AddressInfo } from "node:net";
import { loadContent, loadCurriculum } from "@lfct/curriculum";
import { migrateAndIngest } from "@lfct/curriculum/ingest";
import { CLOSE_CODES, signTerminalToken } from "@lfct/labs";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { start } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { connect, schema, type Db } from "../src/db.ts";

/**
 * The whole controller as the web app and the browser use it: start() with the fake provider on a free port, the
 * internal API over HTTP with the shared secret, and the terminal over a real WebSocket. Uses a database of its own
 * next to TEST_DATABASE_URL.
 */
const base = process.env.TEST_DATABASE_URL;
const SECRET = "integration-controller-secret";
const TOKEN_SECRET = "integration-token-secret-0123456789abcdef";
const ORIGIN = "http://localhost:4000";
const LAB = "sample-cka-rbac-pod-reader";

/** A port nothing listens on now. */
function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = netServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

describe("loading the configuration", () => {
  const saved = { ...process.env };
  afterAll(() => {
    process.env = saved;
  });
  const env = (vars: Record<string, string | undefined>) => {
    process.env = { ...saved, DATABASE_URL: "postgres://x", LAB_CONTROLLER_SECRET: "s", LAB_TOKEN_SECRET: TOKEN_SECRET, ...vars };
  };

  it("refuses to start without its secrets, with a short token secret, or with an unknown provider", () => {
    env({ LAB_CONTROLLER_SECRET: undefined });
    expect(() => loadConfig()).toThrow(/LAB_CONTROLLER_SECRET/);
    env({ LAB_TOKEN_SECRET: "too-short" });
    expect(() => loadConfig()).toThrow(/at least 32/);
    env({ LAB_PROVIDER: "kubernetes" });
    expect(() => loadConfig()).toThrow(/LAB_PROVIDER/);
    env({ LAB_SWEEP_SECONDS: "soon" });
    expect(() => loadConfig()).toThrow(/must be a number/);
  });

  it("reads origins and docs ports, and refuses a docs port that is not site=port", () => {
    env({ LAB_ALLOWED_ORIGINS: "http://a:4000, https://b.example ", LAB_DOCS_PORTS: "kubernetes.io=4011" });
    const c = loadConfig();
    expect(c.allowedOrigins).toEqual(["http://a:4000", "https://b.example"]);
    expect(c.docsPorts).toEqual([["kubernetes.io", 4011]]);
    env({ LAB_DOCS_PORTS: "kubernetes.io=99999" });
    expect(() => loadConfig()).toThrow(/LAB_DOCS_PORTS/);
  });
});

describe.skipIf(!base)("the controller over HTTP and WebSocket (fake provider)", () => {
  const url = base ? `${base.replace(/\/[^/]*$/, "")}/lfct_test_controller` : "";
  let stop: () => Promise<void>;
  let db: Db;
  let pool: pg.Pool;
  let host = "";
  const quiet = [vi.spyOn(console, "log").mockImplementation(() => undefined), vi.spyOn(console, "warn").mockImplementation(() => undefined)];

  beforeAll(async () => {
    const admin = new pg.Pool({ connectionString: base });
    await admin.query("DROP DATABASE IF EXISTS lfct_test_controller WITH (FORCE)");
    await admin.query("CREATE DATABASE lfct_test_controller");
    await admin.end();
    const curriculum = await loadCurriculum();
    await migrateAndIngest(url, curriculum, await loadContent(curriculum, { testFixtures: true }), { testFixtures: true });
    ({ db, pool } = connect(url));
    await migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../../web/drizzle"), migrationsTable: "__drizzle_migrations_web" });
    await db.insert(schema.user).values({ id: "other", name: "Other", email: "other@test.invalid", emailVerified: true });
    process.env.FAKE_STEP_MS = "0";
    const config = {
      ...(() => {
        const saved = { ...process.env };
        Object.assign(process.env, { DATABASE_URL: url, LAB_PROVIDER: "fake", LAB_CONTROLLER_SECRET: SECRET, LAB_TOKEN_SECRET: TOKEN_SECRET, LAB_ALLOWED_ORIGINS: ORIGIN });
        try {
          return loadConfig();
        } finally {
          process.env = saved;
        }
      })(),
      port: await freePort(),
      sweepSeconds: 3600,
    };
    stop = await start(config);
    host = `127.0.0.1:${config.port}`;
  });
  afterAll(async () => {
    await stop?.();
    await pool?.end();
    quiet.forEach((s) => s.mockRestore());
  });

  const api = (method: string, p: string, auth: string | null = `Bearer ${SECRET}`) =>
    fetch(`http://${host}${p}`, { method, headers: auth ? { authorization: auth } : {} });

  let users = 0;
  /** A session of a learner of its own (a learner may have one active session). */
  async function newSession() {
    const owner = `owner-${++users}`;
    await db.insert(schema.user).values({ id: owner, name: owner, email: `${owner}@test.invalid`, emailVerified: true });
    const [row] = await db.insert(schema.labSession).values({ userId: owner, labId: LAB, certCode: "CKA", provider: "fake", minutes: 20, mode: "lab" }).returning();
    return { id: row!.id, owner };
  }
  async function waitFor(id: string, status: string) {
    for (let i = 0; i < 200; i++) {
      const [row] = await db.select().from(schema.labSession).where(eq(schema.labSession.id, id));
      if (row?.status === status) return row;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`never reached ${status}`);
  }

  it("answers /health without a secret, and nothing else", async () => {
    expect(await (await api("GET", "/health", null)).json()).toEqual({ ok: true, provider: "fake" });
    const { id } = await newSession();
    expect((await api("POST", `/sessions/${id}/provision`, null)).status).toBe(401);
    expect((await api("POST", `/sessions/${id}/provision`, "Bearer wrong")).status).toBe(401);
    expect((await api("POST", `/sessions/${id}/provision`, `Bearer ${SECRET}x`)).status).toBe(401);
    expect((await api("POST", `/sessions/${id}/provision`, SECRET)).status).toBe(401);
    expect((await api("GET", `/sessions/${id}/provision`)).status).toBe(404);
    expect((await api("POST", "/sessions/../../etc/passwd/provision")).status).toBe(404);
    expect((await api("POST", `/sessions/${id}/delete`)).status).toBe(404);
    expect((await api("GET", "/terminal/whatever", null)).status).toBe(426);
  });

  it("boots a session once, relays its terminal to its owner, grades and finishes it", async () => {
    const { id, owner } = await newSession();
    expect((await api("POST", `/sessions/${id}/provision`)).status).toBe(202);
    expect((await api("POST", `/sessions/${id}/provision`)).status).toBe(409);
    await waitFor(id, "ready");

    const token = signTerminalToken({ sid: id, uid: owner }, TOKEN_SECRET);
    const ws = new WebSocket(`ws://${host}/terminal/${id}?token=${encodeURIComponent(token)}&cols=80&rows=24`, { origin: ORIGIN });
    let screen = "";
    ws.on("message", (d: Buffer) => (screen += d.toString()));
    await new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
    });
    for (let i = 0; i < 50 && !screen.includes("$ "); i++) await new Promise((r) => setTimeout(r, 20));
    ws.send(JSON.stringify({ type: "input", data: "solve\r" }));
    for (let i = 0; i < 50 && !screen.includes("Applied the reference solution"); i++) await new Promise((r) => setTimeout(r, 20));
    expect(screen).toContain("Applied the reference solution");

    expect((await api("POST", `/sessions/${id}/check`)).status).toBe(202);
    let progress: { state?: string; score?: number } = {};
    for (let i = 0; i < 100 && progress.state !== "done"; i++) {
      progress = ((await (await api("GET", `/sessions/${id}/check`)).json()) as { progress: typeof progress }).progress ?? {};
      if (progress.state !== "done") await new Promise((r) => setTimeout(r, 20));
    }
    expect(progress).toMatchObject({ state: "done", score: 100 });

    const closed = new Promise<number>((resolve) => ws.once("close", resolve));
    expect((await api("POST", `/sessions/${id}/finish`)).status).toBe(202);
    expect(await closed).toBe(CLOSE_CODES.ended);
    expect((await waitFor(id, "finished")).score).toBe(100);
  });

  /** The close code (or HTTP status) a terminal connection ends with. */
  function terminal(id: string, token: string, origin = ORIGIN): Promise<number> {
    return new Promise((resolve) => {
      const ws = new WebSocket(`ws://${host}/terminal/${id}?token=${encodeURIComponent(token)}`, { origin });
      ws.on("unexpected-response", (_req, res) => resolve(res.statusCode!));
      ws.on("close", (code) => resolve(code));
      ws.on("error", () => undefined);
    });
  }

  it("turns away terminals with a bad token, another learner's token, another session's token, or a foreign origin", async () => {
    const { id, owner } = await newSession();
    await api("POST", `/sessions/${id}/provision`);
    await waitFor(id, "ready");
    expect(await terminal(id, "garbage")).toBe(CLOSE_CODES.unauthorized);
    expect(await terminal(id, signTerminalToken({ sid: id, uid: owner }, "another-secret-0123456789abcdefghijklmn"))).toBe(CLOSE_CODES.unauthorized);
    expect(await terminal(id, signTerminalToken({ sid: id, uid: "other" }, TOKEN_SECRET))).toBe(CLOSE_CODES.unauthorized);
    expect(await terminal(id, signTerminalToken({ sid: "00000000-0000-4000-8000-000000000000", uid: owner }, TOKEN_SECRET))).toBe(CLOSE_CODES.unauthorized);
    expect(await terminal(id, signTerminalToken({ sid: id, uid: owner }, TOKEN_SECRET, -10))).toBe(CLOSE_CODES.unauthorized);
    expect(await terminal(id, signTerminalToken({ sid: id, uid: owner }, TOKEN_SECRET), "https://evil.example")).toBe(403);
    await api("POST", `/sessions/${id}/kill`);
  });

  it("refuses a terminal for a session that is not running", async () => {
    const { id, owner } = await newSession();
    expect(await terminal(id, signTerminalToken({ sid: id, uid: owner }, TOKEN_SECRET))).toBe(CLOSE_CODES.notReady);
  });
});

import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { CLOSE_CODES } from "@lfct/labs";
import { FakeProvider } from "../src/provider/fake.ts";
import { TerminalRelay } from "../src/relay.ts";
import { createServer } from "../src/server.ts";
import type { Sessions } from "../src/sessions.ts";

/**
 * The browser shows nothing but "connection failed" when a terminal does not connect, so the controller has to
 * answer properly and say why in its log.
 */
describe("terminal relay: connections it turns away", () => {
  const sessions = { get: async () => null } as unknown as Sessions;
  const relay = new TerminalRelay(sessions, new FakeProvider(0), { tokenSecret: "x".repeat(40), allowedOrigins: ["http://localhost:4000"] });
  const server = createServer({ sessions, relay, secret: "s", providerName: "fake" });
  const path = "/terminal/00000000-0000-4000-8000-000000000000?token=x";
  let base = "";
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    warn.mockRestore();
    await new Promise((resolve) => server.close(resolve));
  });

  /** Opens a WebSocket and resolves with the HTTP status that refused it, or the code it was closed with. */
  function connect(origin: string | undefined): Promise<{ status?: number; body?: string; closed?: number }> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://${base}${path}`, origin ? { origin } : {});
      ws.on("unexpected-response", (_req, res) => {
        let body = "";
        res.on("data", (d: Buffer) => (body += d.toString()));
        res.on("end", () => resolve({ status: res.statusCode!, body }));
      });
      ws.on("close", (code) => resolve({ closed: code }));
      ws.on("error", (err) => {
        if (!/Unexpected server response/.test(err.message)) reject(err);
      });
    });
  }

  it("answers a page from another origin with 403 and the reason, and logs it", async () => {
    warn.mockClear();
    const out = await connect("http://127.0.0.1:4000");
    expect(out.status).toBe(403);
    expect(out.body).toContain("http://127.0.0.1:4000 is not allowed");
    expect(warn.mock.calls.flat().join(" ")).toMatch(/refused a terminal connection.*LAB_ALLOWED_ORIGINS is http:\/\/localhost:4000/);
  });

  it("accepts the app's own origin, then closes with a code and logs why", async () => {
    warn.mockClear();
    expect(await connect("http://localhost:4000")).toEqual({ closed: CLOSE_CODES.unauthorized });
    expect(warn.mock.calls.flat().join(" ")).toMatch(/closed a terminal connection: its token is missing, expired/);
  });

  it("the probe answers the app's own origin with one ok message and a normal close", async () => {
    const out = await new Promise<{ messages: string[]; closed: number }>((resolve, reject) => {
      const messages: string[] = [];
      const ws = new WebSocket(`ws://${base}/terminal/probe`, { origin: "http://localhost:4000" });
      ws.on("message", (d) => messages.push(d.toString()));
      ws.on("close", (code) => resolve({ messages, closed: code }));
      ws.on("error", reject);
    });
    expect(out).toEqual({ messages: ['{"type":"probe","ok":true}'], closed: 1000 });
  });

  it("the probe refuses another origin the way a terminal would", async () => {
    warn.mockClear();
    const out = await new Promise<{ status: number; body: string }>((resolve) => {
      const ws = new WebSocket(`ws://${base}/terminal/probe`, { origin: "http://100.64.0.1:4000" });
      ws.on("unexpected-response", (_req, res) => {
        let body = "";
        res.on("data", (d: Buffer) => (body += d.toString()));
        res.on("end", () => resolve({ status: res.statusCode!, body }));
      });
      ws.on("error", () => undefined);
    });
    expect(out.status).toBe(403);
    expect(out.body).toContain("http://100.64.0.1:4000 is not allowed");
  });

  it("says so when a terminal request arrives without its upgrade headers", async () => {
    warn.mockClear();
    const res = await fetch(`http://${base}${path}`);
    expect(res.status).toBe(426);
    expect(warn.mock.calls.flat().join(" ")).toMatch(/arrived as plain HTTP/);
  });
});

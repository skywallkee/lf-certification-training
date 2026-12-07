import { timingSafeEqual } from "node:crypto";
import http from "node:http";
import type { createDocsProxy } from "./docs-proxy.ts";
import { HttpError, type Sessions } from "./sessions.ts";
import type { TerminalRelay } from "./relay.ts";

/**
 * Internal HTTP API for the web app (bearer LAB_CONTROLLER_SECRET), plus the public terminal WebSocket.
 *
 *   GET  /health                    liveness and provider name (no auth)
 *   POST /sessions/:id/provision    start booting a `requested` session (202)
 *   POST /sessions/:id/check        start grading in the background (202, the run's progress); ?task=<id> grades one task (mock practice)
 *   GET  /sessions/:id/check        progress of the newest grading run: verdicts so far, checks still waiting, the score when done
 *   POST /sessions/:id/lock?task=<id> per-task clocks: grade one task now and keep that grade (202)
 *   POST /sessions/:id/finish       start the final grading and the deletion in the background (202); the session's status tells the rest
 *   POST /sessions/:id/kill         delete resources without grading (admin)
 *
 * Requests whose Host is `<docs site>.localhost` go to the docs viewer proxy instead (see docs-proxy.ts).
 */
export function createServer(deps: {
  sessions: Sessions;
  relay: TerminalRelay;
  secret: string;
  providerName: string;
  docs?: ReturnType<typeof createDocsProxy>;
}): http.Server {
  const expected = Buffer.from(`Bearer ${deps.secret}`);
  const authorized = (req: http.IncomingMessage) => {
    const got = Buffer.from(req.headers.authorization ?? "");
    return got.length === expected.length && timingSafeEqual(got, expected);
  };

  const server = http.createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    try {
      const site = deps.docs?.siteFor(req);
      if (site) return await deps.docs!.handle(req, res, site);
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/health") return send(200, { ok: true, provider: deps.providerName });
      if (req.method === "GET" && url.pathname.startsWith("/terminal/")) {
        // A terminal connection is a WebSocket upgrade and never gets here. This request lost its upgrade headers
        // on the way: a proxy, a security tool or a browser extension between the browser and this port.
        console.warn(`[relay] a terminal request arrived as plain HTTP, without "Upgrade: websocket" (connection: ${req.headers.connection ?? "none"}, upgrade: ${req.headers.upgrade ?? "none"}, via: ${req.headers.via ?? "none"})`);
        return send(426, { error: "the terminal needs a WebSocket connection" });
      }
      const match = /^\/sessions\/([0-9a-f-]{36})\/(provision|check|lock|finish|kill)$/.exec(url.pathname);
      const progress = match && req.method === "GET" && match[2] === "check";
      if (!match || (req.method !== "POST" && !progress)) return send(404, { error: "not found" });
      if (!authorized(req)) return send(401, { error: "unauthorized" });
      const [, id, action] = match as unknown as [string, string, string];
      if (progress) return send(200, { progress: deps.sessions.checkProgress(id) });
      switch (action) {
        case "provision":
          return (await deps.sessions.startProvisioning(id)) ? send(202, { ok: true }) : send(409, { error: "session is not waiting to start" });
        case "check":
          return send(202, { progress: await deps.sessions.startCheck(id, url.searchParams.get("task") ?? undefined) });
        case "lock": {
          const task = url.searchParams.get("task");
          if (!task) return send(400, { error: "name the task" });
          await deps.sessions.lockTask(id, task);
          return send(202, { ok: true });
        }
        case "finish":
          return send(202, { ending: await deps.sessions.startEnd(id, "finished", "Finished by the learner.") });
        case "kill":
          return send(200, await deps.sessions.end(id, "killed", "Ended by an admin."));
      }
    } catch (err) {
      if (err instanceof HttpError) return send(err.status, { error: err.message });
      console.error("[api] request failed", err);
      return send(500, { error: "internal error" });
    }
  });
  server.on("upgrade", (req, socket, head) => deps.relay.handleUpgrade(req, socket, head));
  // A request Node could not parse (oversized headers, for one) is answered and logged, not dropped silently.
  server.on("clientError", (err: NodeJS.ErrnoException, socket) => {
    console.warn(`[api] bad request: ${err.code ?? err.message}`);
    if (socket.writable) socket.end(`HTTP/1.1 ${err.code === "HPE_HEADER_OVERFLOW" ? "431 Request Header Fields Too Large" : "400 Bad Request"}\r\nConnection: close\r\n\r\n`);
  });
  return server;
}

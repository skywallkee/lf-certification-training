import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { CLOSE_CODES, parseClientMessage, verifyTerminalToken } from "@lfct/labs";
import { WebSocketServer, type WebSocket } from "ws";
import type { LabProvider, Resources } from "./provider/types.ts";
import type { Sessions } from "./sessions.ts";

/**
 * Browser terminal relay: `GET /terminal/<sessionId>?token=...&cols=..&rows=..` upgrades to a WebSocket. The
 * token is signed by the web app for the session's owner and lives two minutes; the relay checks it, checks
 * that the session is running, and pipes bytes between the browser and the lab's ttyd.
 *
 * Every connection that is turned away is logged with its reason: the browser only ever shows "connection failed",
 * so this log is where a terminal that will not connect is explained.
 *
 * `GET /terminal/probe` is the health check of this path: it passes the same origin check as a terminal, upgrades,
 * sends one `{"type":"probe","ok":true}` message and closes normally. The admin's System health page opens it from
 * the browser, and scripts/smoke.sh and the monitor from outside, so a terminal that cannot connect shows up before
 * a learner starts a lab. It needs no token and touches no session.
 */
export class TerminalRelay {
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  private readonly open = new Map<string, Set<WebSocket>>();

  constructor(
    private readonly sessions: Sessions,
    private readonly provider: LabProvider,
    private readonly opts: { tokenSecret: string; allowedOrigins: string[] },
  ) {}

  /** Closes every terminal of a session (it ended). */
  closeSession(sessionId: string): void {
    for (const ws of this.open.get(sessionId) ?? []) ws.close(CLOSE_CODES.ended, "lab ended");
    this.open.delete(sessionId);
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(req.url ?? "/", "http://localhost");
    const probe = url.pathname === "/terminal/probe";
    const match = probe ? null : /^\/terminal\/([0-9a-f-]{36})$/.exec(url.pathname);
    const origin = req.headers.origin;
    if ((!match && !probe) || (origin && !this.opts.allowedOrigins.includes(origin))) {
      const reason = match || probe
        ? `the page's origin ${origin} is not allowed (LAB_ALLOWED_ORIGINS is ${this.opts.allowedOrigins.join(", ") || "empty"}): open the app at that address, or set APP_URL to the address you use`
        : `${url.pathname} is not a terminal address`;
      console.warn(`[relay] refused a terminal connection: ${reason}`);
      // end(), not destroy(): the answer must reach the browser before the socket closes.
      socket.end(`HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(reason)}\r\n\r\n${reason}`);
      return;
    }
    // Without this a socket error during the handshake would be an unhandled 'error' event.
    socket.on("error", (err) => console.warn(`[relay ${match?.[1] ?? "probe"}] socket error: ${err.message}`));
    if (!match) {
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        ws.send(JSON.stringify({ type: "probe", ok: true }));
        ws.close(1000, "probe ok");
      });
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      void this.attach(ws, match[1]!, url).catch((err) => {
        console.error("[relay] attach failed", err);
        ws.close(CLOSE_CODES.unreachable, "terminal unavailable");
      });
    });
  }

  private async attach(ws: WebSocket, sessionId: string, url: URL): Promise<void> {
    const claims = verifyTerminalToken(url.searchParams.get("token") ?? "", this.opts.tokenSecret);
    const refuse = (code: number, reason: string, why: string) => {
      console.warn(`[relay ${sessionId}] closed a terminal connection: ${why}`);
      ws.close(code, reason);
    };
    if (!claims || claims.sid !== sessionId) {
      refuse(CLOSE_CODES.unauthorized, "invalid token", "its token is missing, expired or signed with another LAB_TOKEN_SECRET than the controller's");
      return;
    }
    const found = await this.sessions.get(sessionId);
    if (!found || found.session.userId !== claims.uid) {
      refuse(CLOSE_CODES.unauthorized, "not your session", found ? "the session belongs to another learner" : "no such session");
      return;
    }
    if (found.session.status !== "ready" || !found.session.resources || found.session.endingAt) {
      refuse(CLOSE_CODES.notReady, "lab not running", `the lab is not running (${found.session.endingAt ? "ending" : found.session.status})`);
      return;
    }
    // A mock exam's terminal opens only once the learner has pressed Start.
    if (found.session.mode !== "lab" && !found.session.startedAt) {
      refuse(CLOSE_CODES.notReady, "exam not started", "the mock exam has not started");
      return;
    }
    const cols = clamp(Number(url.searchParams.get("cols") ?? 100), 20, 500);
    const rows = clamp(Number(url.searchParams.get("rows") ?? 30), 5, 200);
    let terminal;
    try {
      terminal = await this.provider.openTerminal(sessionId, found.session.resources as Resources, { cols, rows });
    } catch (err) {
      console.error(`[relay ${sessionId}] cannot reach the terminal`, err);
      ws.close(CLOSE_CODES.unreachable, "terminal unreachable");
      return;
    }
    console.log(`[relay ${sessionId}] terminal connected`);
    const set = this.open.get(sessionId) ?? new Set();
    set.add(ws);
    this.open.set(sessionId, set);

    terminal.onData((data) => {
      if (ws.readyState === ws.OPEN) ws.send(data, { binary: true });
    });
    terminal.onClose(() => {
      if (ws.readyState === ws.OPEN) ws.close(CLOSE_CODES.unreachable, "terminal closed");
    });
    ws.on("message", (raw, isBinary) => {
      if (isBinary) return;
      const msg = parseClientMessage(raw.toString());
      if (!msg) return;
      if (msg.type === "input") terminal.write(msg.data);
      else terminal.resize(msg.cols, msg.rows);
    });
    ws.on("close", () => {
      terminal.close();
      set.delete(ws);
    });
  }
}

function clamp(n: number, min: number, max: number): number {
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : min;
}

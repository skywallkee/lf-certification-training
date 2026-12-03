"use client";

import { AlertTriangle, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type HealthStatus = "ok" | "warn" | "fail" | "running";

export interface HealthRow {
  id: string;
  name: string;
  status: HealthStatus;
  detail: string;
}

const STYLES: Record<HealthStatus, { cls: string; label: string; Icon: typeof CheckCircle2 }> = {
  ok: { cls: "bg-success-soft text-success", label: "OK", Icon: CheckCircle2 },
  warn: { cls: "bg-warning-soft text-warning", label: "Check", Icon: AlertTriangle },
  fail: { cls: "bg-destructive-soft text-destructive", label: "Failing", Icon: XCircle },
  running: { cls: "bg-muted text-muted-foreground", label: "Checking", Icon: Loader2 },
};

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Opens the lab controller's terminal probe from this browser, exactly as the lab player opens a terminal: same
 * URL base, same Origin header, same proxies and extensions on the way. Resolves with the row to show.
 */
function probeTerminal(terminalUrl: string): Promise<HealthRow> {
  const row = (status: HealthStatus, detail: string): HealthRow => ({ id: "terminal", name: "Lab terminal connection (from this browser)", status, detail });
  let target: URL;
  try {
    target = new URL("/terminal/probe", terminalUrl);
  } catch {
    return Promise.resolve(row("fail", `LAB_TERMINAL_URL (${terminalUrl}) is not a URL.`));
  }
  const page = window.location;
  if (page.protocol === "https:" && target.protocol === "ws:") {
    return Promise.resolve(row("fail", `This page is served over HTTPS but LAB_TERMINAL_URL is ${terminalUrl}: browsers block ws:// from an HTTPS page. Use a wss:// address.`));
  }
  const localTarget = LOCAL_HOSTS.has(target.hostname) && !LOCAL_HOSTS.has(page.hostname);
  return new Promise((resolve) => {
    let ok = false;
    let ws: WebSocket;
    const timer = setTimeout(() => {
      ws.close();
      resolve(row("fail", `No answer from ${target.origin} in 8 seconds.`));
    }, 8000);
    try {
      ws = new WebSocket(target.href);
    } catch (err) {
      clearTimeout(timer);
      resolve(row("fail", `The browser would not open ${target.href}: ${err instanceof Error ? err.message : String(err)}`));
      return;
    }
    ws.onmessage = (e) => {
      ok = typeof e.data === "string" && e.data.includes('"ok":true');
    };
    ws.onclose = () => {
      clearTimeout(timer);
      if (ok) {
        resolve(row("ok", `This browser reaches the terminal relay at ${target.origin} and the lab controller accepts this page's address.`));
        return;
      }
      const hints = [
        localTarget
          ? `LAB_TERMINAL_URL points at ${target.host}, which is this browser's own computer, not the server you opened the app on (${page.hostname}). Set it to an address this browser can reach.`
          : null,
        `the lab controller only accepts pages opened at the addresses in LAB_ALLOWED_ORIGINS (APP_URL in the Docker stack); this page is ${page.origin}`,
        "a browser extension, proxy or security tool may be blocking WebSockets",
      ].filter(Boolean);
      resolve(row("fail", `This browser cannot open the terminal connection to ${target.origin}. Likely causes: ${hints.join("; ")}. The lab controller's log names the reason when the connection reaches it.`));
    };
  });
}

/** The app address check: sign-in links, emails and the terminal's allowed origin all follow the configured address. */
function addressRow(baseUrl: string): HealthRow {
  const here = window.location.origin;
  let configured: string;
  try {
    configured = new URL(baseUrl).origin;
  } catch {
    return { id: "address", name: "App address", status: "fail", detail: `BETTER_AUTH_URL (${baseUrl}) is not a URL.` };
  }
  return configured === here
    ? { id: "address", name: "App address", status: "ok", detail: `You opened the app at its configured address, ${here}.` }
    : {
        id: "address",
        name: "App address",
        status: "warn",
        detail: `You opened the app at ${here}, but it is set up for ${configured} (APP_URL / BETTER_AUTH_URL). Links in emails point there, and the lab terminal may refuse this address.`,
      };
}

export function HealthList({ server, terminalUrl, baseUrl, labsEnabled }: { server: HealthRow[]; terminalUrl: string; baseUrl: string; labsEnabled: boolean }) {
  const [browserRows, setBrowserRows] = useState<HealthRow[]>([
    { id: "address", name: "App address", status: "running", detail: "Comparing this page's address with the configured one." },
    ...(labsEnabled ? [{ id: "terminal", name: "Lab terminal connection (from this browser)", status: "running" as const, detail: `Opening ${terminalUrl}/terminal/probe.` }] : []),
  ]);

  const run = useCallback(async () => {
    setBrowserRows((rows) => rows.map((r) => ({ ...r, status: "running" })));
    const rows = [addressRow(baseUrl)];
    if (labsEnabled) rows.push(await probeTerminal(terminalUrl));
    setBrowserRows(rows);
  }, [baseUrl, labsEnabled, terminalUrl]);

  useEffect(() => {
    void run();
  }, [run]);

  const all = [...server, ...browserRows];
  const failing = all.filter((r) => r.status === "fail").length;
  const running = all.some((r) => r.status === "running");
  return (
    <>
      <p role="status" className="mb-4 text-[15px] font-medium" data-testid="health-summary">
        {running ? "Running the checks…" : failing === 0 ? "Everything the app needs is working." : `${failing} check${failing === 1 ? "" : "s"} failing.`}
      </p>
      <ul className="flex flex-col divide-y rounded-lg border bg-card">
        {all.map((r) => {
          const { cls, label, Icon } = STYLES[r.status];
          return (
            <li key={r.id} data-check={r.id} data-status={r.status} className="flex flex-col gap-1 p-4 sm:flex-row sm:items-start sm:gap-4">
              <span className={cn("inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold", cls)}>
                <Icon aria-hidden="true" className={cn("size-3.5", r.status === "running" && "motion-safe:animate-spin")} />
                {label}
              </span>
              <div className="min-w-0">
                <h2 className="text-[15px] font-semibold">{r.name}</h2>
                <p className="text-sm break-words text-muted-foreground">{r.detail}</p>
              </div>
            </li>
          );
        })}
      </ul>
      <Button type="button" variant="outline" className="mt-4" onClick={() => void run()} disabled={running}>
        Run the browser checks again
      </Button>
    </>
  );
}

import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { env } from "@/env";
import { getCatalog } from "@/server/catalog";
import { listLabs } from "@/server/labs";
import { listMocks } from "@/server/mocks";

/** One line of the admin's System health page. `fail` breaks a feature; `warn` is worth a look but nothing is down. */
export interface HealthCheck {
  id: string;
  name: string;
  status: "ok" | "warn" | "fail";
  detail: string;
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value?: T; error?: string; ms: number }> {
  const start = performance.now();
  try {
    const value = await fn();
    return { value, ms: Math.round(performance.now() - start) };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err), ms: Math.round(performance.now() - start) };
  }
}

/** GET a health URL with a short timeout; resolves with the parsed JSON body (or null) when it answers 2xx. */
async function getHealth(url: string): Promise<Record<string, unknown> | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(3000), cache: "no-store" });
  if (!res.ok) throw new Error(`answered ${res.status}`);
  return (await res.json().catch(() => null)) as Record<string, unknown> | null;
}

/**
 * The server-side checks of the System health page (/admin/health): the database, the content in it, the lab
 * controller, the narrator and email. The browser-side checks (the terminal WebSocket and the app address) run in
 * the page itself, because only the learner's browser can tell whether it reaches the terminal.
 */
export async function serverHealthChecks(): Promise<HealthCheck[]> {
  const db = timed(() => getDb().execute(sql`select 1`));
  const content = timed(async () => {
    const [catalog, labs, mocks] = await Promise.all([getCatalog(), listLabs(), listMocks()]);
    return { certs: catalog.certs.size, lessons: catalog.lessons.length, questions: [...catalog.questionCountByCert.values()].reduce((a, b) => a + b, 0), labs: labs.length, mocks: mocks.length };
  });
  const controller = env.labs.enabled ? timed(() => getHealth(`${env.labs.controllerUrl}/health`)) : null;
  const narratorUrl = env.narration.narratorUrl;
  const narrator = narratorUrl ? timed(() => getHealth(`${narratorUrl.replace(/\/$/, "")}/health`)) : null;

  const checks: HealthCheck[] = [];
  const d = await db;
  checks.push(
    d.error
      ? { id: "database", name: "Database", status: "fail", detail: `Cannot query the database: ${d.error}` }
      : { id: "database", name: "Database", status: "ok", detail: `Answers in ${d.ms} ms.` },
  );

  const c = await content;
  if (c.error || !c.value) {
    checks.push({ id: "content", name: "Content", status: "fail", detail: `Cannot load the catalogue: ${c.error}` });
  } else {
    const v = c.value;
    const summary = `${v.certs} certs, ${v.lessons} lessons, ${v.questions} questions, ${v.labs} labs, ${v.mocks} mock exams.`;
    checks.push(
      v.certs === 0 || v.lessons === 0
        ? { id: "content", name: "Content", status: "fail", detail: `${summary} Run the content ingest (the setup service, or pnpm curriculum:ingest).` }
        : { id: "content", name: "Content", status: "ok", detail: summary },
    );
  }

  if (!controller) {
    checks.push({ id: "lab-controller", name: "Lab controller", status: "warn", detail: "Labs are off: LAB_CONTROLLER_SECRET and LAB_TOKEN_SECRET are not set." });
  } else {
    const r = await controller;
    checks.push(
      r.error
        ? { id: "lab-controller", name: "Lab controller", status: "fail", detail: `${env.labs.controllerUrl} does not answer: ${r.error}. Labs and mock exams cannot start.` }
        : { id: "lab-controller", name: "Lab controller", status: "ok", detail: `Online with the ${String(r.value?.provider ?? "unknown")} provider, answers in ${r.ms} ms.` },
    );
  }

  if (!narrator) {
    checks.push({ id: "narrator", name: "Lesson narrator", status: "warn", detail: "NARRATOR_URL is not set: lesson videos use the browser's own voice." });
  } else {
    const r = await narrator;
    checks.push(
      r.error
        ? { id: "narrator", name: "Lesson narrator", status: "warn", detail: `${narratorUrl} does not answer (${r.error}): lesson videos fall back to the browser's voice. It can take a minute to load its model after a start.` }
        : { id: "narrator", name: "Lesson narrator", status: "ok", detail: `Online, answers in ${r.ms} ms.` },
    );
  }

  const smtp = env.mail.smtpUrl;
  const smtpHost = (() => {
    try {
      return smtp ? new URL(smtp).host : "";
    } catch {
      return "";
    }
  })();
  checks.push(
    smtp
      ? smtpHost
        ? { id: "email", name: "Email", status: "ok", detail: `Sent over SMTP to ${smtpHost}.` }
        : { id: "email", name: "Email", status: "fail", detail: "SMTP_URL is not a valid URL: no email goes out." }
      : { id: "email", name: "Email", status: "warn", detail: "SMTP_URL is not set: emails (verification, password reset) only reach the log." },
  );
  return checks;
}

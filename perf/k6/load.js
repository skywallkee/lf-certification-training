// Load test for a running LF Cert Trainer stack (docker compose up, or the home server). Run with k6 in Docker:
//
//   docker run --rm --network host -v "$PWD/perf:/perf" grafana/k6:1.8.3 run /perf/k6/load.js
//
// Settings (environment variables, -e NAME=value):
//   BASE_URL        the web app (default http://localhost:4000)
//   CONTROLLER_URL  the lab controller (default http://localhost:4001); its health and terminal WebSocket probe
//   NARRATOR_URL    the narrator (default unset: skipped); one sentence at a time, as the web app asks
//   PROFILE         smoke (1 user, 30 s), load (ramps to 30 users, the default) or stress (ramps to 100)
//   EMAIL, PASSWORD a learner account for the signed-in pages (optional: without them only public pages load)
//
// Thresholds fail the run (exit code 99) when pages get slow or start failing. The numbers are for the home server
// (8 cores, 16 GB) with the whole stack on it; see docs/testing.md.
/* global __ENV */
import http from "k6/http";
import ws from "k6/ws";
import { check, group, sleep } from "k6";

const BASE = (__ENV.BASE_URL || "http://localhost:4000").replace(/\/$/, "");
const CONTROLLER = (__ENV.CONTROLLER_URL || "http://localhost:4001").replace(/\/$/, "");
const NARRATOR = (__ENV.NARRATOR_URL || "").replace(/\/$/, "");
const PROFILE = __ENV.PROFILE || "load";

const STAGES = {
  smoke: [{ duration: "30s", target: 1 }],
  load: [
    { duration: "1m", target: 30 },
    { duration: "3m", target: 30 },
    { duration: "30s", target: 0 },
  ],
  stress: [
    { duration: "2m", target: 100 },
    { duration: "3m", target: 100 },
    { duration: "1m", target: 0 },
  ],
};
if (!STAGES[PROFILE]) throw new Error(`PROFILE must be one of ${Object.keys(STAGES).join(", ")}`);

const scenarios = {
  visitors: { executor: "ramping-vus", stages: STAGES[PROFILE], exec: "visitor", tags: { kind: "public" } },
  controller: { executor: "constant-arrival-rate", rate: PROFILE === "smoke" ? 1 : 5, timeUnit: "1s", duration: "1m", preAllocatedVUs: 5, exec: "controller", tags: { kind: "controller" } },
};
if (__ENV.EMAIL && __ENV.PASSWORD) {
  scenarios.learners = { executor: "ramping-vus", stages: STAGES[PROFILE], exec: "learner", tags: { kind: "learner" } };
}
if (NARRATOR) {
  scenarios.narrator = { executor: "constant-vus", vus: 1, duration: PROFILE === "smoke" ? "20s" : "1m", exec: "narrator", tags: { kind: "narrator" } };
}

export const options = {
  scenarios,
  thresholds: {
    http_req_failed: ["rate<0.01"],
    checks: ["rate>0.99"],
    "http_req_duration{kind:public}": ["p(95)<800", "p(99)<2000"],
    "http_req_duration{kind:learner}": ["p(95)<1200", "p(99)<3000"],
    "http_req_duration{name:search}": ["p(95)<500"],
    "http_req_duration{kind:controller}": ["p(95)<200"],
    // One sentence of speech on the CPU: the player keeps a few sentences ahead, so this must stay well under the
    // length of a sentence.
    "http_req_duration{kind:narrator}": ["p(95)<6000"],
    ws_connecting: ["p(95)<500"],
  },
};

const PUBLIC_PAGES = [
  ["home", "/"],
  ["certs", "/certs"],
  ["cert", "/certs/cka"],
  ["lesson", "/certs/cka/lessons/cka-course-introduction"],
  ["lesson", "/certs/cka/lessons/cka-pods"],
  ["competency", "/certs/kcna/domains/kubernetes-fundamentals/competencies/administration"],
];
const LEARNER_PAGES = [
  ["today", "/today"],
  ["cert", "/certs/cka"],
  ["labs", "/labs"],
  ["mocks", "/mocks"],
  ["progress", "/progress"],
  ["review", "/review"],
  ["plan", "/plan"],
];
const SEARCHES = ["pod", "service network policy", "etcd backup", "kubeadm upgrade", "ingress tls"];

const pick = (list) => list[Math.floor(Math.random() * list.length)];

function page(name, path, params = {}) {
  const res = http.get(`${BASE}${path}`, { ...params, redirects: 0, tags: { name, ...(params.tags || {}) } });
  check(res, { [`${name} answers 200`]: (r) => r.status === 200 });
  return res;
}

/** Signs in once, before the test, and hands every learner VU the session cookie. */
export function setup() {
  if (!__ENV.EMAIL || !__ENV.PASSWORD) return {};
  const res = http.post(`${BASE}/api/auth/sign-in/email`, JSON.stringify({ email: __ENV.EMAIL, password: __ENV.PASSWORD }), {
    headers: { "content-type": "application/json", origin: BASE },
  });
  if (res.status !== 200) throw new Error(`sign-in as ${__ENV.EMAIL} failed: ${res.status}`);
  const cookie = res.cookies["better-auth.session_token"]?.[0] || res.cookies["__Secure-better-auth.session_token"]?.[0];
  if (!cookie) throw new Error("sign-in set no session cookie");
  return { cookieName: res.cookies["better-auth.session_token"] ? "better-auth.session_token" : "__Secure-better-auth.session_token", cookie: cookie.value };
}

export function visitor() {
  group("browse", () => {
    const [name, path] = pick(PUBLIC_PAGES);
    page(name, path);
    sleep(1 + Math.random() * 2);
    const res = http.get(`${BASE}/api/search?q=${encodeURIComponent(pick(SEARCHES))}`, { tags: { name: "search" } });
    check(res, { "search answers 200": (r) => r.status === 200 });
  });
  sleep(2 + Math.random() * 3);
}

export function learner(data) {
  const jar = http.cookieJar();
  jar.set(BASE, data.cookieName, data.cookie);
  const [name, path] = pick(LEARNER_PAGES);
  page(name, path);
  sleep(2 + Math.random() * 4);
}

export function controller() {
  const res = http.get(`${CONTROLLER}/health`, { tags: { name: "controller-health" } });
  check(res, { "controller is healthy": (r) => r.status === 200 });
  const wsUrl = `${CONTROLLER.replace(/^http/, "ws")}/terminal/probe`;
  let ok = false;
  const r = ws.connect(wsUrl, { headers: { origin: BASE } }, (socket) => {
    socket.on("message", (m) => {
      ok = m.includes('"ok":true');
      socket.close();
    });
    socket.setTimeout(() => socket.close(), 3000);
  });
  check(r, { "terminal probe upgrades": (x) => x && x.status === 101 });
  check(ok, { "terminal probe answers ok": (x) => x });
}

const SENTENCES = [
  "A Pod is the smallest unit you can deploy in Kubernetes.",
  "The scheduler picks a node for every Pod that has none yet.",
  "Services give a stable address to a changing set of Pods.",
];

export function narrator() {
  const res = http.post(`${NARRATOR}/speak`, JSON.stringify({ text: pick(SENTENCES), voice: "af_heart", speed: 1 }), {
    headers: { "content-type": "application/json", "x-lesson": "k6-load-test" },
    tags: { name: "speak" },
    timeout: "60s",
  });
  check(res, { "narrator returns audio": (r) => r.status === 200 && r.headers["Content-Type"] === "audio/mpeg" });
}

export function handleSummary(data) {
  return {
    stdout: textSummary(data),
    "/perf/results/k6-summary.json": JSON.stringify(data, null, 2),
  };
}

/** A short plain summary: p95 per tagged threshold and whether each passed. */
function textSummary(data) {
  const lines = [`k6 ${PROFILE} run against ${BASE}`];
  for (const [name, m] of Object.entries(data.metrics)) {
    if (!m.thresholds) continue;
    for (const [rule, t] of Object.entries(m.thresholds)) lines.push(`${t.ok ? "PASS" : "FAIL"}  ${name}  ${rule}  (p95 ${m.values["p(95)"]?.toFixed?.(0) ?? "-"}, rate ${m.values.rate?.toFixed?.(4) ?? "-"})`);
  }
  return `${lines.join("\n")}\n`;
}

import { describe, expect, it } from "vitest";
import {
  CLOSE_CODES,
  minutesUsed,
  periodStart,
  nextPeriodStart,
  describeLimit,
  DEFAULT_LIMITS,
  monthStart,
  nextMonthStart,
  parseClientMessage,
  labSessionMinutes,
  scoreOf,
  taskScores,
  signTerminalToken,
  startBlock,
  taskStates,
  verifyTerminalToken,
} from "../src/index.ts";

const tasks = [
  { id: "a", weight: 40, checks: [{ id: "a1" }, { id: "a2" }] },
  { id: "b", weight: 60, checks: [{ id: "b1" }] },
];

describe("scoring", () => {
  it("gives partial credit per check within a task", () => {
    expect(
      scoreOf(tasks, [
        { taskId: "a", checkId: "a1", passed: true, message: "" },
      ]),
    ).toBe(20);
    expect(
      scoreOf(tasks, [
        { taskId: "a", checkId: "a1", passed: true, message: "" },
        { taskId: "a", checkId: "a2", passed: true, message: "" },
        { taskId: "b", checkId: "b1", passed: true, message: "" },
      ]),
    ).toBe(100);
    expect(
      scoreOf(tasks, [
        { taskId: "b", checkId: "b1", passed: false, message: "" },
      ]),
    ).toBe(0);
  });

  it("scores guards as conditions: they earn nothing, and a failing one voids the task", () => {
    const guarded = [{ id: "a", weight: 100, checks: [{ id: "works" }, { id: "safe", guard: true }] }];
    const r = (checkId: string, passed: boolean) => ({ taskId: "a", checkId, passed, message: "" });
    // Untouched lab: the guard holds, nothing is earned.
    expect(scoreOf(guarded, [r("works", false), r("safe", true)])).toBe(0);
    expect(scoreOf(guarded, [r("works", true), r("safe", true)])).toBe(100);
    // The goal reached by a shortcut the guard forbids.
    expect(scoreOf(guarded, [r("works", true), r("safe", false)])).toBe(0);
    expect(taskScores(guarded, [r("works", true), r("safe", true)])).toEqual([{ taskId: "a", weight: 100, earned: 100, passedChecks: 1, totalChecks: 1 }]);
  });

  it("keeps a lesson lab open for twice its target time, 20 minutes at least", () => {
    expect(labSessionMinutes(15)).toBe(30);
    expect(labSessionMinutes(5)).toBe(20);
  });

  it("summarises task states", () => {
    expect(taskStates(tasks, undefined)).toEqual({
      a: "unchecked",
      b: "unchecked",
    });
    expect(
      taskStates(tasks, [
        { taskId: "a", checkId: "a1", passed: true, message: "" },
        { taskId: "a", checkId: "a2", passed: false, message: "" },
        { taskId: "b", checkId: "b1", passed: true, message: "" },
      ]),
    ).toEqual({ a: "failed", b: "passed" });
  });
});

describe("quota", () => {
  const now = new Date("2026-11-25T12:00:00Z");

  it("knows the month boundaries in UTC", () => {
    expect(monthStart(now).toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(nextMonthStart(new Date("2026-12-31T23:00:00Z")).toISOString()).toBe(
      "2027-01-01T00:00:00.000Z",
    );
  });

  it("knows day, week (Monday) and month periods in UTC", () => {
    // 2026-11-25 is a Wednesday.
    expect(periodStart("day", now).toISOString()).toBe("2026-11-25T00:00:00.000Z");
    expect(nextPeriodStart("day", now).toISOString()).toBe("2026-11-26T00:00:00.000Z");
    expect(periodStart("week", now).toISOString()).toBe("2026-11-23T00:00:00.000Z");
    expect(nextPeriodStart("week", now).toISOString()).toBe("2026-11-30T00:00:00.000Z");
    const sunday = new Date("2026-11-29T23:59:00Z");
    expect(periodStart("week", sunday).toISOString()).toBe("2026-11-23T00:00:00.000Z");
    expect(periodStart("week", new Date("2026-12-02T10:00:00Z")).toISOString()).toBe("2026-11-30T00:00:00.000Z");
    expect(nextPeriodStart("month", new Date("2026-12-31T23:00:00Z")).toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(describeLimit(DEFAULT_LIMITS.lab_minutes, "lab_minutes")).toBe("300 minutes a day");
    expect(describeLimit(DEFAULT_LIMITS.mock_exams, "mock_exams")).toBe("5 mock exams a day");
    expect(describeLimit({ kind: "limited", period: "week", amount: 1 }, "mock_exams")).toBe("1 mock exam a week");
    expect(describeLimit({ kind: "unlimited" }, "lab_minutes")).toBe("Unlimited");
  });

  it("counts only the part of a session inside the period", () => {
    const rows = [{ readyAt: new Date("2026-11-24T23:40:00Z"), endedAt: new Date("2026-11-25T00:15:00Z"), expiresAt: null }];
    expect(minutesUsed(rows, now, periodStart("day", now))).toBe(15);
    expect(minutesUsed(rows, now, periodStart("week", now))).toBe(35);
  });

  it("counts minutes from ready to end, caps at expiry, ignores failed boots and last month", () => {
    const rows = [
      {
        readyAt: new Date("2026-11-25T10:00:00Z"),
        endedAt: new Date("2026-11-25T10:30:00Z"),
        expiresAt: null,
      },
      {
        readyAt: new Date("2026-11-25T11:00:00Z"),
        endedAt: null,
        expiresAt: new Date("2026-11-25T11:20:00Z"),
      },
      {
        readyAt: null,
        endedAt: new Date("2026-11-25T09:00:00Z"),
        expiresAt: null,
      },
      {
        readyAt: new Date("2026-10-31T23:50:00Z"),
        endedAt: new Date("2026-11-01T00:10:00Z"),
        expiresAt: null,
      },
      {
        readyAt: new Date("2026-11-25T11:50:00Z"),
        endedAt: null,
        expiresAt: new Date("2026-11-25T12:20:00Z"),
      },
    ];
    expect(minutesUsed(rows, now)).toBe(30 + 20 + 10 + 10);
  });

  it("blocks a start for an active session, the quota, or capacity, in that order", () => {
    const base = {
      labMinutes: 30,
      minutesUsed: 0,
      limit: { kind: "limited", period: "month", amount: 600 } as const,
      activeSessionId: null,
      slot: { ok: true } as const,
      now,
    };
    expect(startBlock(base)).toBeNull();
    expect(startBlock({ ...base, activeSessionId: "s1" })).toEqual({
      reason: "active-session",
      sessionId: "s1",
    });
    expect(startBlock({ ...base, minutesUsed: 580 })).toMatchObject({
      reason: "quota",
      minutesLeft: 20,
    });
    expect(startBlock({ ...base, minutesUsed: 5000, limit: { kind: "unlimited" } })).toBeNull();
    expect(startBlock({ ...base, minutesUsed: 290, limit: { kind: "limited", period: "day", amount: 300 } })).toMatchObject({
      reason: "quota",
      minutesLeft: 10,
      resetsOn: new Date("2026-11-26T00:00:00Z"),
    });
    expect(startBlock({ ...base, slot: { ok: false, position: null, waiting: 2 } })).toEqual({
      reason: "capacity",
      position: null,
      waiting: 2,
    });
  });
});

describe("terminal tokens", () => {
  const secret = "s".repeat(40);

  it("round-trips and expires", () => {
    const token = signTerminalToken(
      { sid: "abc", uid: "u1" },
      secret,
      60,
      1_000_000,
    );
    expect(verifyTerminalToken(token, secret, 1_000_000)).toEqual({
      sid: "abc",
      uid: "u1",
      exp: 1060,
    });
    expect(verifyTerminalToken(token, secret, 1_061_000)).toBeNull();
  });

  it("rejects tampering and other secrets", () => {
    const token = signTerminalToken({ sid: "abc", uid: "u1" }, secret);
    const [payload, sig] = token.split(".");
    const forged = Buffer.from(
      JSON.stringify({ sid: "abc", uid: "u2", exp: 9_999_999_999 }),
    ).toString("base64url");
    expect(verifyTerminalToken(`${forged}.${sig}`, secret)).toBeNull();
    expect(verifyTerminalToken(`${payload}.${sig}`, "t".repeat(40))).toBeNull();
    expect(verifyTerminalToken("garbage", secret)).toBeNull();
  });

  it("refuses short secrets", () => {
    expect(() => signTerminalToken({ sid: "a", uid: "b" }, "short")).toThrow();
  });
});

describe("terminal protocol", () => {
  it("accepts input and sane resizes only", () => {
    expect(parseClientMessage('{"type":"input","data":"ls\\r"}')).toEqual({
      type: "input",
      data: "ls\r",
    });
    expect(
      parseClientMessage('{"type":"resize","cols":120,"rows":30}'),
    ).toEqual({ type: "resize", cols: 120, rows: 30 });
    expect(
      parseClientMessage('{"type":"resize","cols":-1,"rows":30}'),
    ).toBeNull();
    expect(parseClientMessage("not json")).toBeNull();
    expect(CLOSE_CODES.unauthorized).toBe(4401);
  });
});

describe("docs viewer links", () => {
  it("maps allowlisted https docs into the viewer and leaves other sites alone", async () => {
    const { docsViewerUrl, parseDocsHosts } = await import("../src/docs.ts");
    const hosts = parseDocsHosts(undefined);
    expect(
      docsViewerUrl(
        "https://kubernetes.io/docs/home/#x",
        "http://{host}.localhost:4001",
        hosts,
      ),
    ).toBe("http://kubernetes.io.localhost:4001/docs/home/#x");
    expect(
      docsViewerUrl(
        "https://example.com/docs",
        "http://{host}.localhost:4001",
        hosts,
      ),
    ).toBeNull();
    expect(
      docsViewerUrl(
        "http://kubernetes.io/docs",
        "http://{host}.localhost:4001",
        hosts,
      ),
    ).toBeNull();
    expect(parseDocsHosts(" Helm.sh , bad host ")).toEqual(["helm.sh"]);
  });
});

describe("mock exams", async () => {
  const { domainScores, mockStartBlock, taskScores } = await import("../src/mock.ts");
  const now = new Date("2026-11-25T12:00:00Z");
  const base = { used: 0, limit: { kind: "limited", period: "day", amount: 5 } as const, activeSessionId: null, slot: { ok: true } as const, controllerUp: true, now };

  it("allows a start inside the attempts for the period and refuses past them", () => {
    expect(mockStartBlock(base)).toBeNull();
    expect(mockStartBlock({ ...base, used: 4 })).toBeNull();
    expect(mockStartBlock({ ...base, used: 5 })).toMatchObject({ reason: "quota", used: 5, allowed: 5, period: "day", resetsOn: new Date("2026-11-26T00:00:00Z") });
    expect(mockStartBlock({ ...base, used: 50, limit: { kind: "unlimited" } })).toBeNull();
    expect(mockStartBlock({ ...base, activeSessionId: "s1", used: 9 })).toEqual({ reason: "active-session", sessionId: "s1" });
    expect(mockStartBlock({ ...base, controllerUp: false })).toEqual({ reason: "controller-down" });
    expect(mockStartBlock({ ...base, slot: { ok: false, position: 1, waiting: 1 } })).toMatchObject({ reason: "capacity" });
  });

  it("scores tasks with partial credit and groups them by domain, weakest first", () => {
    const mockTasks = [
      { id: "a", weight: 40, competency: "cka/storage/x", checks: [{ id: "a1" }, { id: "a2" }] },
      { id: "b", weight: 60, competency: "cka/troubleshooting/y", checks: [{ id: "b1" }, { id: "b2" }, { id: "b3" }] },
    ];
    const results = [
      { taskId: "a", checkId: "a1", passed: true, message: "" },
      { taskId: "a", checkId: "a2", passed: false, message: "" },
      { taskId: "b", checkId: "b1", passed: true, message: "" },
    ];
    expect(taskScores(mockTasks, results)).toEqual([
      { taskId: "a", weight: 40, earned: 20, passedChecks: 1, totalChecks: 2 },
      { taskId: "b", weight: 60, earned: 20, passedChecks: 1, totalChecks: 3 },
    ]);
    expect(domainScores(mockTasks, results).map((d) => [d.domain, d.percent])).toEqual([
      ["troubleshooting", 33],
      ["storage", 50],
    ]);
  });
});

describe("capacity and the waiting line", async () => {
  const { slotFor, turns } = await import("../src/capacity.ts");
  const limits = { maxSessions: 3, maxClusters: 6 };

  it("starts at once while there is room and nobody waits", () => {
    expect(slotFor("u1", 1, [], { sessions: 2, clusters: 2 }, limits)).toEqual({ ok: true });
    expect(slotFor("u1", 3, [], { sessions: 2, clusters: 4 }, limits)).toEqual({ ok: false, position: null, waiting: 0 });
    expect(slotFor("u1", 1, [], { sessions: 3, clusters: 3 }, limits)).toEqual({ ok: false, position: null, waiting: 0 });
  });

  it("never lets a newcomer jump the line", () => {
    const queue = [{ userId: "a", clusters: 3 }];
    expect(slotFor("u1", 1, queue, { sessions: 1, clusters: 4 }, limits)).toEqual({ ok: false, position: null, waiting: 1 });
    expect(slotFor("a", 3, queue, { sessions: 1, clusters: 4 }, limits)).toEqual({ ok: false, position: 1, waiting: 1 });
    expect(slotFor("a", 3, queue, { sessions: 1, clusters: 3 }, limits)).toEqual({ ok: true });
  });

  it("gives turns strictly in order, as far as the room goes", () => {
    const queue = [
      { userId: "a", clusters: 1 },
      { userId: "b", clusters: 3 },
      { userId: "c", clusters: 1 },
    ];
    expect([...turns(queue, { sessions: 0, clusters: 0 }, limits)]).toEqual(["a", "b", "c"]);
    expect([...turns(queue, { sessions: 1, clusters: 3 }, limits)]).toEqual(["a"]);
    expect([...turns(queue, { sessions: 0, clusters: 0 }, { maxSessions: 2, maxClusters: null })]).toEqual(["a", "b"]);
  });
});

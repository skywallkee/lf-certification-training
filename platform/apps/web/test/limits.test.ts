import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "@lfct/labs";
import { defaultKey, defaultLimitFrom, labMeterTitle, limitFromRow, limitToRow, mockLeftText, parseLimitForm, periodWords, resetWords } from "../src/lib/limits";

describe("user limits", () => {
  it("defaults to 300 lab minutes and 5 mock exams a day", () => {
    expect(defaultLimitFrom("lab_minutes", undefined)).toEqual({ kind: "limited", period: "day", amount: 300 });
    expect(defaultLimitFrom("mock_exams", null)).toEqual({ kind: "limited", period: "day", amount: 5 });
    expect(defaultLimitFrom("mock_exams", { period: "nonsense", amount: 3 })).toEqual(DEFAULT_LIMITS.mock_exams);
    expect(defaultLimitFrom("lab_minutes", { period: "week", amount: 900 })).toEqual({ kind: "limited", period: "week", amount: 900 });
    expect(defaultLimitFrom("lab_minutes", { period: "unlimited", amount: null })).toEqual({ kind: "unlimited" });
    expect(defaultKey("mock_exams")).toBe("limit_default:mock_exams");
  });

  it("round-trips stored rows", () => {
    for (const limit of [{ kind: "unlimited" } as const, { kind: "limited", period: "month", amount: 1200 } as const]) {
      expect(limitFromRow(limitToRow(limit))).toEqual(limit);
    }
    expect(limitFromRow({ period: "day", amount: null })).toBeNull();
    expect(limitFromRow({ period: "day", amount: -1 })).toBeNull();
    expect(limitFromRow(undefined)).toBeNull();
  });

  it("reads the admin's form", () => {
    expect(parseLimitForm("default", "", true)).toEqual({ ok: true, choice: { kind: "default" } });
    expect(parseLimitForm("default", "", false).ok).toBe(false);
    expect(parseLimitForm("unlimited", "abc", false)).toEqual({ ok: true, choice: { kind: "set", limit: { kind: "unlimited" } } });
    expect(parseLimitForm("week", " 600 ", true)).toEqual({ ok: true, choice: { kind: "set", limit: { kind: "limited", period: "week", amount: 600 } } });
    expect(parseLimitForm("day", "0", true)).toMatchObject({ ok: true });
    expect(parseLimitForm("day", "2.5", true).ok).toBe(false);
    expect(parseLimitForm("day", "-3", true).ok).toBe(false);
    expect(parseLimitForm("day", "99999", true).ok).toBe(false);
    expect(parseLimitForm("year", "5", true).ok).toBe(false);
  });

  it("words the period for learners", () => {
    expect(periodWords("day")).toBe("today");
    expect(periodWords("week")).toBe("this week");
    expect(labMeterTitle({ kind: "limited", period: "month", amount: 600 })).toBe("Lab time this month");
    expect(labMeterTitle({ kind: "limited", period: "day", amount: 300 })).toBe("Lab time today");
    expect(labMeterTitle({ kind: "unlimited" })).toBe("Lab time");
    expect(mockLeftText({ kind: "limited", period: "day", amount: 5 }, 3)).toBe("3 of 5 mock exams left today");
    expect(mockLeftText({ kind: "limited", period: "week", amount: 1 }, 0)).toBe("0 of 1 mock exam left this week");
    expect(mockLeftText({ kind: "unlimited" }, null)).toBe("Unlimited mock exams");
    expect(resetWords(new Date("2026-12-08T00:00:00Z"))).toBe("at 00:00 UTC on December 8");
  });
});

import { describe, expect, it } from "vitest";
import { certStatusView, shownStatus } from "../src/lib/cert-status.ts";
import { practiseMocksEntry } from "../src/lib/practise-mocks.ts";
import { shortLessonTitle } from "../src/lib/lesson-title.ts";
import { groupsFor, KUBESTRONAUT, parsePathView, PATH_GROUPS, pathViewOf } from "../src/lib/path.ts";

describe("the status word on the Certifications list", () => {
  const booked = certStatusView("CKA", { state: "booked", bookedFor: "2027-01-18", passedOn: null }, "2026-11-24");

  it("reads Studying for a booked exam on the focus cert, and Booked otherwise", () => {
    expect(shownStatus(booked, true)).toBe("studying");
    expect(shownStatus(booked, false)).toBe("booked");
  });

  it("leaves every other status alone, focus or not", () => {
    const passed = certStatusView("KCNA", { state: "passed", bookedFor: null, passedOn: "2026-06-01" }, "2026-11-24");
    expect(shownStatus(passed, true)).toBe("passed");
    expect(shownStatus(certStatusView("CKS", undefined, "2026-11-24"), true)).toBe("not-started");
  });
});

describe("Kubestronaut or Golden Kubestronaut", () => {
  it("follows the learner's goal, and shows every cert for one-cert learners and visitors", () => {
    expect(pathViewOf("kubestronaut")).toBe("kubestronaut");
    expect(pathViewOf("golden")).toBe("golden");
    expect(pathViewOf("one")).toBe("golden");
    expect(pathViewOf(null)).toBe("golden");
  });

  it("shows the five Kubestronaut exams, or every group", () => {
    expect(groupsFor("kubestronaut").flatMap((g) => g.certs)).toEqual([...KUBESTRONAUT]);
    expect(groupsFor("golden")).toEqual(PATH_GROUPS);
  });

  it("accepts only the two views from a link", () => {
    expect(parsePathView("kubestronaut")).toBe("kubestronaut");
    expect(parsePathView("golden")).toBe("golden");
    expect(parsePathView("one")).toBeNull();
    expect(parsePathView(undefined)).toBeNull();
  });
});

describe("the lesson title on the Continue button", () => {
  it("keeps only the part before the colon", () => {
    expect(shortLessonTitle("Cluster architecture: who does what in a Kubernetes cluster")).toBe("Cluster architecture");
    expect(shortLessonTitle("kubectl apply: how Kubernetes merges your file into a live object")).toBe("kubectl apply");
  });

  it("leaves a title with no colon whole", () => {
    expect(shortLessonTitle("Docker vs containerd")).toBe("Docker vs containerd");
    expect(shortLessonTitle("Services")).toBe("Services");
  });
});

describe("the Mock exams entry on a cert page's Practise card", () => {
  it("is greyed out only when the cert has neither fixed mocks nor a task pool", () => {
    expect(practiseMocksEntry("CKS", 0, 0)).toEqual({ label: "Mock exams", hint: "No mock exams for CKS yet", off: true });
  });

  it("counts a task pool as one configurable mock exam, even with no fixed mocks", () => {
    const entry = practiseMocksEntry("CKA", 0, 451);
    expect(entry.off).toBe(false);
    expect(entry.label).toBe("Mock exams (1)");
    expect(entry.hint).toContain("451 tasks");
  });

  it("adds the configurable exam to the fixed mocks", () => {
    expect(practiseMocksEntry("CKA", 3, 451).label).toBe("Mock exams (4)");
    expect(practiseMocksEntry("CKAD", 2, 0)).toEqual({ label: "Mock exams (2)", hint: "Timed, like the real exam", off: false });
  });
});

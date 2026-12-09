import { describe, expect, it } from "vitest";
import { compareMockTitles } from "@/lib/mock-order";

describe("compareMockTitles", () => {
  it("puts an unnumbered mock first and numbered ones in numeric order", () => {
    const titles = ["CKA Mock Exam 10", "CKA Mock Exam 2", "Killer.SH Mock", "CKA Mock Exam 9", "CKA Mock Exam 3"];
    expect(titles.sort(compareMockTitles)).toEqual(["Killer.SH Mock", "CKA Mock Exam 2", "CKA Mock Exam 3", "CKA Mock Exam 9", "CKA Mock Exam 10"]);
  });
});

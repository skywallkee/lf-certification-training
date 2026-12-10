import { describe, expect, it } from "vitest";
import { safeBack } from "../src/lib/discussions.ts";
import { safeNext } from "../src/lib/safe-next.ts";

describe("safeNext: where to go after sign-in", () => {
  it("keeps paths on this site, with their query and fragment", () => {
    for (const ok of ["/today", "/certs/cka/lessons/cka-pods?x=1#note-a", "/discuss/lesson/a%2Fb"]) expect(safeNext(ok, "/today")).toBe(ok);
  });

  it("refuses everything a browser would take off-site", () => {
    const evil = [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "/\\/evil.example",
      "\\\\evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "/\r/evil.example",
      "javascript:alert(1)",
      " /today",
      "",
      "/" + "a".repeat(600),
      undefined,
      null,
      ["/today"],
    ];
    for (const v of evil) expect(safeNext(v, "/today"), JSON.stringify(v)).toBe("/today");
    for (const v of evil) expect(safeBack(v, "/saved"), JSON.stringify(v)).toBe("/saved");
  });
});

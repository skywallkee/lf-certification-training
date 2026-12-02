import { describe, expect, it } from "vitest";
import { parseSelftestArgs, selectLabs } from "../src/selftest-select.ts";

const labs = [
  { id: "cka-b", file: "labs/cka/45-b.yaml" },
  { id: "cka-a", file: "labs/cka/43-a.yaml" },
  { id: "fixture", file: "test-fixtures/labs/sample/fixture.yaml" },
  { id: "cka-mock", file: "mocks/cka/mock.yaml" },
];

describe("parseSelftestArgs", () => {
  it("reads ids and options", () => {
    expect(parseSelftestArgs(["cka-a", "--shard", "2/4", "--files-from", "changed.txt", "--list"])).toEqual({
      ids: ["cka-a"],
      shard: { index: 2, total: 4 },
      filesFrom: "changed.txt",
      list: true,
      clusterTypes: false,
    });
    expect(parseSelftestArgs(["--cluster-types"])).toMatchObject({ list: false, clusterTypes: true });
  });

  it("rejects a bad shard and unknown options", () => {
    expect(() => parseSelftestArgs(["--shard", "5/4"])).toThrow();
    expect(() => parseSelftestArgs(["--shard", "x"])).toThrow();
    expect(() => parseSelftestArgs(["--nope"])).toThrow();
  });
});

describe("selectLabs", () => {
  it("keeps every lab, sorted by id, without filters", () => {
    expect(selectLabs(labs, {}).map((l) => l.id)).toEqual(["cka-a", "cka-b", "cka-mock", "fixture"]);
  });

  it("keeps the labs whose file changed, fixtures included", () => {
    const files = ["README.md", "content/labs/cka/45-b.yaml", "platform/packages/curriculum/test/fixtures/sample-content/labs/sample/fixture.yaml", ""];
    expect(selectLabs(labs, { files }).map((l) => l.id)).toEqual(["cka-b", "fixture"]);
    expect(selectLabs(labs, { files: ["content/lessons/cka/45-b.mdx"] })).toEqual([]);
  });

  it("splits the labs over shards without losing one", () => {
    const shards = [1, 2, 3].map((index) => selectLabs(labs, { shard: { index, total: 3 } }).map((l) => l.id));
    expect(shards).toEqual([["cka-a", "fixture"], ["cka-b"], ["cka-mock"]]);
  });

  it("filters by id", () => {
    expect(selectLabs(labs, { ids: ["cka-mock"] }).map((l) => l.id)).toEqual(["cka-mock"]);
  });
});

import { describe, expect, it } from "vitest";
import { labInFiles, narrowLabs, parseSelftestArgs, selectLabs, UnitPool, wrongAnswerWait } from "../src/selftest-select.ts";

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
      units: 1,
      smoke: false,
    });
    expect(parseSelftestArgs(["--smoke", "--cluster-type", "kubeadm"])).toMatchObject({ smoke: true, clusterType: "kubeadm" });
    expect(parseSelftestArgs(["--units", "6", "--wrong-files-from", "wrong.txt"])).toMatchObject({ units: 6, wrongFilesFrom: "wrong.txt" });
    expect(parseSelftestArgs(["--cluster-types"])).toMatchObject({ list: false, clusterTypes: true });
  });

  it("rejects a bad shard and unknown options", () => {
    expect(() => parseSelftestArgs(["--shard", "5/4"])).toThrow();
    expect(() => parseSelftestArgs(["--shard", "x"])).toThrow();
    expect(() => parseSelftestArgs(["--nope"])).toThrow();
    expect(() => parseSelftestArgs(["--units", "0"])).toThrow();
    expect(() => parseSelftestArgs(["--units", "1.5"])).toThrow();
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

describe("selectLabs with costs", () => {
  const costs: Record<string, number> = { "cka-a": 100, "cka-b": 60, "cka-mock": 50, fixture: 40 };
  const cost = (l: { id: string }) => costs[l.id]!;

  it("balances the shards by cost and keeps every lab exactly once", () => {
    const shards = [1, 2].map((index) => selectLabs(labs, { shard: { index, total: 2 }, cost }).map((l) => l.id));
    expect(shards).toEqual([["cka-a", "fixture"], ["cka-b", "cka-mock"]]);
    expect(shards.flat().sort()).toEqual(["cka-a", "cka-b", "cka-mock", "fixture"]);
  });

  it("tells a lab listed in the files", () => {
    expect(labInFiles(labs[0]!, ["content/labs/cka/45-b.yaml"])).toBe(true);
    expect(labInFiles(labs[1]!, ["content/labs/cka/45-b.yaml", ""])).toBe(false);
  });
});

describe("wrongAnswerWait", () => {
  it("waits about twice the solution's time, within the floor and the check's own wait", () => {
    expect(wrongAnswerWait(120, 4)).toBe(20);
    expect(wrongAnswerWait(120, 30)).toBe(70);
    expect(wrongAnswerWait(60, 40)).toBe(60);
    expect(wrongAnswerWait(10, 1)).toBe(10);
  });

  it("keeps the full wait without a timing, and no wait without one", () => {
    expect(wrongAnswerWait(90, undefined)).toBe(90);
    expect(wrongAnswerWait(0, 5)).toBe(0);
  });
});

describe("UnitPool", () => {
  it("runs jobs side by side while their units fit, in the order they asked", async () => {
    const pool = new UnitPool(4);
    let running = 0;
    let peak = 0;
    const order: string[] = [];
    const job = (name: string, ms: number) => async () => {
      running++;
      peak = Math.max(peak, running);
      order.push(name);
      await new Promise((r) => setTimeout(r, ms));
      running--;
      return name;
    };
    const results = await Promise.all([pool.run(3, job("big", 20)), pool.run(1, job("small", 20)), pool.run(3, job("second big", 5)), pool.run(9, job("huge", 5))]);
    expect(results).toEqual(["big", "small", "second big", "huge"]);
    expect(order).toEqual(["big", "small", "second big", "huge"]);
    expect(peak).toBe(2);
  });
});

describe("narrowLabs", () => {
  const pool = [
    { id: "k3s-cheap", wrong: [1], type: "k3s", cost: 10 },
    { id: "k3s-dear", wrong: [1], type: "k3s", cost: 50 },
    { id: "k3s-no-wrong", wrong: [], type: "k3s", cost: 1 },
    { id: "kubeadm-a", wrong: [1], type: "kubeadm", cost: 90 },
    { id: "kubeadm-b", wrong: [1], type: "kubeadm", cost: 70 },
  ];
  const base = { types: (l: (typeof pool)[number]) => [l.type], cost: (l: (typeof pool)[number]) => l.cost };

  it("keeps the labs of one cluster type, and the changed ones", () => {
    expect(narrowLabs(pool, { ...base, clusterType: "kubeadm" }).map((l) => l.id)).toEqual(["kubeadm-a", "kubeadm-b"]);
    expect(narrowLabs(pool, { ...base, clusterType: "kubeadm", always: (l) => l.id === "k3s-dear" }).map((l) => l.id)).toEqual(["k3s-dear", "kubeadm-a", "kubeadm-b"]);
  });

  it("keeps the cheapest lab with wrong answers per type for a smoke run", () => {
    expect(narrowLabs(pool, { ...base, smoke: true }).map((l) => l.id)).toEqual(["k3s-cheap", "kubeadm-b"]);
  });
});

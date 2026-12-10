import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readlinkSync, writeFileSync, chmodSync, readdirSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { refreshScript, usesTrivy } from "../src/provider/trivy-db.ts";

describe("usesTrivy", () => {
  it("finds Trivy in setup, tasks or solutions, as a word", () => {
    expect(usesTrivy({ setup: "kubectl apply -f x" })).toBe(false);
    expect(usesTrivy({ tasks: [{ goal: "Scan the image with Trivy and keep only clean ones" }] })).toBe(true);
    expect(usesTrivy({ solutions: [{ title: "a", script: "ssh node01 trivy image --image-src containerd nginx" }] })).toBe(true);
    expect(usesTrivy({ setup: "echo trivyish" })).toBe(false);
  });
});

/** Runs the refresh script against a folder, with a fake `trivy` on the PATH that writes a database or fails. */
function run(store: string, trivyWorks: boolean, maxAgeHours = 24): { code: number; out: string } {
  const bin = mkdtempSync(join(tmpdir(), "trivy-bin-"));
  writeFileSync(
    join(bin, "trivy"),
    trivyWorks ? '#!/bin/sh\nmkdir -p "$TRIVY_CACHE_DIR/db" && echo db > "$TRIVY_CACHE_DIR/db/trivy.db" && echo {} > "$TRIVY_CACHE_DIR/db/metadata.json"\n' : "#!/bin/sh\nexit 1\n",
  );
  chmodSync(join(bin, "trivy"), 0o755);
  const script = refreshScript(maxAgeHours).replaceAll("/store", store);
  try {
    const out = execFileSync("bash", ["-c", script], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, out: out.trim() };
  } catch (err) {
    return { code: (err as { status: number }).status, out: "" };
  }
}

describe("refreshScript", () => {
  it("downloads into a new folder, points current at it and keeps it while fresh", () => {
    const store = mkdtempSync(join(tmpdir(), "trivy-store-"));
    expect(run(store, true)).toEqual({ code: 0, out: "downloaded" });
    const first = readlinkSync(join(store, "current"));
    expect(run(store, true)).toEqual({ code: 0, out: "fresh" });
    expect(readlinkSync(join(store, "current"))).toBe(first);
  });

  it("refreshes an old database and removes the older download", () => {
    const store = mkdtempSync(join(tmpdir(), "trivy-store-"));
    mkdirSync(join(store, "1000", "db"), { recursive: true });
    writeFileSync(join(store, "1000", "db", "trivy.db"), "old");
    writeFileSync(join(store, "1000", "db", "metadata.json"), "{}");
    execFileSync("ln", ["-s", "1000", join(store, "current")]);
    const old = new Date(Date.now() - 48 * 3600_000);
    utimesSync(join(store, "1000"), old, old);
    expect(run(store, true)).toEqual({ code: 0, out: "downloaded" });
    expect(readlinkSync(join(store, "current"))).not.toBe("1000");
    expect(readdirSync(store).filter((d) => /^\d+$/.test(d))).toHaveLength(1);
  });

  it("keeps a stale database when the download fails, and fails with none", () => {
    const empty = mkdtempSync(join(tmpdir(), "trivy-store-"));
    expect(run(empty, false).code).toBe(1);
    const store = mkdtempSync(join(tmpdir(), "trivy-store-"));
    run(store, true);
    const old = new Date(Date.now() - 48 * 3600_000);
    utimesSync(join(store, readlinkSync(join(store, "current"))), old, old);
    expect(run(store, false)).toEqual({ code: 0, out: "stale" });
  });
});

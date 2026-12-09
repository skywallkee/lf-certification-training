import { beforeAll, describe, expect, it } from "vitest";
import { loadContent, loadCurriculum, type Content } from "../src/index.ts";

/**
 * Quality checks on the real content (not the test fixtures) that the schema cannot express: things a learner would
 * notice (a "choose two" question with three right answers, the right answer nearly always in the same place, a link
 * to a lesson that does not exist) and things that break a lab only on some machines (an image the lab uses but
 * does not list, which an offline or rate-limited cluster cannot pull).
 */
let content: Content;
beforeAll(async () => {
  content = await loadContent(await loadCurriculum());
}, 60_000);

const NUMBERS: Record<string, number> = { two: 2, three: 3, four: 4 };

describe("question quality", () => {
  it("never asks the same question twice", () => {
    const seen = new Map<string, string>();
    const dupes: string[] = [];
    for (const q of content.questions) {
      const key = q.stem.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      if (seen.has(key)) dupes.push(`${q.id} repeats ${seen.get(key)}`);
      seen.set(key, q.id);
    }
    expect(dupes).toEqual([]);
  });

  it("never offers the same option twice in one question", () => {
    const bad = content.questions.filter((q) => new Set(q.options.map((o) => o.text.trim())).size !== q.options.length).map((q) => q.id);
    expect(bad).toEqual([]);
  });

  it('has as many right answers as a "choose N" stem says', () => {
    const bad = content.questions.flatMap((q) => {
      const m = /\bchoose (two|three|four)\b/i.exec(q.stem);
      if (!m) return [];
      const want = NUMBERS[m[1]!.toLowerCase()]!;
      const got = q.options.filter((o) => o.correct).length;
      return got === want ? [] : [`${q.id}: says choose ${m[1]}, has ${got} right answers`];
    });
    expect(bad).toEqual([]);
  });

  it("spreads the right answer over the options, so its place gives nothing away", () => {
    const byCert = new Map<string, number[]>();
    for (const q of content.questions) {
      if (q.kind !== "single") continue;
      const at = q.options.findIndex((o) => o.correct);
      const counts = byCert.get(q.cert) ?? [];
      counts[at] = (counts[at] ?? 0) + 1;
      byCert.set(q.cert, counts);
    }
    for (const [cert, counts] of byCert) {
      const total = counts.reduce((a, b) => a + (b ?? 0), 0);
      if (total < 40) continue;
      const share = Math.max(...counts.map((n) => n ?? 0)) / total;
      expect(share, `${cert}: ${JSON.stringify(counts)}`).toBeLessThan(0.45);
    }
  });

  it("links every question to its source with https", () => {
    expect(content.questions.filter((q) => !q.source.url.startsWith("https://")).map((q) => q.id)).toEqual([]);
  });
});

describe("lesson links", () => {
  it("only links to lessons that exist, in the right cert", () => {
    const lessons = new Map(content.lessons.map((l) => [l.id, l.cert.toLowerCase()]));
    const bad: string[] = [];
    for (const l of content.lessons) {
      for (const m of l.body.matchAll(/\]\(\/certs\/([a-z0-9]+)\/lessons\/([a-z0-9-]+)/g)) {
        const [, cert, id] = m;
        if (lessons.get(id!) !== cert) bad.push(`${l.id} links to /certs/${cert}/lessons/${id}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("lab images", () => {
  /** Images a lab or mock task starts: `image:` in manifests and `--image` in commands, except server dry runs. */
  function used(item: object): Set<string> {
    const out = new Set<string>();
    const text = JSON.stringify(item).replace(/\\n/g, "\n");
    for (const line of text.split("\n")) {
      if (/--dry-run/.test(line)) continue;
      for (const m of line.matchAll(/(?:\bimage:\s*["']?|--image[= ]["']?)([a-z0-9][\w./-]*:[\w.-]+)/g)) out.add(m[1]!);
    }
    return out;
  }

  it("lists every real image it runs, so clusters without a registry can still start it", () => {
    // Deliberately broken image names (typos in troubleshooting tasks) appear nowhere in any `images` list.
    const known = new Set([...content.labs, ...content.mockTasks].flatMap((x) => x.images ?? []));
    const bad: string[] = [];
    for (const item of [...content.labs, ...content.mockTasks]) {
      const listed = new Set(item.images ?? []);
      for (const image of used(item)) if (known.has(image) && !listed.has(image)) bad.push(`${item.id}: runs ${image} but does not list it in images`);
    }
    expect(bad).toEqual([]);
  });
});

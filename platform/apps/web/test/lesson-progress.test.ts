import { describe, expect, it } from "vitest";
import { completionPct, EMPTY_ACTIVITY, isFinished, mergeActivity, readingFrom, watchedPct } from "../src/lib/lesson-progress.ts";

describe("lesson progress", () => {
  it("only grows the percentages and adds up watched sentences", () => {
    const a = mergeActivity(EMPTY_ACTIVITY, { readPct: 40, readPosition: 300, videoWatched: [0, 1], videoPct: 20, videoPosition: 2 });
    const b = mergeActivity(a, { readPct: 10, readPosition: 50, videoWatched: [1, 5] });
    expect(b.readPct).toBe(40);
    expect(b.readPosition).toBe(50);
    expect(b.videoPct).toBe(20);
    expect(b.videoWatched).toEqual([0, 1, 5]);
  });

  it("keeps the video position when only reading is reported", () => {
    const a = mergeActivity(EMPTY_ACTIVITY, { videoPosition: 7 });
    expect(mergeActivity(a, { readPct: 90, readPosition: 800 }).videoPosition).toBe(7);
  });

  it("clamps bad values", () => {
    const a = mergeActivity(EMPTY_ACTIVITY, { readPct: 400, readPosition: -5, videoWatched: [-1, 1.5, 3] });
    expect(a.readPct).toBe(100);
    expect(a.readPosition).toBe(0);
    expect(a.videoWatched).toEqual([3]);
  });

  it("finishes on either the text or the video", () => {
    expect(isFinished({ readPct: 100, videoPct: 0 })).toBe(true);
    expect(isFinished({ readPct: 0, videoPct: 95 })).toBe(true);
    expect(isFinished({ readPct: 99, videoPct: 94 })).toBe(false);
  });

  it("shows the further of the two, 100 only when done", () => {
    expect(completionPct({ readPct: 30, videoPct: 60 }, false)).toBe(60);
    expect(completionPct({ readPct: 100, videoPct: 0 }, false)).toBe(99);
    expect(completionPct(undefined, true)).toBe(100);
    expect(completionPct(undefined, false)).toBe(0);
  });

  it("weights watched sentences by length", () => {
    expect(watchedPct([0], [1, 3])).toBe(25);
    expect(watchedPct([0, 1, 1], [1, 3])).toBe(100);
    expect(watchedPct([], [])).toBe(0);
  });

  it("measures reading from the text's box", () => {
    expect(readingFrom({ top: 0, height: 2000 }, 1000)).toEqual({ pct: 50, position: 0 });
    expect(readingFrom({ top: -1000, height: 2000 }, 1000)).toEqual({ pct: 100, position: 500 });
    expect(readingFrom({ top: -990, height: 2000 }, 1000).pct).toBe(99);
  });
});

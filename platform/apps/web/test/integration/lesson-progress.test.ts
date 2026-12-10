import { expect, it } from "vitest";
import { getDb } from "@/db";
import { lessonNote } from "@/db/schema";
import { getAllLessonNotes, getLessonNotes, newNoteId } from "@/server/lesson-notes";
import { getLastLesson, getLessonActivity, getLessonCompletion, resetLessonProgress, saveLessonActivity } from "@/server/lesson-progress";
import { describeDb, newLearner } from "./helpers.ts";

describeDb("lesson progress in the database", () => {
  it("saves reading, completes the lesson at the end, and keeps the furthest point", async () => {
    const u = await newLearner();
    expect(await getLessonActivity(u, "cka-pods")).toMatchObject({ readPct: 0, videoPct: 0 });

    const half = await saveLessonActivity(u, "cka-pods", { readPct: 50, readPosition: 400 });
    expect(half).toMatchObject({ done: false, activity: { readPct: 50 } });
    // A later report from an older tab never moves progress backwards.
    expect((await saveLessonActivity(u, "cka-pods", { readPct: 20 })).activity.readPct).toBe(50);

    const end = await saveLessonActivity(u, "cka-pods", { readPct: 100 });
    expect(end.done).toBe(true);
    expect((await getLessonCompletion(u)).get("cka-pods")).toEqual({ pct: 100, done: true, started: true });
  });

  it("finds the lesson touched last among the ones asked about", async () => {
    const u = await newLearner();
    expect(await getLastLesson(u, [])).toBeNull();
    await saveLessonActivity(u, "lesson-a", { readPct: 10 });
    await new Promise((r) => setTimeout(r, 5));
    await saveLessonActivity(u, "lesson-b", { readPct: 100 });
    expect(await getLastLesson(u, ["lesson-a", "lesson-b"])).toEqual({ id: "lesson-b", done: true });
    expect(await getLastLesson(u, ["lesson-a"])).toEqual({ id: "lesson-a", done: false });
  });

  it("resets a lesson to 0% but keeps where the learner was", async () => {
    const u = await newLearner();
    await saveLessonActivity(u, "cka-x", { readPct: 70, readPosition: 600, videoPosition: 4 });
    await resetLessonProgress(u, "cka-x");
    expect(await getLessonActivity(u, "cka-x")).toMatchObject({ readPct: 0, videoPct: 0, readPosition: 600, videoPosition: 4 });
  });

  it("serialises parallel reports from two tabs without losing either", async () => {
    const u = await newLearner();
    await Promise.all([saveLessonActivity(u, "cka-y", { readPct: 60 }), saveLessonActivity(u, "cka-y", { videoWatched: [0, 1], videoPct: 40 })]);
    expect(await getLessonActivity(u, "cka-y")).toMatchObject({ readPct: 60, videoPct: 40, videoWatched: [0, 1] });
  });

  it("keeps each learner's progress and notes to themselves", async () => {
    const a = await newLearner();
    const b = await newLearner();
    await saveLessonActivity(a, "cka-z", { readPct: 100 });
    await getDb().insert(lessonNote).values({ id: newNoteId(), userId: a, lessonId: "cka-z", body: "private note" });
    expect((await getLessonCompletion(b)).size).toBe(0);
    expect(await getLessonNotes(b, "cka-z")).toEqual([]);
    expect(await getAllLessonNotes(b)).toEqual([]);
    expect((await getLessonNotes(a, "cka-z")).map((n) => n.body)).toEqual(["private note"]);
  });
});

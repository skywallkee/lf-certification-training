import { describe, expect, it } from "vitest";
import { formatVideoTime, noteAnchorId, noteHref, noteIdFromHash, noteWhere, orderNotes, stackOffsets, type LessonNoteView } from "../src/lib/lesson-notes.ts";

const note = (over: Partial<LessonNoteView>): LessonNoteView => ({
  id: "abc123def456",
  lessonId: "cka-kubelet",
  title: null,
  body: "x",
  kind: "lesson",
  block: null,
  heading: null,
  quote: null,
  videoSentence: null,
  videoSeconds: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

describe("lesson notes", () => {
  it("links a note by its id and reads the id back from the hash", () => {
    expect(noteAnchorId("abc123def456")).toBe("note-abc123def456");
    expect(noteHref("/certs/cka/lessons/cka-kubelet", "aB_-12cd34ef")).toBe("/certs/cka/lessons/cka-kubelet#note-aB_-12cd34ef");
    expect(noteIdFromHash("#note-aB_-12cd34ef")).toBe("aB_-12cd34ef");
    expect(noteIdFromHash("#discussion-lesson-x")).toBeNull();
    expect(noteIdFromHash("#note-<script>")).toBeNull();
  });

  it("says where a note is pinned", () => {
    expect(noteWhere(note({}))).toBe("Whole lesson");
    expect(noteWhere(note({ kind: "text", heading: "The sync loop" }))).toBe("The sync loop");
    expect(noteWhere(note({ kind: "text" }))).toBe("In the text");
    expect(noteWhere(note({ kind: "video", videoSeconds: 151 }))).toBe("Video · 2:31");
    expect(formatVideoTime(5)).toBe("0:05");
  });

  it("orders notes for each view", () => {
    const notes = [
      note({ id: "lesson000001", createdAt: "2026-12-01T10:00:00.000Z" }),
      note({ id: "text00000002", kind: "text", block: 9, createdAt: "2026-12-01T11:00:00.000Z" }),
      note({ id: "text00000003", kind: "text", block: 2, createdAt: "2026-12-01T12:00:00.000Z" }),
      note({ id: "video0000004", kind: "video", videoSentence: 30, createdAt: "2026-12-01T13:00:00.000Z" }),
      note({ id: "video0000005", kind: "video", videoSentence: 4, createdAt: "2026-12-01T14:00:00.000Z" }),
    ];
    expect(orderNotes(notes, "all").map((n) => n.id)).toEqual(["video0000005", "video0000004", "text00000003", "text00000002", "lesson000001"]);
    expect(orderNotes(notes, "text").map((n) => n.id)).toEqual(["text00000003", "text00000002"]);
    expect(orderNotes(notes, "video").map((n) => n.id)).toEqual(["video0000005", "video0000004"]);
  });

  it("stacks notes beside the text without overlap", () => {
    // Two notes on neighbouring paragraphs: the second is pushed below the first; the third has room.
    expect(stackOffsets([100, 120, 600], [80, 50, 40])).toEqual([100, 192, 600]);
    expect(stackOffsets([], [])).toEqual([]);
  });
});

# 0029. Lesson notes pinned to the text or the video, Save on the floating bar, a clearer Progress page

Date: 2026-12-02
Status: Accepted

## Context

A lesson had one free-form note in a box at the very end of the page, next to the Save button, so both needed a
scroll to the bottom. On a wide screen the lesson text is 72 characters wide and the space to its right was empty.
The user asked for notes in that space, shown all together, by where they were taken in the text, or by when in the
video (for learners who watch instead of read), and for Save to sit by the floating bar. The Saved page is to show
notes as cards that open the note in its lesson, so each note needs a stable link. The user also found the Progress
page hard to follow.

## Decision

1. **Many notes per lesson, in a new `lesson_note` table** (web migration 0011): a short random text id, the body,
   and a `kind`: `lesson` (the whole lesson), `text` (with the index of the block in the lesson body, the heading
   above it and, when words were selected, the quote) or `video` (the narrated sentence and its time in seconds).
   The migration moves each existing lesson note into the table as a whole-lesson note. Notes on questions stay in
   `note`.
2. **Deep link**: a note's element id on the lesson page is `note-<id>`, so `<lesson path>#note-<id>` opens the
   lesson with that note in view and marked (`noteHref` in `lib/lesson-notes.ts`). The Saved page links this way.
3. **The panel** (`components/lesson-notes.tsx`) is a second column from 1280px up and sits under the lesson, above
   the discussion, on narrower screens. Views: All (newest first), By place (text notes; on a wide screen each
   note is laid out at the height of its paragraph, pushed down only to avoid overlap) and By video time (video
   notes in playing order, the one last passed marked while the video plays). A note's chip jumps to its spot in
   the text or plays the video from its sentence.
4. **Taking a note**: select words in the lesson and press the "Add note" button that appears, or press Add note in
   the panel or Note on the floating bar. The composer offers what the note can be pinned to and preselects the
   likely one: the video while it plays, else the spot on screen once the learner is in the text, else the lesson.
   On narrow screens the composer opens as a dialog, since the panel is further down the page.
5. **Finding a text note's block again**: by its quote if the saved index no longer holds it (the lesson was
   edited), else by index. No per-paragraph ids are added to lesson content.
6. **The video and the panel talk through `lib/lesson-video-bus.ts`**: the player publishes its sentence and time
   and registers how to seek. Only on lesson pages; the admin preview is untouched.
7. **Save and Note are on the floating bar.** Save is an on/off button that sets the state asked for
   (`setLessonSavedAction`), without reloading the page. The box at the end of the lesson keeps Mark as done and
   Flag a problem.
8. **Progress page**: the same information in a fixed reading order per cert: how ready (ring, points to go, range,
   trend), what that is built from (questions, lessons, labs, mock exam, each with a bar; the mock bar carries a
   tick at the pass mark), what is left before booking (checklist with a count), then one Next strip with the
   actions. Totals get icons, and with more than one cert there are jump links. A booked cert in focus reads
   "Studying", as on Certifications.

## Consequences

- If a lesson is rewritten, a text note without a quote can end up beside a neighbouring paragraph. It is never lost.
- If a video's narration is edited, a video note may point a sentence or two off, like the saved video position
  (ADR 0026).
- Up to 200 notes per lesson and 5,000 characters per note, to bound the page.

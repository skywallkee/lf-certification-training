# 0026. Lesson progress: reading and video tracked apart, either one completes the lesson

Date: 2026-11-30
Status: Accepted

## Context

A lesson was either "done" (the learner pressed Mark as done) or not. The user asked for a floating progress bar on
the lesson page that fills as they scroll through the text or as the video plays, because either the text or the
video is enough to learn the lesson. Progress has to be saved, shown in the lesson lists, and the page has to pick
up where the learner left off: the text at its scroll position, and the video at the point they stopped watching.
Reading must never move the video forward. The bar also carries the previous and next lesson buttons, and the left
menu becomes collapsible.

## Decision

1. **Two numbers, saved per learner and lesson** in a new `lesson_activity` table (web migration 0009): `read_pct`
   (furthest point of the written lesson that reached the bottom of the screen) and `video_pct` (share of the
   narration played to the end of each sentence, weighted by sentence length, from the `video_watched` sentence
   list). Both only grow. Resume positions sit beside them: `read_position` (top of the screen, in thousandths of
   the text) and `video_position` (sentence index), which changes only while the video plays.
2. **Either one completes the lesson.** The text counts as read at 100% (its end on screen); the video at 95%, so a
   skipped sentence does not hold it back. Completion inserts the usual `lesson_progress` row, so readiness, the
   streak and Today keep working unchanged. Mark as done still works; Mark as not done resets both numbers.
3. **The shown completion is the larger of the two** (100% only when done), in the floating bar and as a ring with a
   percentage in the cert page sections and competency pages.
4. **Saving** goes through `POST /api/lessons/<id>/progress`, debounced on the page and sent with `sendBeacon` when
   the page goes away, like the lab player's state. Signed-out visitors see the bar fill but nothing is saved.
5. **Resuming**: a signed-in learner who comes back to a lesson they have not finished lands at their reading
   position, with a short "Picked up where you left off · Start from the top" note. Finished lessons and links to a
   heading open as linked. The video opens paused at its saved sentence ("Resume").
6. **The floating bar replaces the previous/next cards** at the bottom of the lesson. It sticks to the bottom of the
   screen (above the phone tab bar) and settles at the end of the page.
7. **The left menu collapses** to a rail of icons with their names as tooltips. The choice is a cookie
   (`lfct-sidebar`), read on the server so the page renders at the right width without a flash.

## Consequences

- If a lesson's video narration is edited, saved sentence indexes may point at different sentences. The saved
  percentage never drops, so the worst case is a slightly off resume point.
- Reading progress measures scrolling, not attention: scrolling straight to the end completes the text. This
  matches Mark as done, which was already a single click.

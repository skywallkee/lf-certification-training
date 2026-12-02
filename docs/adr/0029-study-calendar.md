# 0029. A day-by-day study calendar built from the content left

Date: 2026-12-02
Status: Accepted (changes how the plan of ADR 0019 is worked out; its exam dates, reminders and scheduler stand)

## Context

The study plan of ADR 0019 was a list of weeks. It estimated the hours needed from readiness alone (a typical 40 or
20 hour course times the gap to book-ready) and compared them with one number, hours a week. That left three gaps:

- A learner could not see what to do on a given day, or say "not on Saturday" or "two hours on Sunday".
- With real lessons in place (92 for CKA, each with its length), a typical course length is a worse estimate than
  the content that is actually left.
- An early exam date only produced the word "Behind". It did not say what the date would take, and nothing told a
  learner how achievable a date was before they saved it.

## Decision

- **Work left comes from content** (`buildWork` in `lib/study-plan.ts`): the cert's lessons not finished yet, in
  course order, each with its end-of-lesson quiz (1.5 minutes a question, 10 at most); the labs not solved; practice
  questions never answered that belong to no lesson quiz, in 30 minute blocks; and, when the cert has a mock exam,
  a timed mock followed by 30 minutes on what it showed. Labs and practice blocks are spread between the lessons.
  A cert with no lessons here keeps the old estimate (typical course times readiness gap) as 45 minute study
  blocks per domain, and the plan says so.
- **Study time is per day.** A usual week (minutes for each weekday, `profile.study_minutes`) plus single dates
  that differ (`study_day`; 0 minutes is a day off). Until a learner sets a usual week, their hours a week are
  spread evenly. Saving a usual week also updates hours a week; changing hours a week under Account resets the usual
  week to an even spread.
- **The calendar is computed, never stored** (`lib/study-calendar.ts`). From today, each study day adds its time
  (less a short review share: 15%, 5 to 15 minutes) to a running budget and takes the next items while at least
  half of the next one fits, so no day is off by more than half an item. The day before the exam is rest and review
  only. Only the learner's own moves are stored (`study_pin`: cert, item key, day): a moved item goes on its day
  on top of what that day already holds, so a move never pushes another item out and a day takes as many items as
  the learner puts there. A move to a day off, the rest day or a past day does not hold, and a move for
  a finished item no longer matters, so stale rows are harmless.
- **An early date scales the days up instead of failing.** When the work does not fit the set time before the
  exam, every study day is scaled by the same factor so that it does, and the plan states the study a day the date
  takes next to the time the learner set.
- **How achievable a date is** (`assess`): comfortable (the work fits in 80% of the time), on track (it fits),
  doable with more time (up to 1.5 times the set time and 3 hours a day, or up to twice while that is 2 hours a day
  or less), very demanding (up to 4 times and 5 hours a day), not realistic (beyond, or no study day). Each comes
  with the earliest realistic exam date at the set time. The check is pure and cheap, so the date forms on the plan
  page and the cert page run it in the browser while a date is picked, before anything is saved.
- **Weeks are the calendar grouped by week**, so "This week", the weeks ahead, Today and the weekly email all show
  the same plan as the calendar.
- **Page.** `/plan` keeps the stats and, per cert, the exam block (date, level, this week, weeks ahead, change the
  date); to its right is a month calendar. Items can be dragged to another study day. Selecting a day opens it
  below the grid with links to its items, its study time, "Take this day off", and a "Move" control with a date
  field per item, which is the keyboard and touch route for what dragging does with a mouse.

## Consequences

- Migration `0011_study_calendar` adds `profile.study_minutes`, `study_day` and `study_pin`.
- The pace words of ADR 0019 (on track, tight, behind) and "add N hours a week" are gone; plans and emails use the
  levels above and the study a day a date takes.
- Estimates for certs with lessons no longer depend on readiness: a learner who already knows the material still
  sees every unfinished lesson. Marking lessons complete is the way to shorten the plan.
- Defaults chosen without product input, all constants in the two lib files: the review share, the block lengths,
  and the thresholds of the levels.
- Native drag and drop does not work on most touch screens; there the "Move" control is the way to move an item.

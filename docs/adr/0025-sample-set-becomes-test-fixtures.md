# 0025. The sample questions, labs and mock exams become test fixtures

Date: 2026-11-30
Status: Accepted

(Numbered 0025 because 0024 is reserved for the self-hosting work.)

## Context

The app shipped a mock sample set so every feature could be built and tried before real content existed
([ADR 0009](0009-phase-1-study-app.md), decision 8). The sample lessons were removed when the real CKA lessons
arrived. The user then asked for the rest of the sample set to go too: 74 questions, 4 labs, 4 practical mock exams
and 3 multiple-choice mock exams. They were the only questions, labs and mock exams in the repository, and the unit
and browser tests for quizzes, review, readiness, labs, mock exams, discussions and the admin pages run on them.

## Decision

1. **The sample files leave `content/`.** They move unchanged to
   `platform/packages/curriculum/test/fixtures/sample-content/` (same layout as `content/`, still `mock: true` and
   under `sample/` folders). Learners never see them: the app now has no questions, labs or mock exams until real
   ones are written, and those pages show their empty states.
2. **Tests load them on purpose.** `loadContent(curriculum, { testFixtures: true })` adds them next to the real
   content, and `CONTENT_TEST_FIXTURES=true` does the same for `pnpm curriculum:ingest` and the setup script. The
   browser tests' database reset sets it; the local stack does not. `pnpm curriculum:validate` checks the fixtures
   too, and the lab self-test can still prove the fixture labs.
3. **Older databases are cleaned on the next ingest and setup.** The ingest deletes every question, lab and mock
   exam that is marked `mock` and has an id starting `sample-` when the run does not load it, even copies edited
   in the admin editor. Items made in the app keep their own ids, so they stay. The setup script then removes what
   learners left on them: quizzes and mock attempts with their answers, the review queue, bookmarks, flags,
   finished lab and mock sessions, admin edit history and discussions. Private notes are kept, as with the sample
   lessons.
4. `CONTENT_INCLUDE_SAMPLE` is gone: with nothing marked `mock` in `content/`, there is nothing left to leave out.

## Consequences

- Test coverage stays as it was, on the same data, without shipping that data.
- A fresh local stack has no practice questions, labs or mock exams; the seeded learners have lesson progress but
  no quiz, lab or mock history (the seed skips what it cannot find). Readiness and review stay empty until real
  questions arrive.
- The sample learner discussions on a question, a lab and a mock task are only seeded where those items exist (the
  test database).
- New items made in the admin editor now start as real content, not sample (product default E2 switched off,
  2026-11-30). The "Sample content" box stays in the editor for placeholder items.

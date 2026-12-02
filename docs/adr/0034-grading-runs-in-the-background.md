# 0034. Grading runs in the background, and tasks wait side by side

Date: 2026-12-02
Status: Accepted

## Context

A check may wait for its outcome (`wait`, up to 120 s), because a rollout, an autoscaler or a probe needs time
([ADR 0031](0031-lesson-labs-goals-and-outcome-checks.md)). The controller ran a lab's checks one after the other,
each using its whole wait while it failed, and the web app held one HTTP request open for the whole run: two
minutes at most for "Check my work", three for Finish.

With the lesson labs that no longer fits. On a lab the learner has not solved yet, every waiting check uses all
of its time. Thirty labs add up to more than two minutes of waiting, the longest to four and a half.
On those labs "Check my work" spun and then said the lab controller was not reachable, and so did Finish. The
controller was fine: it was still waiting for the checks while the web app had given up.

Raising the timeouts would leave the learner looking at a spinner for minutes, and the next lab with one more
waiting check would break it again.

## Decision

1. **No request waits for checks.** `POST /sessions/:id/check` starts a grading run and answers at once with the
   run's progress; `GET /sessions/:id/check` returns where the newest run stands: the verdicts so far, the checks
   still waiting with the seconds they have left, and the score when it is done. `POST /sessions/:id/finish`
   marks the session as ending and answers at once; grading and deleting go on in the background, and the
   session's status tells when they are done, as it already did for expiry.
2. **The player follows the run.** It asks every second and a half and shows each verdict as it arrives. A check
   that is not true yet shows its message at once, with the time it will still be tried. The terminal stays
   usable meanwhile. A refresh picks a running check up again. While a session ends, the grading screen says how
   many checks are done; a final grading never says which passed.
3. **Tasks wait side by side.** Inside a task the checks run in order, as before: a check starts when the one
   before it has its verdict, and a waiting check is tried again every two seconds. But while one task's check
   waits, the other tasks' checks are tried. A run lasts as long as its slowest task, not the sum of all waits.
   Attempts never overlap, so two checks cannot disturb each other.
4. **Finish does not queue behind a check.** Ending a session stops a "Check my work" that is still waiting, then
   grades one last time.
5. **Progress lives in the controller's memory**, one run per live session. Results are stored in
   `lab_check_run` as before when a run is done. If the controller restarts mid-run, the player says the check
   was interrupted and the learner presses the button again.

## Consequences

- "Check my work" and Finish cannot time out on slow checks any more, whatever a lab's waits add up to.
- The longest run on an unsolved lab drops from 270 s to 210 s, and for most labs to the longest single task
  (the storefront lab: from 270 s to about 90 s).
- A check's waiting time now starts when its task reaches it, while other tasks wait too. A check that only
  passed because an earlier *task* took a long time may now fail; the lab self-test shows it, and such a check
  needs its own `wait`.
- A final grading on an unsolved lab still takes as long as its slowest task. The learner sees the progress and
  may close the tab: the results are stored either way.
- Progress is lost when the controller restarts. Persisting it was not worth a migration for a run of a minute.

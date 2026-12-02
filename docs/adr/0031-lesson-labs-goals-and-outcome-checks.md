# 31. Lesson labs: goals, a scenario, and checks on the outcome

Date: 2026-12-02 · Status: Accepted

## Context

The lab engine ([ADR 0010](0010-phase-2-labs-on-local-docker.md)) boots clusters, grades with Chainsaw and shell
checks and proves labs in a self-test, but there were no real labs, only test fixtures. The CKA course has 122
lessons, and the lessons where there is something to do by hand need labs. The labs wanted are themed,
goal-focused tasks where the learner comes up with a solution, and most goals have more than one valid solution.
They must also be easy to add: about 90 are planned for the CKA alone.

## Decision

1. **One file per lab, linked to its lessons.** `content/labs/<cert>/<lesson number>-<slug>.yaml` with
   `lessons: [<lesson id>]`. The lesson page ends with a Practise card listing its labs, the lab page links back,
   and the Labs page groups labs by the course section of their first lesson. Unknown lesson ids fail validation.
2. **A scenario and goals.** `scenario` tells the story; each task has a `goal` that states a result in the
   scenario's terms and names only what the checks must find. `type` (build, fix, investigate) and `level` (1 to 3)
   set expectations. All labs share one invented company, Larkspur Outfitters, whose teams are namespaces.
3. **A seed state as manifests.** `seed` is applied before `setup` and before the clock starts. `setup` stays for
   what manifests cannot express.
4. **Checks grade the outcome.** Behaviour first, then only the fields the goal named. A check may `wait` for an
   outcome (pods need time). A `guard` check states what must stay true: it earns no points, and while it fails
   the task scores zero, so a goal cannot be reached by a shortcut such as granting cluster-admin.
5. **The self-test proves several solutions and rejects wrong answers.** A lab lists `solutions` (every one must
   pass every check, each on a fresh cluster) and `wrong` answers (each must fail the check it names). The
   learner sees every reference solution after the lab ends, never during it.
6. **The time is a soft target.** `minutes` is the target shown to the learner; the session stays open for twice
   as long, 20 minutes at least, plus the one extension. Mock exams keep their strict timer.
7. **Hints stay free and recorded**, three per task at most, in a fixed order: a nudge, the concept, the approach
   in words.
8. **The old format stays valid.** `solution` and `body` still work, `tier` defaults to 1, and mock exams use the
   same file format and table as before.

## Consequences

- Adding a lab is adding one YAML file; no code, no other file.
- A lab costs more to prove: one cluster per solution and per wrong answer. With many labs the CI job will need to
  test only the labs a pull request changed, with a full run on a schedule.
- The lab table gains the columns `lessons`, `lab_type`, `level`, `scenario`, `seed`, `solutions` and `wrong`
  (curriculum migration 0011). Tasks store their text as `body` whichever field the file used.
- Still one k3s node per cluster. Labs that need several nodes, a kubeadm cluster or a Linux host with root
  (scheduling across nodes, etcd backup, cluster upgrade, control plane repairs) need engine work first and get
  their own decision records.

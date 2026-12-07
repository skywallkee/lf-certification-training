# 0038. Configurable mock exams built from a pool of tasks

Date: 2026-12-07
Status: Accepted

## Context

Practical mock exams were fixed files: one YAML per mock, always the same tasks, always 120 minutes. The user asked
for a setup screen before each CKA mock exam:

- **Time**: a timer for the whole exam, a timer per task, or no time limit.
- **Difficulty**: normal (like the real exam) or difficult (a bit harder than the exam).
- **Question pool**: which curriculum domains the tasks come from and with which weights, by default the exam's
  weights, adjustable (for example storage only).
- Any other useful settings.

A fixed mock cannot do that, so the tasks must exist on their own and be put together per attempt.

## Decision

1. **Pool tasks.** A file under `content/mocks/<cert>/tasks/` that starts with `format: task` is one task of the
   cert's pool. It has the lab task fields (`setup`, `workstationSetup`, `body`, `checks`, `solution`, `wrong`,
   `hints`) plus `competency` (which decides its domain), `difficulty` (`normal` or `difficult`), `points`,
   `minutes` (its share of the exam time), `cluster` (`k3s` or `kubeadm`, workers) and `exclusive` (needs a cluster
   of its own, for tasks that break or change nodes). Placeholders `{{cluster}}`, `{{controlplane}}`, `{{node01}}`
   and `{{node02}}` stand for the names the task gets in the exam. Ingest stores them in the new table `mock_task`
   (curriculum migration 0014). Every task is proven alone by the lab self-test, as a one-task lab.
2. **Setup screen** `/mocks/custom/<cert>`: presets (exam-like, quick round, hard mode, per-task sprint), time mode
   and minutes, difficulty (normal, difficult or mixed), domains with weights (exam weights or equal, "only this"),
   task count, exam or practice mode, hints on or off, new tasks first, and grouping by domain. It remembers the last
   settings in the browser.
3. **Drawing.** Each attempt splits the task count over the chosen domains by weight (largest remainder, as for
   multiple-choice mocks), prefers tasks the learner has not seen, takes at most two exclusive tasks and stays within
   the lab capacity. Shared tasks run on cluster `c1`, each exclusive task on a cluster of its own.
4. **Assembly.** The drawn tasks become a generated lab row (`origin: generated`, id `custom-<cert>-<hex>`, never
   published, owned by the learner, settings in `lab.exam_config`) so the existing mock player, controller, grading,
   history and results work unchanged. Task setups run in sub-shells after `kubectl config use-context`.
5. **Per-task timer.** In per-task mode each task has its own countdown. When it runs out, or when the learner
   closes a task, the controller grades that task right away (`lab_check.kind = lock`) and the task can no longer be
   opened. Final grading keeps the locked results. The player stores the open task and its start time in
   `lab_session.task_clock` (web migration 0014), so a refresh does not reset the clock.
6. **Unlimited time** keeps a 4 hour cap so a forgotten exam still frees its cluster.
7. **Example questions.** The user shares example question sets as screenshots. Pool tasks are original
   Larkspur-themed tasks at the same level: no wording or names are copied.

## Consequences

- Fixed mocks still work; the pool is an addition.
- Results of custom exams form one trend per cert ("Custom CKA mock exam"); the results page names the settings and
  offers a new exam with the same settings.
- A cert shows the setup card only when it has pool tasks (CKA for now).
- A domain or difficulty with too few tasks gives a shorter exam, and the setup screen shows how many tasks each
  domain holds.
- VerticalPodAutoscaler tasks need its CRDs, so the lab tools image carries the VPA 1.8.1 CRDs at
  `/opt/crds/vpa-crds.yaml` (the API only: no recommender runs in a lab). A task installs them in its `setup`.

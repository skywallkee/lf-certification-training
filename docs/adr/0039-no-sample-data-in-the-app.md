# 0039. No sample data in the app: sample learners, cohort and discussions become e2e fixtures

Date: 2026-12-08
Status: Accepted

## Context

The sample lessons, questions, labs and mock exams were already gone from `content/` (ADR 0025). The database setup
still seeded sample data on a laptop stack (`SEED=if-missing`, the default in `compose.yaml`):

- four sample logins, `new@`, `mid@`, `golden@` and `admin@example.com`, all with the password `sample-password-123`,
  the last one an admin;
- a sample cohort of 30 learners at `@cohort.example.com` for Admin > Analytics (ADR 0020);
- nine sample discussion posts, including a fake spam post in the moderation queue (ADR 0022).

The app now runs publicly through Tailscale Funnel (ADR 0035) on a machine that started as a laptop stack, so those
accounts were on a public site with a known admin password. `ADMIN_EMAILS` also defaulted to `admin@example.com` in
`compose.yaml`, so on a laptop stack that others could reach, signing up with that address would give the admin role. The UI
still had a "Sample content" badge and an editor checkbox that no real item uses. The user asked to remove all of it.

## Decision

- The app never seeds learners or discussions. `scripts/setup.ts` only migrates and ingests, and the `SEED` setting
  is gone from both compose files and `.env.example`.
- The seed code moves to `platform/apps/web/e2e/fixtures/` (`test-learners.ts`, `test-cohort.ts`,
  `test-discussions.ts`). Only `e2e/setup-db.ts` calls it, against the e2e database, the same way the old sample
  content became test fixtures in ADR 0025. That folder is outside the Docker build context.
- `scripts/remove-sample-data.sql` deletes those accounts by their fixed addresses. Everything else hangs off them
  through `ON DELETE CASCADE` (sessions, progress, answers, lab and mock history, notes, their posts with replies,
  votes and follows). The setup job runs it on every start. `scripts/remove-sample-data.sh` and `.ps1` pipe it into
  the running Postgres, to clean a live server without a rebuild.
- `ADMIN_EMAILS` defaults to empty in `compose.yaml`. On a laptop you set it to your own email before signing up.
- The "Sample content" badge, its messages, the editor checkbox and the search "· Sample" suffix are removed. The
  `mock` field stays in the content schema so the test fixtures and existing files still load. Nothing shows it.

## Consequences

- A fresh laptop stack starts with no accounts, so Today, analytics and discussions are empty until people use the
  app. The e2e suite still covers those pages with its own fixtures.
- Replies that real people wrote under a sample post are deleted along with it.
- The admin's sign-up gives the first admin, as on a server (ADR 0035).
- Supersedes the seeding parts of ADR 0020 (sample cohort) and ADR 0022 (sample discussions).

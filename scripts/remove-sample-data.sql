-- Removes the sample data that older versions of LF Cert Trainer seeded into the database:
--   * the four sample logins new@, mid@, golden@ and admin@example.com (password sample-password-123);
--   * the 30-learner sample cohort at @cohort.example.com behind Admin > Analytics;
--   * the sample discussion posts, which those accounts wrote.
-- Deleting the accounts takes everything that hangs off them (sessions, progress, answers, lab and mock history,
-- notes, posts with their replies, votes and follows); reports they filed stay, without a reporter.
--
-- The setup job runs this on every start, so `docker compose up -d --build` after a pull cleans an older database.
-- To clean a running server right away without rebuilding: scripts/remove-sample-data.sh (or .ps1 on Windows).
-- Safe to run again: it only ever matches these addresses, and prints how many rows it removed.
WITH sample AS (
  SELECT id, email FROM "user"
  WHERE email IN ('new@example.com', 'mid@example.com', 'golden@example.com', 'admin@example.com')
     OR email LIKE '%@cohort.example.com'
),
posts AS (SELECT count(*) AS n FROM discussion_post WHERE user_id IN (SELECT id FROM sample)),
gone AS (DELETE FROM "user" WHERE id IN (SELECT id FROM sample) RETURNING email)
SELECT
  count(*) FILTER (WHERE email NOT LIKE '%@cohort.example.com')::int AS sample_logins,
  count(*) FILTER (WHERE email LIKE '%@cohort.example.com')::int AS cohort_learners,
  (SELECT n FROM posts)::int AS discussion_posts
FROM gone;

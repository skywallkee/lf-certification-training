/**
 * One-step database setup for the local Docker stack (the compose "setup" service) and fresh clones:
 * applies both migration sets and ingests the curriculum and content. A new database starts empty: no learners.
 *
 * Older versions seeded sample data, and every run cleans what they left:
 * - learner rows on the removed sample lessons, questions, labs and mock exams (retire-sample-content.ts);
 * - the sample logins, the sample analytics cohort and the sample discussions (scripts/remove-sample-data.sql at the
 *   repository root, which scripts/remove-sample-data.sh and .ps1 also run against a live server).
 *
 * Everything runs in this one process, so the container image can ship it as a single bundled file
 * (see scripts/bundle.mjs at the repository root) without pnpm, tsx or node_modules.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ContentError, CurriculumError, ingestAll } from "@lfct/curriculum/ingest";
import pg from "pg";
import { migrateAll } from "./migrate.ts";
import { retireSampleContent } from "./retire-sample-content.ts";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
try {
  await migrateAll(url);
  console.log(await ingestAll(url, { testFixtures: process.env.CONTENT_TEST_FIXTURES === "true" }));
} catch (err) {
  if (err instanceof CurriculumError || err instanceof ContentError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}

const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  // Older databases still hold learner rows on the removed sample lessons, questions, labs and mock exams.
  const removed = await retireSampleContent(pool);
  if (removed > 0) console.log(`Removed ${removed} learner rows (progress, answers, quizzes, lab sessions, discussions and the like) left on the removed sample content.`);

  // And the sample learners, cohort and discussions older versions seeded.
  const sql = await readFile(path.resolve(import.meta.dirname, "../../../../scripts/remove-sample-data.sql"), "utf8");
  const { rows } = await pool.query<{ sample_logins: number; cohort_learners: number; discussion_posts: number }>(sql);
  const r = rows[0];
  if (r && r.sample_logins + r.cohort_learners > 0) {
    console.log(`Removed the sample data older versions seeded: ${r.sample_logins} sample logins, ${r.cohort_learners} sample cohort learners and ${r.discussion_posts} sample discussion posts.`);
  }
} finally {
  await pool.end();
}

import { ContentError, CurriculumError, ingestAll } from "../db/ingest.ts";

/**
 * Applies migrations and loads content/ (curriculum, lessons, questions, labs) into Postgres. Needs DATABASE_URL.
 * CONTENT_TEST_FIXTURES=true also loads the test fixtures (the old sample questions, labs and mock exams); tests only.
 */
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
try {
  console.log(await ingestAll(url, { testFixtures: process.env.CONTENT_TEST_FIXTURES === "true", curriculumDir: process.argv[2] }));
} catch (err) {
  if (err instanceof CurriculumError || err instanceof ContentError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}

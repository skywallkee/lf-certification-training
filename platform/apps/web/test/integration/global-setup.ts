import { loadContent, loadCurriculum } from "@lfct/curriculum";
import { migrateAndIngest, migrateFolder } from "@lfct/curriculum/ingest";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { WEB_MIGRATIONS_DIR } from "../../scripts/migrate.ts";
import { BASE_URL, DB_NAME, INTEGRATION_URL } from "./db-url.ts";

/**
 * Builds the integration database once per run: a fresh database with both migration sets, the curriculum, the
 * real content and the test fixtures (the old sample questions, labs and mocks). Each test file then makes its own
 * users, so files can run in parallel without seeing each other's rows.
 */
export default async function setup(): Promise<void> {
  if (!BASE_URL || !INTEGRATION_URL) return;
  const admin = new pg.Pool({ connectionString: BASE_URL, max: 1 });
  await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${DB_NAME}`);
  await admin.end();
  const curriculum = await loadCurriculum();
  await migrateAndIngest(INTEGRATION_URL, curriculum, await loadContent(curriculum, { testFixtures: true }), { testFixtures: true });
  const pool = new pg.Pool({ connectionString: INTEGRATION_URL, max: 1 });
  await migrateFolder(drizzle(pool) as never, WEB_MIGRATIONS_DIR, "__drizzle_migrations_web");
  await pool.end();
}

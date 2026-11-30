import { RETIRED_SAMPLE_LESSON_IDS, RETIRED_SAMPLE_PREFIX } from "@lfct/curriculum/ingest";
import type pg from "pg";

/**
 * Clears what learners left on the removed sample content in an older database. The ingest already deleted the
 * content rows themselves; this removes the learner rows that pointed at them:
 *
 * - sample lessons (RETIRED_SAMPLE_LESSON_IDS): progress, bookmarks;
 * - sample questions, labs and mock exams (ids starting with RETIRED_SAMPLE_PREFIX that no longer exist): quizzes
 *   and mock exam attempts over them (their answers go with them), remaining answers, the review queue, bookmarks,
 *   flags, finished lab and mock exam sessions (check runs and hint uses go with them) and admin edit history;
 * - discussion posts (votes and reports go with them) and follows on any of these.
 *
 * Private notes are kept: they are the learner's own text, and a note on a missing item is simply not shown. Lab
 * sessions still running are left for the controller to end; the next run clears them. Only ids that are gone from
 * the content tables are touched, so a database loaded with the test fixtures keeps everything.
 */
export async function retireSampleContent(pool: pg.Pool): Promise<number> {
  const lessons = RETIRED_SAMPLE_LESSON_IDS;
  const prefix = `${RETIRED_SAMPLE_PREFIX}%`;
  const goneQuestion = (col: string) => `(${col} LIKE $1 AND NOT EXISTS (SELECT 1 FROM question c WHERE c.id = ${col}))`;
  const goneLab = (col: string) => `(${col} LIKE $1 AND NOT EXISTS (SELECT 1 FROM lab c WHERE c.id = ${col}))`;
  const goneQuizMock = (col: string) => `(${col} LIKE $1 AND NOT EXISTS (SELECT 1 FROM quiz_mock c WHERE c.id = ${col}))`;
  /** A discussion target: a question, a lab, or a mock exam task (`<mock id>/<task id>`). */
  const goneTarget = `((target_type = 'question' AND ${goneQuestion("target_id")}) OR (target_type = 'lab' AND ${goneLab("target_id")}) OR (target_type = 'mock-task' AND ${goneLab("split_part(target_id, '/', 1)")}))`;
  const run = async (sql: string, params: unknown[]) => (await pool.query(sql, params)).rowCount ?? 0;

  let n = 0;
  n += await run("DELETE FROM lesson_progress WHERE lesson_id = ANY($1)", [lessons]);
  n += await run("DELETE FROM bookmark WHERE target_type = 'lesson' AND target_id = ANY($1)", [lessons]);
  n += await run("DELETE FROM discussion_post WHERE target_type = 'lesson' AND target_id = ANY($1)", [lessons]);
  n += await run("DELETE FROM discussion_follow WHERE target_type = 'lesson' AND target_id = ANY($1)", [lessons]);

  n += await run(
    `DELETE FROM quiz q WHERE ${goneQuizMock("q.mock_id")}
       OR (cardinality(q.question_ids) > 0 AND NOT EXISTS (SELECT 1 FROM unnest(q.question_ids) AS x(id) WHERE NOT ${goneQuestion("x.id")}))`,
    [prefix],
  );
  n += await run(`DELETE FROM answer WHERE ${goneQuestion("question_id")}`, [prefix]);
  n += await run(`DELETE FROM review_item WHERE ${goneQuestion("question_id")}`, [prefix]);
  n += await run(`DELETE FROM bookmark WHERE target_type = 'question' AND ${goneQuestion("target_id")}`, [prefix]);
  n += await run(`DELETE FROM flag WHERE target_type = 'question' AND ${goneQuestion("target_id")}`, [prefix]);
  n += await run(`DELETE FROM lab_session WHERE ended_at IS NOT NULL AND ${goneLab("lab_id")}`, [prefix]);
  n += await run(
    `DELETE FROM content_revision WHERE item_id LIKE $1 AND NOT EXISTS (SELECT 1 FROM question c WHERE c.id = item_id)
       AND NOT EXISTS (SELECT 1 FROM lab c WHERE c.id = item_id) AND NOT EXISTS (SELECT 1 FROM quiz_mock c WHERE c.id = item_id)
       AND NOT EXISTS (SELECT 1 FROM lesson c WHERE c.id = item_id)`,
    [prefix],
  );
  n += await run(`DELETE FROM discussion_post WHERE ${goneTarget}`, [prefix]);
  n += await run(`DELETE FROM discussion_follow WHERE ${goneTarget}`, [prefix]);
  return n;
}

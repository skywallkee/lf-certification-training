import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ingestContent, ingestCurriculum, migrateAndIngest, removeSampleContent, RETIRED_SAMPLE_LESSON_IDS } from "../src/db/ingest.ts";
import * as schema from "../src/db/schema.ts";
import { loadContent, loadCurriculum, type Curriculum } from "../src/index.ts";

/** Runs against a disposable database: TEST_DATABASE_URL=postgres://postgres@localhost:4432/lfct_test */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("ingest into Postgres", () => {
  let pool: pg.Pool;
  let curriculum: Curriculum;
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;");
    curriculum = await loadCurriculum();
  });
  afterAll(async () => pool.end());

  it("migrates and loads every cert, domain and competency", async () => {
    const result = await migrateAndIngest(url!, curriculum);
    expect(result.inserted).toHaveLength(17);
    const counts = await pool.query(
      "SELECT (SELECT count(*) FROM certification)::int AS certs, (SELECT count(*) FROM competency)::int AS comps, " +
        "(SELECT count(*) FROM program_member WHERE program_key = 'golden-kubestronaut')::int AS golden",
    );
    expect(counts.rows[0]).toEqual({ certs: 17, comps: curriculum.competencies.size, golden: 17 });
  });

  it("applies a migration that drizzle skipped because a later one was already recorded", async () => {
    // A database that recorded a later migration (from another branch) before lesson media existed.
    await pool.query("ALTER TABLE lesson DROP COLUMN video, DROP COLUMN diagrams");
    await pool.query("DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1795704803901" /* 0007_lesson_media */);
    await pool.query("INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('from-another-branch', 9999999999999)");
    await migrateAndIngest(url!, curriculum);
    const cols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'lesson' AND column_name IN ('video', 'diagrams') ORDER BY 1");
    expect(cols.rows.map((r) => r.column_name)).toEqual(["diagrams", "video"]);
    await pool.query("DELETE FROM drizzle.__drizzle_migrations WHERE hash = 'from-another-branch'");
  });

  it("is a no-op when nothing changed", async () => {
    const result = await migrateAndIngest(url!, curriculum);
    expect(result.inserted).toEqual([]);
    expect(result.unchanged).toHaveLength(17);
  });

  it("adds a new current version when a curriculum changes and keeps the old one", async () => {
    const cka = curriculum.certs.get("CKA")!;
    const revised = structuredClone(cka);
    revised.curriculum.version = "1.38";
    const changed: Curriculum = { ...curriculum, certs: new Map(curriculum.certs).set("CKA", revised) };
    const db = drizzle(pool, { schema });
    const result = await ingestCurriculum(db, changed);
    expect(result.inserted).toHaveLength(1);
    const versions = await db
      .select({ version: schema.curriculumVersion.version, isCurrent: schema.curriculumVersion.isCurrent })
      .from(schema.curriculumVersion)
      .where(eq(schema.curriculumVersion.certCode, "CKA"));
    expect(versions.sort((a, b) => (a.version ?? "").localeCompare(b.version ?? ""))).toEqual([
      { version: "1.37", isCurrent: false },
      { version: "1.38", isCurrent: true },
    ]);
  });
});

describe.skipIf(!url)("content ingest", () => {
  let pool: pg.Pool;
  let curriculum: Curriculum;
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    curriculum = await loadCurriculum();
  });
  afterAll(async () => pool.end());

  const counts = async () =>
    (
      await pool.query(
        "SELECT (SELECT count(*) FROM lesson)::int AS lessons, (SELECT count(*) FROM question)::int AS questions, " +
          "(SELECT count(*) FROM ingest_run WHERE ok)::int AS runs",
      )
    ).rows[0];

  // The test fixtures (the old sample questions, labs and mock exams, all `mock: true`) are counted on their own, so
  // real content can be added without touching these tests. They have no lessons: real CKA lessons replaced those.
  const SAMPLE = { lessons: 0, questions: 74, labs: 10, quizMocks: 3 };
  const sizes = (c: Awaited<ReturnType<typeof loadContent>>) => ({
    lessons: c.lessons.length,
    questions: c.questions.length,
    labs: c.labs.length,
    quizMocks: c.quizMocks.length,
  });

  it("loads the lessons and, for tests, the fixture questions, and records the run", async () => {
    const before = (await counts()).runs;
    const content = await loadContent(curriculum, { testFixtures: true });
    const real = sizes(await loadContent(curriculum));
    expect(sizes(content)).toEqual({
      lessons: real.lessons + SAMPLE.lessons,
      questions: real.questions + SAMPLE.questions,
      labs: real.labs + SAMPLE.labs,
      quizMocks: real.quizMocks + SAMPLE.quizMocks,
    });
    const result = await migrateAndIngest(url!, curriculum, content, { testFixtures: true });
    expect(result.content).toMatchObject(sizes(content));
    expect(await counts()).toEqual({ lessons: content.lessons.length, questions: content.questions.length, runs: before + 1 });
    const sections = await pool.query("SELECT key, position, cardinality(lesson_ids)::int AS n FROM lesson_section WHERE cert_code = 'CKA' ORDER BY position");
    // Sections 1 and 2 are complete and pinned; later sections can be any number, under any key, of any size.
    expect(sections.rows.slice(0, 2)).toEqual([
      { key: "introduction", position: 0, n: 2 },
      { key: "core-concepts", position: 1, n: 23 },
    ]);
    expect(sections.rows.map((r) => r.position)).toEqual(sections.rows.map((_, i) => i));
    // A section may be declared before its first lesson exists, so sizes can be 0.
    expect(sections.rows.reduce((sum, r) => sum + r.n, 0)).toBe(content.lessons.filter((l) => l.cert === "CKA").length);
    // Each lesson row keeps the section its front matter names, so editor exports keep it too.
    const placed = await pool.query("SELECT l.id FROM lesson l JOIN lesson_section s ON s.cert_code = l.cert_code AND s.key = l.section AND l.id = ANY(s.lesson_ids) WHERE l.cert_code = 'CKA'");
    expect(placed.rows).toHaveLength(content.lessons.filter((l) => l.cert === "CKA").length);
  }, 30_000); // loads and ingests the whole course: slower with every lesson and lab that is added

  it("removes the items marked mock in one step", async () => {
    const db = drizzle(pool, { schema });
    const real = sizes(await loadContent(curriculum));
    expect(await removeSampleContent(db)).toEqual(SAMPLE);
    expect(await counts()).toMatchObject({ lessons: real.lessons, questions: real.questions });
  });

  it("drops rows that are no longer in the content, such as the fixtures when they are left out", async () => {
    const db = drizzle(pool, { schema });
    await ingestContent(db, await loadContent(curriculum, { testFixtures: true }));
    const withoutSample = await loadContent(curriculum);
    const result = await ingestContent(db, withoutSample);
    expect(result).toEqual({
      ...sizes(withoutSample),
      removedLessons: SAMPLE.lessons,
      removedQuestions: SAMPLE.questions,
      removedLabs: SAMPLE.labs,
      removedQuizMocks: SAMPLE.quizMocks,
    });
  }, 30_000); // loads the whole course, like the test above

  it("never overwrites or deletes items created or edited in the admin editor", async () => {
    const db = drizzle(pool, { schema });
    const content = await loadContent(curriculum, { testFixtures: true });
    await ingestContent(db, content);
    const edited = content.questions.find((q) => q.mock)!;
    await db.update(schema.question).set({ stem: "Edited in the app", origin: "app" }).where(eq(schema.question.id, edited.id));
    await db.insert(schema.question).values({
      id: "app-only-question",
      certCode: "CKA",
      kind: "single",
      stem: "Made in the app?",
      options: [
        { id: "a", text: "Yes", correct: true },
        { id: "b", text: "No", correct: false },
      ],
      explanation: "It was.",
      sourceTitle: "Kubernetes docs",
      sourceUrl: "https://kubernetes.io/docs/",
      competencyRefs: [content.questions[0]!.competencies[0]!],
      mock: true,
      origin: "app",
      published: false,
      file: "app",
      contentHash: "x",
    });
    await ingestContent(db, content);
    const [questionRow] = await db.select().from(schema.question).where(eq(schema.question.id, edited.id));
    expect(questionRow?.stem).toBe("Edited in the app");
    // Leaving the fixtures out deletes the retired sample items, even the copy edited in the app; the item made in
    // the app stays although it is marked mock, because its id is not a retired sample id.
    const withoutSample = await loadContent(curriculum);
    const result = await ingestContent(db, withoutSample);
    expect(result).toMatchObject({ removedLessons: 0, removedQuestions: SAMPLE.questions });
    const left = await pool.query("SELECT id FROM lesson UNION ALL SELECT id FROM question");
    const real = [...withoutSample.lessons, ...withoutSample.questions].map((i) => i.id);
    expect(left.rows.map((r) => r.id).sort()).toEqual(["app-only-question", ...real].sort());
  }, 30_000); // loads the whole course

  it("deletes app-edited copies of the retired sample labs and mock exams when the fixtures are left out", async () => {
    const db = drizzle(pool, { schema });
    const content = await loadContent(curriculum, { testFixtures: true });
    await ingestContent(db, content);
    const lab = content.labs.find((l) => l.mock)!;
    const quizMock = content.quizMocks.find((m) => m.mock)!;
    await db.update(schema.lab).set({ title: "Edited in the app", origin: "app" }).where(eq(schema.lab.id, lab.id));
    await db.update(schema.quizMock).set({ title: "Edited in the app", origin: "app" }).where(eq(schema.quizMock.id, quizMock.id));
    // Still loaded with the fixtures: the app's version wins.
    await ingestContent(db, content);
    expect((await pool.query("SELECT title FROM lab WHERE id = $1", [lab.id])).rows).toEqual([{ title: "Edited in the app" }]);
    const result = await ingestContent(db, await loadContent(curriculum));
    expect(result).toMatchObject({ removedLabs: SAMPLE.labs, removedQuizMocks: SAMPLE.quizMocks });
    expect((await pool.query("SELECT id FROM lab WHERE mock UNION ALL SELECT id FROM quiz_mock WHERE mock")).rows).toEqual([]);
  }, 30_000); // loads the whole course

  it("deletes the retired sample lessons from an older database, even copies edited in the app", async () => {
    const db = drizzle(pool, { schema });
    const content = await loadContent(curriculum, { testFixtures: true });
    await ingestContent(db, content);
    const competency = content.questions[0]!.competencies[0]!;
    const row = (id: string, origin: "file" | "app") => ({
      id,
      certCode: content.questions[0]!.cert,
      title: id,
      summary: "Left over from the sample set",
      minutes: 5,
      body: "Old",
      docs: [],
      competencyRefs: [competency],
      mock: true,
      origin,
      file: `lessons/sample/${id}.mdx`,
      contentHash: "x",
    });
    await db.insert(schema.lesson).values([row(RETIRED_SAMPLE_LESSON_IDS[0]!, "file"), row(RETIRED_SAMPLE_LESSON_IDS[1]!, "app")]);
    const result = await ingestContent(db, content);
    expect(result.removedLessons).toBe(2);
    const left = await pool.query("SELECT id FROM lesson WHERE id = ANY($1)", [RETIRED_SAMPLE_LESSON_IDS]);
    expect(left.rows).toEqual([]);
  });
});

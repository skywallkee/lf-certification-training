import { ContentError, loadContent } from "../content.ts";
import { buildCoverageIndex } from "../coverage.ts";
import { CurriculumError, loadCurriculum, programMembers } from "../load.ts";

/** Validates the curriculum YAML and the competency tags in lessons, questions and labs, and the test fixtures with them. */
try {
  const curriculum = await loadCurriculum(process.argv[2]);
  const coverage = await buildCoverageIndex(curriculum);
  for (const { file, tag } of coverage.unknownTags) console.error(`${file}: unknown competency "${tag}"`);
  const content = await loadContent(curriculum);
  const fixtures = await loadContent(curriculum, { testFixtures: true });
  const golden = programMembers(curriculum, "golden-kubestronaut");
  console.log(
    `OK: ${curriculum.certs.size} certifications, ${curriculum.competencies.size} competencies, ` +
      `${golden.length} in Golden Kubestronaut. ${content.lessons.length} lessons, ${content.questions.length} questions, ${content.labs.filter((l) => l.kind === "lab").length} labs, ${content.labs.filter((l) => l.kind === "mock").length} practical and ${content.quizMocks.length} multiple-choice mock exams, ${content.mockTasks.length} mock exam pool tasks ` +
      `(${[...content.lessons, ...content.questions, ...content.labs, ...content.quizMocks].filter((i) => i.mock).length} sample items). ` +
      `Test fixtures: ${fixtures.questions.length - content.questions.length} questions, ${fixtures.labs.length - content.labs.length} labs and practical mock exams, ` +
      `${fixtures.quizMocks.length - content.quizMocks.length} multiple-choice mock exams.`,
  );
  const pending = [...curriculum.certs.values()].filter((c) => c.curriculum.verification === "pending");
  for (const c of pending) console.warn(`warning: ${c.code} curriculum is pending verification against its source`);
  if (coverage.unknownTags.length > 0) process.exit(1);
} catch (err) {
  if (err instanceof CurriculumError || err instanceof ContentError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}

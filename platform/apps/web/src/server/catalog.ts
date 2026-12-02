import "server-only";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  certification,
  competency,
  curriculumVersion,
  domain,
  lesson,
  lessonSection,
  programMember,
  question,
} from "@lfct/curriculum/db";

/**
 * The read-only catalog: every cert with its current curriculum, lesson metadata and question counts,
 * read from the tables the ingest job fills. It is small (17 certs, ~400 competencies), so it is loaded
 * whole and kept in memory for a minute.
 */

export interface CatalogCompetency {
  ref: string;
  key: string;
  statement: string;
  domainKey: string;
  certCode: string;
}

export interface CatalogDomain {
  key: string;
  name: string;
  weight: number;
  competencies: CatalogCompetency[];
}

export interface CatalogCert {
  code: string;
  name: string;
  examStyle: "performance" | "multiple-choice";
  durationMinutes: number | null;
  version: string | null;
  sourceUrl: string;
  verification: "text" | "visual" | "pending";
  domains: CatalogDomain[];
  /** Golden Kubestronaut membership date, when the cert joins in the future. */
  requiredFrom: string | null;
  inKubestronaut: boolean;
}

export interface CatalogLesson {
  id: string;
  certCode: string;
  title: string;
  summary: string;
  minutes: number;
  competencyRefs: string[];
  mock: boolean;
  /** The course section the lesson's front matter names, if any. */
  section?: string | null;
}

/**
 * One section of a cert's course outline: declared in content/lessons/<cert>/sections.yaml, with the lessons whose
 * front matter names it in file order.
 */
export interface CatalogSection {
  certCode: string;
  key: string;
  title: string;
  position: number;
  lessonIds: string[];
}

export interface Catalog {
  certs: Map<string, CatalogCert>;
  competencies: Map<string, { cert: CatalogCert; domain: CatalogDomain; competency: CatalogCompetency }>;
  lessons: CatalogLesson[];
  lessonsById: Map<string, CatalogLesson>;
  /** Course outline sections per cert code, in order. */
  sectionsByCert: Map<string, CatalogSection[]>;
  /** Number of questions tagged with each competency ref. */
  questionsByCompetency: Map<string, number>;
  questionCountByCert: Map<string, number>;
  /** Questions marked mock (sample content) per cert: only the test fixtures have them so far. */
  sampleQuestionCountByCert: Map<string, number>;
  loadedAt: number;
}

const TTL_MS = 60_000;
let cached: Promise<Catalog> | undefined;
let cachedAt = 0;

export function getCatalog(): Promise<Catalog> {
  if (!cached || Date.now() - cachedAt > TTL_MS) {
    cachedAt = Date.now();
    cached = loadCatalog().catch((err) => {
      cached = undefined;
      throw err;
    });
  }
  return cached;
}

/** Drops the in-memory catalog, e.g. after an admin re-ingest. */
export function invalidateCatalog(): void {
  cached = undefined;
}

async function loadCatalog(): Promise<Catalog> {
  const db = getDb();
  const [certRows, rows, members, lessonRows, questionRows, sectionRows] = await Promise.all([
    db
      .select({
        code: certification.code,
        name: certification.name,
        examStyle: certification.examStyle,
        durationMinutes: certification.durationMinutes,
        version: curriculumVersion.version,
        sourceUrl: curriculumVersion.sourceUrl,
        verification: curriculumVersion.verification,
        versionId: curriculumVersion.id,
      })
      .from(certification)
      .innerJoin(curriculumVersion, eq(curriculumVersion.certCode, certification.code))
      .where(eq(curriculumVersion.isCurrent, true)),
    db
      .select({
        versionId: domain.versionId,
        domainKey: domain.key,
        domainName: domain.name,
        weight: domain.weight,
        domainPos: domain.position,
        ref: competency.ref,
        statement: competency.statement,
        compPos: competency.position,
      })
      .from(domain)
      .innerJoin(curriculumVersion, eq(curriculumVersion.id, domain.versionId))
      .leftJoin(competency, eq(competency.domainId, domain.id))
      .where(eq(curriculumVersion.isCurrent, true))
      .orderBy(asc(domain.position), asc(competency.position)),
    db.select().from(programMember),
    db
      .select({
        id: lesson.id,
        certCode: lesson.certCode,
        title: lesson.title,
        summary: lesson.summary,
        minutes: lesson.minutes,
        competencyRefs: lesson.competencyRefs,
        mock: lesson.mock,
        section: lesson.section,
        file: lesson.file,
      })
      .from(lesson)
      .where(eq(lesson.published, true))
      .orderBy(asc(lesson.file)),
    db.select({ certCode: question.certCode, refs: question.competencyRefs, mock: question.mock }).from(question).where(eq(question.published, true)),
    db
      .select({ certCode: lessonSection.certCode, key: lessonSection.key, title: lessonSection.title, position: lessonSection.position, lessonIds: lessonSection.lessonIds })
      .from(lessonSection)
      .orderBy(asc(lessonSection.certCode), asc(lessonSection.position)),
  ]);

  // Lessons are numbered in file order with numbers compared as numbers: "100-x.mdx" follows "99-x.mdx".
  lessonRows.sort((a, b) => a.file.localeCompare(b.file, "en", { numeric: true }));

  const certs = new Map<string, CatalogCert>();
  const byVersion = new Map<string, CatalogCert>();
  for (const c of certRows) {
    const golden = members.find((m) => m.programKey === "golden-kubestronaut" && m.certCode === c.code);
    const cert: CatalogCert = {
      code: c.code,
      name: c.name,
      examStyle: c.examStyle,
      durationMinutes: c.durationMinutes,
      version: c.version,
      sourceUrl: c.sourceUrl,
      verification: c.verification,
      domains: [],
      requiredFrom: golden?.requiredFrom ?? null,
      inKubestronaut: members.some((m) => m.programKey === "kubestronaut" && m.certCode === c.code),
    };
    certs.set(c.code, cert);
    byVersion.set(c.versionId, cert);
  }
  const competencies: Catalog["competencies"] = new Map();
  for (const r of rows) {
    const cert = byVersion.get(r.versionId);
    if (!cert) continue;
    let d = cert.domains.find((x) => x.key === r.domainKey);
    if (!d) {
      d = { key: r.domainKey, name: r.domainName, weight: r.weight, competencies: [] };
      cert.domains.push(d);
    }
    if (r.ref && r.statement !== null) {
      const comp: CatalogCompetency = {
        ref: r.ref,
        key: r.ref.split("/")[2] ?? r.ref,
        statement: r.statement,
        domainKey: d.key,
        certCode: cert.code,
      };
      d.competencies.push(comp);
      competencies.set(r.ref, { cert, domain: d, competency: comp });
    }
  }
  const questionsByCompetency = new Map<string, number>();
  const questionCountByCert = new Map<string, number>();
  const sampleQuestionCountByCert = new Map<string, number>();
  for (const q of questionRows) {
    questionCountByCert.set(q.certCode, (questionCountByCert.get(q.certCode) ?? 0) + 1);
    if (q.mock) sampleQuestionCountByCert.set(q.certCode, (sampleQuestionCountByCert.get(q.certCode) ?? 0) + 1);
    for (const ref of q.refs) questionsByCompetency.set(ref, (questionsByCompetency.get(ref) ?? 0) + 1);
  }
  return {
    certs,
    competencies,
    lessons: lessonRows,
    lessonsById: new Map(lessonRows.map((l) => [l.id, l])),
    sectionsByCert: sectionRows.reduce((m, r) => m.set(r.certCode, [...(m.get(r.certCode) ?? []), r]), new Map<string, CatalogSection[]>()),
    questionsByCompetency,
    questionCountByCert,
    sampleQuestionCountByCert,
    loadedAt: Date.now(),
  };
}

export function competencyPath(ref: string): string {
  const [cert, d, c] = ref.split("/");
  return `/certs/${cert}/domains/${d}/competencies/${c}`;
}

/** The page of one lesson. Lessons live under the cert they belong to (the cert of their first competency). */
export function lessonPath(lesson: { id: string; certCode: string }): string {
  return `/certs/${lesson.certCode.toLowerCase()}/lessons/${lesson.id}`;
}

export interface OutlineLesson {
  lesson: CatalogLesson;
  /** 1-based course order across sections; null for lessons of another cert that cover this cert's topics. */
  number: number | null;
}

export interface OutlineSection {
  key: string;
  /** "Introduction"; the page adds "Section N: ". Null number for the trailing groups that are not course sections. */
  title: string;
  number: number | null;
  lessons: OutlineLesson[];
}

/**
 * A cert's lessons as a numbered course: the sections of sections.yaml in order, each with the lessons that name it
 * (file lessons in file order, then lessons created in the admin editor that name it), then the cert's lessons with
 * no known section in file order, then lessons of other certs tagged with this
 * cert's competencies, unnumbered. Lessons are numbered 1, 2, 3... across the first two groups.
 */
export function lessonOutline(catalog: Catalog, cert: CatalogCert): OutlineSection[] {
  const refs = new Set(certRefs(cert));
  const own = catalog.lessons.filter((l) => l.certCode === cert.code);
  const placed = new Set<string>();
  let n = 0;
  const out: OutlineSection[] = [];
  for (const s of catalog.sectionsByCert.get(cert.code) ?? []) {
    const listed = new Set(s.lessonIds);
    const lessons = [...s.lessonIds.map((id) => catalog.lessonsById.get(id)), ...own.filter((l) => l.section === s.key && !listed.has(l.id))].filter(
      (l): l is CatalogLesson => l !== undefined && l.certCode === cert.code && !placed.has(l.id),
    );
    lessons.forEach((l) => placed.add(l.id));
    if (lessons.length > 0) out.push({ key: s.key, title: s.title, number: out.length + 1, lessons: lessons.map((lesson) => ({ lesson, number: ++n })) });
  }
  const rest = own.filter((l) => !placed.has(l.id));
  if (rest.length > 0) {
    out.push({ key: "more", title: out.length > 0 ? "More lessons" : "Lessons", number: null, lessons: rest.map((lesson) => ({ lesson, number: ++n })) });
  }
  const related = catalog.lessons.filter((l) => l.certCode !== cert.code && l.competencyRefs.some((r) => refs.has(r)));
  if (related.length > 0) {
    out.push({ key: "related", title: "From other certifications", number: null, lessons: related.map((lesson) => ({ lesson, number: null })) });
  }
  return out;
}

/** Where a lesson sits in its own cert's course: its number, its section, and the lessons before and after it. */
export function lessonPlace(catalog: Catalog, lesson: CatalogLesson) {
  const cert = catalog.certs.get(lesson.certCode);
  const numbered = cert ? lessonOutline(catalog, cert).filter((s) => s.key !== "related") : [];
  const flat = numbered.flatMap((s) => s.lessons.map((l) => ({ ...l, section: s })));
  const i = flat.findIndex((x) => x.lesson.id === lesson.id);
  if (i < 0) return { number: null, section: null, previous: null, next: null };
  return { number: flat[i]!.number, section: flat[i]!.section, previous: flat[i - 1] ?? null, next: flat[i + 1] ?? null };
}

/** "Lesson 4 · Cluster architecture..." when the lesson has a number, else the plain title. */
export function numberedTitle(title: string, number: number | null): string {
  return number === null ? title : `Lesson ${number} · ${title}`;
}

export function lessonsFor(catalog: Catalog, ref: string): CatalogLesson[] {
  return catalog.lessons.filter((l) => l.competencyRefs.includes(ref));
}

export interface Coverage {
  competencies: number;
  withLessons: number;
  withQuestions: number;
  state: "full" | "partial" | "coming";
}

export function coverageOf(catalog: Catalog, refs: string[]): Coverage {
  const withLessons = refs.filter((r) => lessonsFor(catalog, r).length > 0).length;
  const withQuestions = refs.filter((r) => (catalog.questionsByCompetency.get(r) ?? 0) > 0).length;
  const state = refs.length > 0 && withLessons === refs.length && withQuestions === refs.length
    ? "full"
    : withLessons + withQuestions === 0
      ? "coming"
      : "partial";
  return { competencies: refs.length, withLessons, withQuestions, state };
}

export function certRefs(cert: CatalogCert): string[] {
  return cert.domains.flatMap((d) => d.competencies.map((c) => c.ref));
}

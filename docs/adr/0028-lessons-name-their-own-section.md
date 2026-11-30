# 0028. Lessons name their own course section

Date: 2026-11-30
Status: Accepted

## Context

The cert page groups a cert's lessons into numbered sections ("Section 3: Scheduling"). Until now the outline lived in
one file per cert, `content/lessons/<cert>/sections.yaml`, which listed every section and, under each, the ids of its
lessons. CKA lessons are written one pull request per lesson, many at a time. Every one of those pull requests added a
line to the same `lessons:` list, so each merge made every other open lesson pull request conflict on that file, and
each had to be updated from main again before it could merge. With dozens of lessons in flight, that loop cost more
review and CI time than the lessons themselves.

Options considered:

- **Keep the list, merge carefully**: no code change, but the conflicts grow with the number of open lessons.
- **One file per section** listing its lessons: fewer conflicts, but lessons in the same section still collide.
- **Each lesson names its section in its front matter** (`section: scheduling`), and `sections.yaml` keeps only the
  section definitions: a lesson pull request touches only its own files.

## Decision

A lesson's front matter names its section: `section: <key>`. `sections.yaml` declares the sections only, in course
order (`key` and `title`); it lists no lessons. The loader builds each section's lesson list from the front matter,
in file order (the `NN-` number of the file name), so the outline the ingest writes to `lesson_section` and the cert
page reads is unchanged.

`pnpm curriculum:validate` fails when a lesson of a cert that has a sections file names no section or an unknown one,
when a lesson names a section but its cert has no sections file, when two sections share a key, when a title starts
with "Section" (the page adds "Section N: " itself), and when a lesson file sits in an earlier section than the file
before it, since lessons are numbered in file order. A section may be declared before its first lesson exists; the
cert page hides it until then and does not count it in the section numbers.

The `lesson` table keeps the section in a new `section` column, so a lesson edited in the admin editor keeps its
section on export, and a lesson created in the editor that names a section is shown in it.

## Consequences

- Adding a lesson never touches a shared file, so lesson pull requests no longer conflict with each other.
- A new section needs one change to `sections.yaml`, once, before (or with) its first lesson.
- The order of lessons comes from file names alone; a lesson filed in the wrong section is caught by validation
  instead of by a reviewer reading a long list.
- Lesson content hashes change once with this migration because the front matter gained a field.

/**
 * Readable course durations. Every lesson declares `minutes` in its front matter: the author's estimate of the time
 * to work through it (reading, diagrams and examples; the narrated video tells the same content, so it adds no time).
 * A course or section length is the sum of those estimates.
 */

/** Exact length, for a section: "45 min", "2 h", "6 h 50 min". */
export function formatMinutes(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  if (total < 60) return `${total} min`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/**
 * Rounded length, for a whole course: under an hour in minutes, under 10 hours to the nearest half hour ("2.5 h"),
 * and from 10 hours to the nearest whole hour ("28 h"), since an estimate that size has no meaningful minutes.
 */
export function formatCourseHours(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  if (total < 60) return `${total} min`;
  const hours = total / 60;
  const rounded = hours < 10 ? Math.round(hours * 2) / 2 : Math.round(hours);
  return `${rounded} h`;
}

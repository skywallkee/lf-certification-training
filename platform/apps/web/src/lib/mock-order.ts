/**
 * The order of a cert's predefined mock exams: by the number at the end of the title ("CKA Mock Exam 10" after
 * "CKA Mock Exam 9", not after "2"), and a title without a number first, as exam 1 ("Killer.SH Mock").
 */
export function compareMockTitles(a: string, b: string): number {
  const num = (t: string) => Number(/(\d+)\s*$/.exec(t)?.[1] ?? 1);
  return num(a) - num(b) || a.localeCompare(b, "en", { numeric: true });
}

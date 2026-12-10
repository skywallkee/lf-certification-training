/**
 * Where to send someone after sign-in (or another form), from a `next` value they could have been handed in a link.
 * Only a path on this site passes: browsers read "/\evil.example" and "/<tab>/evil.example" as "//evil.example", so a
 * plain startsWith("/") check is an open redirect. Anything else gives the fallback.
 */
export function safeNext(value: unknown, fallback: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 500) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return fallback;
  try {
    const base = "http://same.invalid";
    const url = new URL(value, base);
    return url.origin === base ? value : fallback;
  } catch {
    return fallback;
  }
}

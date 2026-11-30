/**
 * Cookie that remembers a collapsed sidebar ("collapsed" or "open"). Set by the sidebar's toggle (nav-links.tsx) and
 * read by AppShell, so the page renders at the right width with no flash. Kept here, not in the client module, so the
 * server component gets the string itself.
 */
export const SIDEBAR_COOKIE = "lfct-sidebar";

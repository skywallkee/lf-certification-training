/**
 * Rules for the admin Users page that do not need a database, so unit tests can cover them.
 *
 * The site must always keep at least one admin who can sign in, or nobody can reach Admin again without a psql
 * command. An "active admin" has role admin and is not disabled (banned).
 */

export interface UserAccess {
  id: string;
  role: string | null;
  banned: boolean | null;
}

export type AccessChange = { kind: "role"; role: "admin" | "user" } | { kind: "disable" };

export const LAST_ADMIN_ERROR = "Keep at least one active admin. Make someone else an admin first.";

export function isActiveAdmin(u: UserAccess): boolean {
  return u.role === "admin" && !u.banned;
}

/** How many active admins the site would have after applying `change` to the user `targetId`. */
export function activeAdminsAfter(users: readonly UserAccess[], targetId: string, change: AccessChange): number {
  return users.filter((u) => {
    if (u.id !== targetId) return isActiveAdmin(u);
    if (change.kind === "disable") return false;
    return change.role === "admin" && !u.banned;
  }).length;
}

/** Null when the change is allowed, otherwise the message to show the admin. */
export function checkAccessChange(users: readonly UserAccess[], targetId: string, change: AccessChange): string | null {
  const before = users.filter(isActiveAdmin).length;
  const after = activeAdminsAfter(users, targetId, change);
  // Only block changes that take the site from some admins to none; promoting on a site with none is always fine.
  if (before > 0 && after === 0) return LAST_ADMIN_ERROR;
  return null;
}

/** Invite links stay valid for a week, longer than the 1-hour password reset, since people read invites later. */
export const INVITE_TTL_SECONDS = 7 * 24 * 60 * 60;
export const INVITE_SUBJECT = "You are invited to LF Cert Trainer";

export function inviteEmailText(name: string, invitedBy: string, url: string): string {
  return [
    `Hi ${name},`,
    "",
    `${invitedBy} added you to LF Cert Trainer, a place to study for Linux Foundation and CNCF certifications.`,
    "",
    "Open this link to choose your password and sign in:",
    "",
    url,
    "",
    "The link works once, for 7 days. If it expires, ask your admin to send a new invite.",
  ].join("\n");
}

export type Notice = "created" | "invited" | "reinvited" | "role" | "disabled" | "enabled" | "last-admin" | "self" | "limit" | "limit-default" | "limit-everyone" | "limit-invalid";

export const NOTICES: Record<Notice, { tone: "success" | "error"; text: string }> = {
  created: { tone: "success", text: "User added. They can sign in with the password you set." },
  invited: { tone: "success", text: "User added and invite emailed. The link works for 7 days." },
  reinvited: { tone: "success", text: "A new invite is on its way. Older invite links still work until they expire." },
  role: { tone: "success", text: "Role changed." },
  disabled: { tone: "success", text: "Account disabled and signed out everywhere." },
  enabled: { tone: "success", text: "Account enabled." },
  "last-admin": { tone: "error", text: LAST_ADMIN_ERROR },
  self: { tone: "error", text: "You cannot disable your own account." },
  limit: { tone: "success", text: "Limit saved. It applies from the learner's next start." },
  "limit-default": { tone: "success", text: "Default saved. It applies to everyone without their own limit." },
  "limit-everyone": { tone: "success", text: "Limit saved for everyone. Users' own limits of that kind were replaced." },
  "limit-invalid": { tone: "error", text: "Enter the limit as a whole number of minutes or exams, up to 44640." },
};

export function isNotice(v: string | undefined): v is Notice {
  return !!v && Object.hasOwn(NOTICES, v);
}

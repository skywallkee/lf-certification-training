/**
 * Who may create their own account (SIGNUP_MODE, read by `env.signupMode`). Kept free of server-only imports so
 * unit tests can load it.
 */
export type SignupMode = "open" | "invite";

/** SIGNUP_MODE: unset or "open" is open; "invite" and anything unrecognised is invite-only. */
export function parseSignupMode(raw: string | undefined): SignupMode {
  const v = (raw ?? "").trim().toLowerCase();
  return v === "" || v === "open" ? "open" : "invite";
}

/**
 * Whether this email may sign up by itself. Invite mode lets only the ADMIN_EMAILS through, so a new server's
 * first admin can still make an account; everyone else is added by an admin (Admin > Users), which does not go
 * through sign-up.
 */
export function selfSignUpAllowed(mode: SignupMode, email: string | undefined, adminEmails: readonly string[]): boolean {
  if (mode === "open") return true;
  const e = (email ?? "").trim().toLowerCase();
  return e !== "" && adminEmails.includes(e);
}

export const INVITE_ONLY_MESSAGE = "Sign-ups on this server are by invitation. Ask the site admin to add you.";

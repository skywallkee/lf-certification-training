import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { admin } from "better-auth/plugins";
import { getDb } from "@/db";
import { INVITE_ONLY_MESSAGE, selfSignUpAllowed } from "@/lib/signup";
import * as authSchema from "@/db/auth-schema";
import { env } from "@/env";
import { sendEmail } from "@/server/email";

export const VERIFY_SUBJECT = "Verify your email for LF Cert Trainer";
export const RESET_SUBJECT = "Reset your LF Cert Trainer password";

/**
 * The compose file ships placeholder secrets so `docker compose up` works on a laptop. Anywhere else they would let
 * anyone forge sessions, so a production build outside APP_ENV=local refuses to start with them.
 */
export function assertProductionSecrets(vars: Record<string, string | undefined> = process.env): void {
  if (vars.NODE_ENV !== "production" || vars.APP_ENV === "local") return;
  const weak = ["BETTER_AUTH_SECRET", "LAB_CONTROLLER_SECRET", "LAB_TOKEN_SECRET"].filter((name) => {
    const v = vars[name];
    if (name !== "BETTER_AUTH_SECRET" && !v) return false; // labs are optional
    return !v || v.length < 16 || /change-me/i.test(v);
  });
  if (weak.length) throw new Error(`Set long random values for ${weak.join(", ")} (at least 16 characters, not the local placeholders).`);
}

function createAuth() {
  assertProductionSecrets();
  return betterAuth({
    appName: "LF Cert Trainer",
    baseURL: env.baseUrl,
    database: drizzleAdapter(getDb(), { provider: "pg", schema: authSchema }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: 60 * 60,
      // A reset signs out every device, in case the old password leaked.
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await sendEmail({
          to: user.email,
          subject: RESET_SUBJECT,
          text: `Open this link to choose a new password for LF Cert Trainer:\n\n${url}\n\nThe link works for 1 hour. If you did not ask for this, ignore this email; your password stays the same.`,
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await sendEmail({
          to: user.email,
          subject: VERIFY_SUBJECT,
          text: `Open this link to verify your email and start studying:\n\n${url}\n\nIf you did not sign up, ignore this email.`,
        });
      },
    },
    socialProviders: env.githubEnabled
      ? {
          github: {
            clientId: env.githubClientId!,
            clientSecret: env.githubClientSecret!,
            // Invite-only: GitHub signs in existing accounts but never creates one.
            disableSignUp: env.signupMode === "invite",
          },
        }
      : {},
    /**
     * Better Auth's limits for its own HTTP endpoints under /api/auth (anyone on the internet can call them once the
     * app is public). The app's forms call `auth.api.*` from server actions, which skips this, and have their own
     * limits in src/server/rate-limit.ts. The client address comes from X-Forwarded-For, which Tailscale serve and
     * Funnel set to the real visitor's address.
     */
    rateLimit: {
      enabled: process.env.NODE_ENV === "production",
      // Every other endpoint keeps Better Auth's default of 100 requests per 10 seconds per address.
      customRules: {
        "/sign-in/*": { window: 60, max: 5 },
        "/sign-up/*": { window: 60, max: 3 },
        "/request-password-reset": { window: 300, max: 3 },
        "/send-verification-email": { window: 300, max: 3 },
        "/reset-password": { window: 300, max: 5 },
      },
    },
    hooks: {
      // SIGNUP_MODE=invite: the sign-up endpoint (the form and direct API calls alike) only takes ADMIN_EMAILS.
      // Admins add everyone else through the admin plugin's createUser, which is not this endpoint.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email") return;
        const email = (ctx.body as { email?: string } | undefined)?.email;
        if (!selfSignUpAllowed(env.signupMode, email, env.adminEmails)) {
          throw new APIError("FORBIDDEN", { message: INVITE_ONLY_MESSAGE });
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          // ADMIN_EMAILS makes the first admin on sign-up. Otherwise keep the role an admin picked in Admin > Users
          // (sign-up cannot set one: the admin plugin marks role as server-only input).
          before: async (user) => {
            const picked = (user as { role?: string | null }).role;
            const role = env.adminEmails.includes(user.email.toLowerCase()) ? "admin" : picked === "admin" ? "admin" : "user";
            return { data: { ...user, role } };
          },
        },
      },
    },
    plugins: [admin(), nextCookies()],
  });
}

type Auth = ReturnType<typeof createAuth>;
let instance: Auth | undefined;

/** The Better Auth server instance, created on first use so builds do not need a database. */
export function getAuth(): Auth {
  instance ??= createAuth();
  return instance;
}

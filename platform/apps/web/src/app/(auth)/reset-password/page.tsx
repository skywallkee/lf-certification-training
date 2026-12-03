import type { Metadata } from "next";
import Link from "next/link";
import { ResetPasswordForm } from "@/components/forms/auth-forms";

export const metadata: Metadata = { title: "Choose a password" };

/**
 * The emailed link goes through Better Auth, which checks the token and lands here with ?token= or ?error=.
 * Invites from Admin > Users use the same token and add ?invite=1, so the page asks for a first password.
 */
export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string; invite?: string }> }) {
  const { token, error, invite: inviteParam } = await searchParams;
  const invite = inviteParam === "1";
  if (!token || error) {
    return invite ? (
      <div className="flex flex-col gap-5">
        <h1 className="text-2xl font-bold">This invite no longer works</h1>
        <p className="text-[15px]">Invite links work once, for 7 days. Ask your admin to send a new invite, then use the latest email.</p>
      </div>
    ) : (
      <div className="flex flex-col gap-5">
        <h1 className="text-2xl font-bold">This link no longer works</h1>
        <p className="text-[15px]">Reset links work once, for 1 hour. Ask for a new one and use the latest email.</p>
        <p>
          <Link href="/forgot-password">Send a new reset link</Link>
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold">{invite ? "Welcome! Choose your password" : "Choose a new password"}</h1>
        <p className="mt-1 text-[15px] text-muted-foreground">
          {invite ? "Then sign in with your email and this password." : "You will be signed out everywhere and can sign in with the new password."}
        </p>
      </div>
      <ResetPasswordForm token={token} invite={invite} />
    </div>
  );
}

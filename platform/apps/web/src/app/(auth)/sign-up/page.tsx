import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { GithubButton } from "@/components/forms/github-button";
import { SignUpForm } from "@/components/forms/auth-forms";
import { env } from "@/env";
import { INVITE_ONLY_MESSAGE } from "@/lib/signup";
import { getUser } from "@/server/session";

export const metadata: Metadata = { title: "Create an account" };

export default async function SignUpPage() {
  if (await getUser()) redirect("/today");
  if (env.signupMode === "invite") {
    // Invite-only: people get an account from an admin. The form stays, folded away, for the ADMIN_EMAILS, so the
    // first admin of a new server can still make theirs.
    return (
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="text-2xl font-bold">Sign-ups are by invitation</h1>
          <p className="mt-1 text-[15px] text-muted-foreground">
            {INVITE_ONLY_MESSAGE} Lessons and the curriculum are open to everyone without an account.
          </p>
        </div>
        <p className="text-sm">
          Already invited? <Link href="/sign-in">Sign in</Link>, or set your password from the link in your invitation email.
        </p>
        <details className="rounded-md border p-4">
          <summary className="cursor-pointer text-sm font-medium">Set up the admin account of this server</summary>
          <p className="mt-2 text-sm text-muted-foreground">Only the emails in ADMIN_EMAILS can create an account here.</p>
          <div className="mt-4">
            <SignUpForm />
          </div>
        </details>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold">Create your account</h1>
        <p className="mt-1 text-[15px] text-muted-foreground">
          Lessons and the curriculum are open to everyone. An account saves your progress, quizzes and review queue.
        </p>
      </div>
      {env.githubEnabled ? <GithubButton next="/onboarding" /> : null}
      <SignUpForm />
    </div>
  );
}

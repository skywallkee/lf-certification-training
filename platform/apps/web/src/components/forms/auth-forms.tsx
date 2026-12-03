"use client";

import Link from "next/link";
import { useActionState } from "react";
import { requestPasswordResetAction, resetPasswordAction, signInAction, signUpAction, type FormState } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { FieldError, FieldHint, Input, Label } from "@/components/ui/field";

/** Ties an input to its hint and to the form's error message, so screen readers announce both with the field. */
function described(error: string | undefined, ...ids: string[]) {
  const all = [...ids, ...(error ? ["form-error"] : [])];
  return { "aria-invalid": Boolean(error), "aria-describedby": all.length ? all.join(" ") : undefined };
}

export function SignInForm({ next, signUpOpen = true }: { next: string; signUpOpen?: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(signInAction, {});
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="next" value={next} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required defaultValue={state.fields?.email} {...described(state.error)} />
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <Label htmlFor="password">Password</Label>
          <Link href="/forgot-password" className="text-sm">
            Forgot your password?
          </Link>
        </div>
        <Input id="password" name="password" type="password" autoComplete="current-password" required {...described(state.error)} />
      </div>
      {state.error ? <FieldError id="form-error">{state.error}</FieldError> : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Signing in…" : "Sign in with email"}
      </Button>
      <p className="text-sm text-muted-foreground">
        {signUpOpen ? (
          <>
            New here? <Link href={`/sign-up${next !== "/today" ? `?next=${encodeURIComponent(next)}` : ""}`}>Create an account</Link>
          </>
        ) : (
          "New here? Accounts on this server are by invitation: ask the site admin to add you."
        )}
      </p>
    </form>
  );
}

export function SignUpForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(signUpAction, {});
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="name">Display name</Label>
        <Input id="name" name="name" autoComplete="nickname" required defaultValue={state.fields?.name} {...described(state.error)} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required defaultValue={state.fields?.email} {...described(state.error, "email-hint")} />
        <FieldHint id="email-hint">We send a link to verify it.</FieldHint>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required {...described(state.error, "password-hint")} />
        <FieldHint id="password-hint">At least 10 characters.</FieldHint>
      </div>
      {state.error ? <FieldError id="form-error">{state.error}</FieldError> : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Creating account…" : "Create account"}
      </Button>
      <p className="text-sm text-muted-foreground">
        Already have an account? <Link href="/sign-in">Sign in</Link>
      </p>
    </form>
  );
}

export function ForgotPasswordForm({ email }: { email: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(requestPasswordResetAction, {});
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required defaultValue={state.fields?.email ?? email} {...described(state.error)} />
      </div>
      {state.error ? <FieldError id="form-error">{state.error}</FieldError> : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Sending…" : "Send reset link"}
      </Button>
      <p className="text-sm text-muted-foreground">
        Remembered it? <Link href="/sign-in">Sign in</Link>
      </p>
    </form>
  );
}

/** Also sets the first password of an invited user (`invite`), with the same token flow. */
export function ResetPasswordForm({ token, invite = false }: { token: string; invite?: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(resetPasswordAction, {});
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="token" value={token} />
      {invite ? <input type="hidden" name="invite" value="1" /> : null}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="password">{invite ? "Password" : "New password"}</Label>
        <Input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required {...described(state.error, "password-hint")} />
        <FieldHint id="password-hint">At least 10 characters.</FieldHint>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="confirm">{invite ? "Repeat the password" : "Repeat the new password"}</Label>
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={10} required {...described(state.error)} />
      </div>
      {state.error ? <FieldError id="form-error">{state.error}</FieldError> : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : invite ? "Save password" : "Save new password"}
      </Button>
    </form>
  );
}

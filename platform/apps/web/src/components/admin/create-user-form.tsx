"use client";

import { useActionState, useState } from "react";
import { createUserAction, type CreateUserState, type CreateUserValues } from "@/app/actions/users";
import { Button } from "@/components/ui/button";
import { FieldError, FieldHint, Input, Label, Select } from "@/components/ui/field";

/** Admin > Users: add a learner or an admin, who gets an emailed invite or a password set here. */
export function CreateUserForm({ mailInbox }: { mailInbox: string | null }) {
  const [state, action, pending] = useActionState<CreateUserState, FormData>(createUserAction, {});
  // React resets a form after its action; remounting with the last values keeps them after a failed submit.
  return <Fields key={state.attempt ?? 0} state={state} action={action} pending={pending} mailInbox={mailInbox} />;
}

function Fields({
  state,
  action,
  pending,
  mailInbox,
}: {
  state: CreateUserState;
  action: (form: FormData) => void;
  pending: boolean;
  mailInbox: string | null;
}) {
  const v: Partial<CreateUserValues> = state.values ?? {};
  const [access, setAccess] = useState<"invite" | "password">(v.access ?? "invite");
  const errorProps = state.error ? { "aria-invalid": true, "aria-describedby": "create-user-error" } : {};
  return (
    <form action={action} className="mt-3 flex flex-col gap-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="new-user-name">Name</Label>
          <Input id="new-user-name" name="name" autoComplete="off" required maxLength={100} defaultValue={v.name} {...errorProps} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="new-user-email">Email</Label>
          <Input id="new-user-email" name="email" type="email" autoComplete="off" required defaultValue={v.email} {...errorProps} />
        </div>
      </div>
      <div className="flex flex-col gap-1.5 sm:max-w-xs">
        <Label htmlFor="new-user-role">Role</Label>
        <Select id="new-user-role" name="role" defaultValue={v.role ?? "user"}>
          <option value="user">Learner</option>
          <option value="admin">Admin</option>
        </Select>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">How they get in</legend>
        <div className="flex items-start gap-2 text-[15px]">
          <input
            type="radio"
            id="access-invite"
            name="access"
            value="invite"
            className="mt-1 size-4"
            checked={access === "invite"}
            onChange={() => setAccess("invite")}
            aria-describedby="access-invite-hint"
          />
          <div>
            <label htmlFor="access-invite">Email them an invite link</label>
            <p id="access-invite-hint" className="text-sm text-muted-foreground">
              They choose their own password. The link works once, for 7 days.
              {mailInbox ? ` On this server, emails land in the Mailpit inbox (${mailInbox}).` : ""}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-2 text-[15px]">
          <input
            type="radio"
            id="access-password"
            name="access"
            value="password"
            className="mt-1 size-4"
            checked={access === "password"}
            onChange={() => setAccess("password")}
            aria-describedby="access-password-hint"
          />
          <div>
            <label htmlFor="access-password">Set a password now</label>
            <p id="access-password-hint" className="text-sm text-muted-foreground">
              Share it with them yourself. They can change it under Account.
            </p>
          </div>
        </div>
      </fieldset>
      {access === "password" ? (
        <div className="flex flex-col gap-1.5 sm:max-w-xs">
          <Label htmlFor="new-user-password">Password</Label>
          <Input id="new-user-password" name="password" type="password" autoComplete="new-password" minLength={10} required aria-describedby="new-user-password-hint" />
          <FieldHint id="new-user-password-hint">At least 10 characters.</FieldHint>
        </div>
      ) : null}
      {state.error ? <FieldError id="create-user-error">{state.error}</FieldError> : null}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Adding…" : "Add user"}
        </Button>
      </div>
    </form>
  );
}

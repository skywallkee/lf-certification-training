import { describe, expect, it } from "vitest";
import { parseSignupMode, selfSignUpAllowed } from "@/lib/signup";

describe("SIGNUP_MODE", () => {
  it("is open when unset or open, and invite-only for anything else", () => {
    expect(parseSignupMode(undefined)).toBe("open");
    expect(parseSignupMode("")).toBe("open");
    expect(parseSignupMode(" Open ")).toBe("open");
    expect(parseSignupMode("invite")).toBe("invite");
    // A typo must never open sign-ups on a public server.
    expect(parseSignupMode("invte")).toBe("invite");
    expect(parseSignupMode("closed")).toBe("invite");
  });

  it("lets anyone sign up when open", () => {
    expect(selfSignUpAllowed("open", "someone@example.com", [])).toBe(true);
  });

  it("lets only the admin emails sign up when invite-only", () => {
    const admins = ["admin@example.com"];
    expect(selfSignUpAllowed("invite", "Admin@Example.com ", admins)).toBe(true);
    expect(selfSignUpAllowed("invite", "someone@example.com", admins)).toBe(false);
    expect(selfSignUpAllowed("invite", undefined, admins)).toBe(false);
    expect(selfSignUpAllowed("invite", "", [""])).toBe(false);
  });
});

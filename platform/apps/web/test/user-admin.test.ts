import { describe, expect, it } from "vitest";
import { activeAdminsAfter, checkAccessChange, inviteEmailText, isNotice, LAST_ADMIN_ERROR, type UserAccess } from "../src/lib/user-admin";

const admin = (id: string, banned = false): UserAccess => ({ id, role: "admin", banned });
const learner = (id: string, banned = false): UserAccess => ({ id, role: "user", banned });

describe("last-admin guard", () => {
  it("refuses to demote the only admin", () => {
    expect(checkAccessChange([admin("a"), learner("b")], "a", { kind: "role", role: "user" })).toBe(LAST_ADMIN_ERROR);
  });

  it("refuses to disable the only admin", () => {
    expect(checkAccessChange([admin("a"), learner("b")], "a", { kind: "disable" })).toBe(LAST_ADMIN_ERROR);
  });

  it("allows demoting an admin when another active admin remains", () => {
    expect(checkAccessChange([admin("a"), admin("b")], "a", { kind: "role", role: "user" })).toBeNull();
  });

  it("does not count a disabled admin as remaining", () => {
    const users = [admin("a"), admin("b", true)];
    expect(activeAdminsAfter(users, "a", { kind: "role", role: "user" })).toBe(0);
    expect(checkAccessChange(users, "a", { kind: "role", role: "user" })).toBe(LAST_ADMIN_ERROR);
  });

  it("always allows promoting, and changes to learners", () => {
    expect(checkAccessChange([admin("a"), learner("b")], "b", { kind: "role", role: "admin" })).toBeNull();
    expect(checkAccessChange([admin("a"), learner("b")], "b", { kind: "disable" })).toBeNull();
    expect(checkAccessChange([learner("b")], "b", { kind: "role", role: "admin" })).toBeNull();
  });

  it("counts a promoted but disabled user as not active", () => {
    expect(activeAdminsAfter([learner("b", true)], "b", { kind: "role", role: "admin" })).toBe(0);
  });
});

describe("invites", () => {
  it("names the person, the inviter and the link", () => {
    const text = inviteEmailText("Ana", "Sam", "https://example.test/x");
    expect(text).toContain("Hi Ana,");
    expect(text).toContain("Sam added you");
    expect(text).toContain("https://example.test/x");
    expect(text).toContain("7 days");
  });

  it("only knows its own notices", () => {
    expect(isNotice("last-admin")).toBe(true);
    expect(isNotice("toString")).toBe(false);
    expect(isNotice(undefined)).toBe(false);
  });
});

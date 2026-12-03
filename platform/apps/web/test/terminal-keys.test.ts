import { describe, expect, it } from "vitest";
import { terminalKeyAction, type KeyLike } from "@/lib/terminal-keys";

const key = (k: string, mods: Partial<Omit<KeyLike, "key">> = {}): KeyLike => ({
  key: k,
  code: /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : k,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...mods,
});

describe("terminalKeyAction (Windows and Linux)", () => {
  it("copies with Ctrl+Shift+C, and with Ctrl+C or Ctrl+Insert only while text is selected", () => {
    expect(terminalKeyAction(key("C", { ctrlKey: true, shiftKey: true }), false)).toBe("copy");
    expect(terminalKeyAction(key("c", { ctrlKey: true }), true)).toBe("copy");
    expect(terminalKeyAction(key("c", { ctrlKey: true }), false)).toBe("terminal");
    expect(terminalKeyAction(key("Insert", { ctrlKey: true }), true)).toBe("copy");
    expect(terminalKeyAction(key("Insert", { ctrlKey: true }), false)).toBe("terminal");
  });

  it("pastes with Ctrl+V, Ctrl+Shift+V and Shift+Insert", () => {
    expect(terminalKeyAction(key("v", { ctrlKey: true }), false)).toBe("paste");
    expect(terminalKeyAction(key("V", { ctrlKey: true, shiftKey: true }), true)).toBe("paste");
    expect(terminalKeyAction(key("Insert", { shiftKey: true }), false)).toBe("paste");
  });

  it("leaves line-editing keys to the shell", () => {
    for (const k of [
      key("a", { ctrlKey: true }),
      key("e", { ctrlKey: true }),
      key("k", { ctrlKey: true }),
      key("w", { ctrlKey: true }),
      key("b", { altKey: true }),
      key("f", { altKey: true }),
      key("ArrowLeft", { ctrlKey: true }),
      key("ArrowRight", { ctrlKey: true }),
      key("Home"),
      key("End"),
      key("Backspace", { ctrlKey: true }),
    ]) {
      expect(terminalKeyAction(k, true)).toBe("terminal");
    }
  });

  it("leaves F6 to the page, which moves focus with it", () => {
    expect(terminalKeyAction(key("F6"), false)).toBe("page");
  });

  it("uses the key's position on layouts whose letters are not Latin", () => {
    expect(terminalKeyAction({ ...key("с", { ctrlKey: true }), code: "KeyC" }, true)).toBe("copy");
    expect(terminalKeyAction({ ...key("м", { ctrlKey: true }), code: "KeyV" }, false)).toBe("paste");
  });
});

describe("terminalKeyAction (Mac)", () => {
  it("copies and pastes with Cmd and keeps Ctrl+C as an interrupt", () => {
    expect(terminalKeyAction(key("c", { metaKey: true }), true, true)).toBe("copy");
    expect(terminalKeyAction(key("v", { metaKey: true }), false, true)).toBe("paste");
    expect(terminalKeyAction(key("c", { ctrlKey: true }), true, true)).toBe("terminal");
  });
});

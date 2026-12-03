/**
 * Clipboard keys for the lab terminal, the way a desktop terminal (Windows Terminal, GNOME Terminal) and the exam's
 * remote desktop terminal handle them:
 *
 * - Ctrl+Shift+C, Ctrl+Insert, and Ctrl+C while text is selected copy the selection. Ctrl+C with nothing selected
 *   still reaches the shell as an interrupt (SIGINT).
 * - Ctrl+V, Ctrl+Shift+V and Shift+Insert paste. The browser's own paste event does it, so no clipboard permission
 *   is asked for and it works on plain http addresses too.
 * - On a Mac, Cmd+C and Cmd+V.
 * - F6 is left to the page (it moves focus out of the terminal).
 *
 * Everything else, Ctrl+A/E/K/U/R/W..., Alt+B/F, Ctrl+Left/Right, Home/End, goes to the shell unchanged.
 */
export type TerminalKeyAction = "copy" | "paste" | "page" | "terminal";

export interface KeyLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

/** True when the key is that letter. Uses the key's position only on layouts whose key is not a Latin letter. */
function isLetter(e: KeyLike, letter: "c" | "v"): boolean {
  if (/^[a-z]$/i.test(e.key)) return e.key.toLowerCase() === letter;
  return e.code === `Key${letter.toUpperCase()}`;
}

export function terminalKeyAction(e: KeyLike, hasSelection: boolean, isMac = false): TerminalKeyAction {
  if (e.key === "F6") return "page";
  if (isMac && e.metaKey && !e.ctrlKey && !e.altKey) {
    if (isLetter(e, "c")) return hasSelection ? "copy" : "terminal";
    if (isLetter(e, "v")) return "paste";
    return "terminal";
  }
  // A Mac terminal keeps Ctrl for the shell: Ctrl+C always interrupts there.
  if (isMac || e.metaKey || e.altKey) return "terminal";
  if (e.ctrlKey && isLetter(e, "c")) return e.shiftKey || hasSelection ? "copy" : "terminal";
  if (e.ctrlKey && isLetter(e, "v")) return "paste";
  if (e.key === "Insert" && e.ctrlKey && !e.shiftKey) return hasSelection ? "copy" : "terminal";
  if (e.key === "Insert" && e.shiftKey && !e.ctrlKey) return "paste";
  return "terminal";
}

/**
 * Writes text to the clipboard. Uses the Clipboard API where the page has it (https or localhost), and the older
 * copy command otherwise (a plain http address, such as a home server reached by its LAN or Tailscale name).
 * Returns whether it worked.
 */
export async function writeClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Not allowed right now (no focus or no user action): try the copy command.
    }
  }
  return copyWithCommand(text);
}

function copyWithCommand(text: string): boolean {
  if (typeof document === "undefined") return false;
  const previous = document.activeElement as HTMLElement | null;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.setAttribute("aria-hidden", "true");
  area.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.appendChild(area);
  area.select();
  let ok: boolean;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  previous?.focus({ preventScroll: true });
  return ok;
}

/** Reads the clipboard, or null when the page cannot (plain http, or the learner said no). */
export async function readClipboard(): Promise<string | null> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.readText) return null;
  try {
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
}

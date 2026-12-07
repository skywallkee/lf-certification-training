"use client";

import { type ComponentProps, type KeyboardEvent, useRef, useState } from "react";
import { writeClipboard } from "@/lib/terminal-keys";

/**
 * Inline code that copies itself when clicked (or on Enter/Space), like the values in the exam's task panel:
 * namespaces, resource names, file paths, images and commands. Selecting part of it with the mouse still works,
 * and then nothing is copied, so the learner keeps their own selection.
 */
export function CopyCode({ children, className, ...props }: ComponentProps<"code">) {
  const ref = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState(false);
  const label = typeof children === "string" ? `Copy ${children}` : undefined;

  async function copy() {
    const el = ref.current;
    if (!el) return;
    const sel = typeof window !== "undefined" ? window.getSelection() : null;
    if (sel && !sel.isCollapsed && el.contains(sel.anchorNode)) return;
    if (await writeClipboard(el.textContent ?? "")) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      void copy();
    }
  }

  return (
    <span className="copy-code">
      <code
        {...props}
        ref={ref}
        className={className}
        role="button"
        tabIndex={0}
        aria-label={label}
        title={copied ? "Copied" : "Click to copy"}
        data-copied={copied ? "" : undefined}
        onClick={() => void copy()}
        onKeyDown={onKeyDown}
      >
        {children}
      </code>
      {copied ? (
        <span aria-hidden="true" className="copy-code-tip">
          Copied
        </span>
      ) : null}
      <span role="status" className="sr-only">
        {copied ? "Copied to the clipboard" : ""}
      </span>
    </span>
  );
}

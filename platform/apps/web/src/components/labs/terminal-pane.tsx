"use client";

import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import { CLOSE_CODES } from "@lfct/labs/protocol";
import type { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";
import { Button } from "@/components/ui/button";
import { readClipboard, terminalKeyAction, writeClipboard } from "@/lib/terminal-keys";

type State = "connecting" | "connected" | "reconnecting" | "ended";

const LABEL: Record<State, string> = {
  connecting: "Connecting",
  connected: "Connected",
  reconnecting: "Reconnecting",
  ended: "Ended",
};

/** Failed attempts in a row before the pane says what is wrong instead of only "Reconnecting". */
const TROUBLE_AFTER = 3;

/** What to tell the learner. `code` is the relay's close code, or null when the connection never opened. */
function troubleText(code: number | null, host: string): string {
  if (code === CLOSE_CODES.unauthorized) return "The terminal did not accept this page's sign-in. Reload the page; if it stays, the web app and the lab controller do not share the same LAB_TOKEN_SECRET.";
  if (code === CLOSE_CODES.unreachable) return "The lab controller cannot reach this lab's terminal. Finish the lab and start it again; the lab controller's log says why.";
  return `This browser cannot open the terminal connection to ${host}. Something between the browser and that address refuses it: a browser extension, a proxy or security tool, or an app address that the lab controller does not allow. The lab controller's log names the reason when the connection reaches it.`;
}

/** How long a clipboard note ("Copied", ...) stays in the toolbar. */
const NOTICE_MS = 2500;

/**
 * xterm.js terminal through the lab controller's relay. Asks the web app for a two-minute token on every
 * (re)connect, reconnects with backoff, never traps focus (F6 leaves the terminal), and keeps screen-reader
 * mode on.
 *
 * Copy and paste work like a desktop terminal: selecting text copies it, Ctrl+C copies while text is selected
 * (and interrupts otherwise), Ctrl+Shift+C/V, Ctrl+V and Shift+Insert work, and right-click copies the selection
 * or pastes when nothing is selected (see lib/terminal-keys.ts). Every other key goes to the shell.
 */
export function TerminalPane({ sessionId, onEnded }: { sessionId: string; onEnded?: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const [state, setState] = useState<State>("connecting");
  const [fontSize, setFontSize] = useState(15);
  /** Set once the terminal has failed to connect several times in a row: what to tell the learner. */
  const [trouble, setTrouble] = useState<string | null>(null);
  /** A short clipboard note in the toolbar, such as "Copied". */
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const say = (text: string) => {
    setNotice(text);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  };
  const sayRef = useRef(say);
  sayRef.current = say;
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;

  useEffect(() => {
    let disposed = false;
    let retry = 0;
    /** Attempts in a row that ended without the connection ever opening. */
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let observer: ResizeObserver | undefined;
    let removeMouseHandlers: (() => void) | undefined;

    const send = (msg: object) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    };

    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
      if (disposed || !host.current) return;
      const term = new Terminal({
        fontFamily: '"JetBrains Mono Variable", ui-monospace, monospace',
        fontSize: 15,
        cursorBlink: true,
        screenReaderMode: true,
        scrollback: 5000,
        theme: { background: "#0d1117", foreground: "#d4d4d8", cursor: "#d4d4d8", selectionBackground: "#3b4a63" },
        // Right-click is copy/paste (below), not "select the word under the mouse".
        rightClickSelectsWord: false,
        // Option is Alt on a Mac, so Option+B/F move by word in bash; Option+drag still selects inside vim or less.
        macOptionIsMeta: true,
        macOptionClickForcesSelection: true,
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(host.current);
      fit.fit();
      termRef.current = term;
      fitRef.current = fit;
      const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
      const copySelection = async (quiet = false) => {
        const text = term.getSelection();
        if (!text) return;
        const ok = await writeClipboard(text);
        if (!quiet || !ok) sayRef.current(ok ? "Copied" : "Copy blocked by the browser: use the Copy button");
      };
      const pasteClipboard = async () => {
        const text = await readClipboard();
        if (text === null) sayRef.current("This browser does not let the page read the clipboard here: press Ctrl+V");
        else if (text) term.paste(text);
        term.focus();
      };
      term.attachCustomKeyEventHandler((e) => {
        const action = terminalKeyAction(e, term.hasSelection(), isMac);
        if (action === "terminal") return true;
        // "page" (F6, which the player uses to move focus) and "paste" go to the browser: its paste event reaches
        // xterm.js, which pastes (bracketed when the shell asks for it) without any clipboard permission.
        if (action === "copy" && e.type === "keydown") {
          e.preventDefault();
          void copySelection().then(() => term.clearSelection());
        } else if (action === "copy") {
          e.preventDefault();
        }
        return false;
      });
      // Copy on select, like a Linux terminal and the exam's remote desktop: once a drag ends (it can end
      // outside the terminal, so the release is watched on the whole page), or when a double or triple click
      // selects a word or line.
      let selecting = false;
      const onMouseDown = (e: MouseEvent) => {
        if (e.button === 0) selecting = true;
      };
      const onMouseUp = (e: MouseEvent) => {
        if (e.button !== 0 || !selecting) return;
        selecting = false;
        setTimeout(() => {
          if (term.hasSelection()) void copySelection(true);
        });
      };
      term.onSelectionChange(() => {
        if (!selecting && term.hasSelection()) void copySelection(true);
      });
      // Right-click: copy the selection if there is one, else paste (Windows Terminal, PuTTY). The browser's menu
      // would hide the terminal's, so it is never shown over the terminal. Capture phase: before xterm.js sees it.
      const onContextMenu = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (term.hasSelection()) void copySelection().then(() => term.clearSelection());
        else void pasteClipboard();
      };
      const el = host.current;
      el.addEventListener("mousedown", onMouseDown, true);
      document.addEventListener("mouseup", onMouseUp);
      el.addEventListener("contextmenu", onContextMenu, true);
      removeMouseHandlers = () => {
        el.removeEventListener("mousedown", onMouseDown, true);
        document.removeEventListener("mouseup", onMouseUp);
        el.removeEventListener("contextmenu", onContextMenu, true);
      };
      term.onData((data) => send({ type: "input", data }));
      term.onResize(({ cols, rows }) => send({ type: "resize", cols, rows }));
      observer = new ResizeObserver(() => fit.fit());
      observer.observe(host.current);

      const schedule = () => {
        if (disposed) return;
        setState("reconnecting");
        timer = setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));
      };
      const connect = async () => {
        if (disposed) return;
        let url: string;
        try {
          const res = await fetch(`/api/labs/sessions/${sessionId}/terminal-token`, { method: "POST" });
          if (res.status === 409 || res.status === 404) {
            setState("ended");
            onEndedRef.current?.();
            return;
          }
          if (!res.ok) throw new Error(String(res.status));
          url = ((await res.json()) as { url: string }).url;
        } catch {
          schedule();
          return;
        }
        const ws = new WebSocket(`${url}&cols=${term.cols}&rows=${term.rows}`);
        ws.binaryType = "arraybuffer";
        wsRef.current = ws;
        let opened = false;
        ws.onopen = () => {
          opened = true;
          retry = 0;
          setState("connected");
        };
        // The relay accepts a connection and then closes it when it cannot serve it, so "opened" is not enough:
        // the first terminal output is what shows that the terminal works.
        const settled = () => {
          failures = 0;
          setTrouble(null);
        };
        ws.onmessage = (e) => {
          settled();
          term.write(new Uint8Array(e.data as ArrayBuffer));
        };
        ws.onclose = (e) => {
          if (disposed || wsRef.current !== ws) return;
          if (e.code === CLOSE_CODES.ended || e.code === CLOSE_CODES.notReady) {
            setState("ended");
            onEndedRef.current?.();
            return;
          }
          if (++failures >= TROUBLE_AFTER) setTrouble(troubleText(opened ? e.code : null, new URL(url).host));
          schedule();
        };
      };
      void connect();
    })();

    return () => {
      disposed = true;
      clearTimeout(timer);
      observer?.disconnect();
      removeMouseHandlers?.();
      clearTimeout(noticeTimer.current);
      wsRef.current?.close();
      wsRef.current = null;
      termRef.current?.dispose();
      termRef.current = null;
    };
  }, [sessionId]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontSize = fontSize;
    fitRef.current?.fit();
  }, [fontSize]);

  const paste = async () => {
    const text = await readClipboard();
    if (text === null) say("This browser does not let the page read the clipboard here: press Ctrl+V in the terminal");
    else if (text) termRef.current?.paste(text);
    termRef.current?.focus();
  };
  const copy = async () => {
    const text = termRef.current?.getSelection();
    if (text) say((await writeClipboard(text)) ? "Copied" : "Copy blocked by the browser");
    else say("Select text in the terminal first");
    termRef.current?.focus();
  };

  return (
    <section aria-label="Terminal" data-region="terminal" data-state={state} className="flex min-h-0 flex-1 flex-col rounded-lg border bg-terminal">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3 py-1.5 text-[13px] text-terminal-foreground">
        <span className="flex items-center gap-2" role="status">
          <span
            aria-hidden="true"
            className={`size-2 rounded-full ${state === "connected" ? "bg-green-400" : state === "ended" ? "bg-zinc-500" : "bg-amber-400"}`}
          />
          {LABEL[state]}
          <span className="text-white/60">· candidate@workstation · select to copy, right-click to paste · F6 leaves the terminal</span>
        </span>
        <span aria-live="polite" data-testid="terminal-notice" className="text-white/80">
          {notice}
        </span>
        <span className="flex items-center gap-1">
          <Button type="button" size="sm" variant="ghost" className="text-terminal-foreground hover:bg-white/10 hover:text-white" onClick={copy}>
            Copy
          </Button>
          <Button type="button" size="sm" variant="ghost" className="text-terminal-foreground hover:bg-white/10 hover:text-white" onClick={paste}>
            Paste
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-terminal-foreground hover:bg-white/10 hover:text-white"
            onClick={() => setFontSize((s) => Math.max(11, s - 1))}
            aria-label="A− smaller text"
          >
            A−
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-terminal-foreground hover:bg-white/10 hover:text-white"
            onClick={() => setFontSize((s) => Math.min(24, s + 1))}
            aria-label="A+ larger text"
          >
            A+
          </Button>
        </span>
      </div>
      {trouble && state !== "connected" && state !== "ended" ? (
        <p role="alert" data-testid="terminal-trouble" className="border-b border-white/10 bg-amber-950/60 px-3 py-2 text-[13px] text-amber-100">
          {trouble} Your lab is still running, and this page keeps trying.
        </p>
      ) : null}
      <div ref={host} data-testid="terminal" className="min-h-[360px] flex-1 overflow-hidden p-2" />
    </section>
  );
}

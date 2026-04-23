import { useEffect } from "react";

export interface Hotkey {
  /**
   * Key identifier matching event.key (case-insensitive). Examples: "k", "/",
   * "Escape", "Enter".
   */
  key: string;
  /** Requires Ctrl (non-mac) or Cmd (mac). */
  meta?: boolean;
  /** Requires Shift. */
  shift?: boolean;
  /** Requires Alt/Option. */
  alt?: boolean;
  /** Callback. Receives the event so consumers can decide whether to preventDefault. */
  handler: (e: KeyboardEvent) => void;
  /**
   * When true (default), fire even if focus is inside an input/textarea.
   * Set false to skip when typing.
   */
  allowInInput?: boolean;
}

function isTextInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    target.isContentEditable ||
    target.getAttribute("role") === "textbox"
  );
}

export function useHotkeys(hotkeys: Hotkey[], enabled = true) {
  useEffect(() => {
    if (!enabled) return;

    const onKey = (e: KeyboardEvent) => {
      const metaPressed = e.metaKey || e.ctrlKey;
      for (const hk of hotkeys) {
        if (hk.key.toLowerCase() !== e.key.toLowerCase()) continue;
        if (!!hk.meta !== metaPressed) continue;
        if (!!hk.shift !== e.shiftKey) continue;
        if (!!hk.alt !== e.altKey) continue;
        if (hk.allowInInput === false && isTextInput(e.target)) continue;
        hk.handler(e);
        break;
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hotkeys, enabled]);
}

/** Returns true if the current platform is macOS (for displaying ⌘ vs Ctrl). */
export function isMac(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

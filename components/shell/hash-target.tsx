"use client";
// Scroll to the address's #fragment once its element exists, and keep it there while the page finishes streaming
// (CR2-R15.1, CR2-R5.3). A signed-in page streams in after its loading skeleton, and later sections above the target can still
// arrive and push it down, so the browser's own jump to the fragment leaves the page somewhere else (found at the Wave 1 e2e
// gate: Judge_Tour step 8, /consent#passport-wallet). For up to 5 seconds after load this island puts the element back at
// the top of the view whenever the page changes, until the person scrolls, clicks, touches or types: from then on the page is
// theirs. The jump is instant, like the browser's own fragment jump. Focus moves to the element when it is focusable. Renders
// nothing.
import { useEffect } from "react";
import { hashTargetId } from "./hash-target-model.ts";

const WATCH_MS = 5_000;
const HANDS_ON = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

export function HashTarget() {
  useEffect(() => {
    const id = hashTargetId(window.location.hash);
    if (!id) return;
    let focused = false;
    let stopped = false;
    const land = (): void => {
      const el = document.getElementById(id);
      if (!el) return;
      el.scrollIntoView({ block: "start", behavior: "instant" });
      if (!focused && (el.tabIndex >= 0 || el.hasAttribute("tabindex"))) {
        focused = true;
        el.focus({ preventScroll: true });
      }
    };
    const watcher = new MutationObserver(() => {
      if (!stopped) land();
    });
    const stop = (): void => {
      if (stopped) return;
      stopped = true;
      watcher.disconnect();
      for (const t of HANDS_ON) window.removeEventListener(t, stop);
    };
    land();
    watcher.observe(document.body, { childList: true, subtree: true });
    for (const t of HANDS_ON) window.addEventListener(t, stop, { passive: true, once: true });
    const timer = window.setTimeout(stop, WATCH_MS);
    return () => {
      stop();
      window.clearTimeout(timer);
    };
  }, []);
  return null;
}

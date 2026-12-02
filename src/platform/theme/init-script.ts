// Theme init (AC-R34): remembers the theme choice and applies it before first paint with a hashed inline script.
import { createHash } from "node:crypto";
import { MOTION_LEVELS, MOTION_STORAGE_KEY, SANDBOX_COOKIE, THEMES, THEME_STORAGE_KEY } from "./constants.ts";

// Server-side callers keep importing the names from here; browser code imports ./constants.ts directly.
export { MOTION_EVENT, MOTION_LEVELS, MOTION_STORAGE_KEY, SANDBOX_COOKIE, THEMES, THEME_EVENT, THEME_STORAGE_KEY } from "./constants.ts";
export type { MotionLevel, Theme } from "./constants.ts";

/**
 * The exact text placed between the script tags. Any edit changes the hash below. Before first paint it sets on `<html>`:
 * - `data-theme`: the stored theme, else `system` (AC-R34.4);
 * - `data-motion`: the stored level plus `data-motion-chosen=""`, else `off` under `prefers-reduced-motion: reduce`
 *   and `full` otherwise (CR1-R21.2, AC-R34.7);
 * - `data-sandbox="1"` when the `ap_sandbox=1` cookie is present (the cookie must not be HttpOnly).
 * Every browser API it touches is wrapped, so a blocked storage or a missing matchMedia never stops the page.
 */
export const INIT_SCRIPT =
  `(function(){var d=document.documentElement;` +
  `function g(k){try{return localStorage.getItem(k);}catch(e){return null;}}` +
  `var t=g("${THEME_STORAGE_KEY}");if(${JSON.stringify(THEMES)}.indexOf(t)<0){t="system";}` +
  `d.setAttribute("data-theme",t);` +
  `var m=g("${MOTION_STORAGE_KEY}");` +
  `if(${JSON.stringify(MOTION_LEVELS)}.indexOf(m)<0){m="full";` +
  `try{if(matchMedia("(prefers-reduced-motion: reduce)").matches){m="off";}}catch(e){}` +
  `d.setAttribute("data-motion",m);}` +
  `else{d.setAttribute("data-motion",m);d.setAttribute("data-motion-chosen","");}` +
  `try{if(/(?:^|;\\s*)${SANDBOX_COOKIE}=1(?:;|$)/.test(document.cookie)){d.setAttribute("data-sandbox","1");}}catch(e){}` +
  `})();`;

/** base64 SHA-256 of INIT_SCRIPT, without the "sha256-" prefix; pass to securityHeaders scriptHashes. */
export const INIT_SCRIPT_HASH: string = createHash("sha256").update(INIT_SCRIPT, "utf8").digest("base64");

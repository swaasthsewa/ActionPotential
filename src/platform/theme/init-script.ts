// Theme init (AC-R34): remembers the theme choice and applies it before first paint with a hashed inline script.
import { createHash } from "node:crypto";

export const THEMES = ["light", "dark", "kiroween", "system"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_STORAGE_KEY = "ap-theme";

/** The exact text placed between the script tags. Any edit changes the hash below. */
export const INIT_SCRIPT =
  `(function(){var t="system";try{var s=localStorage.getItem("${THEME_STORAGE_KEY}");` +
  `if(s==="light"||s==="dark"||s==="kiroween"||s==="system"){t=s;}}catch(e){}` +
  `document.documentElement.setAttribute("data-theme",t);})();`;

/** base64 SHA-256 of INIT_SCRIPT, without the "sha256-" prefix; pass to securityHeaders scriptHashes. */
export const INIT_SCRIPT_HASH: string = createHash("sha256").update(INIT_SCRIPT, "utf8").digest("base64");

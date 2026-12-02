// Names shared by the top bar (server), its height island (client) and styles/chrome.css (task 15.1, CR1-R19.1). In a plain
// module, because a value exported from a "use client" file reaches a server component as a client reference, not a string.

/** The id of the top bar's <header>. */
export const TOP_BAR_ID = "ap-topbar";
/** The skip link target: the focusable region around every page (app/layout.tsx). */
export const MAIN_ID = "main";
/**
 * Custom property on <html> holding the bar's measured height. styles/chrome.css adds the part of it that the page's own
 * top padding (96 px, or 130 px below 980 px) does not already clear, and uses it for scroll-padding-top.
 */
export const BAR_HEIGHT_VAR = "--ap-bar-h";

/** A measured height as a CSS length, rounded up so a fraction of a pixel never hides under the bar. */
export function barHeightValue(height: number): string | null {
  if (!Number.isFinite(height) || height <= 0) return null;
  return `${Math.ceil(height)}px`;
}

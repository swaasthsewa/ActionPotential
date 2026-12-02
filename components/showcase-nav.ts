// Showcase nav for the public pages (CR1-R19.2, Addendum 15.7 and 16.8). Pure. The member nav is in nav-model.ts.
import { isCurrentPath } from "./nav-model.ts";

export interface ShowcaseLink {
  href: string;
  label: string;
  /** "Try the demo" is the one primary button; the rest are nav pills. */
  primary: boolean;
  current: boolean;
}

const SHOWCASE_LINKS: { href: string; label: string; primary: boolean }[] = [
  { href: "/features", label: "Product", primary: false },
  { href: "/how-it-works", label: "How it works", primary: false },
  { href: "/pricing", label: "Pricing", primary: false },
  { href: "/trust", label: "Trust", primary: false },
  { href: "/lab", label: "Kiro Lab", primary: false },
  { href: "/demo", label: "Try the demo", primary: true },
];

/**
 * The public showcase paths that show the showcase nav, the *Simulated demo* tag and the sample-data sentence (CR1-R25.1,
 * CR1-R52.1). `/` is the showcase for a signed-out visitor only: a signed-in member gets Today there, so the chrome
 * (components/shell/chrome-model.ts) decides `/` by who is looking. Every other path here is a showcase page for everyone.
 */
export const SHOWCASE_PATHS: readonly string[] = ["/", "/demo", "/features", "/how-it-works", "/pricing", "/trust", "/lab"];

/** Exact match after dropping one trailing slash, so `/trust/` counts and `/trusted` or `/demo/x` do not. */
export function isShowcasePath(path: string | null): boolean {
  if (!path) return false;
  const p = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
  return SHOWCASE_PATHS.includes(p);
}

export function showcaseLinks(path: string): ShowcaseLink[] {
  return SHOWCASE_LINKS.map((l) => ({ ...l, current: isCurrentPath(l.href, path) }));
}

// Signed-in navigation (AC-R35.1, AC-R35.2). Pure. Owner pages are listed for the owner only; the current page is marked.
import type { Role } from "../src/platform/auth/roles.ts";

export interface NavLink {
  href: string;
  label: string;
  current: boolean;
}

const MEMBER_LINKS: { href: string; label: string }[] = [
  { href: "/", label: "Today" },
  { href: "/events", label: "Events" },
  { href: "/imports", label: "Imports" },
  { href: "/review", label: "Review" },
  { href: "/people", label: "People" },
  { href: "/pipeline", label: "Pipeline" },
  { href: "/revival", label: "Revival" },
  { href: "/approvals", label: "Approvals" },
];
/**
 * /campaigns (CR-02 W2-H1, CR2-R5.1): in the nav model from Wave 0 so no other zone edits this file, hidden until its pages ship.
 * W2-Z1 sets this to true when ZH's pages are merged.
 */
export const CAMPAIGNS_IN_NAV = false;

const OWNER_LINKS: { href: string; label: string; shipped?: boolean }[] = [
  { href: "/campaigns", label: "Campaigns", shipped: CAMPAIGNS_IN_NAV },
  { href: "/consent", label: "Consent" },
  // CR1-R51.1: /admin replaces /settings (which now redirects to its Workspace tab).
  { href: "/admin", label: "Admin" },
];

/**
 * Paths with no signed-in navigation: sign-in and sign-up, the demo picker, the published docs, the public consent pages, the
 * invite accept page (it is for someone who is not a member yet) and Expo Mode (one hand, full screen).
 */
export function showsNav(path: string | null): boolean {
  if (!path) return false;
  if (["/signin", "/signup", "/demo", "/docs"].includes(path) || path.startsWith("/docs/")) return false;
  return !["/c/", "/capture/", "/invite/", "/api/", "/_next/"].some((p) => path.startsWith(p));
}

/** A link is current on its own path and below it (`/people` on `/people/abc`). `/` is current on `/` only. */
export function isCurrentPath(href: string, path: string): boolean {
  return href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`);
}

export function navLinks(role: Role, path: string): NavLink[] {
  const links = role === "owner" ? [...MEMBER_LINKS, ...OWNER_LINKS.filter((l) => l.shipped !== false)] : MEMBER_LINKS;
  return links.map((l) => ({ href: l.href, label: l.label, current: isCurrentPath(l.href, path) }));
}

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
const OWNER_LINKS: { href: string; label: string }[] = [
  { href: "/consent", label: "Consent" },
  { href: "/settings", label: "Settings" },
];

/**
 * Paths with no signed-in navigation: sign-in and sign-up, the demo picker, the published docs, the public consent pages and
 * Expo Mode (one hand, full screen).
 */
export function showsNav(path: string | null): boolean {
  if (!path) return false;
  if (["/signin", "/signup", "/demo", "/docs"].includes(path) || path.startsWith("/docs/")) return false;
  return !["/c/", "/capture/", "/api/", "/_next/"].some((p) => path.startsWith(p));
}

/** A link is current on its own path and below it (`/people` on `/people/abc`). `/` is current on `/` only. */
export function isCurrentPath(href: string, path: string): boolean {
  return href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`);
}

export function navLinks(role: Role, path: string): NavLink[] {
  const links = role === "owner" ? [...MEMBER_LINKS, ...OWNER_LINKS] : MEMBER_LINKS;
  return links.map((l) => ({ ...l, current: isCurrentPath(l.href, path) }));
}

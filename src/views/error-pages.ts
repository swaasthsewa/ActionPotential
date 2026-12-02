// View-models for the refusal, error, not-found and loading states (task 16.2: CR1-R13.1, CR1-R13.2, AC-R35.2, AC-R34.11).
// Pure: no I/O, no React. Every text is fixed here; nothing from the URL or from an error object is ever shown.
import { isOwnerPage, type Role } from "../platform/auth/roles.ts";

export interface PageLink {
  label: string;
  href: string;
}

export const TODAY_LINK: PageLink = { label: "Go to Today", href: "/" };

/** CR1-R13.1: shown on the owner page itself to a staff member, instead of a redirect with a hidden error. */
export const OWNER_ONLY_TEXT = "Only the owner can open this page. Ask the owner if you need it.";

export interface OwnerOnlyView {
  message: string;
  link: PageLink;
}

/** The refusal for a staff member on an owner page (OWNER_PAGES in src/platform/auth/roles.ts), or null when the page may open. */
export function ownerOnlyView(role: Role, path: string): OwnerOnlyView | null {
  if (role === "owner" || !isOwnerPage(path)) return null;
  return { message: OWNER_ONLY_TEXT, link: TODAY_LINK };
}

export interface ErrorPageView {
  title: string;
  message: string;
  retryLabel: string;
  link: PageLink;
}

/** app/error.tsx. Plain words with a retry; the error's message, stack and digest stay in the server log. */
export function errorPageView(): ErrorPageView {
  return {
    title: "This page did not load",
    message: "Something went wrong on our side. Nothing you saved was lost. Try again, or go back to Today.",
    retryLabel: "Try again",
    link: TODAY_LINK,
  };
}

export interface NotFoundView {
  title: string;
  message: string;
  links: PageLink[];
}

/** app/not-found.tsx: unknown paths, and pages that call notFound() for a missing record. */
export function notFoundView(): NotFoundView {
  return {
    title: "Page not found",
    message: "This page does not exist.",
    links: [TODAY_LINK, { label: "Try the demo", href: "/demo" }],
  };
}

/**
 * The root loading state. It also shows while a public page (sign-up, receipt, demo, docs) streams, so it names no signed-in
 * page: just "Loading…" with a skeleton.
 */
export const NEUTRAL_LOADING = "Loading…";

/** A skeleton block: a short bar (a line or a field) or a card. */
export type SkeletonBlock = "bar" | "card";

export interface LoadingView {
  /** The page heading while it loads, or null where the heading itself is loaded (the event's name). */
  title: string | null;
  /** The status text read out and shown. */
  label: string;
  blocks: SkeletonBlock[];
  /** Public pages use the narrower public layout. */
  publicPage: boolean;
}

export type LoadingRoute = "root" | "event_signup" | "receipt" | "demo" | "docs";

/** Loading states shaped like each page's content (CR1-R13.2). Public routes name only what the visitor asked for. */
export function loadingView(route: LoadingRoute): LoadingView {
  switch (route) {
    case "event_signup":
      // Business name, the notice card, four fields, the agreement ticks and the Send button.
      return { title: null, label: "Loading the sign-up form", blocks: ["bar", "card", "bar", "bar", "bar", "bar", "card", "bar"], publicPage: true };
    case "receipt":
      // Business name, then one card per thing the visitor agreed to.
      return { title: "Your receipt", label: "Loading your receipt", blocks: ["bar", "card", "card"], publicPage: true };
    case "demo":
      // The intro, then the persona sign-in buttons.
      return { title: "Try ActionPotential", label: "Loading the demo", blocks: ["bar", "bar", "bar", "bar"], publicPage: false };
    case "docs":
      return { title: "Docs", label: "Loading the page", blocks: ["bar", "card", "card"], publicPage: false };
    default:
      return { title: null, label: NEUTRAL_LOADING, blocks: ["bar", "card", "card"], publicPage: false };
  }
}

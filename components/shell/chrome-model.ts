// What the shell chrome shows on a page (tasks 15.1; CR1-R19.1, CR1-R19.2, CR1-R22.1, CR1-R22.2; CR-01 tasks 37.1 and 38.1,
// CR1-R24.1, CR1-R24.4, CR1-R25.1; task 46.1, CR1-R47.1, the command palette). Pure, so each case is unit tested; top-bar.tsx,
// legal-strip.tsx and app/layout.tsx (the Judge_Tour and the command palette) render the result.
import type { Role } from "../../src/platform/auth/roles.ts";
import { isCurrentPath, navLinks, showsNav, type NavLink } from "../nav-model.ts";
import { isShowcasePath, showcaseLinks, type ShowcaseLink } from "../showcase-nav.ts";
import { paletteEntries, type PaletteEntry } from "../../src/views/palette.ts";

/** Who is looking at the page, as far as the chrome needs to know. */
export interface ShellInput {
  path: string | null;
  /** The signed-in member's role, or null for a visitor. */
  role: Role | null;
  /** The session's workspace is a live demo copy (Sandbox_Mode with sample data). */
  demo: boolean;
}

export type TopBarNav =
  | { kind: "member"; links: NavLink[] }
  | { kind: "showcase"; links: ShowcaseLink[] }
  | { kind: "none" };

export interface TopBarView {
  nav: TopBarNav;
  /** Show the *Simulated demo* tag. */
  simulated: boolean;
  /** Show the "Search or jump" button that opens the command palette (signed-in members only, CR1-R47.1). */
  palette: boolean;
}

/**
 * True on a showcase page as this viewer sees it. `/` is the showcase only without a session (CR1-R25.1): a signed-in member
 * gets Today there. Every other showcase path is a showcase page for everyone.
 */
export function isShowcaseView(input: ShellInput): boolean {
  if (input.path === "/") return input.role === null;
  if (isDemoPageInCopy(input)) return false;
  return isShowcasePath(input.path);
}

/** `/demo`, with one trailing slash allowed (as `isShowcasePath` allows). */
const isDemoPath = (path: string | null): boolean => path === "/demo" || path === "/demo/";

/**
 * CR-02 W5-03 (CR2-R32.7): `/demo` seen by a member of a demo copy is part of the app, so it gets the member nav and Sign out,
 * as on Today. For a visitor and for a member of a real workspace it stays a showcase page.
 */
export function isDemoPageInCopy(input: ShellInput): boolean {
  return input.demo && input.role !== null && isDemoPath(input.path);
}

/** True where everything on the page is sample data: a public showcase page, or any page of a demo copy. */
export function isSampleContext(input: ShellInput): boolean {
  return input.demo || isShowcaseView(input);
}

/**
 * The Judge_Tour panel (CR1-R24.1, CR1-R24.4): on any page of a demo copy, and on showcase pages for a visitor. Never for a
 * member of a real workspace, even on a public page, so the tour can never start a demo copy over a real session.
 */
export function showsJudgeTour(input: ShellInput): boolean {
  return input.demo || (input.role === null && isShowcaseView(input));
}

/**
 * CR-02 W5-03 (CR2-R32.7): the pages where the Judge_Tour panel may start open: `/demo`, and Today (`/` for a signed-in member
 * of a demo copy; signed out, `/` is the showcase home). Everywhere else it starts folded to its header button.
 */
export function tourMayStartOpen(input: ShellInput): boolean {
  if (!showsJudgeTour(input)) return false;
  return isDemoPath(input.path) || (input.path === "/" && input.role !== null);
}

/**
 * CR-02 W5-03: whether the panel starts open. Folded unless this page allows it (`here`, from `tourMayStartOpen`) and the screen
 * is wide (`TOUR_WIDE_QUERY`), so at 360 px it is the header button alone and covers no primary button. Where it may open, it
 * opens as the judge left it (`asLeft`: `startsOpen` in src/platform/judge-tour.ts, still kept under `ap-judge-tour`).
 */
export const tourStartsOpen = (here: boolean, wide: boolean, asLeft: boolean): boolean => here && wide && asLeft;

/**
 * CR-02 W6-01 (CR2-R5.4): the member nav as this viewer sees it. In a demo copy (owner or staff) it ends with Kiro Lab, the
 * public /lab page, so a judge inside a copy can reach it from every page; a real workspace's nav is `navLinks` as before.
 */
export function memberLinks(input: ShellInput, role: Role): NavLink[] {
  const links = navLinks(role, input.path ?? "");
  return input.demo ? [...links, { href: "/lab", label: "Kiro Lab", current: isCurrentPath("/lab", input.path ?? "") }] : links;
}

/**
 * Showcase pages get the showcase nav, whoever is looking, except `/`, which is Today for a member (`isShowcaseView`). Other
 * pages get the member nav when a member is signed in and the
 * page is one with member navigation (`showsNav`). Everyone else (sign-in, the visitor form, the receipt, Expo Mode, the
 * docs, a visitor on a 404) gets the brand and the switches only. `/demo` in a demo copy gets the member nav (W5-03).
 */
export function topBarView(input: ShellInput): TopBarView {
  const simulated = isSampleContext(input);
  const palette = input.role !== null;
  if (input.path && isShowcaseView(input)) return { nav: { kind: "showcase", links: showcaseLinks(input.path) }, simulated, palette };
  if (input.path && input.role && (showsNav(input.path) || isDemoPageInCopy(input))) return { nav: { kind: "member", links: memberLinks(input, input.role) }, simulated, palette };
  return { nav: { kind: "none" }, simulated, palette };
}

/**
 * The command palette's pages and actions (CR1-R47.1), or null for a visitor: the palette is for signed-in members only. The
 * pages are the member nav the role sees (with the /admin tabs for an owner), whatever page this is; in a demo copy that
 * includes Kiro Lab (W6-01).
 */
export function paletteView(input: ShellInput): PaletteEntry[] | null {
  if (!input.role) return null;
  return paletteEntries(input.role, memberLinks(input, input.role));
}

export const SIMULATED_DEMO_LABEL = "Simulated demo";
export const SIMULATED_DEMO_TITLE = "About this demo";
export const SIMULATED_DEMO_TEXT: readonly string[] = [
  "Everything here is sample data. The people, companies, quotes and phone numbers are made up.",
  "The AI is simulated, and its output is labelled Simulated. Nothing is sent to anyone.",
];

export const LEGAL_LEAD = "Not legal advice.";
export const LEGAL_TEXT = "Keeps signed records of what each person agreed to and lets them withdraw at any time.";
export const SAMPLE_DATA_TEXT = "All contact names, quotes and phones here are sample data.";
export const HANDOVER_PILL = "Click-to-send hand-over. Nothing is sent automatically.";

export interface LegalStripView {
  lead: string;
  text: string;
  /** The sample-data sentence on showcase pages and in a demo copy, otherwise null. */
  sample: string | null;
  pill: string;
}

export function legalStripView(input: ShellInput): LegalStripView {
  return { lead: LEGAL_LEAD, text: LEGAL_TEXT, sample: isSampleContext(input) ? SAMPLE_DATA_TEXT : null, pill: HANDOVER_PILL };
}

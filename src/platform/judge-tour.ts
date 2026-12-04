// The Judge_Tour (CR-01 task 38.1; CR1-R24.1 to CR1-R24.4, Addendum 15.6 and 16.12). Pure and import-free, so the browser
// island (components/shell/judge-tour.tsx) bundles it as is. It holds the 11 steps, where each one opens, which step the current
// page is, and the progress stored per browser under `ap-judge-tour`.
//
// A step's `next` is what the demo sign-in posts (src/views/demo-next.ts keeps the same allow-list): a path, or a key for a page
// whose id exists only inside a demo copy (`stitch`, `card-xray`, `expo`). Steps on the public showcase open straight away for a
// visitor: that page is the same without a copy. Every other step starts the visitor's demo copy first, as the owner, and a
// copy that already exists is reused (16.12).
//
// CR2-R33.2 (W5-05): step 9 opens Expo Mode for the copy's booth event (it opened /lab; /lab still counts as step 9 for the MCP
// redaction), and paste-and-stitch (10) and the quick lead (11) have their own steps. Steps 1 to 9 keep their numbers, so
// progress stored before (step numbers in `done`) keeps its meaning and needs no migration.

export const JUDGE_TOUR_KEY = "ap-judge-tour";
export const TOUR_STEP_COUNT = 11;

export interface TourStep {
  /** 1 to 11. */
  n: number;
  text: string;
  /** Where the step is, in words, for the row's link. */
  where: string;
  /** The value posted as `next` to the demo sign-in, and the target inside a copy. */
  next: string;
  /** A visitor opens this public page directly; null when the step needs a demo copy. */
  publicHref: string | null;
  /** W6-01 (CR2-R5.4): words at the end of `text` that are a second link of their own, beside the row's link. */
  also?: StepAlso;
}

/** A second link in a step's text: `label` is the last words of the text, and `href` is a public page. */
export interface StepAlso {
  label: string;
  href: string;
}

export const JUDGE_TOUR_STEPS: readonly TourStep[] = [
  { n: 1, text: "Try the Hinglish playground and the X-ray curtain", where: "Showcase", next: "/?view=showcase", publicHref: "/" },
  { n: 2, text: "Inspect the parallax Venn (Memory, Evidence, Consent)", where: "Showcase Venn", next: "/?view=showcase#venn-stage", publicHref: "/#venn-stage" },
  { n: 3, text: "Cross-filter the pipeline funnel into the Kanban board", where: "Pipeline", next: "/pipeline", publicHref: null },
  { n: 4, text: "Hover the facts on the axon and vein Stitch Board", where: "Stitch Board", next: "stitch", publicHref: null },
  { n: 5, text: "Test the bounding-box reticle and the Sales and Audit lens", where: "Card X-ray", next: "card-xray", publicHref: null },
  { n: 6, text: "Move the clock 30 days, then the deal autopsy, Revive, and record what happened", where: "Revival and Approvals", next: "/revival", publicHref: null },
  { n: 7, text: "Verify an export, then break the chain in the simulated tamper lab", where: "Trust panel", next: "/consent#trust-panel", publicHref: null },
  { n: 8, text: "Withdraw and erase details; the chain still verifies", where: "Passport wallet", next: "/consent#passport-wallet", publicHref: null },
  { n: 9, text: "Offline Expo capture in two taps (three at a college fair), the visitor handshake QR, then the MCP privacy redaction on Kiro Lab", where: "Expo Mode", next: "expo", publicHref: null, also: { label: "Kiro Lab", href: "/lab" } },
  { n: 10, text: "Paste a chat and watch it stitch to Priya Nair", where: "Paste and stitch", next: "/demo#paste", publicHref: null },
  { n: 11, text: "Add a quick lead", where: "Quick lead", next: "/people/new", publicHref: null },
];

/**
 * A step's text split for the panel (W6-01, CR2-R5.4): `lead` is the row's link and `also` its own link after it.
 * Step 9 opens Expo Mode and its last words "Kiro Lab" link to /lab; every other step is one link with its whole text.
 */
export function stepTextParts(step: TourStep): { lead: string; also: StepAlso | null } {
  const also = step.also;
  if (!also || !step.text.endsWith(` ${also.label}`)) return { lead: step.text, also: null };
  return { lead: step.text.slice(0, -also.label.length - 1), also };
}

/** Who is following the tour: a visitor without a copy, or a member of a demo copy. The panel is never shown otherwise. */
export type TourMode = "visitor" | "copy";

/** What a step's row does when its link is followed. */
export type StepLink = { kind: "link"; href: string } | { kind: "start"; next: string; href: string };

/**
 * A visitor's link for a step that needs a copy is the persona page with `next` (it works without script); the island turns the
 * click into a one-click owner sign-in. Inside a copy, a path opens directly and a key goes through the read-only open route.
 */
export function stepLink(step: TourStep, mode: TourMode): StepLink {
  if (mode === "visitor") {
    if (step.publicHref) return { kind: "link", href: step.publicHref };
    return { kind: "start", next: step.next, href: `/demo?next=${encodeURIComponent(step.next)}` };
  }
  const isPath = step.next.startsWith("/");
  return { kind: "link", href: isPath ? step.next : `/api/demo/open?to=${encodeURIComponent(step.next)}` };
}

/**
 * The step of the page being shown, or null. `/` counts as the showcase only for a visitor or with `?view=showcase` (a copy's
 * `/` is Today). A person's page is step 4, or step 5 at `#card-xray`; `/approvals` is part of step 6; Expo Mode and /lab are
 * step 9; `/demo` is step 10 at `#paste` only (without it, it is the persona page); the quick lead page `/people/new` is 11.
 */
export function currentStep(loc: { pathname: string; search?: string; hash?: string }, mode: TourMode): number | null {
  const path = loc.pathname.length > 1 && loc.pathname.endsWith("/") ? loc.pathname.slice(0, -1) : loc.pathname;
  const hash = loc.hash ?? "";
  if (path === "/") {
    const showcase = mode === "visitor" || new URLSearchParams(loc.search ?? "").get("view") === "showcase";
    if (!showcase) return null;
    return hash === "#venn-stage" ? 2 : 1;
  }
  if (path === "/pipeline") return 3;
  if (path === "/people/new") return 11;
  if (path === "/demo") return hash === "#paste" ? 10 : null;
  if (/^\/people\/[^/]+$/.test(path)) return hash === "#card-xray" ? 5 : 4;
  if (path === "/revival" || path === "/approvals") return 6;
  if (path === "/consent") return hash === "#passport-wallet" ? 8 : 7;
  if (path.startsWith("/c/r/")) return 8;
  if (path === "/lab" || path.startsWith("/capture/")) return 9;
  return null;
}

/** Progress kept per browser. `open` is null until the visitor opens or closes the panel. */
export interface TourProgress {
  done: number[];
  open: boolean | null;
}

export const EMPTY_PROGRESS: TourProgress = { done: [], open: null };

const isStep = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= TOUR_STEP_COUNT;

/** Reads stored progress. Anything unreadable (another version, a hand edit) reads as no progress rather than throwing. */
export function parseProgress(raw: string | null | undefined): TourProgress {
  if (!raw) return { ...EMPTY_PROGRESS, done: [] };
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { ...EMPTY_PROGRESS, done: [] };
  }
  if (!v || typeof v !== "object") return { ...EMPTY_PROGRESS, done: [] };
  const o = v as { done?: unknown; open?: unknown };
  const done = Array.isArray(o.done) ? [...new Set(o.done.filter(isStep))].sort((a, b) => a - b) : [];
  return { done, open: typeof o.open === "boolean" ? o.open : null };
}

export const serializeProgress = (p: TourProgress): string => JSON.stringify({ done: [...new Set(p.done.filter(isStep))].sort((a, b) => a - b), open: p.open });

/** Ticks or unticks one step; other steps are kept. */
export function setStepDone(p: TourProgress, n: number, done: boolean): TourProgress {
  if (!isStep(n)) return p;
  const rest = p.done.filter((x) => x !== n);
  return { ...p, done: (done ? [...rest, n] : rest).sort((a, b) => a - b) };
}

/** The header button's text: "Judge Mode (3-minute tour · n/11)", where n is the number of ticked steps. */
export const tourTitle = (p: TourProgress): string => `Judge Mode (3-minute tour · ${p.done.length}/${TOUR_STEP_COUNT})`;

/**
 * Whether the panel starts open: as the visitor left it, else open on screens wide enough to keep it beside the page and
 * closed to the header button on phones.
 */
export const startsOpen = (p: TourProgress, wide: boolean): boolean => p.open ?? wide;

/** The note under a visitor's steps, naming the steps that start a demo copy. */
export function visitorNote(): string {
  const n = JUDGE_TOUR_STEPS.filter((s) => s.publicHref === null).map((s) => s.n);
  const run = n.length > 1 && n[n.length - 1] - n[0] === n.length - 1 ? `Steps ${n[0]} to ${n[n.length - 1]}` : `Steps ${n.join(", ")}`;
  return `${run} open in your own demo copy, made as the owner with sample data.`;
}

/** The media query for "wide" above: below it the panel starts as the header button alone. */
export const TOUR_WIDE_QUERY = "(min-width: 640px)";

// W6-03 (CR2-R32.8): on phones the folded panel covered the agreement answers and the Capture button in Expo Mode.

/** Expo Mode (`/capture/<event>`): below 768 px the folded panel is a pill at the bottom right (styles/judge-tour.css). */
export const compactTour = (pathname: string): boolean => /^\/capture\/[^/]+\/?$/.test(pathname);

/** The pill's visible words and the rest of the header, kept in the button's name as zero-size text. */
export function titleParts(p: TourProgress): { lead: string; rest: string } {
  const title = tourTitle(p);
  const cut = title.indexOf(" (");
  return { lead: title.slice(0, cut), rest: title.slice(cut) };
}

/** The folded panel's height: the 44 px header button (--layout-target) inside a 2 px border on each side. */
export const TOUR_BAR_HEIGHT_PX = 44 + 2 * 2;
/** Below 768 px, the room at the end of a page with the panel and its bottom scroll padding: the panel plus 16 px. */
export const TOUR_PAGE_ROOM_PX = TOUR_BAR_HEIGHT_PX + 16;

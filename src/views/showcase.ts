// The public showcase home (CR-01 tasks 37.1 and 37.2; CR1-R25.1 to CR1-R25.5, CR1-P5, Addendum 15.14 D1 and 16.8). Pure:
// it reads only Sample_Data (generated/sample-data.json, built at `prebuild` by scripts/build-sample.ts) and the pure demo-next
// allow-list. It opens no store, no database and no AI call, so `/` works with Postgres stopped
// (tests/unit/showcase-imports.test.ts walks this module graph). components/showcase/home.tsx renders the result.
//
// Two modes: `visitor` (signed out on `/`), where every demo page is reached through a demo sign-in that starts a copy as the
// owner, and `copy` (a demo-copy member on `/?view=showcase`, the Judge_Tour's first two steps), where links open the visitor's
// own copy directly.
import sample from "../../generated/sample-data.json" with { type: "json" };
import type { CurtainSample, PlaygroundPreset, VennCounts } from "../../components/showcase/types.ts";
import type { DemoPersona } from "../modules/demo/index.ts";
import type { SampleData } from "./sample-data.ts";
import { copyHref, DEMO_SIGNIN_ACTION, TOUR_PERSONA } from "./demo-next.ts";
import { TAP_COUNT_WORDS } from "./marketing.ts";

/** The committed Sample_Data. The JSON's inferred type is checked against SampleData here, once. */
export const SAMPLE_DATA: SampleData = sample as SampleData;

export type ShowcaseMode = "visitor" | "copy";

/** A demo sign-in: a POST of `persona` and `next` to the demo route, which starts (or reuses) a copy and opens `next`. */
export interface DemoStart {
  kind: "start";
  action: string;
  persona: DemoPersona;
  next: string;
}
export interface PlainLink {
  kind: "link";
  href: string;
}

export interface ShowcasePill {
  text: string;
  tone: "coral" | "leaf" | "glass";
  /** The glass pill carries the spark dot (styles/motion.css bounds its pulse). */
  spark: boolean;
}

export interface LaunchButton {
  label: string;
  primary: boolean;
  start: DemoStart;
}

export interface CycleCard {
  n: number;
  title: string;
  text: string;
  to: DemoStart | PlainLink;
}

export interface TeaserStep {
  n: number;
  title: string;
  text: string;
}

export interface ShowcaseHomeView {
  pills: ShowcasePill[];
  h1: string;
  lead: string;
  launch: {
    title: string;
    tag: string;
    /** Null when the demo is switched off on this site. */
    buttons: LaunchButton[] | null;
    note: string;
  };
  venn: VennCounts;
  curtain: CurtainSample;
  presets: PlaygroundPreset[];
  cycle: { kicker: string; h2: string; cards: CycleCard[] };
  steps: { kicker: string; h2: string; items: TeaserStep[]; link: PlainLink & { label: string } };
  pricing: { kicker: string; h2: string; text: string; link: PlainLink & { label: string } };
}

export const SHOWCASE_H1 = "Every conversation you already had becomes one consented pipeline.";
export const SHOWCASE_LEAD =
  "Turn visiting cards, Hinglish WhatsApp exports and quiet email threads into structured follow-ups and respectful deal revivals. Each price and promise points to the line it came from, and nobody is drafted without a valid basis.";

export const SHOWCASE_PILLS: readonly ShowcasePill[] = [
  { text: "Frankenstein · Stitch four sources", tone: "coral", spark: false },
  { text: "DPDP receipts built in", tone: "leaf", spark: false },
  { text: "All facts link to evidence", tone: "glass", spark: true },
];

/**
 * The launch card's three personas (CR1-R25.4): the founder opens Today, booth staff open Expo Mode on the copy's latest trade
 * show, and admissions open the page of the student under 18 from the college fair, on his guardian request (CR1-R46.2).
 */
const LAUNCH: readonly { label: string; persona: DemoPersona; next: string; primary: boolean }[] = [
  { label: "Enter as founder", persona: "owner", next: "/", primary: true },
  { label: "Expo booth staff (one-hand app)", persona: "booth_staff", next: "expo", primary: false },
  { label: "Admissions and minors rule", persona: "admissions_officer", next: "minor", primary: false },
];

const CYCLE: readonly { title: string; text: string; next: string; publicHref: string | null; copyNext: string }[] = [
  { title: "Today and Kanban", text: "What needs you today, then every deal on one board from capture to won.", next: "/pipeline", publicHref: null, copyNext: "/pipeline" },
  { title: "The Stitch Board", text: "One person stitched from a card, a chat and a mail thread, each fact tied to its line.", next: "stitch", publicHref: null, copyNext: "stitch" },
  { title: "Autopsy and outcome desk", text: "Why a deal went quiet, a revival you approve, and what happened next.", next: "/revival", publicHref: null, copyNext: "/revival" },
  { title: "Consent chain and Expo", text: `Signed receipts on a hash chain you can try to break, and booth capture in ${TAP_COUNT_WORDS}.`, next: "/consent", publicHref: "/trust", copyNext: "/consent" },
];

const start = (persona: DemoPersona, next: string): DemoStart => ({ kind: "start", action: DEMO_SIGNIN_ACTION, persona, next });

/** Inside a copy the curtain's buttons open the copy's own pages; signed out they go through the persona page. */
function curtainFor(mode: ShowcaseMode, c: CurtainSample): CurtainSample {
  return mode === "copy" ? { ...c, stitchHref: copyHref("stitch"), reviveHref: copyHref("/revival") } : c;
}

export function showcaseHomeView(data: SampleData, opts: { mode: ShowcaseMode; demoEnabled: boolean }): ShowcaseHomeView {
  const { mode, demoEnabled } = opts;
  const cards: CycleCard[] = CYCLE.map((c, i) => {
    let to: DemoStart | PlainLink;
    if (mode === "copy") to = { kind: "link", href: copyHref(c.copyNext) };
    else if (c.publicHref) to = { kind: "link", href: c.publicHref };
    else if (demoEnabled) to = start(TOUR_PERSONA, c.next);
    else to = { kind: "link", href: "/demo" };
    return { n: i + 1, title: c.title, text: c.text, to };
  });
  return {
    pills: SHOWCASE_PILLS.map((p) => ({ ...p })),
    h1: SHOWCASE_H1,
    lead: SHOWCASE_LEAD,
    launch: {
      title: "Try in 3 minutes with sample data",
      tag: "Simulated sandbox",
      buttons: demoEnabled ? LAUNCH.map((l) => ({ label: l.label, primary: l.primary, start: start(l.persona, l.next) })) : null,
      note: demoEnabled
        ? "Each button makes your own private copy of a sample business, deleted after 24 hours. Admissions opens a student under 18 and the guardian link that must be answered first."
        : "The demo is switched off on this site.",
    },
    venn: { ...data.venn, sample: true },
    curtain: curtainFor(mode, data.curtain),
    presets: data.presets.map((p) => ({ ...p })),
    cycle: { kicker: "Complete product cycle", h2: "Explore every closed loop", cards },
    steps: {
      kicker: "How it works in three steps",
      h2: "From the booth floor to a signed receipt",
      items: [
        { n: 1, title: "The booth floor", text: "Capture a card or let a visitor fill the booth form. Every follow-up passes the Consent Gate first." },
        { n: 2, title: "Your messy history", text: "Upload a WhatsApp export or a mailbox. Review what was read and stitch each person from every source." },
        { n: 3, title: "The person's trust", text: "Each person gets a signed receipt and can withdraw, export or erase their details at any time." },
      ],
      link: { kind: "link", href: "/how-it-works", label: "See how it works" },
    },
    pricing: {
      kicker: "Pricing",
      h2: "Plans, limits and service charges",
      text: "See what each plan includes, what is never limited, and the flat service charges. Prices exclude GST.",
      link: { kind: "link", href: "/pricing", label: "See pricing" },
    },
  };
}

/** The home view from the committed Sample_Data. */
export const loadShowcaseHome = (opts: { mode: ShowcaseMode; demoEnabled: boolean }): ShowcaseHomeView => showcaseHomeView(SAMPLE_DATA, opts);

/** `/?view=showcase` shows the showcase to a signed-in member (the Judge_Tour's first steps inside a demo copy). */
export const wantsShowcase = (view: unknown): boolean => view === "showcase";

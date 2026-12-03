// The /how-it-works and /features pages (CR-01 tasks 54.2 and 54.3; CR1-R52.1 to CR1-R52.3, CR1-R52.7, CR1-P5, OD-U,
// Addendum 12.5 and 16.8). Pure: fixed copy and the step-diagram geometry, no store, no clock and no AI call, so both pages
// render with the database stopped. The copy follows .kiro/steering/copy-voice.md and is covered by `npm run check:copy`.

import { copyHref, demoStartHref, parseDemoNext } from "./demo-next.ts";
import { tapsToSaved } from "./expo-consent.ts";

// ─── The tap count (CR-02 W1-K1; CR2-R17.1) ───

const NUMBER_WORDS: readonly string[] = ["no", "one", "two", "three", "four", "five", "six"];
const numberWord = (n: number): string => NUMBER_WORDS[n] ?? String(n);

/** Taps from the camera to "Saved" as counted on the capture screen (src/views/expo-consent.ts): the shutter and the tag. */
export const TAPS_TO_SAVED = tapsToSaved(false);
/** At a college fair the age answer is one more tap. The agreement answer is optional and outside the count (AC-R3.7b). */
export const TAPS_TO_SAVED_AT_FAIR = tapsToSaved(true);
/** The one way every page states the tap count, built from tapsToSaved so the copy cannot drift from the capture screen. */
export const TAP_COUNT_WORDS = `${numberWord(TAPS_TO_SAVED)} taps, ${numberWord(TAPS_TO_SAVED_AT_FAIR)} at a college fair`;

// ─── Demo links ───

/** The persona page, where a signed-out visitor starts a demo copy. */
export const DEMO_ENTRY = "/demo";

/** Pages that need no session (edge-guard.ts OPEN_PAGES), so every visitor goes to them directly. */
const PUBLIC_PATHS: readonly string[] = ["/trust", "/demo", "/docs"];

export interface DemoTarget {
  /**
   * The page in a demo copy: a path (with an optional query or fragment), or a key of src/views/demo-next.ts for a page whose
   * id exists only inside a copy ("expo", "stitch", "card-xray").
   */
  next: string;
  /** What the page is called in the App, for the link text. */
  label: string;
}

export interface DemoLink {
  href: string;
  text: string;
  /** True when the link goes to the persona sign-in first. */
  viaSignIn: boolean;
}

const isPublicPath = (next: string): boolean => {
  const bare = next.split(/[?#]/)[0] ?? next;
  return PUBLIC_PATHS.some((p) => bare === p || bare.startsWith(`${p}/`));
};

/**
 * A step or feature link. Public pages open directly. Signed out, the link opens the persona page with `next` (the demo
 * sign-in then opens that page in the new copy, src/views/demo-next.ts), or the plain persona page for a target outside that
 * allow-list. Signed in, a path opens as it is and a key goes through the read-only /api/demo/open lookup.
 */
export function demoLink(target: DemoTarget, signedIn: boolean): DemoLink {
  const allowed = parseDemoNext(target.next) !== null;
  if (isPublicPath(target.next)) return { href: target.next, text: `Open ${target.label}`, viaSignIn: false };
  if (signedIn) return { href: allowed ? copyHref(target.next) : target.next, text: `Open ${target.label}`, viaSignIn: false };
  return { href: allowed ? demoStartHref(target.next) : DEMO_ENTRY, text: `See ${target.label} in the demo`, viaSignIn: true };
}

// ─── /how-it-works ───

export type WorkflowId = "booth" | "history" | "trust";
/** The tint of a workflow's diagram and card edge: coral, glass or leaf (styles/pages/marketing.css). */
export type WorkflowTone = "coral" | "glass" | "leaf";

export interface WorkflowStep {
  title: string;
  /** One to three plain sentences. */
  body: string;
  /** The diagram label: at most 14 characters, so it fits under its circle. */
  short: string;
  target: DemoTarget;
}

export interface Workflow {
  id: WorkflowId;
  kicker: string;
  title: string;
  lede: string;
  tone: WorkflowTone;
  /** The demo persona that shows this workflow best. */
  persona: string;
  steps: readonly WorkflowStep[];
}

export const WORKFLOWS: readonly Workflow[] = [
  {
    id: "booth",
    kicker: "Workflow 1",
    title: "The booth floor",
    lede: "From a scan at your stall to a follow-up you send yourself, with the visitor's agreement on record at every step.",
    tone: "coral",
    persona: "Owner",
    steps: [
      {
        title: "Poster QR or Expo capture",
        body: `A visitor scans the QR on your booth poster and fills a short form that asks what they agree to. Or your staff photograph a business card in Expo Mode in ${TAP_COUNT_WORDS}.`,
        short: "Scan or snap",
        target: { next: "expo", label: "Expo Mode" },
      },
      {
        title: "Offline queue",
        body: "Each capture is saved on the phone at once. When the hall network drops, captures wait in the queue, and they survive a reload or a browser restart.",
        short: "Saved offline",
        target: { next: "expo", label: "Expo Mode" },
      },
      {
        title: "Sync",
        body: "When the phone is back online, the queue uploads by itself. A capture sent twice is stored once.",
        short: "Sync",
        target: { next: "/events", label: "Events" },
      },
      {
        title: "Card read",
        body: "The card is read into a name, company, phone and email. Each field shows the part of the photo it came from, and you confirm or correct it.",
        short: "Card read",
        target: { next: "card-xray", label: "the card X-ray" },
      },
      {
        title: "A draft through the Consent Gate",
        body: "A follow-up is drafted only for a person with a valid basis, such as their agreement at the booth. The Consent Gate holds back everyone else and says why.",
        short: "Consent Gate",
        target: { next: "/approvals", label: "Approvals" },
      },
      {
        title: "Hand-over",
        body: "You approve the draft and hand it over to your own WhatsApp or mail app. You press send there.",
        short: "Hand-over",
        target: { next: "/approvals", label: "Approvals" },
      },
      {
        title: "Record what happened",
        body: "Mark the follow-up as sent, replied, a clear no, won or lost. A clear no keeps that deal out of revival.",
        short: "Outcome",
        target: { next: "/approvals", label: "Approvals" },
      },
    ],
  },
  {
    id: "history",
    kicker: "Workflow 2",
    title: "Messy history",
    lede: "Years of chats, mail and cards become one list of people, each with the quotes that show where every fact came from.",
    tone: "glass",
    persona: "Owner",
    steps: [
      {
        title: "Upload",
        body: "Upload a WhatsApp chat export or a mail export (.mbox or .eml). Only the files you choose are read; nothing connects to your accounts.",
        short: "Upload",
        target: { next: "/imports", label: "Imports" },
      },
      {
        title: "Safe decode",
        body: "Zip files are checked for size and unsafe paths before they are opened. Older text encodings, such as Windows-1252 mail, are read correctly.",
        short: "Safe decode",
        target: { next: "/imports", label: "Imports" },
      },
      {
        title: "AI checks with Evidence",
        body: "The AI finds prices, promises and next steps. Every fact keeps the quote it came from, shown as Evidence. In the demo the AI is simulated and its output is labelled *Simulated*.",
        short: "AI + Evidence",
        target: { next: "/imports", label: "Imports" },
      },
      {
        title: "Review and stitch",
        body: "Unclear facts and possible matches wait in Review. You decide which phone numbers, emails and cards belong to the same person.",
        short: "Review",
        target: { next: "/review", label: "Review" },
      },
      {
        title: "One unified person",
        body: "Chats, mail and cards join into one person. The Stitch Board shows which source said what, and a merge can be undone.",
        short: "One person",
        target: { next: "stitch", label: "the Stitch Board" },
      },
      {
        title: "Board and revival",
        body: "Deals sit on a board by stage. Deals that went quiet show up in Revival with the reason they stalled and the checks a follow-up must pass.",
        short: "Board, revival",
        target: { next: "/pipeline", label: "Pipeline" },
      },
      {
        title: "Approvals and outcome",
        body: "Every draft waits for a person to approve it. After the hand-over you record what happened, and the deal moves on.",
        short: "Approve",
        target: { next: "/approvals", label: "Approvals" },
      },
    ],
  },
  {
    id: "trust",
    kicker: "Workflow 3",
    title: "The person's trust",
    lede: "The person you follow up with can see what they agreed to, change their mind, and check that the record was not altered.",
    tone: "leaf",
    persona: "Owner",
    steps: [
      {
        title: "Receipt link",
        body: "Each person gets a receipt link that shows what they agreed to, when, and for which purposes, signed by the business.",
        short: "Receipt",
        target: { next: "/trust#trust-passport-h", label: "the sample receipt" },
      },
      {
        title: "Withdraw",
        body: "From that link the person can withdraw one purpose or everything. Drafts for them are blocked at once.",
        short: "Withdraw",
        target: { next: "/", label: "Today" },
      },
      {
        title: "Export or erase",
        body: "They can download their record as a file, or erase it. In a demo copy erasure happens at once; in a real workspace it is a request that the owner completes.",
        short: "Export, erase",
        target: { next: "/consent", label: "Consent" },
      },
      {
        title: "Tamper check",
        body: "Anyone can check an exported ledger. Change one entry in a copy and the check shows exactly where verification fails.",
        short: "Tamper check",
        target: { next: "/trust", label: "the tamper lab" },
      },
    ],
  },
];

export const HOW_IT_WORKS_INTRO = {
  kicker: "How it works",
  title: "Three workflows, from the booth to the record a person can check",
  lede: "ActionPotential turns the conversations you already had into follow-ups people agreed to. These are the three paths through it. Each step opens the matching page in a demo copy with sample data.",
} as const;

/** The two closing statements, in this order, at the end of /how-it-works (CR1-R52.2). */
export const HOW_IT_WORKS_CLOSING = [
  { title: "Nothing is sent by ActionPotential", body: "Every message is handed over to your own WhatsApp or mail app, and you press send there." },
  {
    title: "Not legal advice",
    body: "ActionPotential keeps signed records of what each person agreed to. Whether that is enough for your business is a question for your own adviser.",
  },
] as const;

export interface WorkflowStepView {
  n: number;
  title: string;
  body: string;
  short: string;
  link: DemoLink;
}

export interface WorkflowView extends Omit<Workflow, "steps"> {
  steps: WorkflowStepView[];
  /** The diagram's accessible name. */
  diagramLabel: string;
  /** Shown once per workflow when its step links go through the persona sign-in. */
  signInHint: string | null;
}

export function howItWorksView(signedIn: boolean): WorkflowView[] {
  return WORKFLOWS.map((w) => {
    const steps = w.steps.map((s, i) => ({ n: i + 1, title: s.title, body: s.body, short: s.short, link: demoLink(s.target, signedIn) }));
    const first = steps[0]?.title ?? "";
    const last = steps[steps.length - 1]?.title ?? "";
    return {
      id: w.id,
      kicker: w.kicker,
      title: w.title,
      lede: w.lede,
      tone: w.tone,
      persona: w.persona,
      steps,
      diagramLabel: `${w.title}: ${steps.length} steps, from ${first} to ${last}`,
      signInHint: steps.some((s) => s.link.viaSignIn) ? `Links open the demo sign-in first. Choose ${w.persona}: that role sees every page of these steps.` : null,
    };
  });
}

// ─── Step diagram geometry ───

export interface FlowNode {
  n: number;
  x: number;
  y: number;
  label: string;
}

export interface FlowLayout {
  width: number;
  height: number;
  radius: number;
  nodes: FlowNode[];
  /** SVG path data for the seam between node i and node i + 1. */
  seams: string[];
}

const COLUMN = 100;
const ROW = 104;
const RADIUS = 18;
const MARGIN_X = 60;
const TOP = 30;
/** How far a row change bulges out past the last column. */
const BULGE = 46;

/**
 * Lays the steps out as a snake: left to right on the first row, right to left on the next, at most `perRow` a row. Steps in a
 * row are joined by a straight seam; a row change is a curve outside the end column, so it never crosses a label.
 */
export function flowLayout(labels: readonly string[], perRow = 4): FlowLayout {
  const cols = Math.max(1, Math.min(perRow, labels.length));
  const rows = Math.max(1, Math.ceil(labels.length / cols));
  const nodes = labels.map((label, i) => {
    const row = Math.floor(i / cols);
    const k = i % cols;
    const col = row % 2 === 0 ? k : cols - 1 - k;
    return { n: i + 1, x: MARGIN_X + col * COLUMN, y: TOP + row * ROW, label };
  });
  const seams: string[] = [];
  for (let i = 0; i + 1 < nodes.length; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    if (!a || !b) continue;
    if (a.y === b.y) {
      const dir = b.x > a.x ? 1 : -1;
      seams.push(`M ${a.x + dir * RADIUS} ${a.y} L ${b.x - dir * RADIUS} ${b.y}`);
    } else {
      const dir = a.x >= MARGIN_X + (cols - 1) * COLUMN && cols > 1 ? 1 : -1;
      const out = a.x + dir * BULGE;
      seams.push(`M ${a.x + dir * RADIUS} ${a.y} C ${out} ${a.y}, ${out} ${b.y}, ${b.x + dir * RADIUS} ${b.y}`);
    }
  }
  const width = MARGIN_X * 2 + (cols - 1) * COLUMN;
  const height = TOP + (rows - 1) * ROW + RADIUS + 34;
  return { width, height, radius: RADIUS, nodes, seams };
}

// ─── /features ───

export interface FeatureArea {
  id: string;
  title: string;
  /** Two or three plain sentences. */
  does: readonly string[];
  doesNot: string;
  /** The requirement ids whose tests cover the area (OD-U: technical references on public showcase pages). */
  testedBy: string;
  demo: DemoTarget;
  guide: { href: string; label: string } | null;
}

export const FEATURES_INTRO = {
  kicker: "Product",
  title: "What each part does, and what it does not do",
  lede: "ActionPotential is a follow-up desk for people you met at events and in old conversations. Every part below works in the demo with sample data, and each card names the requirement its tests check.",
} as const;

export const REAL_AND_SIMULATED = {
  kicker: "Before you start",
  title: "What is real and what is simulated",
  items: [
    { label: "Real", text: "Capture, imports, identity matching, the pipeline, the Consent Gate, signed receipts, the ledger and its verification run the same code in the demo as in a workspace." },
    { label: "Simulated", text: "Simulators stand in for the AI models. They read cards and chats with fixed rules, and their output is labelled *Simulated* wherever it appears." },
    { label: "Optional", text: "Live AI is optional and stays off unless the operator of the site switches it on. Until then every AI result comes from a Simulator and is labelled as one." },
  ],
} as const;

export const FEATURE_AREAS: readonly FeatureArea[] = [
  {
    id: "expo",
    title: "Expo capture",
    does: [
      `Staff capture a business card or a visitor in Expo Mode on a phone in ${TAP_COUNT_WORDS}; the agreement answer is optional and not counted.`,
      "Captures wait in an offline queue and sync when the network returns, each one stored once.",
      "Visitors can also scan your booth poster and record what they agree to themselves.",
    ],
    doesNot: "Never treats a capture as permission to message someone: a follow-up needs a valid basis.",
    testedBy: "AC-R2, AC-R3, AC-R4",
    demo: { next: "expo", label: "Expo Mode" },
    guide: { href: "/docs/expo-mode", label: "Expo Mode guide" },
  },
  {
    id: "imports",
    title: "Imports",
    does: [
      "Upload a WhatsApp chat export or a mail export, and the people, prices and promises in it are found.",
      "Every fact keeps the quote it came from, and anything unclear waits for you in Review.",
    ],
    doesNot: "Never connects to your WhatsApp or mail account: it reads only the files you upload.",
    testedBy: "AC-R5, AC-R6, AC-R29, CR1-R6",
    demo: { next: "/imports", label: "Imports" },
    guide: { href: "/docs/imports", label: "Imports guide" },
  },
  {
    id: "stitch",
    title: "Stitch Board",
    does: [
      "Shows one person built from every source that mentions them: chats, mail and cards.",
      "Each fact links back to its source, so you can see which conversation said what.",
    ],
    doesNot: "Never hides why two records were joined: each join shows the identity that matched, and a merge can be undone.",
    testedBy: "AC-R8, CR1-R33, CR1-R34a",
    demo: { next: "stitch", label: "the Stitch Board" },
    guide: null,
  },
  {
    id: "pipeline",
    title: "Pipeline and Kanban",
    does: [
      "Every deal sits on a board by stage, with its next step, and moves by drag or with its Move to menu.",
      "Each move records who made it and when, and a lost deal keeps its reason.",
    ],
    doesNot: "Never moves a deal by itself: stage changes are yours.",
    testedBy: "AC-R9, CR1-R30, CR1-R31",
    demo: { next: "/pipeline", label: "Pipeline" },
    guide: null,
  },
  {
    id: "revival",
    title: "Revival and approvals",
    does: [
      "Finds deals that went quiet and explains why each one stalled.",
      "Drafts a polite way back in, which waits on the Approval Desk until a person approves it.",
      "After the hand-over you record the outcome: sent, replied, a clear no, won or lost.",
    ],
    doesNot: "Never sends a message: you hand it over to your own WhatsApp or mail.",
    testedBy: "AC-R10, AC-R11, CR1-R32, CR1-R36, CR1-R38",
    demo: { next: "/revival", label: "Revival" },
    guide: { href: "/docs/revival", label: "Revival guide" },
  },
  {
    id: "consent",
    title: "Consent passport and ledger",
    does: [
      "Keeps signed records of what each person agreed to, on a hash-chained ledger.",
      "Each person has a receipt link to see, withdraw, export or erase their record.",
      "Anyone can verify an exported ledger and see where a changed copy fails.",
    ],
    doesNot: "Not legal advice, and no claim of compliance: it keeps the record, and your adviser decides what is enough.",
    testedBy: "AC-R12, AC-R36, AC-R37, CR1-R39, CR1-R41, CR1-R42",
    demo: { next: "/trust", label: "the tamper lab" },
    guide: { href: "/docs/consent", label: "Consent guide" },
  },
  {
    id: "mcp",
    title: "MCP and the Kiro power",
    does: [
      "An MCP server lets Kiro or another assistant read one workspace and create drafts for approval.",
      "The Kiro power packages the server with skills, behind a key the owner creates and can revoke.",
    ],
    doesNot: "Never approves, hands over, sends, withdraws or deletes: those stay clicks in the App.",
    testedBy: "AC-R19, AC-R20",
    demo: { next: "/admin?tab=integrations", label: "Admin integrations" },
    guide: { href: "/docs/mcp-and-power", label: "MCP guide" },
  },
  {
    id: "admin",
    title: "Admin",
    does: [
      "The owner manages members and roles, MCP keys, AI usage, data and privacy settings, and the audit log.",
      "Every change on the admin page writes an audit row.",
    ],
    doesNot: "Never lets the last owner be removed or demoted, and staff cannot open it.",
    testedBy: "CR1-R51",
    demo: { next: "/admin", label: "Admin" },
    guide: null,
  },
];

export interface FeatureCardView extends Omit<FeatureArea, "demo"> {
  link: DemoLink;
}

export function featuresView(signedIn: boolean): FeatureCardView[] {
  return FEATURE_AREAS.map(({ demo, ...rest }) => ({ ...rest, link: demoLink(demo, signedIn) }));
}

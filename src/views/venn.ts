// The parallax Venn on the public showcase (CR-01 task 37.3; CR1-R26.1 to CR1-R26.3, Addendum 15.14 D1 "Hero, right column").
// Pure: the geometry of the three circles and two nodes, and the words for each region, built from the counts the page passes
// in (Sample_Data on Showcase_Pages, the workspace in a demo copy). components/showcase/venn.tsx draws it. Type-only imports, so
// the browser island can bundle it.
import type { VennCounts, VennRegionId } from "../../components/showcase/types.ts";

/** The SVG viewBox (D1: 420 x 290). */
export const VENN_VIEWBOX = { width: 420, height: 290 } as const;

export interface VennCircle {
  id: "memory" | "evidence" | "consent";
  /** The parallax layer class from styles/motion.css: back, middle and front (CR1-R26.1). */
  layer: "plx-back" | "plx-mid" | "plx-front";
  cx: number;
  cy: number;
  r: number;
  /** Label lines drawn inside the circle, each with its own position. */
  labels: { text: string; x: number; y: number }[];
  anchor: "start" | "middle";
}

/** The three circles at the positions of D1, back to front, which is also their tab order. */
export const VENN_CIRCLES: readonly VennCircle[] = [
  {
    id: "memory",
    layer: "plx-back",
    cx: 155,
    cy: 118,
    r: 88,
    labels: [
      { text: "Conversation", x: 95, y: 72 },
      { text: "Memory", x: 95, y: 87 },
    ],
    anchor: "start",
  },
  {
    id: "evidence",
    layer: "plx-mid",
    cx: 265,
    cy: 118,
    r: 88,
    labels: [
      { text: "Grounded", x: 275, y: 72 },
      { text: "Evidence", x: 275, y: 87 },
    ],
    anchor: "start",
  },
  {
    id: "consent",
    layer: "plx-front",
    cx: 210,
    cy: 195,
    r: 88,
    labels: [{ text: "Signed consent passport", x: 210, y: 256 }],
    anchor: "middle",
  },
];

/** The Gate node (memory and evidence without consent) and the core node (all three). Both sit on the front layer. */
export const VENN_GATE = { cx: 210, cy: 96, r: 16, labelY: 100 } as const;
export const VENN_CORE = { cx: 210, cy: 148, r: 26, countY: 145, noteY: 159 } as const;
/** The second line on the core node, under "6 ready" (D1: "6 ready / Act now"). */
export const VENN_CORE_NOTE = "Act now";

/** The region the inspector shows before anyone chooses one: the people ready to act on. */
export const VENN_START: VennRegionId = "core";

/** Every region in tab order: the circles back to front, then the Gate and the core on top of them. */
export const VENN_ORDER: readonly VennRegionId[] = ["memory", "evidence", "consent", "gate", "core"];

export interface VennRegionView {
  id: VennRegionId;
  /**
   * The button's accessible name: the region and its count. It contains the words drawn on the button, in order (WCAG 2.5.3,
   * axe label-content-name-mismatch): "Conversation Memory", "Grounded Evidence", "Signed consent passport", "Gate", and on
   * the core "6 ready" then "Act now".
   */
  label: string;
  /** The active-region pill in the header. */
  pill: string;
  /** The inspector card. */
  title: string;
  description: string;
}

/** A count as shown: a whole number, never negative. A missing or broken value reads as 0 rather than "NaN". */
export function countOf(n: number): number {
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The words for every region, built from the counts (CR1-R26.2, CR1-R26.3). */
export function vennRegions(counts: VennCounts): Record<VennRegionId, VennRegionView> {
  const memory = countOf(counts.memory);
  const evidence = countOf(counts.evidence);
  const consent = countOf(counts.consent);
  const withdrawn = countOf(counts.withdrawn);
  const minors = countOf(counts.minors);
  const gate = countOf(counts.gate);
  const core = countOf(counts.core);
  return {
    core: {
      id: "core",
      label: `Core: ${core} ready, ${VENN_CORE_NOTE.toLowerCase()}`,
      pill: "Core · memory, evidence and consent",
      title: `${core} ready`,
      description: `${plural(core, "person is", "people are")} in memory, with evidence behind every fact and a valid consent basis. Each one can get a drafted follow-up that waits for your approval.`,
    },
    memory: {
      id: "memory",
      label: `Conversation memory: ${plural(memory, "person", "people")}`,
      pill: "Conversation memory",
      title: "Conversation memory",
      description: `${plural(memory, "person", "people")} found across chats, mail and cards. Role emails and shared phones are never merged automatically.`,
    },
    evidence: {
      id: "evidence",
      label: `Grounded evidence: ${plural(evidence, "fact", "facts")}`,
      pill: "Grounded evidence",
      title: "Grounded evidence",
      description: `${plural(evidence, "fact", "facts")}, and ${evidence === 1 ? "it points" : "every one points"} to a quote or a card region. Uncertain ones go to Review before anyone relies on them.`,
    },
    consent: {
      id: "consent",
      label: `Signed consent passport: ${plural(consent, "active receipt", "active receipts")}`,
      pill: "Signed consent passport",
      title: "Signed consent passport",
      description: `${plural(consent, "active receipt", "active receipts")}, ${withdrawn} withdrawn, ${plural(minors, "minor", "minors")} protected. A withdrawal blocks waiting drafts at once.`,
    },
    gate: {
      id: "gate",
      label: `Consent Gate: ${gate} held back`,
      pill: "Consent Gate",
      title: "Consent Gate",
      description: `${plural(gate, "person is", "people are")} held back by the Consent Gate until a basis is recorded. They have memory and evidence, but nobody drafts to them yet.`,
    },
  };
}

/** True for a known region id, so a stray value never selects nothing. */
export function isVennRegion(v: unknown): v is VennRegionId {
  return typeof v === "string" && (VENN_ORDER as readonly string[]).includes(v);
}

/** Enter and Space activate a region, as on a native button (CR1-R26.2). */
export function activatesRegion(key: string): boolean {
  return key === "Enter" || key === " " || key === "Spacebar";
}

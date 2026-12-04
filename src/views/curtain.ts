// The X-ray curtain on the public showcase (CR-01 task 37.4; CR1-R27.1 to CR1-R27.4, Addendum 15.14 D1 "X-ray curtain").
// Pure: the split maths for the handle, the range input and pointer drag, and the words of both panels, built from one
// CurtainSample. components/showcase/xray-curtain.tsx renders it and writes the split to --xray through the CSSOM.
// Type-only imports, so the browser island can bundle it.
import type { CurtainSample } from "../../components/showcase/types.ts";

/**
 * The split is the share of the width the raw-input panel covers, in percent (CR1-R27.2). It runs from 25 to 85 (CR2-R17.3,
 * W6-02; it was 10 to 92), so at either end the narrower panel still shows whole lines of readable text.
 */
export const SPLIT_MIN = 25;
export const SPLIT_MAX = 85;
export const SPLIT_START = 52;
/** One arrow key press moves the split this far. */
export const SPLIT_STEP = 5;
/** Page Up and Page Down move it further, as on a native range input. */
export const SPLIT_PAGE = 20;
/** The custom property on the curtain that the clip-path, the divider and the handle read (styles/pages/showcase-islands.css). */
export const SPLIT_VAR = "--xray";

/** Holds a split inside 25 to 85, rounded to a tenth so a drag stays smooth. A broken value goes back to the start. */
export function clampSplit(n: number): number {
  if (!Number.isFinite(n)) return SPLIT_START;
  return Math.round(Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, n)) * 10) / 10;
}

/**
 * The split after a key press on the handle, or null when the key is not one the slider uses (so the page keeps it).
 * Left and Down move towards the raw side's minimum, Right and Up towards its maximum, in 5% steps; Home and End jump to
 * the ends. From the start of 52, Right goes to 57 and then 62; a step past an end stops at the end.
 */
export function keySplit(current: number, key: string): number | null {
  const c = clampSplit(current);
  switch (key) {
    case "ArrowLeft":
    case "ArrowDown":
      return clampSplit(c - SPLIT_STEP);
    case "ArrowRight":
    case "ArrowUp":
      return clampSplit(c + SPLIT_STEP);
    case "PageDown":
      return clampSplit(c - SPLIT_PAGE);
    case "PageUp":
      return clampSplit(c + SPLIT_PAGE);
    case "Home":
      return SPLIT_MIN;
    case "End":
      return SPLIT_MAX;
    default:
      return null;
  }
}

/** The split under a pointer at `clientX`, for a curtain whose box starts at `left` and is `width` wide. */
export function splitFromPointer(clientX: number, left: number, width: number): number | null {
  if (!(width > 0) || !Number.isFinite(clientX) || !Number.isFinite(left)) return null;
  return clampSplit(((clientX - left) / width) * 100);
}

/** The value written to --xray. */
export function splitCss(split: number): string {
  return `${clampSplit(split)}%`;
}

/** aria-valuenow and the range input's value: a whole percent. */
export function splitNow(split: number): number {
  return Math.round(clampSplit(split));
}

/** aria-valuetext: what the split means in words. */
export function splitText(split: number): string {
  const n = splitNow(split);
  return `Raw input covers ${n}% of the card, stitched output ${100 - n}%`;
}

/**
 * The split that uncovers something which got keyboard focus under the raw panel: when the element starts at `leftPct` of the
 * curtain's width and the raw panel covers more than that, the curtain moves left to just before it. Otherwise it stays put.
 */
export function revealSplit(current: number, leftPct: number): number {
  const c = clampSplit(current);
  if (!Number.isFinite(leftPct) || leftPct >= c) return c;
  return clampSplit(Math.floor(leftPct) - 2);
}

export interface CurtainView {
  before: {
    rawPill: string;
    noise: string;
    chatTitle: string;
    chat: { key: string; at: string; author: string; text: string }[];
    cardTitle: string;
    card: { key: string; text: string }[];
    skippedTitle: string;
    skipped: { key: string; sender: string; reason: string }[];
  };
  after: {
    mergedPill: string;
    scorePill: string | null;
    simulated: boolean;
    name: string;
    organisation: string;
    stalled: string | null;
    factsTitle: string;
    priceLabel: string;
    promiseLabel: string;
    price: { text: string; quote: string } | null;
    promise: { text: string; quote: string } | null;
    noPrice: string;
    noPromise: string;
    passportTitle: string;
    basis: string;
    stitch: { label: string; href: string };
    revive: { label: string; href: string };
    rulesTitle: string;
    rules: string[];
  };
}

const count = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

/** Only same-site paths are linked; anything else (another origin, a script URL) falls back to the page itself. */
export function safeHref(href: string): string {
  return /^\/(?![/\\])/.test(href) ? href : "#";
}

/** Both panels of the curtain, in words (CR1-R27.1, CR1-R27.4). Every value stays plain text for React text nodes. */
export function curtainView(s: CurtainSample): CurtainView {
  const skipped = count(s.skippedCount);
  const days = s.person.stalledDays === null ? null : count(s.person.stalledDays);
  const stallWhat = s.quotedPrice ? "price quoted, no reply" : "no reply";
  return {
    before: {
      rawPill: "Raw input: WhatsApp .txt + scanned card + .eml",
      // CR1-R27.4: the import's skipped count, not the length of the sample list below it.
      noise: `Noise filtered: ${skipped} ${skipped === 1 ? "newsletter" : "newsletters"} skipped`,
      chatTitle: "WhatsApp export",
      chat: s.rawChat.map((m, i) => ({ key: `chat-${i}`, at: m.at, author: m.author, text: m.text })),
      cardTitle: "Scanned card",
      card: s.rawCard.map((text, i) => ({ key: `card-${i}`, text })),
      skippedTitle: "Skipped senders",
      skipped: s.skippedNoise.map((n, i) => ({ key: `noise-${i}`, sender: n.sender, reason: n.reason })),
    },
    after: {
      mergedPill: "Merged across 3 sources",
      scorePill: s.person.score === null ? null : `Score ${count(s.person.score)} revival`,
      simulated: s.simulated,
      name: s.person.name,
      organisation: s.person.organisation,
      stalled: days === null ? null : `Stalled: ${stallWhat} (${days} ${days === 1 ? "day" : "days"} quiet)`,
      factsTitle: "Facts with their source line",
      priceLabel: "Quoted price",
      promiseLabel: "Tracked promise",
      price: s.quotedPrice ? { text: s.quotedPrice.text, quote: s.quotedPrice.quote } : null,
      promise: s.promise ? { text: s.promise.text, quote: s.promise.quote } : null,
      noPrice: "None quoted",
      noPromise: "No promise tracked",
      passportTitle: "Signed consent passport · Ed25519 verified",
      basis: s.basis,
      stitch: { label: "Open Stitch Board", href: safeHref(s.stitchHref) },
      revive: { label: "Draft revival", href: safeHref(s.reviveHref) },
      rulesTitle: "Rules in force",
      rules: ["Every digit in a draft must match a source quote.", "A withdrawal blocks waiting drafts at once."],
    },
  };
}

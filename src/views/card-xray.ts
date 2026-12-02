// View-model for the card X-ray (CR-01 task 26.1: CR1-R34.1 to CR1-R34.3, AC-R31, AC-R34.13; Addendum 15.14 D3 "Card X-ray").
// Pure: no I/O, no React. Used by components/cards/card-xray.tsx on the Person page (#card-xray) and on /captures/[id].
// While the photo is kept the reticle sits on the photo, on the read region (regionRect, a 0..1000 viewBox stretched over the
// photo). Once the photo is gone (confirmed, or the seven-day purge) the card is drawn on a 400 x 230 viewBox from what was
// read, and the reticle sits on the drawn line of the field. Text is SVG text nodes, never markup.
// A Badge QR card (CR-01 task 50.2, AC-R3.6) is always drawn (no photo is kept), and each row reads "From the badge QR".
import type { ExtractedCard } from "../modules/cards/index.ts";
import type { CaptureSource } from "../modules/capture/index.ts";
import { buildCardReview, regionRect } from "./card-review.ts";
import { initials } from "./stitch-geometry.ts";

export const DRAWN_CARD = { width: 400, height: 230 } as const;
export const PHOTO_VIEWBOX = 1000;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface XrayRow {
  /** The row id the form posts (`phone:0`), and the reticle target. */
  id: string;
  label: string;
  value: string;
  /** "97% sure", or null when no reading is stored (a saved or confirmed card). */
  confidence: string | null;
  needsCheck: boolean;
}

export interface DrawnText {
  id: string;
  x: number;
  y: number;
  text: string;
  /** The class that sets its size, weight and colour (components/review-screens.css). */
  className: "xray-name" | "xray-role" | "xray-org" | "xray-contact" | "xray-web";
}

export interface DrawnCard {
  initials: string;
  texts: DrawnText[];
  /** The reticle box of each drawn field, by row id. */
  boxes: Record<string, Rect>;
  /** For the image's accessible name. */
  label: string;
}

/** Each drawn line: where its text starts, its font size, and how many characters fit before it is cut. */
const LINES: { key: string; label: string; x: number; y: number; size: number; perChar: number; className: DrawnText["className"] }[] = [
  { key: "name", label: "Name", x: 92, y: 42, size: 18, perChar: 10.4, className: "xray-name" },
  { key: "title", label: "Job title", x: 92, y: 65, size: 13, perChar: 7.2, className: "xray-role" },
  { key: "organisation", label: "Organisation", x: 24, y: 108, size: 14, perChar: 8.4, className: "xray-org" },
  { key: "phone", label: "Phone number", x: 24, y: 150, size: 13, perChar: 7.6, className: "xray-contact" },
  { key: "email", label: "Email address", x: 24, y: 182, size: 13, perChar: 7.6, className: "xray-contact" },
  { key: "website", label: "Website", x: 24, y: 210, size: 12, perChar: 7, className: "xray-web" },
];
const PAD = 6;

/** Text cut to what fits on the line, with an ellipsis. */
export function fitText(text: string, maxChars: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (maxChars < 2) return "";
  return t.length <= maxChars ? t : `${t.slice(0, maxChars - 1).trimEnd()}…`;
}

/** The values to draw: what was read while the reading is kept, else the saved fields. */
export function cardValues(card: ExtractedCard | null, fields: Record<string, string>): Record<string, string> {
  const pick = (k: string, read: string | undefined) => (read ?? (typeof fields[k] === "string" ? fields[k] : "")).trim();
  return {
    name: pick("name", card?.name?.value),
    title: pick("title", card?.title?.value),
    organisation: pick("organisation", card?.organisation?.value),
    phone: pick("phone", card?.phones[0]?.value),
    email: pick("email", card?.emails[0]?.value),
    website: pick("website", card?.website?.value),
  };
}

export function drawnCard(values: Record<string, string>): DrawnCard {
  const texts: DrawnText[] = [];
  const boxes: Record<string, Rect> = {};
  for (const l of LINES) {
    const v = values[l.key] ?? "";
    if (!v) continue;
    const room = DRAWN_CARD.width - l.x - 2 * PAD;
    const text = fitText(v, Math.floor(room / l.perChar));
    if (!text) continue;
    const id = `${l.key}:0`;
    texts.push({ id, x: l.x, y: l.y, text, className: l.className });
    const width = Math.min(DRAWN_CARD.width - (l.x - PAD) - PAD, Math.round(text.length * l.perChar + 2 * PAD));
    boxes[id] = { x: l.x - PAD, y: Math.round(l.y - l.size - PAD / 2), width, height: Math.round(l.size + PAD * 1.5) };
  }
  const named = values.name || values.organisation || "";
  return { initials: initials(named), texts, boxes, label: named ? `Business card of ${named}, drawn from what was read` : "Business card, drawn from what was read" };
}

const LABELS: Record<string, string> = Object.fromEntries(LINES.map((l) => [l.key, l.label]));

/** Where a badge card's details came from, in place of a confidence. */
export const FROM_BADGE = "From the badge QR";

/** The rows of the form or the read-only list: the reading's rows with confidence (a badge's with its origin), or the saved fields without. */
export function xrayRows(card: ExtractedCard | null, fields: Record<string, string>, source: CaptureSource = "card_photo"): XrayRow[] {
  if (card) {
    return buildCardReview(card, "").rows.map((r) =>
      source === "badge_qr"
        ? { id: r.id, label: r.label, value: r.value, confidence: FROM_BADGE, needsCheck: false }
        : { id: r.id, label: r.label, value: r.value, confidence: `${r.confidencePercent}% sure`, needsCheck: r.needsCheck },
    );
  }
  return LINES.flatMap((l) => {
    const v = typeof fields[l.key] === "string" ? fields[l.key]!.trim() : "";
    return v ? [{ id: `${l.key}:0`, label: LABELS[l.key] ?? l.key, value: v, confidence: null, needsCheck: false }] : [];
  });
}

/** The reticle box for a target row: on the photo (0..1000) while it is kept, else on the drawn card (400 x 230). */
export function reticleFor(target: string | null, opts: { photo: boolean; card: ExtractedCard | null; drawn: DrawnCard }): Rect | null {
  if (!target) return null;
  if (opts.photo) {
    if (!opts.card) return null;
    const hit = buildCardReview(opts.card, "", target).image.highlight;
    return hit ? regionRect(hit.box) : null;
  }
  return opts.drawn.boxes[target] ?? null;
}

/** The caption under the card, in words (the reticle is aria-hidden). */
export function xrayCaption(label: string | null, photo: boolean, source: CaptureSource = "card_photo"): string {
  if (source === "badge_qr") return label ? `Outlined on the card: "${label}", from the badge QR.` : "Select a detail to see it on the card drawn from the badge QR.";
  if (photo) return label ? `Outlined on the photo: where "${label}" was read.` : "Select a detail to see where it was read on the photo.";
  return label ? `Outlined on the card: where "${label}" was read.` : "Select a detail to see where it was read on the card.";
}

export const PHOTO_PURGE_NOTE = "Unconfirmed card photos are deleted after 7 days.";
export const CONFIRM_NOTE = "The raw card photo is deleted on confirm.";
export const CONFIRM_LABEL = "Confirm card and delete raw photo";
export const BADGE_CONFIRM_NOTE = "No photo was kept: these details came from the badge QR.";
export const BADGE_CONFIRM_LABEL = "Confirm card";

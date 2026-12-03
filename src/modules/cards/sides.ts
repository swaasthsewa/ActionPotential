// Two-sided cards (CR-02 W3-E11, CR2-R43.1; original task 51). Pure: types only, so the phone (the photo layout), the capture
// job (the merge) and the card review share it.
//
// The phone puts the back of a card under its front in one photo: two slots of the same size, front above, back below
// (stitchLayout). The card reader reads that one photo, so each text region's box says which side it is on: its centre above
// TWO_SIDED_SPLIT is the front. card_extract runs once over every region; the fields are then split by side and merged into one
// card by mergeSides, which follows one stated rule:
//
//   1. Phones and emails: every one from both sides, front first; the same number (its digits) or address (lower case) read on
//      both sides is listed once, with the higher confidence.
//   2. Name, job title, organisation, website and address: one value each.
//        * Only one side has it: that side's value.
//        * Both sides have the same value (letters and digits compared, case and spacing ignored): one, the higher confidence.
//        * The name in Latin letters on one side and in Devanagari or Tamil on the other: the same name printed twice. The name is
//          the one in Devanagari or Tamil, kept as written, and the Latin one printed on the card is its Latin form (instead of
//          the App's own transliteration).
//        * Otherwise the front wins, and the back's value is kept in `setAside` so the review shows it and a member can type it
//          in instead.
//   3. Text no field accounts for: from both sides, front first.
// Every field of a two-sided card records its side, so the review says which details came from the back.
import type { CardField, CardFieldName, CardRegion, ExtractedCard, OtherText, RegionBox } from "./index.ts";
import { latinName, scriptOf } from "./script.ts";

export type CardSide = "front" | "back";

/** Where the front ends in a two-sided photo, as a fraction of its height: the back's slot starts here. */
export const TWO_SIDED_SPLIT = 0.5;

/** The side a region is on, by the centre of its box. */
export function sideOf(box: RegionBox): CardSide {
  const y = Number.isFinite(box.y) ? box.y : 0;
  const h = Number.isFinite(box.height) ? box.height : 0;
  return y + h / 2 < TWO_SIDED_SPLIT ? "front" : "back";
}

/** The regions of a two-sided photo, each with its side. */
export function splitRegions(regions: CardRegion[]): { front: CardRegion[]; back: CardRegion[] } {
  return { front: regions.filter((r) => sideOf(r.box) === "front"), back: regions.filter((r) => sideOf(r.box) === "back") };
}

/** A value kept aside because the front's value of the same field won (rule 2). */
export interface SetAside {
  name: CardFieldName;
  value: string;
  side: CardSide;
  regionId: string;
  box: RegionBox;
}

const same = (a: string, b: string): boolean => a.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") === b.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const phoneKey = (v: string): string => v.replace(/\D/g, "").slice(-10);
const emailKey = (v: string): string => v.trim().toLowerCase();
const tag = (f: CardField, side: CardSide): CardField => ({ ...f, side });
const isIndic = (v: string): boolean => {
  const s = scriptOf(v);
  return s === "devanagari" || s === "tamil";
};

/** One list from both sides, front first, each value once (by `key`), keeping the higher confidence. */
function union(front: CardField[], back: CardField[], key: (v: string) => string): CardField[] {
  const out: CardField[] = [];
  for (const f of [...front.map((x) => tag(x, "front")), ...back.map((x) => tag(x, "back"))]) {
    const k = key(f.value);
    const i = out.findIndex((o) => key(o.value) === k && k !== "");
    if (i < 0) out.push(f);
    else if (f.confidence > out[i]!.confidence) out[i] = f;
  }
  return out;
}

const SINGLE = ["name", "title", "organisation", "website", "address"] as const;
type Single = (typeof SINGLE)[number];

/**
 * Merges the front and back of one card (the rule at the top of this file). `nameLatin` is the Latin form of the name: the one
 * printed on the card when rule 2 paired the two scripts, else the App's transliteration (null for a Latin name).
 */
export function mergeSides(cardId: string, front: ExtractedCard, back: ExtractedCard): ExtractedCard {
  const setAside: SetAside[] = [];
  let printedLatin: string | null = null;
  const pick = (key: Single): CardField | null => {
    const f = front[key];
    const b = back[key];
    if (!f && !b) return null;
    if (!b) return tag(f as CardField, "front");
    if (!f) return tag(b, "back");
    if (same(f.value, b.value)) return b.confidence > f.confidence ? tag(b, "back") : tag(f, "front");
    if (key === "name" && isIndic(f.value) !== isIndic(b.value) && (scriptOf(f.value) === "latin" || scriptOf(b.value) === "latin")) {
      const [indic, latin] = isIndic(f.value) ? [tag(f, "front"), b] : [tag(b, "back"), f];
      printedLatin = latin.value.replace(/\s+/g, " ").trim();
      return indic;
    }
    setAside.push({ name: key, value: b.value, side: "back", regionId: b.regionId, box: b.box });
    return tag(f, "front");
  };
  const name = pick("name");
  const merged: ExtractedCard = {
    cardId,
    name,
    title: pick("title"),
    organisation: pick("organisation"),
    phones: union(front.phones, back.phones, phoneKey),
    emails: union(front.emails, back.emails, emailKey),
    website: pick("website"),
    address: pick("address"),
    other: [...front.other.map((o): OtherText => ({ ...o, side: "front" })), ...back.other.map((o): OtherText => ({ ...o, side: "back" }))],
    sides: 2,
    nameLatin: printedLatin ?? latinName(name?.value),
  };
  if (setAside.length > 0) merged.setAside = setAside;
  return merged;
}

// ---------- the photo the phone sends ----------

/** The widest side the phone draws; each side keeps its shape inside a slot at most this wide and this tall. */
export const MAX_SIDE_PIXELS = 1600;

export interface PlacedSide {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where the phone draws the front and the back in the one photo it sends: two slots of the same size, front above, back below
 * (so the split is TWO_SIDED_SPLIT), each side scaled to fit its slot without changing shape and centred in it, the rest
 * white. Whole pixels, at least 1.
 */
export function stitchLayout(front: { width: number; height: number }, back: { width: number; height: number }, max = MAX_SIDE_PIXELS): { width: number; height: number; front: PlacedSide; back: PlacedSide } {
  const dims = (d: { width: number; height: number }) => ({ w: Math.max(1, Math.round(d.width) || 1), h: Math.max(1, Math.round(d.height) || 1) });
  const f = dims(front);
  const b = dims(back);
  const width = Math.min(max, Math.max(f.w, b.w));
  // Each side scaled to the slot's width; the slot is as tall as the taller one, but no taller than `max`.
  const slot = Math.max(1, Math.min(max, Math.max(Math.round((f.h * width) / f.w), Math.round((b.h * width) / b.w))));
  const place = (d: { w: number; h: number }, top: number): PlacedSide => {
    const scale = Math.min(width / d.w, slot / d.h);
    const w = Math.max(1, Math.round(d.w * scale));
    const h = Math.max(1, Math.round(d.h * scale));
    return { x: Math.floor((width - w) / 2), y: top + Math.floor((slot - h) / 2), width: w, height: h };
  };
  return { width, height: slot * 2, front: place(f, 0), back: place(b, slot) };
}

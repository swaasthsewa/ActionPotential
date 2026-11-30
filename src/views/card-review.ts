// View-model for the card review screen (task 21.1, AC-R4.4, AC-R4.5, AC-R34.13). Pure: no I/O, no React.
// The image shows on the left and the fields on the right; the field in focus decides which image region is highlighted.
// UNVERIFIED in a browser: no page uses this yet, so nothing has been rendered.
import type { CardField, CardOutcome, ExtractedCard, RegionBox } from "../modules/cards/index.ts";

/** A field below this confidence is marked for a closer look. */
export const LOW_CONFIDENCE = 0.7;

export interface CardFieldRowView {
  /** Stable id for focus, for example `phone:0`. */
  id: string;
  label: string;
  value: string;
  confidencePercent: number;
  needsCheck: boolean;
  focused: boolean;
  regionId: string;
}

export interface CardHighlightView {
  regionId: string;
  box: RegionBox;
}

export interface CardOtherTextView {
  id: string;
  text: string;
  focused: boolean;
  regionId: string;
}

export interface CardReviewView {
  cardId: string;
  /** Left side. The highlight is null when no field has focus. */
  image: { src: string; alt: string; highlight: CardHighlightView | null };
  /** Right side, in reading order. */
  rows: CardFieldRowView[];
  otherText: CardOtherTextView[];
}

export interface CardProblemView {
  cardId: string;
  sentence: string;
}

export interface CardBatchReviewView {
  sentence: string;
  cards: CardReviewView[];
  problems: CardProblemView[];
}

const LABELS = { name: "Name", title: "Job title", organisation: "Organisation", phone: "Phone number", email: "Email address", website: "Website", address: "Address" } as const;

interface Entry {
  id: string;
  label: string;
  field: CardField;
}

function entries(card: ExtractedCard): Entry[] {
  const out: Entry[] = [];
  const one = (key: "name" | "title" | "organisation" | "website" | "address") => {
    const f = card[key];
    if (f) out.push({ id: `${key}:0`, label: LABELS[key], field: f });
  };
  const many = (key: "phone" | "email", list: CardField[]) => list.forEach((f, i) => out.push({ id: `${key}:${i}`, label: LABELS[key], field: f }));
  one("name");
  one("title");
  one("organisation");
  many("phone", card.phones);
  many("email", card.emails);
  one("website");
  one("address");
  return out;
}

/** Builds the review of one card. `focusId` is a row id (`phone:0`) or an other-text id (`other:1`); an unknown id focuses nothing. */
export function buildCardReview(card: ExtractedCard, imageSrc: string, focusId: string | null = null): CardReviewView {
  const rows = entries(card).map((e): CardFieldRowView => ({
    id: e.id,
    label: e.label,
    value: e.field.value,
    confidencePercent: Math.round(e.field.confidence * 100),
    needsCheck: e.field.confidence < LOW_CONFIDENCE,
    focused: e.id === focusId,
    regionId: e.field.regionId,
  }));
  const otherText = card.other.map((o, i): CardOtherTextView => ({ id: `other:${i}`, text: o.text, focused: `other:${i}` === focusId, regionId: o.regionId }));
  let highlight: CardHighlightView | null = null;
  const hit = entries(card).find((e) => e.id === focusId);
  if (hit) highlight = { regionId: hit.field.regionId, box: hit.field.box };
  else {
    const i = card.other.findIndex((_, k) => `other:${k}` === focusId);
    if (i >= 0) highlight = { regionId: card.other[i]!.regionId, box: card.other[i]!.box };
  }
  return { cardId: card.cardId, image: { src: imageSrc, alt: "The business card photo", highlight }, rows, otherText };
}

const PROBLEMS: Record<Exclude<CardOutcome["status"], "extracted">, string> = {
  unreadable: "We could not read this card. Try a clearer photo, or type the details in.",
  not_a_card: "This photo does not look like a business card.",
  failed: "We could not process this card just now. The other cards were not affected.",
};

/** Builds the review of a batch. Unreadable, non-card and failed cards are listed as problems; the rest are reviewable. */
export function buildBatchReview(outcomes: CardOutcome[], imageSrc: (cardId: string) => string): CardBatchReviewView {
  const cards: CardReviewView[] = [];
  const problems: CardProblemView[] = [];
  for (const o of outcomes) {
    if (o.status === "extracted") cards.push(buildCardReview(o.card, imageSrc(o.cardId)));
    else problems.push({ cardId: o.cardId, sentence: PROBLEMS[o.status] });
  }
  const sentence =
    outcomes.length === 0
      ? "No cards to review."
      : problems.length === 0
        ? `${cards.length} ${cards.length === 1 ? "card" : "cards"} ready to review.`
        : `${cards.length} of ${outcomes.length} ${outcomes.length === 1 ? "card" : "cards"} ready to review. ${problems.length} could not be read.`;
  return { sentence, cards, problems };
}

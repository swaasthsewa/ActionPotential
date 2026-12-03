// Card_Extractor (task 21.1, AC-R4.3, AC-R4.4, AC-R4.5, AC-R34.13).
// extractCards sends each card's region texts to the AI_Gateway purpose `card_extract`, one call per card. A card that is
// unreadable, is not a business card, or whose call is refused is reported and the rest of the batch continues. The text
// of each region comes from the Vision port (not wired here); nothing in this module reads an image or the clock.
// CR-02 W3-E11 (CR2-R43.1): a two-sided card (front above back in one photo, ./sides.ts) is still one card_extract call; its
// fields are split by the side their region is on and merged by the rule in ./sides.ts. A name in Devanagari or Tamil is kept
// as written, with its Latin form in `nameLatin` (./script.ts).
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { GatewayError, type Gateway } from "../../platform/ai-gateway/index.ts";
import { mergeSides, sideOf, type CardSide, type SetAside } from "./sides.ts";
import { latinName } from "./script.ts";

/** Where a region sits on the card image, as fractions of the image width and height (0 to 1). */
export interface RegionBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One region of a card image and the text the reader found in it. */
export interface CardRegion {
  id: string;
  text: string;
  box: RegionBox;
}

export interface CardInput {
  cardId: string;
  regions: CardRegion[];
  /** 2 when the photo holds the front above the back (./sides.ts); absent or 1 for one side. */
  sides?: 1 | 2;
}

export type CardFieldName = "name" | "title" | "organisation" | "phone" | "email" | "website" | "address";

export interface CardField {
  value: string;
  /** 0 to 1, as reported by the model. */
  confidence: number;
  regionId: string;
  box: RegionBox;
  /** On a two-sided card: the side it was read on. */
  side?: CardSide;
}

export interface OtherText {
  text: string;
  regionId: string;
  box: RegionBox;
  side?: CardSide;
}

export interface ExtractedCard {
  cardId: string;
  name: CardField | null;
  title: CardField | null;
  organisation: CardField | null;
  phones: CardField[];
  emails: CardField[];
  website: CardField | null;
  address: CardField | null;
  /** Region text that no field accounts for. */
  other: OtherText[];
  /** 2 for a card read from its front and back (./sides.ts); absent for one side. */
  sides?: 2;
  /**
   * The name in Latin letters when it is written in Devanagari or Tamil: the Latin name printed on the other side of the card,
   * else the App's transliteration (./script.ts). Null or absent for a name in Latin letters.
   */
  nameLatin?: string | null;
  /** On a two-sided card: back values of a field whose front value won (./sides.ts rule 2), shown on the review. */
  setAside?: SetAside[];
}

export type CardOutcome =
  | { cardId: string; status: "extracted"; card: ExtractedCard }
  | { cardId: string; status: "unreadable" }
  | { cardId: string; status: "not_a_card" }
  | { cardId: string; status: "failed"; code: string };

export interface CardBatchResult {
  outcomes: CardOutcome[];
  counts: { extracted: number; unreadable: number; notACard: number; failed: number };
}

interface ModelField {
  name: CardFieldName;
  value: string;
  confidence: number;
  region: string;
}
interface ModelOutput {
  fields: ModelField[];
  unreadable?: boolean;
}

const squash = (s: string): string => s.normalize("NFC").toLowerCase().replace(/[\s\-().,]/g, "");

const FIELD_NAMES: readonly string[] = ["name", "title", "organisation", "phone", "email", "website", "address"];

/** Keeps only fields the model reported well: a known name, a non-empty string value, a region that was sent, a confidence in 0 to 1. */
function validFields(raw: unknown, regionIds: Set<string>): ModelField[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((f): f is ModelField => {
    if (typeof f !== "object" || f === null) return false;
    const m = f as Partial<ModelField>;
    return (
      typeof m.name === "string" && FIELD_NAMES.includes(m.name) &&
      typeof m.value === "string" && m.value.trim() !== "" &&
      typeof m.region === "string" && regionIds.has(m.region) &&
      typeof m.confidence === "number" && m.confidence >= 0 && m.confidence <= 1
    );
  });
}

function build(input: CardInput, fields: ModelField[]): ExtractedCard {
  const boxes = new Map(input.regions.map((r) => [r.id, r.box]));
  const field = (f: ModelField): CardField => ({ value: f.value, confidence: f.confidence, regionId: f.region, box: boxes.get(f.region)! });
  const first = (name: CardFieldName): CardField | null => {
    const f = fields.find((x) => x.name === name);
    return f ? field(f) : null;
  };
  const all = (name: CardFieldName): CardField[] => fields.filter((x) => x.name === name).map(field);
  const covered = fields.map((f) => squash(f.value));
  const other: OtherText[] = input.regions
    .filter((r) => r.text.trim() !== "")
    .filter((r) => {
      const s = squash(r.text);
      // A region is left over when none of the extracted values is in it. A region holding only part of its text as a field still counts as covered.
      return !covered.some((c) => c !== "" && s.includes(c));
    })
    .map((r) => ({ text: r.text.trim(), regionId: r.id, box: r.box }));
  return {
    cardId: input.cardId,
    name: first("name"),
    title: first("title"),
    organisation: first("organisation"),
    phones: all("phone"),
    emails: all("email"),
    website: first("website"),
    address: first("address"),
    other,
  };
}

/** A card with no name, organisation, phone or email is not a business card, whatever else was read from it. */
const looksLikeCard = (c: ExtractedCard): boolean => c.name !== null || c.organisation !== null || c.phones.length > 0 || c.emails.length > 0;

export async function extractCard(gateway: Gateway, input: CardInput, ctx: WorkspaceContext): Promise<CardOutcome> {
  const cardId = input.cardId;
  const readable = input.regions.filter((r) => r.text.trim() !== "");
  if (readable.length === 0) return { cardId, status: "unreadable" };
  const sideOfRegion = new Map(readable.map((r) => [r.id, sideOf(r.box)]));
  let output: ModelOutput;
  try {
    output = await gateway.run<ModelOutput>("card_extract", { sources: readable.map((r) => ({ id: r.id, text: r.text })) }, ctx);
  } catch (e) {
    if (e instanceof GatewayError) return { cardId, status: "failed", code: e.code };
    throw e;
  }
  if (typeof output !== "object" || output === null) return { cardId, status: "failed", code: "invalid_output" };
  if (output.unreadable === true) return { cardId, status: "unreadable" };
  if (!Array.isArray(output.fields)) return { cardId, status: "failed", code: "invalid_output" };
  const fields = validFields(output.fields, new Set(readable.map((r) => r.id)));
  let card: ExtractedCard;
  if (input.sides === 2) {
    // One call read both sides; each side's fields and left-over text are built from its own regions, then merged.
    const on = (side: CardSide) => ({ regions: readable.filter((r) => sideOfRegion.get(r.id) === side), fields: fields.filter((f) => sideOfRegion.get(f.region) === side) });
    const front = on("front");
    const back = on("back");
    card = mergeSides(cardId, build({ cardId, regions: front.regions }, front.fields), build({ cardId, regions: back.regions }, back.fields));
  } else {
    card = build({ cardId, regions: readable }, fields);
    const nameLatin = latinName(card.name?.value);
    if (nameLatin) card.nameLatin = nameLatin;
  }
  if (!looksLikeCard(card)) return { cardId, status: "not_a_card" };
  return { cardId, status: "extracted", card };
}

/** Extracts each card in turn. One card's failure never stops the next. */
export async function extractCards(gateway: Gateway, cards: CardInput[], ctx: WorkspaceContext): Promise<CardBatchResult> {
  const outcomes: CardOutcome[] = [];
  for (const c of cards) outcomes.push(await extractCard(gateway, c, ctx));
  const n = (s: CardOutcome["status"]): number => outcomes.filter((o) => o.status === s).length;
  return { outcomes, counts: { extracted: n("extracted"), unreadable: n("unreadable"), notACard: n("not_a_card"), failed: n("failed") } };
}

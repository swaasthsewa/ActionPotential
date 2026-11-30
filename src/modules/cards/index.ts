// Card_Extractor (task 21.1, AC-R4.3, AC-R4.4, AC-R4.5, AC-R34.13).
// extractCards sends each card's region texts to the AI_Gateway purpose `card_extract`, one call per card. A card that is
// unreadable, is not a business card, or whose call is refused is reported and the rest of the batch continues. The text
// of each region comes from the Vision port (not wired here); nothing in this module reads an image or the clock.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { GatewayError, type Gateway } from "../../platform/ai-gateway/index.ts";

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
}

export type CardFieldName = "name" | "title" | "organisation" | "phone" | "email" | "website" | "address";

export interface CardField {
  value: string;
  /** 0 to 1, as reported by the model. */
  confidence: number;
  regionId: string;
  box: RegionBox;
}

export interface OtherText {
  text: string;
  regionId: string;
  box: RegionBox;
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

const squash = (s: string): string => s.toLowerCase().replace(/[\s\-().,]/g, "");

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
  const card = build({ cardId, regions: readable }, validFields(output.fields, new Set(readable.map((r) => r.id))));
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

// Pending identity matches from every path outside imports (CR-02 W3-C8; CR2-R34.1, CR2-R20.2, CR2-P8; CR1-R50.1, CR-S05,
// owner decision OD-A = A). Pure: no I/O. The Postgres side is ./pending-match-pg.ts.
// A quick lead, a booth form, a booth handshake answer or a card whose email or phone someone already holds never joins that
// person on its own. The details arrive as a new person; the details someone else holds stay with them; and a pending match
// (a `pending_match` fact on the new person and an open review item) waits on /review until a person decides "Same person" or
// "Keep as two people". Nothing is added to the existing person and their status never changes before that decision.
// Rules by path:
//   * quick lead (src/modules/people/manual-pg.ts): an email, a phone, or the same name at the same organisation; no basis;
//   * booth form and handshake answer: an email or a phone; the visitor's own answers (self_qr receipts) are recorded on the new
//     person, because the visitor made them, and they are the only basis that may later make a withdrawn person active again;
//   * card: an email or a phone; no basis and no follow-up while it waits, as for a quick lead (a card's basis is recorded by
//     staff, not by the person, so it never re-activates anyone);
//   * guardian form: the student under 18 gives only a name and the guardian's contact, which is never stored as an identity
//     (CR2-P5), so there is nothing to match and nobody existing is touched.
import type { ManualMatchKind, PossibleMatch } from "./manual-match.ts";

/** Where the new person came from; the review row's words and the audit rows name it. */
export const PENDING_VIAS = ["quick_lead", "visitor_form", "handshake", "card_capture"] as const;
export type PendingVia = (typeof PENDING_VIAS)[number];

/** review_items.import_ref of every pending match from outside imports; review_items.source_ref is `manual:<new person id>`. */
export const PENDING_REVIEW_REF = "manual";
/** facts.kind of the record behind a pending match. */
export const PENDING_FACT_KIND = "pending_match";

/** The fixed review_items.detail of each path (never the visitor's words). */
export const PENDING_DETAIL: Record<PendingVia, string> = {
  quick_lead: "Added by hand with details that someone already in your people has.",
  visitor_form: "Sent the booth form with details that someone already in your people has.",
  handshake: "Answered the booth handshake with details that someone already in your people has.",
  card_capture: "A card with details that someone already in your people has.",
};

/** facts.value of a pending match (jsonb). Ids, kinds and fixed codes only: no name, number or address. */
export interface PendingMatchValue {
  matchedPersonId: string;
  kinds: ManualMatchKind[];
  /** The consent method chosen or used: a quick lead's drawer choice, "self_qr" for a form, the card's answer. */
  consentMethod: string;
  enteredBy: string;
  /** Absent on quick leads made before W3-C8, which read as "quick_lead". */
  via?: PendingVia;
}

export const pendingViaOf = (v: unknown): PendingVia => ((PENDING_VIAS as readonly unknown[]).includes(v) ? (v as PendingVia) : "quick_lead");

/** The kinds a public path (form, handshake, card) matches on: an email or a phone only (CR2-R34.1). */
export const CONTACT_KINDS: readonly ManualMatchKind[] = ["email", "phone"];

/** The matches a public path acts on: those with an email or a phone in common, each keeping only those kinds. */
export function contactMatches(matches: readonly PossibleMatch[]): PossibleMatch[] {
  return matches
    .map((m) => ({ ...m, kinds: m.kinds.filter((k) => CONTACT_KINDS.includes(k)) }))
    .filter((m) => m.kinds.length > 0);
}

/** One contact detail the visitor or the card gave, normalised (E.164 phone, lowercase email). */
export interface ContactDetail {
  kind: "email" | "phone";
  value: string;
}

export const contactDetails = (p: { email: string | null; phone: string | null }): ContactDetail[] => [
  ...(p.email ? [{ kind: "email" as const, value: p.email }] : []),
  ...(p.phone ? [{ kind: "phone" as const, value: p.phone }] : []),
];

/**
 * The handshake's split of the visitor's details (CR2-R23.2 with CR2-R34.1): those the capture's person already holds, those no
 * one holds (they join the capture's person, the person the rep's code named), and those someone else holds (held back: they
 * stay with that person and make a pending match). `holders` maps `kind:value` to the person who holds it.
 */
export function splitForHandshake(capturePerson: string, details: readonly ContactDetail[], holders: ReadonlyMap<string, string>): { own: ContactDetail[]; free: ContactDetail[]; held: (ContactDetail & { holder: string })[] } {
  const out = { own: [] as ContactDetail[], free: [] as ContactDetail[], held: [] as (ContactDetail & { holder: string })[] };
  for (const d of details) {
    const holder = holders.get(`${d.kind}:${d.value}`);
    if (holder === undefined) out.free.push(d);
    else if (holder === capturePerson) out.own.push(d);
    else out.held.push({ ...d, holder });
  }
  return out;
}

/** The held details as possible matches, one per holder, email before phone, then by person id. */
export function heldAsMatches(held: readonly (ContactDetail & { holder: string })[], holders: ReadonlyMap<string, { name: string | null; status: "active" | "withdrawn" }>): PossibleMatch[] {
  const byPerson = new Map<string, PossibleMatch>();
  for (const h of held) {
    const who = holders.get(h.holder);
    const prev = byPerson.get(h.holder);
    const kinds = [...new Set([...(prev?.kinds ?? []), h.kind])].sort((a, b) => CONTACT_KINDS.indexOf(a) - CONTACT_KINDS.indexOf(b));
    byPerson.set(h.holder, { personId: h.holder, name: who?.name ?? null, status: who?.status ?? "active", kinds });
  }
  return [...byPerson.values()].sort((a, b) => CONTACT_KINDS.indexOf(a.kinds[0]) - CONTACT_KINDS.indexOf(b.kinds[0]) || (a.personId < b.personId ? -1 : a.personId > b.personId ? 1 : 0));
}

/**
 * What a reviewer's "Same person" does to the existing person's status (CR-S05: re-activate only through a fresh self-made
 * consent). A withdrawn person becomes active only when the new person holds a live self_qr receipt (the visitor's own answer
 * on the booth form or the handshake) and the existing person is not marked as under 18; otherwise the status is kept.
 */
export function statusAfterSamePerson(existing: { status: "active" | "withdrawn"; minor: boolean }, addedHasLiveSelfConsent: boolean): "active" | "withdrawn" {
  if (existing.status === "active") return "active";
  return addedHasLiveSelfConsent && !existing.minor ? "active" : "withdrawn";
}

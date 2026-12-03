// "Save our contact" on the booth form (CR-02 W2-E7; CR2-R23.1, CR2-R23.3; design "Handshake QR"): the visitor who scanned the
// rep's QR (or the booth QR) can save the business's contact card from the form's page, before or after they answer.
// The visitor is not signed in, so the card is served on the booth form's public path, /c/e/<event token>/contact (the route
// is zone ZF's app/c/e/[eventToken]/contact/route.ts; it calls contactCardResponse here). It is keyed by the event's own
// Booth_QR token, never by the single-use handshake token, so it still works after the visitor has answered.
// What the card holds: the workspace's business name (FN and ORG, shown on the form already), the business's own phone numbers
// and email addresses from /admin Business details (ownIdentifiers, src/ops/contracts.ts: the numbers a draft may state to
// anyone), at most two of each, and a note naming the event. Never a member's own phone or email, the grievance contact (which
// the form shows for its own purpose), the GSTIN or a product code. With no business phone and no email there is no card, and
// the form shows no link.
import { hashToken } from "../platform/security/tokens.ts";
import { buildVCard, vcardFileName } from "../modules/cards/vcard.ts";
import type { EventContext, PublicResolver } from "./public-consent.ts";

export const CONTACT_CARD_LINK = "Save our contact";
export const CONTACT_CARD_HINT = "A contact card with our business phone and email. Your phone asks before it saves anything.";
/** At most this many business phones and this many business emails go on the card. */
export const CONTACT_CARD_MAX = 2;

/** The card's path on the booth form's public prefix. */
export const contactCardPath = (eventToken: string): string => `/c/e/${encodeURIComponent(eventToken)}/contact`;

export interface BoothContact {
  businessName: string;
  eventName: string;
  /** The business's own phones (E.164) and emails, in the owner's order. */
  phones: readonly string[];
  emails: readonly string[];
}

export interface ContactCard {
  fileName: string;
  body: string;
}

/** The business's card, or null when it has no phone and no email to put on it. */
export function boothContactCard(c: BoothContact): ContactCard | null {
  const phones = c.phones.filter((p) => p.trim() !== "").slice(0, CONTACT_CARD_MAX);
  const emails = c.emails.filter((e) => e.trim() !== "").slice(0, CONTACT_CARD_MAX);
  const name = c.businessName.trim();
  if (name === "" || (phones.length === 0 && emails.length === 0)) return null;
  const event = c.eventName.trim();
  return {
    fileName: vcardFileName(name),
    body: buildVCard({ formattedName: name, organisation: name, phones, emails, note: event === "" ? null : `You met us at ${event}.`, company: true }),
  };
}

export interface ContactCardDeps {
  resolver: PublicResolver;
  loadEvent(workspaceId: string, eventId: string): Promise<EventContext | null>;
  /** ownIdentifiers (src/ops/contracts.ts): the business's own phones and emails. */
  own(workspaceId: string): Promise<{ phones: readonly string[]; emails: readonly string[] }>;
}

/** The card for the booth form behind `eventToken`, or null for an unknown token or a business with no phone and no email. */
export async function loadContactCard(deps: ContactCardDeps, eventToken: string): Promise<ContactCard | null> {
  // The same length rule as the booth form's own lookup (src/views/public-consent.ts).
  if (typeof eventToken !== "string" || eventToken.length < 16 || eventToken.length > 64) return null;
  const hit = await deps.resolver.resolve("visitor_form", hashToken(eventToken));
  if (!hit) return null;
  const ec = await deps.loadEvent(hit.workspaceId, hit.targetId);
  if (!ec) return null;
  const own = await deps.own(hit.workspaceId);
  return boothContactCard({ businessName: ec.business.name, eventName: ec.event.name, phones: own.phones, emails: own.emails });
}

const NO_CARD = "There is no contact card for this booth.";

/**
 * The route's answer: the card as text/vcard (a download named after the business), or a plain 404. Never cached, as the
 * owner can change the business details at any time.
 */
export function contactCardResponse(card: ContactCard | null): Response {
  if (!card) return new Response(NO_CARD, { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  return new Response(card.body, {
    status: 200,
    headers: {
      "Content-Type": "text/vcard; charset=utf-8",
      "Content-Disposition": `attachment; filename="${card.fileName}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

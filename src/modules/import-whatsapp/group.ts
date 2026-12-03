// WhatsApp group chats (CR-02 W3-G7; CR2-R44.1; decision D7). Pure: no network, no clock, no environment.
//
// A WhatsApp export is a group chat when more than two people wrote in it. The import then asks who the user is and which of
// the others are buyers. Only the buyers become people: one person per chosen participant, each with Source_Items of their
// own (see groupMessagesFor), and no basis is recorded from a group (compliance.md: "Imported group chat: none").
// The business's own numbers, addresses and name (Own_Identifiers, and the workspace's name) are never offered as buyers, and
// their lines are left out of every buyer's windows, so the business never becomes a person.
import { normaliseEmail, normalisePhone } from "../identity/index.ts";
import type { ParsedMessage } from "./index.ts";

/** What counts as the business itself: Own_Identifiers (src/ops/contracts.ts) and the workspace's name. */
export interface OwnParticipants {
  /** E.164 numbers (OwnIdentifiers.phones). */
  phones: readonly string[];
  /** Lower-case addresses (OwnIdentifiers.emails). */
  emails: readonly string[];
  /** The business's names as written (workspaces.name). Compared folded: case, spacing and invisible marks ignored. */
  names?: readonly string[];
}

export const NO_OWN: OwnParticipants = { phones: [], emails: [], names: [] };

/** A group import takes at most this many buyers at a time; each buyer's windows hold the user's lines again. */
export const MAX_GROUP_BUYERS = 50;

// Bidi marks, zero-width characters and no-break spaces that WhatsApp puts around a number it shows instead of a name.
const MARKS = /[\u00A0\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

const foldName = (s: string): string => s.normalize("NFKC").replace(MARKS, " ").trim().replace(/\s+/g, " ").toLowerCase();

/** A sender label with WhatsApp's invisible marks taken out, as a number or address is compared. */
export const plainLabel = (label: string): string => label.replace(MARKS, " ").trim().replace(/\s+/g, " ");

/** True when a participant is the business itself: one of its own numbers, addresses or names. */
export function isOwnParticipant(label: string, own: OwnParticipants | null | undefined): boolean {
  if (!own) return false;
  const plain = plainLabel(label);
  const phone = normalisePhone(plain);
  if (phone !== null && own.phones.includes(phone)) return true;
  const email = normaliseEmail(plain);
  if (email !== null && own.emails.map((e) => e.toLowerCase()).includes(email)) return true;
  const folded = foldName(label);
  return folded !== "" && (own.names ?? []).some((n) => foldName(n) === folded);
}

/**
 * The buyers of an answer: each chosen name once, in the order the participants first wrote, keeping only names that are
 * participants, are not the user and are not the business's own. Anything else in the answer is dropped.
 */
export function chosenBuyers(participants: readonly string[], me: string, chosen: readonly string[], own: OwnParticipants | null | undefined): string[] {
  const wanted = new Set(chosen);
  return participants.filter((p) => p !== me && wanted.has(p) && !isOwnParticipant(p, own));
}

/**
 * The messages one buyer's Source_Items hold: the buyer's own lines and the user's lines, in order. Other participants' lines
 * (other buyers, people not chosen, the business's other numbers) are left out, so a fact taken from these windows can only
 * be about the buyer or said to them in the group, and nobody else in the group becomes a person through them.
 */
export function groupMessagesFor(messages: readonly ParsedMessage[], me: string, buyer: string): ParsedMessage[] {
  return messages.filter((m) => m.sender === me || m.sender === buyer);
}

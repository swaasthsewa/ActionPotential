// Add a person by hand: the quick lead's rules (CR-02 W2-C4; CR2-R2.4, CR2-R20.1, CR2-R20.2, CR2-P8). Pure, plus the
// configure-once-per-process seam the contract calls (as configureReminders and configureKeyBundle do).
//   * parseManualPerson checks the input at the trust boundary and normalises it; a refusal is a fixed code.
//   * A process wires the service once with configureManualPeople (the Web process: createPgManualPeople on workspaceClient(),
//     src/web-data.ts); createPersonManual in contracts.ts calls it.
//   * The contract takes only (input, ctx), so the member who added the person rides beside the context: enteredBy(ctx, id),
//     as the reminder contract's actingAs does. Recording a basis needs that member (the receipt's captured_by).
// Consent: staff_verbal and card_given record a basis as a card capture does (one receipt per channel given); ask_via_qr
// records nothing until the visitor submits the booth form. With a possible match nothing is recorded at all, so a person
// who withdrew is never made reachable again through a new record.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { normaliseManualIdentity, type ManualIdentity } from "../identity/manual-match.ts";
// Types only from the contract, so the two files do not import each other at run time.
import type { ManualConsentMethod, ManualPersonInput, ManualPersonResult } from "./contracts.ts";

export const NAME_MAX = 120;
export const ORGANISATION_MAX = 120;
export const NOTE_MAX = 1000;
/** The largest quote taken: ₹100 crore, in paise. */
export const QUOTE_MAX_MINOR = 1_000_000_000 * 100;
/** The notice version a receipt made from a quick lead names (the default of an event without its own). */
export const MANUAL_NOTICE_VERSION = "v1";
const METHODS: readonly ManualConsentMethod[] = ["staff_verbal", "card_given", "ask_via_qr"];

export const MANUAL_REFUSALS = [
  "name_missing",
  "name_long",
  "contact_missing",
  "phone_invalid",
  "email_invalid",
  "organisation_long",
  "quote_invalid",
  "note_long",
  "method_invalid",
  "no_member",
] as const;
export type ManualRefusal = (typeof MANUAL_REFUSALS)[number];

/** Thrown by createPersonManual for input it does not take. Nothing is stored. */
export class ManualPersonRefused extends Error {
  readonly code: ManualRefusal;
  constructor(code: ManualRefusal) {
    super(`the person was not added: ${code}`);
    this.name = "ManualPersonRefused";
    this.code = code;
  }
}

export interface ParsedManualPerson {
  identity: ManualIdentity;
  quoteMinor: number | null;
  note: string | null;
  consentMethod: ManualConsentMethod;
}

// Control characters other than tab and newline are never stored.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** The input checked and normalised, or the first refusal. */
export function parseManualPerson(input: ManualPersonInput): { ok: true; value: ParsedManualPerson } | { ok: false; code: ManualRefusal } {
  const fail = (code: ManualRefusal) => ({ ok: false as const, code });
  const name = typeof input.name === "string" ? input.name.replace(/\s+/g, " ").trim() : "";
  if (name === "" || CONTROL.test(name)) return fail("name_missing");
  if (name.length > NAME_MAX) return fail("name_long");
  const phone = typeof input.phone === "string" && input.phone.trim() !== "" ? input.phone.trim() : null;
  const email = typeof input.email === "string" && input.email.trim() !== "" ? input.email.trim() : null;
  if (!phone && !email) return fail("contact_missing");
  const org = typeof input.organisation === "string" ? input.organisation.replace(/\s+/g, " ").trim() : "";
  if (org.length > ORGANISATION_MAX || CONTROL.test(org)) return fail("organisation_long");
  const identity = normaliseManualIdentity({ name, organisation: org, email, phone });
  if (!identity) return fail(email && !normaliseManualIdentity({ name, email }) ? "email_invalid" : "phone_invalid");
  let quoteMinor: number | null = null;
  if (input.quoteMinor !== undefined && input.quoteMinor !== null) {
    if (!Number.isSafeInteger(input.quoteMinor) || input.quoteMinor < 0 || input.quoteMinor > QUOTE_MAX_MINOR) return fail("quote_invalid");
    quoteMinor = input.quoteMinor === 0 ? null : input.quoteMinor;
  }
  const rawNote = typeof input.note === "string" ? input.note.replace(/\r\n?/g, "\n").trim() : "";
  if (rawNote.length > NOTE_MAX || CONTROL.test(rawNote)) return fail("note_long");
  if (!METHODS.includes(input.consentMethod)) return fail("method_invalid");
  return { ok: true, value: { identity, quoteMinor, note: rawNote === "" ? null : rawNote, consentMethod: input.consentMethod } };
}

// ─── Who added the person ───

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const members = new WeakMap<object, string>();

/** A copy of `ctx` that names the member who added the person (members.id). Anything that is not a member id is ignored. */
export function enteredBy<C extends WorkspaceContext>(ctx: C, memberId: string): C {
  const copy = { ...ctx };
  if (typeof memberId === "string" && UUID.test(memberId)) members.set(copy, memberId.toLowerCase());
  return copy;
}

/** The member enteredBy attached to this context, or null. */
export const entererOf = (ctx: WorkspaceContext): string | null => members.get(ctx) ?? null;

// ─── The service a process wires ───

export type ManualPeopleService = (input: ManualPersonInput, ctx: WorkspaceContext) => Promise<ManualPersonResult>;

/** Thrown by createPersonManual before configureManualPeople has run in this process. */
export class ManualPeopleNotConfigured extends Error {
  constructor() {
    super("adding people by hand is not configured in this process: call configureManualPeople first (src/modules/people/manual.ts)");
    this.name = "ManualPeopleNotConfigured";
  }
}

type Factory = () => ManualPeopleService | Promise<ManualPeopleService>;
let factory: Factory | null = null;

/** Sets the service createPersonManual uses (the Web process: createPgManualPeople on workspaceClient()). Null clears it. */
export function configureManualPeople(f: Factory | null): void {
  factory = f;
}

/** The configured service, for contracts.ts. */
export async function manualPeopleService(): Promise<ManualPeopleService> {
  if (!factory) throw new ManualPeopleNotConfigured();
  return factory();
}

// Guardian_Requests (CR-01 task 44.1, original task 42.2; CR1-R46.1, AC-R12.9, AC-R38.2 to AC-R38.5, AC-R38.9, PRD 10.3).
// Pure: the rules and the store port. The Postgres store is ./pg-store.ts; the pages and actions are src/views/guardian.ts.
//
// A person marked as under 18 gets one Guardian_Request: the guardian's phone or email (which the student gives) and a link
// `/c/g/<token>`, valid for 14 days. The App sends nothing: the link is shown to the student to forward and to staff, who may
// hand it over through their own WhatsApp or mail app. The guardian confirms with their name and their relation to the
// student, which records a guardian_link receipt for admissions follow-ups only (AC-R38.5). An expired link is refused and the
// request is marked expired (AC-R38.9).
//
// The token is derived (HMAC-SHA-256 of the request id under the master key, cut to 128 bits), as the Booth_QR's is
// (src/views/events.ts eventToken), so staff can copy the same link again later while only its hash is stored.
import { createHmac, randomBytes } from "node:crypto";
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { hashToken } from "../../platform/security/tokens.ts";
import { fieldHash } from "../consent/receipt/index.ts";
import type { Channel } from "../consent/types.ts";
import { normaliseEmail, normalisePhone } from "../identity/index.ts";

export const GUARDIAN_LINK_DAYS = 14;
const DAY_MS = 86_400_000;

export const GUARDIAN_STATUSES = ["pending", "confirmed", "expired"] as const;
export type GuardianStatus = (typeof GUARDIAN_STATUSES)[number];
/** The badge detail of "Minor · guardian request" (CR1-R46.2). */
export const GUARDIAN_STATUS_WORDS: Record<GuardianStatus, string> = { pending: "pending", confirmed: "confirmed", expired: "expired" };

/** Who confirms. Fixed values, so the receipt's `guardian.relation` is never free text. */
export const GUARDIAN_RELATIONS = ["parent", "legal_guardian", "other_family"] as const;
export type GuardianRelation = (typeof GUARDIAN_RELATIONS)[number];
export const RELATION_LABELS: Record<GuardianRelation, string> = {
  parent: "Parent",
  legal_guardian: "Legal guardian",
  other_family: "Another adult in the family who is responsible for them",
};
export const isRelation = (v: unknown): v is GuardianRelation => typeof v === "string" && (GUARDIAN_RELATIONS as readonly string[]).includes(v);

export const GUARDIAN_NAME_MAX = 200;
export const GUARDIAN_CONTACT_MAX = 254;

export interface GuardianContact {
  kind: "phone" | "email";
  /** E.164 for a phone, lowercase for an email (as identities hold them). */
  value: string;
}

/** A phone number with its country code or an email address; anything else is null. */
export function parseGuardianContact(raw: unknown): GuardianContact | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (s === "" || s.length > GUARDIAN_CONTACT_MAX) return null;
  if (s.includes("@")) {
    const email = normaliseEmail(s);
    return email ? { kind: "email", value: email } : null;
  }
  const phone = normalisePhone(s);
  return phone ? { kind: "phone", value: phone } : null;
}

/** The channel a guardian's receipt covers: WhatsApp for a phone, email for an email. */
export const channelOf = (c: Pick<GuardianContact, "kind">): Channel => (c.kind === "email" ? "email" : "whatsapp");

/** Shows enough of the contact for the guardian or staff to recognise it: "+91 ••••• ••012", "k•••@patel-family.example.com". */
export function maskContact(c: GuardianContact): string {
  if (c.kind === "email") {
    const [user, domain] = c.value.split("@");
    return `${(user ?? "").slice(0, 1)}•••@${domain ?? ""}`;
  }
  return `${c.value.slice(0, 3)} ••••• ••${c.value.slice(-3)}`;
}

/** The salted hash a request keeps of the contact, the same construction as a receipt's personal fields (AC-R37.2). */
export function contactDigest(c: GuardianContact, random: (n: number) => Buffer = randomBytes): { salt: Buffer; hash: Buffer } {
  const salt = random(16);
  return { salt, hash: Buffer.from(fieldHash(salt.toString("hex"), c.value), "hex") };
}

export function guardianToken(masterKey: string, workspaceId: string, requestId: string): { token: string; hash: Buffer } {
  const token = createHmac("sha256", masterKey).update(`guardian-token:v1:${workspaceId}:${requestId}`).digest().subarray(0, 16).toString("base64url");
  return { token, hash: hashToken(token) };
}

export const guardianPath = (token: string): string => `/c/g/${encodeURIComponent(token)}`;
export const guardianUrl = (baseUrl: string, token: string): string => `${baseUrl.replace(/\/+$/, "")}${guardianPath(token)}`;
export { isGuardianLink } from "../../views/guardian-link.ts";

export const expiryOf = (createdAt: Date): Date => new Date(createdAt.getTime() + GUARDIAN_LINK_DAYS * DAY_MS);

export interface GuardianRequest {
  id: string;
  workspaceId: string;
  personId: string;
  eventId: string | null;
  /** ISO times on the workspace Clock. */
  createdAt: string;
  expiresAt: string;
  /** The stored status. Use effectiveStatus to read it: a pending request past its expiry is expired. */
  status: GuardianStatus;
  confirmedAt: string | null;
  receiptId: string | null;
  /** Null once erase_person ran. */
  contact: GuardianContact | null;
  /** Who confirmed, once confirmed: the name (null once erase_person ran) and the relation. */
  guardian: { name: string | null; relation: GuardianRelation } | null;
  /**
   * CR2-R25.1 (W2-F3, 0041): the channel of the guardian's sealed hand-over contact, set with the confirmation; null before it,
   * for a confirmation made before 0041, and once erase_person ran. The contact itself is read only by guardianHandoverContact.
   */
  handoverChannel: Channel | null;
}

/** The status as of `at`: a pending request at or after its expiry is expired (AC-R38.9), even before anyone marks it. */
export function effectiveStatus(r: Pick<GuardianRequest, "status" | "expiresAt">, at: Date): GuardianStatus {
  if (r.status !== "pending") return r.status;
  const end = Date.parse(r.expiresAt);
  return Number.isNaN(end) || at.getTime() >= end ? "expired" : "pending";
}

export interface NewGuardianRequest {
  personId: string;
  eventId: string | null;
  contact: GuardianContact;
  /** Who made it, for created_by and the audit row: `person:<id>` (the student on the form) or a member id. */
  actor: string;
}

/**
 * Port for guardian requests. Every write joins the caller's workspace transaction and writes its masked audit row there.
 * Times come from the workspace Clock (`ctx`).
 */
export interface GuardianStore {
  /**
   * The Visitor_Form at a college fair, answered "no" (AC-R38.2): the person with their name only and minor_flag set (no
   * identity, organisation or receipt), and their pending request with its token.
   */
  createMinor(workspaceId: string, input: { name: string; eventId: string; contact: GuardianContact }, ctx: WorkspaceContext): Promise<{ personId: string; request: GuardianRequest; token: string }>;
  /**
   * A new pending request for a person already marked as under 18 (staff, or the capture job). Refused when the person is not
   * an active minor or still has a pending request that has not expired; a pending one past its expiry is marked expired first.
   */
  create(workspaceId: string, input: NewGuardianRequest, ctx: WorkspaceContext): Promise<{ request: GuardianRequest; token: string }>;
  get(workspaceId: string, id: string): Promise<GuardianRequest | null>;
  /** The person's newest request, or null. */
  latestFor(workspaceId: string, personId: string): Promise<GuardianRequest | null>;
  /** The newest request's status (effectiveStatus at `ctx`'s time) per person, for the board, revival and the person page. */
  statusFor(workspaceId: string, personIds: readonly string[], ctx: WorkspaceContext): Promise<Map<string, GuardianStatus>>;
  /** pending -> expired with an audit row; false when it was no longer pending. */
  markExpired(workspaceId: string, id: string, actor: string, ctx: WorkspaceContext): Promise<boolean>;
  /**
   * pending -> confirmed with the receipt, who confirmed and the guardian's sealed hand-over contact (CR2-R25.1, 0041), only
   * before the expiry; false otherwise.
   */
  markConfirmed(
    workspaceId: string,
    id: string,
    confirmation: { receiptId: string; guardianName: string; relation: GuardianRelation; handover: { channel: Channel; valueEnc: string } },
    actor: string,
    ctx: WorkspaceContext,
  ): Promise<boolean>;
}

/** Why a request cannot be made (fixed codes for the staff form's ?error=). */
export const GUARDIAN_CREATE_ERRORS = {
  contact: "Enter the guardian's phone number with the country code, or their email address.",
  not_minor: "This person is not marked as under 18, so no guardian request is needed.",
  not_active: "This person withdrew or was erased, so no guardian request can be made.",
  pending: "A guardian link is already waiting for this person. Copy it instead of making a new one.",
  unavailable: "The guardian request could not be made right now. Try again.",
} as const;
export type GuardianCreateError = keyof typeof GUARDIAN_CREATE_ERRORS;

export class GuardianRequestError extends Error {
  readonly code: GuardianCreateError;
  constructor(code: GuardianCreateError) {
    super(GUARDIAN_CREATE_ERRORS[code]);
    this.name = "GuardianRequestError";
    this.code = code;
  }
}

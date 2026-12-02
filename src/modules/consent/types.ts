// Shared consent types (AC-R12.1, AC-R36, AC-R37). Hashes and signatures are lowercase hex in the domain;
// the Postgres store maps them to bytea.
export type ConsentPurpose = "follow_up" | "marketing_email" | "marketing_whatsapp" | "event_updates" | "admissions_updates";
export type Channel = "email" | "whatsapp";
export type Basis = "consent" | "voluntary_provision";
/** `guardian_link`: a parent or guardian confirmed through their Guardian_Request link (AC-R38.4). */
export type Method = "self_qr" | "card_given" | "staff_verbal" | "import_existing_conversation" | "guardian_link";

/** Personal values of a receipt. Each is stored only as a salted hash on the receipt (AC-R37.2). */
export type PersonalFields = Record<string, string>;

export interface ReceiptInput {
  workspaceId: string;
  personId: string;
  purpose: ConsentPurpose;
  channel: Channel;
  basis: Basis;
  method: Method;
  noticeVersion: string;
  capturedBy?: string | null;
  capturedAt: Date;
  evidenceRef?: string | null;
  /** Guardian details, if any. Personal, so it is hashed like the other personal fields (AC-R37.12). */
  guardian?: PersonalFields | null;
  personal: PersonalFields;
}

export interface SignedReceipt {
  id: string;
  workspaceId: string;
  personId: string;
  purpose: ConsentPurpose;
  channel: Channel;
  basis: Basis;
  method: Method;
  noticeVersion: string;
  capturedBy: string | null;
  capturedAt: string;
  evidenceRef: string | null;
  fieldHashes: Record<string, string>;
  fieldSalts: Record<string, string> | null;
  payloadDigest: string;
  keyId: string;
  signature: string;
}

/** `erased`: the receipt's personal fields and salts were deleted by erase_person (AC-R40.6); it also ends the grant. */
export type EventKind = "granted" | "withdrawn" | "erased";

export interface ConsentEvent {
  id: string;
  workspaceId: string;
  receiptId: string;
  seq: number;
  kind: EventKind;
  at: string;
  actor: string;
  payloadDigest: string;
  prevHash: string;
  hash: string;
}

/** A signed Ledger_Checkpoint of the chain head (AC-R12.8): the signature covers checkpointDigest(seq, headHash, at, keyId). */
export interface LedgerCheckpoint {
  id: string;
  workspaceId: string;
  seq: number;
  headHash: string;
  at: string;
  keyId: string;
  signature: string;
}

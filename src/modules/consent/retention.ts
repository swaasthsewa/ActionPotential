// The retention table of AC-R40 (original spec, Requirement 46), as constants (CR-01 task 27.1, CR1-R35.3). Pure.
// The Audit lens on the Person page states these windows; the retention job (src/platform/jobs/retention.ts, CR-02 W3-L8) reads
// the same table, so the words on the page and the job cannot disagree. Days are calendar days; "while the basis is valid" has
// no fixed end.

export type RetainedData = "raw_files" | "card_photos" | "source_text" | "people" | "consent" | "audit_log";

export interface RetentionRule {
  data: RetainedData;
  /** What is kept, in plain words. */
  label: string;
  /** The window in plain words, as the Audit lens shows it. */
  window: string;
  /** Days kept after the start event, or null when the end depends on the basis. */
  days: number | null;
  note: string;
  /** Where the rule comes from. */
  ref: string;
}

/** Days after which an unconfirmed card photo is deleted (OD-H = A). */
export const CARD_PHOTO_DAYS = 7;
/** Days a withdrawn person's data is kept before deletion, without a legal hold. */
export const WITHDRAWN_GRACE_DAYS = 30;

export const RETENTION: Readonly<Record<RetainedData, RetentionRule>> = {
  raw_files: {
    data: "raw_files",
    label: "Uploaded raw files (chat, mailbox, images, audio)",
    window: "7 days after processing",
    days: 7,
    note: "The user may choose to keep them for 90 days.",
    ref: "AC-R40.1",
  },
  card_photos: {
    data: "card_photos",
    label: "Unconfirmed card photos",
    window: "7 days after capture, or at once when the card is confirmed",
    days: CARD_PHOTO_DAYS,
    note: "The read text and its regions are kept; only the photo is deleted.",
    ref: "CR1-R34.4",
  },
  source_text: {
    data: "source_text",
    label: "Source item text",
    window: "365 days",
    days: 365,
    note: "Redacted at expiry; facts keep their evidence pointer only.",
    ref: "AC-R40.2",
  },
  people: {
    data: "people",
    label: "People, facts and interactions",
    window: "While the basis is valid, plus 365 days",
    days: null,
    note: "Deleted 30 days after a withdrawal, or 365 days after a clear no with no new consent since, unless the user records a legal hold reason.",
    ref: "AC-R40.3",
  },
  consent: {
    data: "consent",
    label: "Consent receipts and events",
    window: "7 years (proof of compliance)",
    days: 7 * 365,
    note: "Personal fields and salts are deleted at erasure; field hashes, digest and signature are kept.",
    ref: "AC-R40.5",
  },
  audit_log: {
    data: "audit_log",
    label: "Audit log",
    window: "2 years",
    days: 2 * 365,
    note: "Personal fields are masked when each row is written.",
    ref: "AC-R33.9",
  },
};

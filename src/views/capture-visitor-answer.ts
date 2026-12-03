// The visitor's own answer on /captures/[id] (CR-02 W2-E7; CR2-R23.1, CR2-R23.2, CR2-P6): after the visitor scanned the rep's
// QR for this card and answered on their own phone, the card's page says when, which receipts were recorded with this card,
// and which drafts their answer made (origin visitor_qr), with a link to the Approval desk. Pure: the read is
// captureVisitorAnswer in src/modules/capture/handshake-pg.ts. It names purposes and channels only, never the visitor's details.
import type { VisitorAnswer } from "../modules/capture/handshake-pg.ts";
import { PURPOSE_LABELS } from "./approvals.ts";
import { safeTimeZone, zonedDateTime } from "./zoned-time.ts";

export const VISITOR_ANSWER_HEADING = "The visitor's own answer";
export const NO_RECEIPT_LINE = "They used your QR but ticked nothing, so no receipt was recorded and nothing will be drafted.";

const DRAFT_STATUS_WORDS: Record<string, string> = {
  waiting: "Draft waiting",
  approved: "Approved",
  handed_over: "Handed over",
  blocked: "Blocked by the consent check",
  skipped: "Skipped",
};

export interface VisitorAnswerView {
  heading: string;
  line: string;
  receipts: { key: string; text: string }[];
  drafts: { key: string; text: string }[];
  /** Shown when a draft waits for a person. */
  deskHref: string | null;
}

const purpose = (p: string): string => PURPOSE_LABELS[p] ?? p.replace(/_/g, " ");
const CHANNEL_WORDS: Record<string, string> = { email: "email", whatsapp: "WhatsApp" };
const channel = (c: string): string => CHANNEL_WORDS[c] ?? c;

export function visitorAnswerView(a: VisitorAnswer | null): VisitorAnswerView | null {
  if (!a) return null;
  const when = zonedDateTime(a.answeredAt, safeTimeZone(a.timeZone));
  const receipts = a.receipts.map((r, i) => ({ key: `r${i}`, text: `Receipt: ${purpose(r.purpose)} by ${channel(r.channel)}. Consent valid, signed and recorded with this card.` }));
  const drafts = a.drafts.map((d, i) => ({ key: `d${i}`, text: `${purpose(d.purpose)}: ${DRAFT_STATUS_WORDS[d.status] ?? d.status}` }));
  const waiting = a.drafts.some((d) => d.status === "waiting" || d.status === "approved");
  return {
    heading: VISITOR_ANSWER_HEADING,
    line: receipts.length === 0 ? `Answered on their own phone on ${when}. ${NO_RECEIPT_LINE}` : `Answered on their own phone on ${when}, from the QR you showed for this card.`,
    receipts,
    drafts,
    deskHref: waiting ? "/approvals" : null,
  };
}

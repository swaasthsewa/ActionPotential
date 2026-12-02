// The Passport receipt page model (CR-01 task 34.1; CR1-R41.1 to CR1-R41.5, CR1-R42.3, CR1-R42.4, AC-R12.3, AC-R12.4, AC-R37.10,
// AC-R37.11, OD-B = A, OD-K = A, page spec D5 "Passport wallet"). Pure: the Receipt_Page view and the query in, the wallet card and
// the "Live record and erasure check" card out. components/trust/passport.tsx renders it on `/c/r/[token]` and, as sample data, on
// `/trust`. Every string is plain text for React text nodes; nothing from the URL is shown except fixed codes mapped to fixed words.
import { RETENTION, WITHDRAWN_GRACE_DAYS } from "../modules/consent/retention.ts";
import { ERASURE_DUE_DAYS } from "../modules/erasure/index.ts";
import { formatWhen } from "../modules/drafts/index.ts";
import { withdrawalNotice, type ReceiptItem, type ReceiptPageView } from "./public-consent.ts";

/** A withdrawal recorded this long ago, or less, reads "Withdrawn just now" right after the redirect (CR1-R41.4). */
export const JUST_NOW_MS = 15 * 60_000;

export const RETENTION_LINE = `Kept ${RETENTION.people.window.toLowerCase()}; deleted ${WITHDRAWN_GRACE_DAYS} days after a withdrawal. The signed record is kept ${RETENTION.consent.window}.`;
export const ERASURE_EXPLAINER =
  "Erasure removes the stored name, phone, email and the salts used to hash them. It keeps the salted hashes, the hash chain and the signatures. Without its salt a hash cannot be turned back into the value, and the signatures cover the hashes, not the values, so every receipt and the whole ledger still verify.";

export type Tone = "leaf" | "coral" | "plum" | "glass";

export interface PassportPurpose {
  purpose: string;
  words: string;
  pill: { tone: Tone; text: string };
  /** The AC-R12.3 status words the page has always shown: "You agreed" or "You withdrew". */
  status: string;
  when: string;
  where: string;
  how: string;
  channels: string;
  retention: string;
  /** "Withdraw this purpose" posts `which` and `receiptId` (OD-B = A); null once it is withdrawn or erased. */
  withdraw: { which: string; receiptId: string; label: string } | null;
}

export interface PassportEvent {
  seq: number;
  text: string;
  hash: string;
  isNew: boolean;
}

export interface PassportView {
  businessName: string;
  keyIdShort: string;
  holderLine: string;
  erased: boolean;
  purposes: PassportPurpose[];
  canWithdrawAll: boolean;
  grievanceLine: string;
  /** Shown while the details are held; after an erasure the card says so instead. */
  erase: { note: string } | null;
  check: { pill: { tone: Tone; text: string }; chainSentence: string; json: string; events: PassportEvent[] };
}

export interface PassportQuery {
  withdrawn?: string;
  at?: string;
}

const PURPOSE_KEYS: Record<string, string> = { active: "agreed", withdrawn: "withdrawn", erased: "erased" };

/** +919999901001 reads +91 99999 01001; any other number is shown as stored. */
export function phoneWords(e164: string): string {
  const m = /^\+91(\d{5})(\d{5})$/.exec(e164);
  return m ? `+91 ${m[1]} ${m[2]}` : e164;
}

function statusPill(i: ReceiptItem, q: PassportQuery, at: Date): { tone: Tone; text: string } {
  if (i.state === "active") return { tone: "leaf", text: `Agreed (${i.when} · ${i.where})` };
  if (i.state === "erased") return { tone: "plum", text: "Erased" };
  const when = i.withdrawnAt ? new Date(i.withdrawnAt) : null;
  const named = q.withdrawn === i.purpose || q.withdrawn === "all";
  const recent = when !== null && !Number.isNaN(when.getTime()) && at.getTime() - when.getTime() <= JUST_NOW_MS && at.getTime() - when.getTime() >= -JUST_NOW_MS;
  if (named && recent) return { tone: "coral", text: "Withdrawn just now" };
  return { tone: "coral", text: when && !Number.isNaN(when.getTime()) ? `Withdrawn (${formatWhen(when)})` : "Withdrawn" };
}

const KIND_WORDS: Record<string, string> = { granted: "Agreed", withdrawn: "Withdrew", erased: "Erased" };

export function passportView(v: ReceiptPageView, q: PassportQuery, at: Date, opts: { demo: boolean; purposeLabels: Readonly<Record<string, string>> }): PassportView {
  const given = v.holder;
  const contact = [given.email, given.phone ? phoneWords(given.phone) : undefined].filter((x): x is string => typeof x === "string");
  const holderParts = [given.name, ...contact].filter((x): x is string => typeof x === "string");
  const holderLine = v.erased ? "Holder: [erased]" : holderParts.length > 0 ? `Holder: ${holderParts.join(" · ")}` : "Holder: [details kept as salted hashes only]";
  const notice = withdrawalNotice(q.withdrawn, q.at);
  const newestSeq = v.events.length > 0 ? v.events[v.events.length - 1].seq : null;
  const label = (p: string | null): string => (p ? (opts.purposeLabels[p] ?? p) : "Unknown purpose");

  const active = v.items.filter((i) => i.state === "active").map((i) => i.purpose);
  const blocked = v.items.filter((i) => i.state !== "active").map((i) => i.purpose);
  const chainWords = v.chain === null ? "not checked" : v.chain.ok ? "verified" : `break found at seq ${v.chain.brokenAt ?? "unknown"}`;
  const state = {
    receipt: v.receiptId.slice(0, 8),
    payloadDigest: v.payloadDigest.slice(0, 16),
    person: v.erased ? "[erased, salted hash kept]" : (given.name ?? "[not given on this link]"),
    contact: v.erased ? "[erased]" : contact.length > 0 ? contact.join(" · ") : "[not given on this link]",
    status: Object.fromEntries(v.items.map((i) => [i.purpose, PURPOSE_KEYS[i.state] ?? i.state])),
    waitingDrafts: { allowed: active, blocked },
    chain: chainWords,
    latestSeq: newestSeq,
  };
  const pill: { tone: Tone; text: string } = v.erased
    ? v.chain?.ok
      ? { tone: "leaf", text: "Personal fields erased (chain valid)" }
      : v.chain
        ? { tone: "coral", text: "Personal fields erased (chain break found)" }
        : { tone: "plum", text: "Personal fields erased" }
    : { tone: "glass", text: "Personal fields held · receipts keep salted hashes" };
  const chainSentence =
    v.chain === null
      ? "The ledger was not checked for this page."
      : v.chain.ok
        ? "Ledger check: every hash link, signature and checkpoint of the business's ledger verifies."
        : `Ledger check: a break was found at seq ${v.chain.brokenAt ?? "unknown"}. Tell the business through the grievance contact.`;

  return {
    businessName: v.businessName,
    keyIdShort: v.keyId.slice(0, 12),
    holderLine,
    erased: v.erased,
    purposes: v.items.map((i) => ({
      purpose: i.purpose,
      words: i.words,
      pill: statusPill(i, q, at),
      status: i.state === "active" ? "You agreed" : i.state === "erased" ? "Your details were erased" : "You withdrew",
      when: i.when,
      where: i.where,
      how: i.how,
      channels: i.channels,
      retention: RETENTION_LINE,
      withdraw: i.withdrawLabel && i.receiptId ? { which: i.purpose, receiptId: i.receiptId, label: i.withdrawLabel } : null,
    })),
    canWithdrawAll: v.canWithdrawAll,
    grievanceLine: v.grievanceContact ? `Grievance contact: ${v.grievanceContact}` : "Ask the business for its grievance contact.",
    erase: v.erased
      ? null
      : {
          note: opts.demo
            ? "This is a demo copy, so your details are erased at once and you can see the result here."
            : `We record your request, and the business must complete it within ${ERASURE_DUE_DAYS} days.`,
        },
    check: {
      pill,
      chainSentence,
      json: JSON.stringify(state, null, 2),
      events: v.events.map((e) => ({
        seq: e.seq,
        text: `${KIND_WORDS[e.kind] ?? "Recorded"} · ${label(e.purpose)} · ${formatWhen(new Date(e.at))}`,
        hash: e.hash.slice(0, 16),
        isNew: notice !== null && e.seq === newestSeq && e.kind === "withdrawn",
      })),
    },
  };
}

/** Fixed words for the receipt page's `?error=` codes. */
export const RECEIPT_ERRORS: Record<string, string> = {
  choice: "That choice is not on your receipt.",
  erase: "Your erasure request could not be completed right now. Nothing was changed. Try again.",
  failed: "Your request could not be completed right now. Nothing was changed. Try again.",
};

export const receiptErrorText = (code: string | undefined): string | null => (code ? (Object.hasOwn(RECEIPT_ERRORS, code) ? RECEIPT_ERRORS[code] : RECEIPT_ERRORS.failed) : null);

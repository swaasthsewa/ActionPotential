// The Passport wallet on `/consent` (CR-02 W1-I1; CR2-R15.1, Judge_Tour step 8 at `/consent#passport-wallet`). Pure: the
// workspace's receipts and consent events in, the wallet card out. components/trust/passport.tsx (WorkspaceWallet) renders it.
//
// What the wallet shows inside a workspace: counts of receipts by purpose and state, the newest receipts with the person's display
// name, and whether the chain still verifies. Names come only from the workspace's own people table and are passed in only for a
// member of the workspace (`names` is null otherwise, and no name is shown). Withdraw and erase belong to the person, on their own
// receipt link; a member has no withdraw action, and the owner's "Complete erasure" already sits in the erasure requests card on
// the same page, so the wallet repeats neither.
import type { ConsentEvent, ConsentPurpose, Method, SignedReceipt } from "../modules/consent/types.ts";
import { formatWhen } from "../modules/drafts/index.ts";
import { receiptState } from "./public-consent.ts";
import { CHANNEL_LABELS, PURPOSE_LABELS } from "./approvals.ts";

/** The wallet lists this many receipts, newest first; the events list and the export hold them all. */
export const WALLET_LATEST = 5;

export const WALLET_HEADING = "Passport wallet";
/** Where withdraw and erase happen, so the owner is not looking for buttons that belong to the person. */
export const WALLET_HOW =
  "Each person withdraws a purpose or erases their details on their own receipt link. Every change is a new signed event in the ledger below, and the chain still verifies.";
export const WALLET_SAMPLE_LINK = { href: "/trust#sample-passport", label: "See what a receipt link shows" } as const;
export const WALLET_EMPTY = "No receipts yet. Each person who agrees at your booth gets a receipt link, and their receipt appears here.";
export const WALLET_ERROR = "The passport wallet could not be loaded. Nothing was changed. Try again in a moment.";
/** Shown in place of a name when the viewer is not a member, or the names could not be read. */
export const NAME_NOT_SHOWN = "Name not shown";
export const NAME_ERASED = "[erased]";

/** How the basis was recorded, in the owner's words (the receipt page says the same in the person's words). */
export const OWNER_METHOD_WORDS: Record<Method, string> = {
  self_qr: "Ticked the box on the sign-up form",
  card_given: "Handed over a card",
  staff_verbal: "Told a member of staff",
  import_existing_conversation: "From a conversation they started",
  guardian_link: "A parent or guardian agreed on their own link",
};

export type WalletState = "active" | "withdrawn" | "erased";
export type WalletTone = "leaf" | "coral" | "plum";

/** Status words with a colour, never colour alone (ui.md 9). */
export const STATE_PILLS: Record<WalletState, { tone: WalletTone; text: string }> = {
  active: { tone: "leaf", text: "Consent valid" },
  withdrawn: { tone: "coral", text: "Consent withdrawn" },
  erased: { tone: "plum", text: "Details erased" },
};

export interface WalletPurposeRow {
  purpose: string;
  label: string;
  agreed: number;
  withdrawn: number;
  erased: number;
  /** "3 with consent valid, 1 withdrawn, 0 erased". */
  words: string;
}

export interface WalletReceipt {
  /** The first 8 characters of the receipt id, as in the events list. */
  receipt: string;
  person: string;
  /** The person's page, for a member only; null when the name is not shown or the details were erased. */
  href: string | null;
  purpose: string;
  channel: string;
  how: string;
  when: string;
  pill: { tone: WalletTone; text: string };
}

export interface ConsentWalletView {
  sentence: string;
  totals: { receipts: number; people: number; agreed: number; withdrawn: number; erased: number };
  purposes: WalletPurposeRow[];
  latest: WalletReceipt[];
  /** Receipts not listed in `latest`. */
  more: number;
  /** Where the older receipts are, or null when every receipt is listed. */
  moreLine: string | null;
  chain: { tone: WalletTone; text: string } | null;
  keyIdShort: string | null;
}

export interface WalletInput {
  receipts: readonly SignedReceipt[];
  events: readonly ConsentEvent[];
  /** Display names by person id, for a member of the workspace only. Null: show no names. */
  names: ReadonlyMap<string, string> | null;
  /** The stored-ledger check on the same page: true when it found no break, the break's seq otherwise, null when not checked. */
  chain: { ok: true } | { ok: false; seq: number } | null;
  keyId: string | null;
}

const PURPOSE_ORDER = Object.keys(PURPOSE_LABELS);
const count = (n: number): string => n.toLocaleString("en-IN");
const plural = (n: number, one: string, many: string): string => `${count(n)} ${n === 1 ? one : many}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const newestFirst = (receipts: readonly SignedReceipt[], limit: number): SignedReceipt[] =>
  [...receipts].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt) || b.id.localeCompare(a.id)).slice(0, Math.max(0, limit));

/** The people whose names the wallet shows: those of the newest receipts only, so no other name is read. */
export function walletPersonIds(receipts: readonly SignedReceipt[], limit = WALLET_LATEST): string[] {
  return [...new Set(newestFirst(receipts, limit).map((r) => r.personId))];
}

const stateWords = (n: { agreed: number; withdrawn: number; erased: number }): string => `${count(n.agreed)} with consent valid, ${count(n.withdrawn)} withdrawn, ${count(n.erased)} erased`;

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : formatWhen(d);
}

export function consentWalletView(input: WalletInput, limit = WALLET_LATEST): ConsentWalletView {
  const byPerson = new Map<string, SignedReceipt[]>();
  for (const r of input.receipts) byPerson.set(r.personId, [...(byPerson.get(r.personId) ?? []), r]);
  const events = [...input.events];
  const states = new Map<string, WalletState>(input.receipts.map((r) => [r.id, receiptState(r, byPerson.get(r.personId) ?? [], events)]));

  const rows = new Map<string, WalletPurposeRow>();
  for (const r of input.receipts) {
    const row = rows.get(r.purpose) ?? { purpose: r.purpose, label: PURPOSE_LABELS[r.purpose] ?? "Other", agreed: 0, withdrawn: 0, erased: 0, words: "" };
    const s = states.get(r.id) ?? "withdrawn";
    if (s === "active") row.agreed++;
    else if (s === "erased") row.erased++;
    else row.withdrawn++;
    rows.set(r.purpose, row);
  }
  const rank = (p: string): number => (PURPOSE_ORDER.includes(p) ? PURPOSE_ORDER.indexOf(p) : PURPOSE_ORDER.length);
  for (const row of rows.values()) row.words = stateWords(row);
  const purposes = [...rows.values()].sort((a, b) => rank(a.purpose) - rank(b.purpose) || a.purpose.localeCompare(b.purpose));
  const totals = {
    receipts: input.receipts.length,
    people: byPerson.size,
    agreed: purposes.reduce((n, p) => n + p.agreed, 0),
    withdrawn: purposes.reduce((n, p) => n + p.withdrawn, 0),
    erased: purposes.reduce((n, p) => n + p.erased, 0),
  };

  const latest = newestFirst(input.receipts, limit).map((r): WalletReceipt => {
    const state = states.get(r.id) ?? "withdrawn";
    const name = input.names?.get(r.personId);
    const shown = state !== "erased" && input.names !== null && typeof name === "string" && name.trim() !== "" && name !== NAME_ERASED;
    return {
      receipt: r.id.slice(0, 8),
      person: state === "erased" ? NAME_ERASED : shown ? name : NAME_NOT_SHOWN,
      href: shown && UUID.test(r.personId) ? `/people/${encodeURIComponent(r.personId)}` : null,
      purpose: PURPOSE_LABELS[r.purpose as ConsentPurpose] ?? "Other",
      channel: CHANNEL_LABELS[r.channel] ?? r.channel,
      how: OWNER_METHOD_WORDS[r.method] ?? "Recorded by the business",
      when: when(r.capturedAt),
      pill: STATE_PILLS[state],
    };
  });

  const sentence =
    totals.receipts === 0
      ? WALLET_EMPTY
      : `${plural(totals.receipts, "receipt", "receipts")} for ${plural(totals.people, "person", "people")}: ${stateWords(totals)}.`;
  const chain =
    input.chain === null || totals.receipts === 0
      ? null
      : input.chain.ok
        ? { tone: "leaf" as const, text: "Chain verified, withdrawals and erasures included" }
        : { tone: "coral" as const, text: `Chain break found at event ${input.chain.seq}` };

  const more = Math.max(0, totals.receipts - latest.length);
  const moreLine = more === 0 ? null : `${count(more)} older ${more === 1 ? "receipt is" : "receipts are"} in the events list below and in the ledger export.`;
  return { sentence, totals, purposes, latest, more, moreLine, chain, keyIdShort: input.keyId ? input.keyId.slice(0, 12) : null };
}

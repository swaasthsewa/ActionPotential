// Demo_Actions (AC-R13.3a, AC-R13.3d, AC-R13.5, AC-R26.4, AC-R46.2, AC-R46.3, AC-R46.9, AC-R46.10; task 25.3).
// Each action runs through the same module code the App uses: imports through the importer port, the visitor through
// `submitVisitor` and the Receipt_Page, withdrawal through `withdrawAction`, drafts through the DraftService (and so the
// Consent_Gate). "Tamper with the ledger" works on an exported copy and writes nothing to a stored table.
// UNVERIFIED against Postgres and Next.js: the ports are bound there by the route handlers, which are not built yet.
import { createHash } from "node:crypto";
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { issueChallenge, leadingZeroBits, POW_BITS } from "../../platform/security/pow.ts";
import { hashToken } from "../../platform/security/tokens.ts";
import { submitVisitor, withdrawAction, type ReceiptDeps, type VisitorDeps } from "../../views/public-consent.ts";
import type { Draft } from "../drafts/index.ts";
import type { ComposeFn } from "../drafts/compose.ts";
import { verifyLedger, type LedgerExport, type LedgerExporter, type LedgerVerifier, type VerifyResult } from "../consent/verifier/index.ts";
import type { ConsentStore } from "../consent/ledger/index.ts";
import type { Seed } from "../../../seed/index.ts";

export const DEMO_ACTIONS = ["import_chat", "import_mailbox", "visitor_consent", "visitor_withdraw", "tamper_ledger", "upload_sample_cards"] as const;
export type DemoAction = (typeof DEMO_ACTIONS)[number];

export const DEMO_ACTION_LABELS: Record<DemoAction, string> = {
  import_chat: "Import the sample WhatsApp chat",
  import_mailbox: "Import the sample mailbox",
  visitor_consent: "Simulate a visitor consenting at the booth",
  visitor_withdraw: "Withdraw as a visitor",
  tamper_ledger: "Tamper with the ledger",
  // CR-02 W2-E6 (CR2-R22.2, AC-R13.3b): a sample card batch on the copy's newest event, opened at its estimate.
  upload_sample_cards: "Upload 12 sample cards",
};

/** The visitor the booth simulation creates: reserved phone range and a reserved email domain. */
export const DEMO_VISITOR = { name: "Rohan Bhatt", organisation: "Bhatt Learning Hub", phone: "99999 01030", email: "rohan@bhatt-learning.example.com" } as const;
export const DEMO_FOLLOW_UP = "Hi Rohan, thanks for stopping by our stall at the expo. Shall I send you the catalogue and the price list?";

export interface SampleImporter {
  /** Runs the sample through the same upload path as a user's file, and returns the import's id. */
  importChat(ctx: WorkspaceContext, filename: string, text: string): Promise<{ importId: string }>;
  importMailbox(ctx: WorkspaceContext, filename: string, mbox: string): Promise<{ importId: string }>;
}

export interface DemoActionDeps {
  seed: Seed;
  importer: SampleImporter;
  visitor: VisitorDeps;
  receipt: ReceiptDeps;
  /** composeDraft's core on the copy's client (CR2-R9.5): the gate, the injection and number checks, origin "demo". */
  compose: ComposeFn;
  consent: ConsentStore;
  exporter: LedgerExporter;
  verifier: LedgerVerifier;
  /** The visitor_form token of the copy's open Event (derived with `eventToken`). */
  boothToken(ctx: WorkspaceContext): Promise<string>;
  powSecret: string;
  nowMs: () => number;
  /**
   * "Upload 12 sample cards" (CR-02 W2-E6): ZE's startSampleCardBatch on the copy's client. Absent where a process does not
   * wire it; the action then fails with the fixed words.
   */
  sampleCards?: (ctx: WorkspaceContext) => Promise<{ ok: true; location: string } | { ok: false; code: "not_demo" | "no_event" }>;
}

export type ActionResult<T> = ({ ok: true } & T) | { ok: false; message: string };

export async function importSampleChat(deps: DemoActionDeps, ctx: WorkspaceContext): Promise<ActionResult<{ importId: string; messages: number; location: string }>> {
  const r = await deps.importer.importChat(ctx, "whatsapp-sample-chat.txt", deps.seed.chat.text);
  return { ok: true, importId: r.importId, messages: deps.seed.chat.messageCount, location: `/imports/${encodeURIComponent(r.importId)}` };
}

export async function importSampleMailbox(deps: DemoActionDeps, ctx: WorkspaceContext): Promise<ActionResult<{ importId: string; mails: number; newsletters: number; threads: number; location: string }>> {
  const r = await deps.importer.importMailbox(ctx, "mailbox-sample.mbox", deps.seed.mailbox.mbox);
  const m = deps.seed.mailbox;
  return { ok: true, importId: r.importId, mails: m.mailCount, newsletters: m.newsletters, threads: m.threads, location: `/imports/${encodeURIComponent(r.importId)}` };
}

/** Finds a nonce for the form's proof of work, as the visitor's browser would. */
export function solvePow(challenge: string, bits: number = POW_BITS): string {
  for (let i = 0; ; i++) {
    if (leadingZeroBits(createHash("sha256").update(`${challenge}:${i}`).digest()) >= bits) return String(i);
  }
}

/**
 * AC-R13.3d: the visitor goes through `submitVisitor` (the Visitor_Form path), a follow-up Draft is made through the
 * DraftService (so the Consent_Gate decides its status) and the Receipt_Page path is returned.
 */
export async function simulateVisitorConsent(deps: DemoActionDeps, ctx: WorkspaceContext): Promise<ActionResult<{ receiptToken: string; location: string; personId: string; draft: Draft }>> {
  const token = await deps.boothToken(ctx);
  const challenge = issueChallenge(deps.powSecret, deps.nowMs());
  // The demo makes its own demo-origin draft below; the visitor form's own drafts (W1-F1) are left out here.
  const form = await submitVisitor({ ...deps.visitor, compose: undefined }, token, { ...DEMO_VISITOR, website: "", powChallenge: challenge, powNonce: solvePow(challenge), ticked: ["follow_up"] });
  if (!form.ok) return { ok: false, message: form.error };
  // The demo booth is a trade show (demoBoothEvent), so the form always records a receipt.
  if (form.kind !== "receipt") return { ok: false, message: "The demo booth asked for a guardian instead of recording a receipt." };
  const found = await deps.visitor.resolver.resolve("receipt", hashToken(form.receiptToken));
  if (!found) return { ok: false, message: "The receipt could not be found after it was made." };
  const first = await deps.receipt.receiptById(found.workspaceId, found.targetId);
  if (!first) return { ok: false, message: "The receipt could not be found after it was made." };
  const r = await deps.compose({ personId: first.personId, purpose: "follow_up", channel: "email", origin: "demo", subject: "Thanks for visiting our stall", body: DEMO_FOLLOW_UP }, ctx);
  if (!r.ok) return { ok: false, message: r.blocked.message };
  return { ok: true, receiptToken: form.receiptToken, location: `/c/r/${encodeURIComponent(form.receiptToken)}`, personId: first.personId, draft: r.draft };
}

/** AC-R46.9: withdraws everything from the Receipt_Page path; the visitor's waiting Draft is blocked in the same request. */
export async function withdrawAsVisitor(deps: DemoActionDeps, receiptToken: string): Promise<ActionResult<{ location: string }>> {
  const r = await withdrawAction(deps.receipt, receiptToken, "all");
  return r.ok ? { ok: true, location: r.location } : { ok: false, message: r.message };
}

export interface TamperOutcome {
  /** What was changed in the exported file. */
  changed: { seq: number; field: "payloadDigest" };
  /** The verifier's answer for the changed file: a break naming the first broken event. */
  verification: Extract<VerifyResult, { ok: false }>;
  /** The verifier's answer for the file before the change. */
  before: VerifyResult;
  /** The stored ledger as it was before and after, so a caller can show it did not move. */
  storedEvents: number;
}

/**
 * AC-R13.5, AC-R26.4: exports the copy's ledger, changes one event in the exported file, and runs the verifier on that file.
 * The only reads are the exporter's; there is no write port in `DemoActionDeps` that reaches an append-only table.
 */
export async function tamperWithLedger(deps: DemoActionDeps, ctx: WorkspaceContext): Promise<ActionResult<TamperOutcome>> {
  const file: LedgerExport = structuredClone(await deps.exporter.export(ctx));
  if (file.events.length === 0) return { ok: false, message: "The ledger is empty. Run \"Simulate a visitor consenting at the booth\" first, then tamper." };
  const trusted = file.publicKeys;
  const before = verifyLedger(file, { trustedPublicKeys: trusted });
  // Change the middle event's payload digest: the one-character edit a forger would make.
  const target = file.events[Math.floor(file.events.length / 2)]!;
  const flipped = target.payloadDigest.startsWith("0") ? "1" : "0";
  target.payloadDigest = flipped + target.payloadDigest.slice(1);
  const verification = verifyLedger(file, { trustedPublicKeys: trusted });
  if (verification.ok) return { ok: false, message: "The changed file still verified, which should not happen." };
  const stored = await deps.consent.allEvents(ctx.workspaceId);
  return { ok: true, changed: { seq: target.seq, field: "payloadDigest" }, verification, before, storedEvents: stored.length };
}

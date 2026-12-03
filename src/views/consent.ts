// View-model and actions for /consent (task 24, AC-R12.6a, AC-R12.6b, AC-R12.6c, AC-R35.2, AC-R39.5, AC-R41.4). Pure: no I/O, no React.
// Owner only. The page verifies the stored Consent_Ledger on every load, lists its events, offers the Ledger_Export download,
// checks an uploaded Ledger_Export, and shows the Workspace public signing key.
// What a check can prove (OI-2): a changed, reordered or removed-from-the-middle event is found. Removing the newest events is
// not detected until ledger checkpoints ship (AC-R12.8, Post-GP), so the copy never claims more than that.
import { createHash, createPublicKey } from "node:crypto";
import { requireOwnerAction, requireOwnerPage, type Role } from "../platform/auth/roles.ts";
import type { KeyService } from "../platform/keys/index.ts";
import type { ConsentStore } from "../modules/consent/ledger/index.ts";
import { plainResult, verifyLedger, withReceiptFields, type LedgerExport, type LedgerExporter, type PlainVerifyResult, type VerifyBreak, type VerifyResult } from "../modules/consent/verifier/index.ts";
import { checkpointView, type CheckpointView } from "../modules/consent/checkpoint/index.ts";
import type { ConsentEvent, LedgerCheckpoint, SignedReceipt } from "../modules/consent/types.ts";
import { CHANNEL_LABELS, PURPOSE_LABELS } from "./approvals.ts";
import { consentWalletView, walletPersonIds, type ConsentWalletView } from "./consent-wallet.ts";

export const OWNER_ONLY = "This page is for the owner of the workspace. Ask the owner to open it.";
/** AC-R39.6 and AC-R41.4: the only description of what the consent features do. */
export const WHAT_IT_DOES = "ActionPotential keeps signed records of what each person agreed to and lets them withdraw at any time. These are your business's own records; ActionPotential is not a registered consent manager under DPDP.";
export const WHAT_A_CHECK_FINDS =
  "A check recomputes every link in the chain, every signature and every signed checkpoint. It finds an event that was changed, reordered or removed, including the newest events up to the latest checkpoint. Events recorded after the latest checkpoint are covered by the next one, written within the hour.";
/** Uploaded exports larger than this are refused before they are read. */
export const MAX_EXPORT_BYTES = 10 * 1024 * 1024;
/** The page lists the newest events only; the export holds them all. */
export const LIST_LIMIT = 200;

/** Fixed reason codes, so the redirect after an upload never carries text into the page. */
export const BREAK_REASONS = {
  malformed: "An event is not in the expected format.",
  order: "An event is missing or out of order.",
  workspace: "An event belongs to another workspace.",
  prev_hash: "An event does not link to the one before it, so an earlier event was changed or removed.",
  hash: "An event was changed after it was recorded.",
  receipt_missing: "The receipt for an event is missing.",
  digest: "A receipt does not match its event, so the receipt was changed.",
  receipt_fields: "A receipt's signed fields, such as its purpose, were changed after it was signed.",
  key_missing: "The signing key for a receipt is missing.",
  signature: "A receipt's signature does not match, so the receipt was changed or signed with another key.",
  checkpoint_malformed: "A checkpoint is not in the expected format.",
  checkpoint_signature: "A checkpoint's signature does not match, so the checkpoint was changed or made with another key.",
  checkpoint_truncated: "The chain is shorter than a signed checkpoint, so the newest events were removed.",
  checkpoint_mismatch: "The chain differs from a signed checkpoint, so an event was changed and the chain recomputed.",
  other: "The ledger does not check out.",
} as const;
export type BreakCode = keyof typeof BREAK_REASONS;

/** The fixed code for a verifier result. Results carry their kind; older reason strings map as before. */
export function breakCodeOf(r: VerifyBreak): BreakCode {
  return r.kind in BREAK_REASONS ? (r.kind as BreakCode) : breakCode(r.reason);
}

export function breakCode(reason: string): BreakCode {
  if (reason === "event is malformed") return "malformed";
  if (reason.startsWith("seq is ")) return "order";
  if (reason === "event belongs to another workspace") return "workspace";
  if (reason.startsWith("prev_hash")) return "prev_hash";
  if (reason === "hash does not match the event") return "hash";
  if (reason === "receipt is missing") return "receipt_missing";
  if (reason.startsWith("payload digest")) return "digest";
  if (reason === "public key is missing") return "key_missing";
  if (reason === "signature is invalid") return "signature";
  return "other";
}

export interface ConsentDeps {
  store: ConsentStore;
  exporter: LedgerExporter;
  keys: KeyService;
  /** The Workspace's current signing key id (workspaces.signing_key_id). */
  signingKeyId: (workspaceId: string) => Promise<string | null>;
  /** The latest Ledger_Checkpoint (loadLatestCheckpoint), for the checkpoint line and block on `/consent` (AC-R12.8). */
  latestCheckpoint?: (workspaceId: string) => Promise<LedgerCheckpoint | null>;
  /**
   * Display names of the workspace's own people, for the Passport wallet (CR2-R15.1): asked only for the people of the newest
   * receipts, and only after the owner check, so names reach members only. Without it, or when it fails, the wallet shows none.
   */
  personNames?: (workspaceId: string, personIds: string[]) => Promise<ReadonlyMap<string, string>>;
}

export interface LedgerEventView {
  seq: number;
  what: string;
  purpose: string;
  channel: string;
  at: string;
  receipt: string;
  /** The full receipt id, for the printable receipt (/exports/receipt/<id>, CR2-R28.2). */
  receiptId: string;
  hash: string;
}

export interface PublicKeyView {
  keyId: string;
  pem: string;
  /** SHA-256 of the SPKI DER, in groups of four hex characters, so it can be read aloud or compared by eye. */
  fingerprint: string;
}

export interface CheckView {
  ok: boolean;
  title: string;
  message: string;
}

export interface ConsentPageView {
  state: "ready" | "empty" | "error" | "owner_only";
  sentence: string;
  stored: CheckView | null;
  events: LedgerEventView[];
  total: number;
  receipts: number;
  key: PublicKeyView | null;
  /** The latest signed checkpoint, or null when none has been written yet (AC-R12.8). consentPageView always sets it. */
  checkpoint?: CheckpointView | null;
  /**
   * The Tamper_Lab's copy of the workspace export (receipts carry their signed fields) and the answer for the clean copy, pinned to
   * this workspace's keys (CR1-R39.5). Null without events. The copy lives only in the owner's browser; nothing is written.
   */
  lab?: { copy: LedgerExport; initial: PlainVerifyResult } | null;
  /** The Passport wallet (CR2-R15.1, `#passport-wallet`): receipts by purpose and the newest receipts. Null only in the error state. */
  wallet?: ConsentWalletView | null;
  /** The chain head, the newest event's seq and full hash, for the Trust panel (CR2-R29.2). Null without events. */
  head?: { seq: number; hash: string } | null;
}

const fmt = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC", hour12: false }).format(d) + " UTC";
};

/** An ISO time as "1 Dec 2026, 09:00 UTC", or the input when it is not a time. */
export const formatUtc = fmt;

export function fingerprint(pem: string): string {
  const der = createPublicKey(pem).export({ type: "spki", format: "der" });
  return createHash("sha256").update(der).digest("hex").match(/.{4}/g)!.join(" ");
}

export function publicKeyView(keys: KeyService, workspaceId: string, keyId: string): PublicKeyView {
  const pem = keys.publicKey(workspaceId, keyId).export({ type: "spki", format: "pem" }).toString();
  return { keyId, pem, fingerprint: fingerprint(pem) };
}

export function checkView(r: VerifyResult, source: "stored" | "upload_trusted" | "upload_other"): CheckView {
  if (!r.ok) {
    return { ok: false, title: `Break found at event ${r.firstBreakSeq}`, message: BREAK_REASONS[breakCodeOf(r)] };
  }
  if (source === "upload_other" || !r.keysTrusted) {
    return {
      ok: true,
      title: "The file is consistent",
      message: "Every link and signature in the file checks out against the keys inside the file. The file is not from this workspace, so this does not show who signed it.",
    };
  }
  return {
    ok: true,
    title: source === "stored" ? "No break found" : "No break found in the file",
    message: "Every link in the chain and every signature checks out against this workspace's own signing keys.",
  };
}

export function ledgerEvents(events: ConsentEvent[], receipts: SignedReceipt[], limit = LIST_LIMIT): LedgerEventView[] {
  const byId = new Map(receipts.map((r) => [r.id, r]));
  return [...events]
    .sort((a, b) => b.seq - a.seq)
    .slice(0, limit)
    .map((e) => {
      const r = byId.get(e.receiptId);
      return {
        seq: e.seq,
        what: e.kind === "granted" ? "Agreed" : e.kind === "erased" ? "Erased" : "Withdrew",
        purpose: r ? (PURPOSE_LABELS[r.purpose] ?? "Other") : "Unknown",
        channel: r ? (CHANNEL_LABELS[r.channel] ?? r.channel) : "Unknown",
        at: fmt(e.at),
        receipt: e.receiptId.slice(0, 8),
        receiptId: e.receiptId,
        hash: e.hash.slice(0, 16),
      };
    });
}

export async function consentPageView(role: Role, workspaceId: string, deps: ConsentDeps): Promise<ConsentPageView> {
  const blank = { stored: null, events: [], total: 0, receipts: 0, key: null, checkpoint: null, lab: null, wallet: null, head: null };
  if (role !== "owner") return { state: "owner_only", sentence: OWNER_ONLY, ...blank };
  requireOwnerPage(role, "/consent");
  let events: ConsentEvent[], receipts: SignedReceipt[], keyId: string | null, latest: LedgerCheckpoint | null;
  try {
    [events, receipts, keyId, latest] = await Promise.all([
      deps.store.allEvents(workspaceId),
      deps.store.allReceipts(workspaceId),
      deps.signingKeyId(workspaceId),
      deps.latestCheckpoint ? deps.latestCheckpoint(workspaceId) : Promise.resolve(null),
    ]);
  } catch {
    return { state: "error", sentence: "The consent ledger could not be loaded. Nothing was changed. Try again in a moment.", ...blank };
  }
  const key = keyId ? publicKeyView(deps.keys, workspaceId, keyId) : null;
  const checkpoint = checkpointView(latest, deps.keys);
  if (events.length === 0) {
    const wallet = consentWalletView({ receipts, events, names: null, chain: null, keyId });
    return { state: "empty", sentence: "No one has agreed to anything yet. Events appear here when a visitor signs up at your booth or a basis is recorded.", ...blank, key, checkpoint, wallet };
  }
  // The stored ledger is checked against keys derived here, never keys read from the data.
  const snapshot = await deps.exporter.export({ workspaceId });
  const result = verifyLedger(snapshot, { trustedPublicKeys: snapshot.publicKeys });
  const stored = checkView(result, "stored");
  const n = events.length;
  const sentence = result.ok
    ? `Your ledger holds ${n} consent ${n === 1 ? "event" : "events"} for ${receipts.length} ${receipts.length === 1 ? "receipt" : "receipts"}. The check on this page found no break.`
    : `Your ledger holds ${n} consent ${n === 1 ? "event" : "events"}. The check on this page found a break at event ${result.firstBreakSeq}.`;
  const copy = withReceiptFields(snapshot, receipts);
  const lab = { copy, initial: plainResult(verifyLedger(copy, { trustedPublicKeys: snapshot.publicKeys })) };
  const names = await walletNames(deps, workspaceId, receipts);
  const wallet = consentWalletView({ receipts, events, names, chain: result.ok ? { ok: true } : { ok: false, seq: result.firstBreakSeq }, keyId });
  const newest = events.reduce((a, e) => (e.seq > a.seq ? e : a));
  const head = { seq: newest.seq, hash: newest.hash };
  return { state: "ready", sentence, stored, events: ledgerEvents(events, receipts), total: n, receipts: receipts.length, key, checkpoint, lab, wallet, head };
}

/** The names the wallet may show (members only: the caller has passed the owner check). A failed read shows no names. */
async function walletNames(deps: ConsentDeps, workspaceId: string, receipts: SignedReceipt[]): Promise<ReadonlyMap<string, string> | null> {
  if (!deps.personNames) return null;
  const ids = walletPersonIds(receipts);
  if (ids.length === 0) return new Map();
  try {
    return await deps.personNames(workspaceId, ids);
  } catch {
    return null;
  }
}

export interface ExportResult {
  ok: true;
  filename: string;
  body: string;
}

/** The Ledger_Export download (AC-R12.6b). Owner only; holds no personal field (AC-R37.8). */
export async function exportAction(role: Role, workspaceId: string, exporter: LedgerExporter, today: Date): Promise<ExportResult | { ok: false; status: 403; message: string }> {
  try {
    requireOwnerAction(role, "export");
  } catch {
    return { ok: false, status: 403, message: OWNER_ONLY };
  }
  const data = await exporter.export({ workspaceId });
  return { ok: true, filename: `ledger-export-${today.toISOString().slice(0, 10)}.json`, body: JSON.stringify(data, null, 2) };
}

export type UploadCheck =
  | { code: "ok"; scope: "this" | "other" }
  | { code: "break"; scope: "this" | "other"; seq: number; reason: BreakCode }
  | { code: "not_json" | "too_big" | "no_file" | "owner_only" };

/**
 * Checks an uploaded Ledger_Export (AC-R12.6a). A file for this workspace is checked against the keys derived here for every key
 * id it names, so a re-signed file fails. A file for another workspace can only be checked against the keys it carries.
 */
export function checkUpload(role: Role, workspaceId: string, keys: KeyService, file: { size: number; text: string } | null): UploadCheck {
  if (role !== "owner") return { code: "owner_only" };
  if (!file || file.size === 0) return { code: "no_file" };
  if (file.size > MAX_EXPORT_BYTES) return { code: "too_big" };
  let data: LedgerExport;
  try {
    data = JSON.parse(file.text) as LedgerExport;
  } catch {
    return { code: "not_json" };
  }
  if (!data || typeof data !== "object" || !Array.isArray(data.events)) return { code: "not_json" };
  const scope = data.workspaceId === workspaceId ? "this" : "other";
  const r = verifyLedger(data, verifyOptionsFor(data, workspaceId, keys));
  return r.ok ? { code: "ok", scope } : { code: "break", scope, seq: r.firstBreakSeq, reason: breakCodeOf(r) };
}

/**
 * A copy for this workspace is checked against the keys derived here for every key id its receipts and checkpoints name, so a
 * re-signed copy fails. A copy for another workspace can only be checked against the keys it carries.
 */
function verifyOptionsFor(data: LedgerExport, workspaceId: string, keys: KeyService): { trustedPublicKeys?: Record<string, string> } {
  if (data.workspaceId !== workspaceId) return {};
  const ids = new Set<string>();
  const named = [...(Array.isArray(data.receipts) ? data.receipts : []), ...(Array.isArray(data.checkpoints) ? data.checkpoints : [])];
  for (const r of named) if (r && typeof r.keyId === "string" && r.keyId.length > 0 && r.keyId.length <= 64) ids.add(r.keyId);
  const trusted: Record<string, string> = {};
  for (const id of ids) trusted[id] = keys.publicKey(workspaceId, id).export({ type: "spki", format: "pem" }).toString();
  return { trustedPublicKeys: trusted };
}

export type PostedCopyResult = { status: 200; body: PlainVerifyResult } | { status: 400 | 403 | 413; body: { ok: false; brokenAt: null; reason: string } };

/**
 * POST /api/consent/verify with a JSON body (CR1-R39.2, CR1-R39.3, CR1-P8): checks an edited exported copy, checkpoints included,
 * and answers `{ ok, brokenAt, reason }` in plain words. Owner only, like the page. Reads nothing stored and writes nothing.
 */
export function verifyPostedCopy(role: Role, workspaceId: string, keys: KeyService, text: string, size: number): PostedCopyResult {
  const refuse = (status: 400 | 403 | 413, reason: string): PostedCopyResult => ({ status, body: { ok: false, brokenAt: null, reason } });
  if (role !== "owner") return refuse(403, OWNER_ONLY);
  if (size > MAX_EXPORT_BYTES) return refuse(413, UPLOAD_ERRORS.too_big);
  let data: LedgerExport;
  try {
    data = JSON.parse(text) as LedgerExport;
  } catch {
    return refuse(400, "The copy is not valid JSON, so it was not checked.");
  }
  if (!data || typeof data !== "object" || !Array.isArray(data.events)) return refuse(400, UPLOAD_ERRORS.not_json);
  return { status: 200, body: plainResult(verifyLedger(data, verifyOptionsFor(data, workspaceId, keys))) };
}


export function uploadLocation(c: UploadCheck): string {
  const q = new URLSearchParams({ check: c.code });
  if (c.code === "ok" || c.code === "break") q.set("scope", c.scope);
  if (c.code === "break") {
    q.set("seq", String(c.seq));
    q.set("reason", c.reason);
  }
  return `/consent?${q.toString()}#upload-result`;
}

const UPLOAD_ERRORS: Record<string, string> = {
  not_json: "That file is not a ledger export. Choose the .json file you downloaded from this page.",
  too_big: "That file is larger than 10 MB, so it was not read.",
  no_file: "Choose a ledger export file first.",
  owner_only: OWNER_ONLY,
  unavailable: "The file could not be checked right now. Nothing was changed. Try again in a moment.",
};

/** Reads only fixed codes and a number from the query, so no text from the URL reaches the page. */
export function uploadResultView(q: { check?: string; scope?: string; seq?: string; reason?: string }): CheckView | null {
  if (!q.check) return null;
  if (q.check === "ok") return checkView({ ok: true, keysTrusted: q.scope === "this" }, q.scope === "this" ? "upload_trusted" : "upload_other");
  if (q.check === "break") {
    const seq = Number.parseInt(q.seq ?? "", 10);
    const reason = (q.reason && q.reason in BREAK_REASONS ? q.reason : "other") as BreakCode;
    const where = Number.isInteger(seq) && seq > 0 ? ` at event ${seq}` : "";
    return { ok: false, title: `Break found in the file${where}`, message: BREAK_REASONS[reason] };
  }
  const message = UPLOAD_ERRORS[q.check];
  return message ? { ok: false, title: "The file was not checked", message } : null;
}

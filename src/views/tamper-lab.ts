// The Tamper_Lab model (CR-01 task 32.1; CR1-R39.1 to CR1-R39.5, CR1-R40.1, CR1-P6, CR1-P8, AC-R13.5, AC-P8). Pure and browser-safe:
// no node: modules and no stores, because components/trust/tamper-lab.tsx imports it (tests/unit/client-imports.test.ts).
// The lab holds an exported copy in memory, changes the purpose of one event or deletes one event from it, and asks the server to
// verify the copy. Nothing here verifies anything: every pass or failure shown comes from the server's answer. The stored ledger
// is never touched; the copy is a structured clone of the export the page was rendered with.
import type { LedgerExport } from "../modules/consent/verifier/index.ts";
import type { LedgerCheckpoint } from "../modules/consent/types.ts";

/** What `/api/consent/verify` and `/api/trust/verify` answer. `brokenAt` is null for a pass or for a refused request. */
export interface LabAnswer {
  ok: boolean;
  brokenAt: number | null;
  reason: string;
  kind?: string;
  keysTrusted?: boolean;
}

/** The edits a user has made to the copy. `purpose: null` keeps the signed value. */
export interface LabEdits {
  purpose: string | null;
  deleted: boolean;
}
export const CLEAN_EDITS: LabEdits = { purpose: null, deleted: false };

/** A value that is not a purpose the App knows, so the change is obvious in the chain track. */
export const TAMPERED_PURPOSE = "marketing_blast";
/** The chain track shows at most this many events (the oldest first); the check always covers the whole copy. */
export const LAB_TRACK_LIMIT = 32;
/** The hashes in the chain track: the first 16 hex characters, as on the rest of `/consent`. */
export const SHORT_HASH = 16;

export interface LabTargets {
  /**
   * The event whose purpose the select changes: seq 2 when it is its receipt's first event (D5), else the next event that is, else
   * the first event; null without events.
   */
  purposeSeq: number | null;
  purposeReceiptId: string | null;
  signedPurpose: string | null;
  /** The event the delete button removes: seq 3 when it exists (D5), else the newest event; null without events. */
  deleteSeq: number | null;
}

const short = (h: unknown): string => (typeof h === "string" && /^[0-9a-f]+$/.test(h) ? h.slice(0, SHORT_HASH) : "not a hash");

export function labTargets(copy: LedgerExport): LabTargets {
  const events = Array.isArray(copy?.events) ? copy.events : [];
  const receipts = Array.isArray(copy?.receipts) ? copy.receipts : [];
  // The event must be its receipt's first event, so a changed purpose breaks the chain at exactly that seq.
  const firstOf = new Map<string, number>();
  events.forEach((e, i) => {
    if (!firstOf.has(e.receiptId)) firstOf.set(e.receiptId, i);
  });
  const withFields = (i: number) => {
    const e = events[i];
    const r = e && firstOf.get(e.receiptId) === i ? receipts.find((x) => x.id === e.receiptId) : undefined;
    return e && r?.fields ? { e, r } : null;
  };
  let pick = withFields(1);
  for (let i = 2; !pick && i < events.length; i++) pick = withFields(i);
  pick ??= withFields(0);
  const third = events.find((e) => e.seq === 3) ?? events[events.length - 1];
  return {
    purposeSeq: pick ? pick.e.seq : null,
    purposeReceiptId: pick ? pick.r.id : null,
    signedPurpose: pick?.r.fields ? pick.r.fields.purpose : null,
    deleteSeq: third ? third.seq : null,
  };
}

export interface PurposeOption {
  value: string;
  label: string;
  signed: boolean;
}

/** The select's options: the signed value first, then the tampered value and one other real purpose. */
export function purposeOptions(t: LabTargets, labels: Readonly<Record<string, string>>): PurposeOption[] {
  if (!t.signedPurpose) return [];
  const name = (p: string): string => labels[p] ?? p;
  const other = Object.keys(labels).find((p) => p !== t.signedPurpose);
  return [
    { value: t.signedPurpose, label: `Signed value: ${name(t.signedPurpose)} (${t.signedPurpose})`, signed: true },
    { value: TAMPERED_PURPOSE, label: `Tampered: ${TAMPERED_PURPOSE}`, signed: false },
    ...(other ? [{ value: other, label: `Tampered: ${name(other)} (${other})`, signed: false }] : []),
  ];
}

/** The copy with the edits applied, as a new object: the clean copy is never changed (CR1-P8 in the browser too). */
export function applyEdits(clean: LedgerExport, edits: LabEdits, t: LabTargets = labTargets(clean)): LedgerExport {
  const copy = structuredClone(clean);
  if (edits.purpose !== null && t.purposeReceiptId && edits.purpose !== t.signedPurpose) {
    const r = copy.receipts.find((x) => x.id === t.purposeReceiptId);
    if (r?.fields) r.fields = { ...r.fields, purpose: edits.purpose as typeof r.fields.purpose };
  }
  if (edits.deleted && t.deleteSeq !== null) copy.events = copy.events.filter((e) => e.seq !== t.deleteSeq);
  return copy;
}

export const isClean = (e: LabEdits): boolean => e.purpose === null && !e.deleted;

export interface ChainBlock {
  key: string;
  kind: "event" | "checkpoint";
  seq: number;
  /** "Seq #n" or "Checkpoint at seq #n". */
  title: string;
  /** Agreed, Withdrew, Erased, or "Signed chain head". */
  action: string;
  /** The purpose in words, or "Covers seq 1 to n" for a checkpoint. */
  purpose: string;
  /** The raw purpose differs from the clean copy's signed value. */
  edited: boolean;
  prevHash: string | null;
  hash: string;
  /** Lines the block shows under the hashes, for example the checkpoint's key id. */
  note: string | null;
}

const ACTION: Record<string, string> = { granted: "Agreed", withdrawn: "Withdrew", erased: "Erased" };

/**
 * The chain track: one block per event (the oldest LAB_TRACK_LIMIT), with each checkpoint drawn as a block after the event at its
 * seq. `hidden` counts the events not drawn. Every string is plain text for React text nodes (CR1-P6).
 */
export function chainBlocks(copy: LedgerExport, clean: LedgerExport, labels: Readonly<Record<string, string>>, limit = LAB_TRACK_LIMIT): { blocks: ChainBlock[]; hidden: number } {
  const events = Array.isArray(copy?.events) ? copy.events : [];
  const receipts = new Map((Array.isArray(copy?.receipts) ? copy.receipts : []).map((r) => [r.id, r]));
  const signed = new Map((Array.isArray(clean?.receipts) ? clean.receipts : []).map((r) => [r.id, r.fields?.purpose]));
  const shown = events.slice(0, limit);
  const lastShown = shown.length > 0 ? shown[shown.length - 1].seq : 0;
  const items: { order: number; block: ChainBlock }[] = shown.map((e, i) => {
    const raw = receipts.get(e.receiptId)?.fields?.purpose;
    return {
      order: i,
      block: {
        key: `e-${e.seq}-${i}`,
        kind: "event",
        seq: e.seq,
        title: `Seq #${e.seq}`,
        action: ACTION[e.kind] ?? "Unknown action",
        purpose: typeof raw === "string" ? (labels[raw] ?? raw) : "Purpose not in this copy",
        edited: typeof raw === "string" && raw !== signed.get(e.receiptId),
        prevHash: short(e.prevHash),
        hash: short(e.hash),
        note: null,
      },
    };
  });
  const checkpoints: LedgerCheckpoint[] = (Array.isArray(copy?.checkpoints) ? copy.checkpoints : []).filter((c) => c && Number.isInteger(c.seq));
  const newest = [...checkpoints].sort((a, b) => b.seq - a.seq)[0];
  for (const c of checkpoints) {
    if (c.seq > lastShown && c !== newest) continue;
    // After the last shown event at or before its seq; a checkpoint past the shown events goes at the end.
    let at = -1;
    shown.forEach((e, i) => {
      if (e.seq <= c.seq) at = i;
    });
    items.push({
      order: c.seq > lastShown ? shown.length + c.seq / 1e9 : at + 0.5 + c.seq / 1e9,
      block: {
        key: `c-${c.seq}`,
        kind: "checkpoint",
        seq: c.seq,
        title: `Checkpoint at seq #${c.seq}`,
        action: "Signed chain head",
        purpose: `Covers seq 1 to ${c.seq}`,
        edited: false,
        prevHash: null,
        hash: short(c.headHash),
        note: typeof c.keyId === "string" ? `Key ${c.keyId.slice(0, 24)}` : null,
      },
    });
  }
  items.sort((a, b) => a.order - b.order);
  return { blocks: items.map((x) => x.block), hidden: Math.max(0, events.length - shown.length) };
}

export type PillTone = "leaf" | "glass" | "coral" | "plum";
export interface BlockLook {
  broken: boolean;
  pill: { tone: PillTone; text: string };
}

const FIRST_BROKEN: Record<string, string> = {
  order: "Link broken",
  prev_hash: "Link broken",
  hash: "Hash mismatch",
  digest: "Hash mismatch",
  receipt_fields: "Hash mismatch",
  receipt_missing: "Signature failed",
  key_missing: "Signature failed",
  signature: "Signature failed",
  checkpoint_signature: "Checkpoint failed",
  checkpoint_truncated: "Checkpoint failed",
  checkpoint_mismatch: "Checkpoint failed",
  checkpoint_malformed: "Checkpoint failed",
};

/** The index of the first block at or after `brokenAt`, or -1 when nothing is broken. */
export function firstBrokenIndex(blocks: ChainBlock[], answer: LabAnswer | null): number {
  if (!answer || answer.ok || answer.brokenAt === null) return -1;
  const at = answer.brokenAt;
  return blocks.findIndex((b) => b.seq >= at);
}

/**
 * The pill and the broken flag of each block. Blocks at and after the break are broken (coral): the first names what failed,
 * the rest read "Not verified". Before an answer, or while one is pending, nothing is claimed.
 */
export function blockLooks(blocks: ChainBlock[], answer: LabAnswer | null, checking: boolean): BlockLook[] {
  if (checking) return blocks.map(() => ({ broken: false, pill: { tone: "plum", text: "Checking" } }));
  if (!answer || (!answer.ok && answer.brokenAt === null)) return blocks.map(() => ({ broken: false, pill: { tone: "plum", text: "Not checked" } }));
  const first = firstBrokenIndex(blocks, answer);
  return blocks.map((b, i) => {
    if (first !== -1 && i >= first) {
      return { broken: true, pill: { tone: "coral", text: i === first ? (FIRST_BROKEN[answer.kind ?? ""] ?? "Not valid") : "Not verified" } };
    }
    return { broken: false, pill: b.kind === "checkpoint" ? { tone: "glass", text: "Checkpoint" } : { tone: "leaf", text: "Signature ok" } };
  });
}

/** The blocks the sweep visits, in order: every block for a pass, up to and including the first broken block for a failure. */
export function sweepOrder(blocks: ChainBlock[], answer: LabAnswer | null): number[] {
  const first = firstBrokenIndex(blocks, answer);
  const end = first === -1 ? blocks.length : first + 1;
  return Array.from({ length: end }, (_, i) => i);
}

export interface BannerView {
  tone: "leaf" | "coral" | "plum";
  title: string;
  reason: string;
}

/** The status banner (D5): passed in leaf, failed in coral with the seq and the server's reason, checking in plum. */
export function bannerView(answer: LabAnswer | null, checking: boolean, copy: LedgerExport): BannerView {
  if (checking) return { tone: "plum", title: "Checking the copy", reason: "The server is recomputing every hash link, signature and checkpoint." };
  if (!answer) return { tone: "plum", title: "Not checked yet", reason: "Choose Verify exported copy to check it." };
  if (answer.ok) {
    const n = Array.isArray(copy?.events) ? copy.events.length : 0;
    const hasCheckpoint = Array.isArray(copy?.checkpoints) && copy.checkpoints.length > 0;
    if (answer.keysTrusted === false) return { tone: "leaf", title: "Passed: the copy is consistent with the keys inside it", reason: answer.reason };
    return {
      tone: "leaf",
      title: hasCheckpoint ? `Passed: ${n} chained ${n === 1 ? "event" : "events"} and the checkpoint verified` : "Passed: every signature and hash link verified",
      reason: answer.reason,
    };
  }
  if (answer.brokenAt === null) return { tone: "coral", title: "The copy was not checked", reason: answer.reason };
  return { tone: "coral", title: `Verification failed at seq #${answer.brokenAt}`, reason: answer.reason };
}

export const NETWORK_ANSWER: LabAnswer = {
  ok: false,
  brokenAt: null,
  reason: "The check could not reach the server. Nothing was changed. Try again in a moment.",
};

/** Reads a verify response body into a LabAnswer, so a malformed answer can never show as a pass. */
export function readAnswer(status: number, body: unknown): LabAnswer {
  const o = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const reason = typeof o.reason === "string" && o.reason.length > 0 ? o.reason : NETWORK_ANSWER.reason;
  const brokenAt = Number.isInteger(o.brokenAt) ? (o.brokenAt as number) : null;
  if (status === 200 && o.ok === true) return { ok: true, brokenAt: null, reason, keysTrusted: o.keysTrusted === false ? false : undefined };
  return { ok: false, brokenAt: status === 200 ? brokenAt : null, reason, kind: typeof o.kind === "string" ? o.kind : undefined };
}

/** What `/trust#verify` shows about an uploaded file before and after the check: hashes and counts only (AC-R12.11). */
export interface CopySummary {
  events: number;
  receipts: number;
  headSeq: number | null;
  headHash: string | null;
  checkpoint: { seq: number; hash: string } | null;
}

export function copySummary(value: unknown): CopySummary | null {
  const o = value as Partial<LedgerExport> | null;
  if (!o || typeof o !== "object" || !Array.isArray(o.events)) return null;
  const head = o.events[o.events.length - 1] as Partial<LedgerExport["events"][number]> | undefined;
  const cps = (Array.isArray(o.checkpoints) ? o.checkpoints : []).filter((c) => c && Number.isInteger(c.seq));
  const cp = [...cps].sort((a, b) => b.seq - a.seq)[0];
  return {
    events: o.events.length,
    receipts: Array.isArray(o.receipts) ? o.receipts.length : 0,
    headSeq: head && Number.isInteger(head.seq) ? (head.seq as number) : null,
    headHash: head ? short(head.hash) : null,
    checkpoint: cp ? { seq: cp.seq, hash: short(cp.headHash) } : null,
  };
}

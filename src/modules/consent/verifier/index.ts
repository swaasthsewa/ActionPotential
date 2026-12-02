// Ledger_Export and Ledger_Verifier (AC-R12.6a, AC-R12.6b, AC-R12.8, AC-R37.8, AC-R37.9, AC-P8a, AC-P8b). The stored ledger and an
// uploaded export go through the same verifyLedger function. Nothing here writes, and nothing here needs a database or the
// KeyService: keys arrive as SPKI PEM, either pinned by the caller or carried in the export.
// Checkpoints (original task 33.1): each signed checkpoint fixes the head hash at its seq. A chain shorter than a checkpoint, a
// chain whose hash at that seq differs from it, or a checkpoint whose signature fails, is a break. Without checkpoints, removing
// the newest events cannot be seen; a copy whose checkpoints were stripped proves only what its events prove.
import { createPublicKey } from "node:crypto";
import type { KeyObject } from "node:crypto";
import type { WorkspaceContext } from "../../../platform/clock/index.ts";
import type { KeyService } from "../../../platform/keys/index.ts";
import { eventHash, genesisHash, type ConsentStore } from "../ledger/index.ts";
import { computeDigest, verifyDigestSignature } from "../receipt/index.ts";
import { verifyCheckpointSignature } from "../checkpoint/index.ts";
import type { ConsentEvent, LedgerCheckpoint, SignedReceipt } from "../types.ts";

/**
 * The signed public fields of a receipt: everything its payload digest covers except the ids the export already carries. No
 * personal value, only the salted hashes (AC-R37.3, AC-R37.8). The standard Ledger_Export leaves them out; the Tamper_Lab's copy
 * carries them, so the chain track can show each event's purpose and a changed purpose is found by recomputing the digest.
 */
export type ReceiptFields = Pick<
  SignedReceipt,
  "personId" | "purpose" | "channel" | "basis" | "method" | "noticeVersion" | "capturedBy" | "capturedAt" | "evidenceRef" | "fieldHashes"
>;

export interface ExportedReceipt {
  id: string;
  payloadDigest: string;
  keyId: string;
  signature: string;
  /** Present in the Tamper_Lab's copy (withReceiptFields): the verifier then checks that they recompute to payloadDigest. */
  fields?: ReceiptFields;
}

/** JSON-safe, holds no personal field (AC-R37.8). */
export interface LedgerExport {
  version: 1;
  workspaceId: string;
  events: ConsentEvent[];
  receipts: ExportedReceipt[];
  /** Signed chain heads, oldest seq first (AC-R12.8). Absent in exports made before checkpoints shipped. */
  checkpoints?: LedgerCheckpoint[];
  /** keyId -> SPKI PEM, for every key id a receipt or a checkpoint names. */
  publicKeys: Record<string, string>;
}

/** Why a ledger fails. `reason` keeps the original short technical text; `plain` says the same in plain words for people. */
export type BreakKind =
  | "malformed"
  | "order"
  | "workspace"
  | "prev_hash"
  | "hash"
  | "receipt_missing"
  | "digest"
  | "receipt_fields"
  | "key_missing"
  | "signature"
  | "checkpoint_malformed"
  | "checkpoint_signature"
  | "checkpoint_truncated"
  | "checkpoint_mismatch";

/**
 * `keysTrusted` is true only when the caller pinned the keys (`trustedPublicKeys`). An unpinned export is checked against
 * the keys it carries, so a pass proves internal consistency only: whoever made the file could have re-signed it.
 */
export type VerifyResult = { ok: true; keysTrusted: boolean } | { ok: false; firstBreakSeq: number; reason: string; kind: BreakKind; plain: string };
export type VerifyBreak = Extract<VerifyResult, { ok: false }>;

export interface VerifyOptions {
  /** Keys the caller trusts, by key id. Without it an export is checked against the keys it carries and the result says keysTrusted: false. */
  trustedPublicKeys?: Record<string, string>;
}

const HEX = /^[0-9a-f]+$/;
const isStr = (v: unknown): v is string => typeof v === "string";
const short = (h: string): string => `${h.slice(0, 4)}…`;

function wellFormed(e: unknown): e is ConsentEvent {
  const o = e as Record<string, unknown> | null;
  return (
    !!o &&
    typeof o === "object" &&
    isStr(o.id) && isStr(o.workspaceId) && isStr(o.receiptId) && isStr(o.kind) && isStr(o.at) && isStr(o.actor) &&
    Number.isInteger(o.seq) &&
    [o.payloadDigest, o.prevHash, o.hash].every((h) => isStr(h) && HEX.test(h))
  );
}

function wellFormedCheckpoint(c: unknown): c is LedgerCheckpoint {
  const o = c as Record<string, unknown> | null;
  return (
    !!o &&
    typeof o === "object" &&
    isStr(o.workspaceId) && isStr(o.at) && isStr(o.keyId) &&
    Number.isInteger(o.seq) && (o.seq as number) >= 1 &&
    [o.headHash, o.signature].every((h) => isStr(h) && HEX.test(h))
  );
}

const brk = (firstBreakSeq: number, kind: BreakKind, reason: string, plain: string): VerifyBreak => ({ ok: false, firstBreakSeq, reason, kind, plain });

/** Checks the chain, every signature and every checkpoint, and reports the first break. Total: never throws on malformed input. */
export function verifyLedger(source: LedgerExport, opts: VerifyOptions = {}): VerifyResult {
  const events = Array.isArray(source?.events) ? source.events : [];
  const receipts = new Map<string, ExportedReceipt>();
  for (const r of Array.isArray(source?.receipts) ? source.receipts : []) if (r && isStr(r.id)) receipts.set(r.id, r);
  const keysTrusted = opts.trustedPublicKeys !== undefined;
  const pems = opts.trustedPublicKeys ?? source?.publicKeys ?? {};
  const keys = new Map<string, KeyObject | null>();
  const keyFor = (id: string): KeyObject | null => {
    if (!keys.has(id)) {
      try {
        keys.set(id, isStr(pems[id]) ? createPublicKey(pems[id]) : null);
      } catch {
        keys.set(id, null);
      }
    }
    return keys.get(id) ?? null;
  };

  // 1. The chain. hashAt holds the hash of every event of the unbroken prefix, by seq.
  const hashAt = new Map<number, string>();
  let chainBreak: VerifyBreak | null = null;
  let prev = isStr(source?.workspaceId) ? genesisHash(source.workspaceId) : "";
  for (let i = 0; i < events.length; i++) {
    const n = i + 1;
    const e = events[i];
    const fail = (kind: BreakKind, reason: string, plain: string): VerifyBreak => brk(n, kind, reason, plain);
    if (!wellFormed(e)) {
      chainBreak = fail("malformed", "event is malformed", `Seq ${n} is not in the expected format.`);
      break;
    }
    if (e.seq !== n) {
      const plain =
        e.seq > n
          ? n === 1
            ? `The copy starts at seq ${e.seq}, so seq 1${e.seq > 2 ? ` to ${e.seq - 1}` : ""} ${e.seq > 2 ? "were" : "was"} removed.`
            : `The copy goes from seq ${n - 1} to seq ${e.seq}, so seq ${n}${e.seq > n + 1 ? ` to ${e.seq - 1}` : ""} ${e.seq > n + 1 ? "were" : "was"} removed.`
          : `Seq ${e.seq} appears again after seq ${n - 1}, so the events were reordered or copied.`;
      chainBreak = fail("order", `seq is ${e.seq}, expected ${n}`, plain);
      break;
    }
    if (e.workspaceId !== source.workspaceId) {
      chainBreak = fail("workspace", "event belongs to another workspace", `Seq ${n} belongs to another workspace.`);
      break;
    }
    if (e.prevHash !== prev) {
      chainBreak = fail(
        "prev_hash",
        "prev_hash does not match the previous event",
        n === 1
          ? `Seq 1 does not start from this workspace's genesis value, so the start of the chain was changed.`
          : `Seq ${n} expected the previous hash ${short(prev)} of seq ${n - 1} but holds ${short(e.prevHash)}, so an event before it was changed or removed.`,
      );
      break;
    }
    if (eventHash(e.prevHash, e) !== e.hash) {
      chainBreak = fail("hash", "hash does not match the event", `The payload of seq ${n} changed: its hash no longer matches what it records.`);
      break;
    }
    const r = receipts.get(e.receiptId);
    if (!r) {
      chainBreak = fail("receipt_missing", "receipt is missing", `The receipt for seq ${n} is missing from the copy.`);
      break;
    }
    if (r.payloadDigest !== e.payloadDigest) {
      chainBreak = fail("digest", "payload digest does not match the receipt", `The receipt of seq ${n} changed: its digest no longer matches the event.`);
      break;
    }
    if (r.fields !== undefined && !fieldsMatch(source.workspaceId, r)) {
      chainBreak = fail(
        "receipt_fields",
        "receipt fields do not match the payload digest",
        `The payload digest changed on seq ${n}: the receipt's signed fields, such as its purpose, no longer recompute to the digest that was signed.`,
      );
      break;
    }
    const key = isStr(r.keyId) ? keyFor(r.keyId) : null;
    if (!key) {
      chainBreak = fail("key_missing", "public key is missing", `The signing key for the receipt of seq ${n} is missing.`);
      break;
    }
    if (!verifyDigestSignature(r.payloadDigest, r.signature, key)) {
      chainBreak = fail("signature", "signature is invalid", `The signature on the receipt of seq ${n} is not valid, so the receipt was changed or signed with another key.`);
      break;
    }
    hashAt.set(n, e.hash);
    prev = e.hash;
  }

  // 2. The checkpoints, oldest seq first. A chain break at or before a checkpoint's seq is already the earlier finding.
  const validEnd = chainBreak ? chainBreak.firstBreakSeq - 1 : events.length;
  const list = Array.isArray(source?.checkpoints) ? source.checkpoints : [];
  const sorted = [...list].sort((a, b) => (wellFormedCheckpoint(a) ? a.seq : 0) - (wellFormedCheckpoint(b) ? b.seq : 0));
  let lastGood = 0;
  let checkpointBreak: VerifyBreak | null = null;
  for (const c of sorted) {
    if (!wellFormedCheckpoint(c)) {
      checkpointBreak = brk(1, "checkpoint_malformed", "checkpoint is malformed", "A checkpoint in the copy is not in the expected format.");
      break;
    }
    if (c.workspaceId !== source.workspaceId) {
      checkpointBreak = brk(c.seq, "checkpoint_signature", "checkpoint belongs to another workspace", `The checkpoint at seq ${c.seq} belongs to another workspace.`);
      break;
    }
    const key = keyFor(c.keyId);
    if (!key || !verifyCheckpointSignature(c, key)) {
      checkpointBreak = brk(c.seq, "checkpoint_signature", "checkpoint signature is invalid", `The checkpoint at seq ${c.seq} does not carry a valid signature, so it was changed or made with another key.`);
      break;
    }
    if (chainBreak && c.seq >= chainBreak.firstBreakSeq) continue; // the chain broke first; nothing more to learn from this one
    if (c.seq > validEnd) {
      const from = validEnd + 1;
      checkpointBreak = brk(
        from,
        "checkpoint_truncated",
        "chain is shorter than a checkpoint",
        validEnd === 0
          ? `A checkpoint covers seq 1 to ${c.seq}, but the copy holds no events, so ${c.seq === 1 ? "seq 1 was" : `seq 1 to ${c.seq} were`} removed.`
          : `A checkpoint covers seq 1 to ${c.seq}, but the copy ends at seq ${validEnd}, so ${from === c.seq ? `seq ${from} was` : `seq ${from} to ${c.seq} were`} removed.`,
      );
      break;
    }
    const at = hashAt.get(c.seq);
    if (at !== c.headHash) {
      checkpointBreak = brk(
        lastGood + 1,
        "checkpoint_mismatch",
        "chain differs from a checkpoint",
        `The checkpoint at seq ${c.seq} expected the hash ${short(c.headHash)} but the copy has ${short(at ?? "")}, so an event ${lastGood + 1 === c.seq ? `at seq ${c.seq}` : `between seq ${lastGood + 1} and seq ${c.seq}`} was changed and the chain recomputed.`,
      );
      break;
    }
    lastGood = c.seq;
  }

  if (chainBreak && (!checkpointBreak || chainBreak.firstBreakSeq <= checkpointBreak.firstBreakSeq)) return withCheckpointNote(chainBreak, sorted, keyFor, source);
  if (checkpointBreak) return checkpointBreak;
  return { ok: true, keysTrusted };
}

/** True when a receipt's carried fields recompute to its payload digest. Never throws on malformed fields. */
function fieldsMatch(workspaceId: string, r: ExportedReceipt): boolean {
  const f = r.fields as Partial<ReceiptFields> | null | undefined;
  if (!f || typeof f !== "object") return false;
  try {
    return (
      computeDigest({
        id: r.id,
        workspaceId,
        personId: f.personId as string,
        purpose: f.purpose as ReceiptFields["purpose"],
        channel: f.channel as ReceiptFields["channel"],
        basis: f.basis as ReceiptFields["basis"],
        method: f.method as ReceiptFields["method"],
        noticeVersion: f.noticeVersion as string,
        capturedBy: f.capturedBy ?? null,
        capturedAt: f.capturedAt as string,
        evidenceRef: f.evidenceRef ?? null,
        fieldHashes: (f.fieldHashes ?? {}) as Record<string, string>,
      }) === r.payloadDigest
    );
  } catch {
    return false;
  }
}

/**
 * A seq gap found by the chain is also covered by any validly signed checkpoint at or after the missing seq (AC-P8b): say so, because
 * that checkpoint is what still proves the removal if someone rebuilt the links to hide the gap.
 */
function withCheckpointNote(b: VerifyBreak, checkpoints: unknown[], keyFor: (id: string) => KeyObject | null, source: LedgerExport): VerifyBreak {
  if (b.kind !== "order" || !b.plain.endsWith("removed.")) return b;
  const covering = checkpoints.find((c): c is LedgerCheckpoint => {
    if (!wellFormedCheckpoint(c) || c.workspaceId !== source.workspaceId || c.seq < b.firstBreakSeq) return false;
    const key = keyFor(c.keyId);
    return !!key && verifyCheckpointSignature(c, key);
  });
  if (!covering) return b;
  return { ...b, plain: `${b.plain} The signed checkpoint at seq ${covering.seq} covers seq 1 to ${covering.seq}, so the removal stays provable even if the links were rebuilt.` };
}

/** The Tamper_Lab's copy of an export: each receipt also carries its signed public fields (ReceiptFields). Server side only. */
export function withReceiptFields(exp: LedgerExport, receipts: SignedReceipt[]): LedgerExport {
  const byId = new Map(receipts.map((r) => [r.id, r]));
  return {
    ...exp,
    receipts: exp.receipts.map((x) => {
      const r = byId.get(x.id);
      if (!r) return x;
      const fields: ReceiptFields = {
        personId: r.personId,
        purpose: r.purpose,
        channel: r.channel,
        basis: r.basis,
        method: r.method,
        noticeVersion: r.noticeVersion,
        capturedBy: r.capturedBy,
        capturedAt: r.capturedAt,
        evidenceRef: r.evidenceRef,
        fieldHashes: r.fieldHashes,
      };
      return { ...x, fields };
    }),
  };
}

/** The shape `/api/consent/verify` answers with and the Tamper_Lab shows (CR1-R39.2, CR1-R39.3). */
export type PlainVerifyResult = { ok: true; brokenAt: null; reason: string; keysTrusted: boolean } | { ok: false; brokenAt: number; reason: string; kind: BreakKind };

export function plainResult(r: VerifyResult): PlainVerifyResult {
  if (!r.ok) return { ok: false, brokenAt: r.firstBreakSeq, reason: r.plain, kind: r.kind };
  return {
    ok: true,
    brokenAt: null,
    keysTrusted: r.keysTrusted,
    reason: r.keysTrusted
      ? "Every link, signature and checkpoint checks out against the trusted signing keys."
      : "Every link, signature and checkpoint checks out against the keys inside the copy. That shows the copy is consistent, not who signed it.",
  };
}

/**
 * Pure verification of an exported copy, for build-time checks (the sample ledger on `/trust`) and anywhere without a database.
 * `input` may be the JSON text or the parsed value. Pin keys with `trustedPublicKeys` (for the sample ledger, samplePublicKeys()).
 */
export function verifyExport(input: unknown, opts: VerifyOptions = {}): PlainVerifyResult {
  let data: unknown = input;
  if (typeof input === "string") {
    try {
      data = JSON.parse(input);
    } catch {
      return { ok: false, brokenAt: 1, reason: "The copy is not valid JSON.", kind: "malformed" };
    }
  }
  if (!data || typeof data !== "object" || !Array.isArray((data as LedgerExport).events)) {
    return { ok: false, brokenAt: 1, reason: "The copy is not a ledger export.", kind: "malformed" };
  }
  return plainResult(verifyLedger(data as LedgerExport, opts));
}

/** Reads every checkpoint of a workspace. Optional for the exporter so in-memory test stores need not provide one. */
export interface CheckpointReader {
  all(workspaceId: string): Promise<LedgerCheckpoint[]>;
}

export interface LedgerExporter {
  export(ctx: Pick<WorkspaceContext, "workspaceId">): Promise<LedgerExport>;
}

export function createLedgerExporter(deps: { store: ConsentStore; keys: KeyService; checkpoints?: CheckpointReader }): LedgerExporter {
  return {
    async export(ctx) {
      const [events, receipts, checkpoints] = await Promise.all([
        deps.store.allEvents(ctx.workspaceId),
        deps.store.allReceipts(ctx.workspaceId),
        deps.checkpoints ? deps.checkpoints.all(ctx.workspaceId) : Promise.resolve([]),
      ]);
      const publicKeys: Record<string, string> = {};
      for (const keyId of [...receipts.map((r) => r.keyId), ...checkpoints.map((c) => c.keyId)]) {
        publicKeys[keyId] ??= deps.keys.publicKey(ctx.workspaceId, keyId).export({ type: "spki", format: "pem" }).toString();
      }
      return {
        version: 1,
        workspaceId: ctx.workspaceId,
        events,
        receipts: receipts.map((r) => ({ id: r.id, payloadDigest: r.payloadDigest, keyId: r.keyId, signature: r.signature })),
        checkpoints: [...checkpoints].sort((a, b) => a.seq - b.seq),
        publicKeys,
      };
    },
  };
}

export interface LedgerVerifier {
  /** A stored ledger is read through the exporter, so both paths end in verifyLedger. */
  verifyStored(ctx: Pick<WorkspaceContext, "workspaceId">): Promise<VerifyResult>;
  verify(source: LedgerExport, opts?: VerifyOptions): VerifyResult;
}

export function createLedgerVerifier(deps: { store: ConsentStore; keys: KeyService; checkpoints?: CheckpointReader }): LedgerVerifier {
  const exporter = createLedgerExporter(deps);
  return {
    verify: verifyLedger,
    async verifyStored(ctx) {
      // Stored ledgers are checked against the keys derived locally, never ones read from the data.
      const snapshot = await exporter.export(ctx);
      return verifyLedger(snapshot, { trustedPublicKeys: snapshot.publicKeys });
    },
  };
}

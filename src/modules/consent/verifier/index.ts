// Ledger_Export and Ledger_Verifier (AC-R12.6a, AC-R12.6b, AC-R37.8, AC-R37.9). The stored ledger and an uploaded
// export go through the same verifyLedger function. Nothing here writes.
import { createPublicKey } from "node:crypto";
import type { KeyObject } from "node:crypto";
import type { WorkspaceContext } from "../../../platform/clock/index.ts";
import type { KeyService } from "../../../platform/keys/index.ts";
import { eventHash, genesisHash, type ConsentStore } from "../ledger/index.ts";
import { verifyDigestSignature } from "../receipt/index.ts";
import type { ConsentEvent } from "../types.ts";

export interface ExportedReceipt {
  id: string;
  payloadDigest: string;
  keyId: string;
  signature: string;
}

/** JSON-safe, holds no personal field (AC-R37.8). Checkpoints arrive with AC-R12.8 and are not exported yet. */
export interface LedgerExport {
  version: 1;
  workspaceId: string;
  events: ConsentEvent[];
  receipts: ExportedReceipt[];
  /** keyId -> SPKI PEM */
  publicKeys: Record<string, string>;
}

/**
 * `keysTrusted` is true only when the caller pinned the keys (`trustedPublicKeys`). An unpinned export is checked against
 * the keys it carries, so a pass proves internal consistency only: whoever made the file could have re-signed it.
 */
export type VerifyResult = { ok: true; keysTrusted: boolean } | { ok: false; firstBreakSeq: number; reason: string };

export interface VerifyOptions {
  /** Keys the caller trusts, by key id. Without it an export is checked against the keys it carries and the result says keysTrusted: false. */
  trustedPublicKeys?: Record<string, string>;
}

const HEX = /^[0-9a-f]+$/;
const isStr = (v: unknown): v is string => typeof v === "string";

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

/** Checks the chain and every signature and reports the first break. Total: never throws on malformed input. */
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

  let prev = isStr(source?.workspaceId) ? genesisHash(source.workspaceId) : "";
  for (let i = 0; i < events.length; i++) {
    const expected = i + 1;
    const fail = (reason: string): VerifyResult => ({ ok: false, firstBreakSeq: expected, reason });
    const e = events[i];
    if (!wellFormed(e)) return fail("event is malformed");
    if (e.seq !== expected) return fail(`seq is ${e.seq}, expected ${expected}`);
    if (e.workspaceId !== source.workspaceId) return fail("event belongs to another workspace");
    if (e.prevHash !== prev) return fail("prev_hash does not match the previous event");
    if (eventHash(e.prevHash, e) !== e.hash) return fail("hash does not match the event");
    const r = receipts.get(e.receiptId);
    if (!r) return fail("receipt is missing");
    if (r.payloadDigest !== e.payloadDigest) return fail("payload digest does not match the receipt");
    const key = isStr(r.keyId) ? keyFor(r.keyId) : null;
    if (!key) return fail("public key is missing");
    if (!verifyDigestSignature(r.payloadDigest, r.signature, key)) return fail("signature is invalid");
    prev = e.hash;
  }
  return { ok: true, keysTrusted };
}

export interface LedgerExporter {
  export(ctx: Pick<WorkspaceContext, "workspaceId">): Promise<LedgerExport>;
}

export function createLedgerExporter(deps: { store: ConsentStore; keys: KeyService }): LedgerExporter {
  return {
    async export(ctx) {
      const [events, receipts] = await Promise.all([deps.store.allEvents(ctx.workspaceId), deps.store.allReceipts(ctx.workspaceId)]);
      const publicKeys: Record<string, string> = {};
      for (const r of receipts) {
        publicKeys[r.keyId] ??= deps.keys.publicKey(ctx.workspaceId, r.keyId).export({ type: "spki", format: "pem" }).toString();
      }
      return {
        version: 1,
        workspaceId: ctx.workspaceId,
        events,
        receipts: receipts.map((r) => ({ id: r.id, payloadDigest: r.payloadDigest, keyId: r.keyId, signature: r.signature })),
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

export function createLedgerVerifier(deps: { store: ConsentStore; keys: KeyService }): LedgerVerifier {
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

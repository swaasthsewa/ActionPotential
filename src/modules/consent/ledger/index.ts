// Consent_Ledger append (AC-R12.2b, AC-R37.5 to AC-R37.7): serialised per workspace, gap-free seq,
// hash = SHA-256(prev_hash || canonical event). The canonical event holds payload_digest and no personal fields.
import { randomUUID } from "node:crypto";
import { now, type WorkspaceContext } from "../../../platform/clock/index.ts";
import { canonicalBytes, sha256Hex } from "../receipt/index.ts";
import type { ConsentEvent, EventKind, SignedReceipt } from "../types.ts";

export interface LedgerTx {
  /** Newest event of the workspace, or null for an empty chain. */
  head(): Promise<ConsentEvent | null>;
  insertReceipt(receipt: SignedReceipt): Promise<void>;
  insert(event: ConsentEvent): Promise<void>;
}

/**
 * Port for ledger storage. `withLock` must serialise callers per workspace (pg_advisory_xact_lock in Postgres) and run `fn`
 * as one transaction: if `fn` throws, nothing it inserted is kept.
 */
export interface ConsentStore {
  withLock<T>(workspaceId: string, fn: (tx: LedgerTx) => Promise<T>): Promise<T>;
  allEvents(workspaceId: string): Promise<ConsentEvent[]>;
  allReceipts(workspaceId: string): Promise<SignedReceipt[]>;
  receiptsForPerson(workspaceId: string, personId: string): Promise<SignedReceipt[]>;
  eventsForReceipts(workspaceId: string, receiptIds: string[]): Promise<ConsentEvent[]>;
  /**
   * True when the person is marked as under 18 (people.minor_flag), for the Consent_Gate's minor rule (AC-R38.7, AC-P11). Any
   * flag value but false must answer true. An unknown person may answer false: they hold no receipt, so the gate refuses them.
   */
  isMinor(workspaceId: string, personId: string): Promise<boolean>;
}

/** Fixed genesis value per workspace (AC-R37.6). */
export function genesisHash(workspaceId: string): string {
  return sha256Hex(`action-potential/consent-ledger/genesis/v1:${workspaceId}`);
}

type HashedFields = Pick<ConsentEvent, "workspaceId" | "receiptId" | "seq" | "kind" | "at" | "actor" | "payloadDigest">;

export function canonicalEvent(e: HashedFields): Buffer {
  return canonicalBytes({
    workspace_id: e.workspaceId,
    receipt_id: e.receiptId,
    seq: e.seq,
    kind: e.kind,
    at: e.at,
    actor: e.actor,
    payload_digest: e.payloadDigest,
  });
}

export function eventHash(prevHashHex: string, e: HashedFields): string {
  return sha256Hex(Buffer.from(prevHashHex, "hex"), canonicalEvent(e));
}

export interface AppendInput {
  kind: EventKind;
  actor: string;
  receiptId: string;
  payloadDigest: string;
  /** Present for a new receipt: stored in the same locked section as its first event. */
  receipt?: SignedReceipt;
}

export interface LedgerDeps {
  store: ConsentStore;
  system?: () => Date;
  newId?: () => string;
}

export interface ConsentLedger {
  append(input: AppendInput, ctx: WorkspaceContext): Promise<ConsentEvent>;
  /** Appends every input inside one locked transaction: all of them are stored or, on any failure, none. */
  appendMany(inputs: AppendInput[], ctx: WorkspaceContext): Promise<ConsentEvent[]>;
}

export function createLedger(deps: LedgerDeps): ConsentLedger {
  const newId = deps.newId ?? randomUUID;
  async function appendIn(tx: LedgerTx, input: AppendInput, ctx: WorkspaceContext): Promise<ConsentEvent> {
    if (input.receipt && (input.receipt.id !== input.receiptId || input.receipt.payloadDigest !== input.payloadDigest)) {
      throw new Error("receipt does not match the event");
    }
    const head = await tx.head();
    const fields: HashedFields = {
      workspaceId: ctx.workspaceId,
      receiptId: input.receiptId,
      seq: head ? head.seq + 1 : 1,
      kind: input.kind,
      at: now(ctx, deps.system).toISOString(),
      actor: input.actor,
      payloadDigest: input.payloadDigest,
    };
    const prevHash = head ? head.hash : genesisHash(ctx.workspaceId);
    const event: ConsentEvent = { id: newId(), ...fields, prevHash, hash: eventHash(prevHash, fields) };
    if (input.receipt) await tx.insertReceipt(input.receipt);
    await tx.insert(event);
    return event;
  }
  return {
    append: (input, ctx) => deps.store.withLock(ctx.workspaceId, (tx) => appendIn(tx, input, ctx)),
    appendMany: (inputs, ctx) =>
      deps.store.withLock(ctx.workspaceId, async (tx) => {
        const out: ConsentEvent[] = [];
        for (const input of inputs) out.push(await appendIn(tx, input, ctx));
        return out;
      }),
  };
}

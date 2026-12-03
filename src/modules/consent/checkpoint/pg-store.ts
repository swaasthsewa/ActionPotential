// Postgres CheckpointStore (original task 33.1; AC-R12.8). Columns follow migration 0003 (ledger_checkpoints) and 0025 (one
// checkpoint per seq). Every statement runs inside withWorkspace, so forced RLS applies. withLock takes the ledger's advisory lock
// (the same key as src/modules/consent/ledger/pg-store.ts), so no event is appended between reading the head and signing it.
// Postgres advisory locks are re-entrant within a session, so an erasure that appends and then checkpoints in one transaction
// takes the lock twice without waiting on itself.
import { withWorkspace, type TxClient } from "../../../platform/tenancy/index.ts";
import { ledgerLock } from "../../../platform/keys/index.ts";
import type { LedgerCheckpoint } from "../types.ts";
import type { CheckpointStore, CheckpointTx } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

export const CHECKPOINT_COLS = "id, workspace_id, seq, encode(head_hash, 'hex') AS head_hash, at, key_id, encode(signature, 'hex') AS signature";

export const toCheckpoint = (r: Row): LedgerCheckpoint => ({
  id: String(r.id),
  workspaceId: String(r.workspace_id),
  seq: Number(r.seq),
  headHash: String(r.head_hash),
  at: iso(r.at),
  keyId: String(r.key_id),
  signature: String(r.signature),
});

const LATEST = `SELECT ${CHECKPOINT_COLS} FROM ledger_checkpoints WHERE workspace_id = $1::uuid ORDER BY seq DESC LIMIT 1`;

/** The latest checkpoint, for `/consent` (AC-R12.8). Null when none has been written yet. */
export async function loadLatestCheckpoint(client: TxClient, ws: string): Promise<LedgerCheckpoint | null> {
  return withWorkspace(client, ws, async (tx) => {
    const row = rowsOf(await tx.query(LATEST, [ws]))[0];
    return row ? toCheckpoint(row) : null;
  });
}

export function createPgCheckpointStore(client: TxClient): CheckpointStore {
  return {
    withLock: (ws, fn) =>
      withWorkspace(client, ws, async (tx) => {
        await ledgerLock(tx, ws);
        const ctx: CheckpointTx = {
          head: async () => {
            const row = rowsOf(await tx.query("SELECT seq, encode(hash, 'hex') AS hash FROM consent_events WHERE workspace_id = $1::uuid ORDER BY seq DESC LIMIT 1", [ws]))[0];
            return row ? { seq: Number(row.seq), hash: String(row.hash) } : null;
          },
          latest: async () => {
            const row = rowsOf(await tx.query(LATEST, [ws]))[0];
            return row ? toCheckpoint(row) : null;
          },
          signingKeyId: async () => {
            const row = rowsOf(await tx.query("SELECT signing_key_id FROM workspaces WHERE id = $1::uuid", [ws]))[0];
            if (!row) throw new Error("workspace not found");
            return String(row.signing_key_id);
          },
          insert: async (c) => {
            await tx.query(
              "INSERT INTO ledger_checkpoints (id, workspace_id, seq, head_hash, at, key_id, signature) VALUES ($1::uuid, $2::uuid, $3, decode($4, 'hex'), $5::timestamptz, $6, decode($7, 'hex'))",
              [c.id, c.workspaceId, c.seq, c.headHash, c.at, c.keyId, c.signature],
            );
          },
        };
        return fn(ctx);
      }),
    latest: (ws) => loadLatestCheckpoint(client, ws),
    all: (ws) => withWorkspace(client, ws, async (tx) => rowsOf(await tx.query(`SELECT ${CHECKPOINT_COLS} FROM ledger_checkpoints WHERE workspace_id = $1::uuid ORDER BY seq`, [ws])).map(toCheckpoint)),
  };
}

// Postgres HolderStore for the receipt link (CR1-R41.1, CR1-R42.2). Columns follow migration 0003 (people, organisations,
// identities, consent_events, ledger_checkpoints). Every query runs inside withWorkspace, so forced RLS applies.
// Build it on a createPgTx client (workspaceTx() in the Web process).
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { CHECKPOINT_COLS, toCheckpoint } from "../modules/consent/checkpoint/pg-store.ts";
import type { HolderStore } from "./holder.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createPgHolderStore(client: TxClient): HolderStore {
  return {
    candidates: (ws, personId) =>
      UUID.test(personId)
        ? withWorkspace(client, ws, async (tx) => {
            const p = rowsOf(
              await tx.query(
                "SELECT p.display_name, o.name AS organisation FROM people p LEFT JOIN organisations o ON o.id = p.organisation_id AND o.workspace_id = p.workspace_id " +
                  "WHERE p.workspace_id = $1::uuid AND p.id = $2::uuid",
                [ws, personId],
              ),
            )[0];
            if (!p) return null;
            const ids = rowsOf(await tx.query("SELECT kind, value_normalised FROM identities WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND kind IN ('email', 'phone')", [ws, personId]));
            return {
              name: p.display_name == null ? null : String(p.display_name),
              organisation: p.organisation == null ? null : String(p.organisation),
              emails: ids.filter((r) => r.kind === "email").map((r) => String(r.value_normalised)),
              phones: ids.filter((r) => r.kind === "phone").map((r) => String(r.value_normalised)),
            };
          })
        : Promise.resolve(null),
    ledgerTip: (ws) =>
      withWorkspace(client, ws, async (tx) => {
        const head = rowsOf(await tx.query("SELECT seq, encode(hash, 'hex') AS hash FROM consent_events WHERE workspace_id = $1::uuid ORDER BY seq DESC LIMIT 1", [ws]))[0];
        const cp = rowsOf(await tx.query(`SELECT ${CHECKPOINT_COLS} FROM ledger_checkpoints WHERE workspace_id = $1::uuid ORDER BY seq DESC LIMIT 1`, [ws]))[0];
        const latest = cp ? toCheckpoint(cp) : null;
        return {
          head: head ? { seq: Number(head.seq), hash: String(head.hash) } : null,
          latestCheckpoint: latest ? { seq: latest.seq, headHash: latest.headHash, at: latest.at, keyId: latest.keyId, signature: latest.signature } : null,
        };
      }),
  };
}

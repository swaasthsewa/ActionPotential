// Postgres ConsentStore (AC-R37.7). Column names follow db/migrations/0003.
// Every statement runs inside withWorkspace so forced RLS applies; appends also take pg_advisory_xact_lock.
import { withWorkspace, type TxClient } from "../../../platform/tenancy/index.ts";
import { ledgerLock } from "../../../platform/keys/index.ts";
import type { ConsentEvent, SignedReceipt } from "../types.ts";
import type { ConsentStore, LedgerTx } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

export const EVENT_COLS =
  "id, workspace_id, receipt_id, seq, kind, at, actor, encode(payload_digest, 'hex') AS payload_digest, encode(prev_hash, 'hex') AS prev_hash, encode(hash, 'hex') AS hash";
export const RECEIPT_COLS =
  "id, workspace_id, person_id, purpose, channel, basis, method, notice_version, captured_by, captured_at, evidence_ref, field_hashes, field_salts, encode(payload_digest, 'hex') AS payload_digest, key_id, encode(signature, 'hex') AS signature";

const toEvent = (r: Row): ConsentEvent => ({
  id: String(r.id),
  workspaceId: String(r.workspace_id),
  receiptId: String(r.receipt_id),
  seq: Number(r.seq),
  kind: r.kind as ConsentEvent["kind"],
  at: iso(r.at),
  actor: String(r.actor),
  payloadDigest: String(r.payload_digest),
  prevHash: String(r.prev_hash),
  hash: String(r.hash),
});

export const toReceipt = (r: Row): SignedReceipt => ({
  id: String(r.id),
  workspaceId: String(r.workspace_id),
  personId: String(r.person_id),
  purpose: r.purpose as SignedReceipt["purpose"],
  channel: r.channel as SignedReceipt["channel"],
  basis: r.basis as SignedReceipt["basis"],
  method: r.method as SignedReceipt["method"],
  noticeVersion: String(r.notice_version),
  capturedBy: r.captured_by == null ? null : String(r.captured_by),
  capturedAt: iso(r.captured_at),
  evidenceRef: r.evidence_ref == null ? null : String(r.evidence_ref),
  fieldHashes: r.field_hashes as Record<string, string>,
  fieldSalts: (r.field_salts as Record<string, string> | null) ?? null,
  payloadDigest: String(r.payload_digest),
  keyId: String(r.key_id),
  signature: String(r.signature),
});

export function createPgConsentStore(client: TxClient): ConsentStore {
  const read = async <T>(ws: string, sql: string, params: unknown[], map: (r: Row) => T): Promise<T[]> =>
    withWorkspace(client, ws, async (tx) => rowsOf(await tx.query(sql, params)).map(map));

  return {
    withLock: (ws, fn) =>
      withWorkspace(client, ws, async (tx) => {
        await ledgerLock(tx, ws);
        const ltx: LedgerTx = {
          head: async () => {
            const rows = rowsOf(await tx.query(`SELECT ${EVENT_COLS} FROM consent_events WHERE workspace_id = $1::uuid ORDER BY seq DESC LIMIT 1`, [ws]));
            return rows[0] ? toEvent(rows[0]) : null;
          },
          insertReceipt: async (r) => {
            await tx.query(
              `INSERT INTO consent_receipts (id, workspace_id, person_id, purpose, channel, basis, method, notice_version, captured_by, captured_at,
                 evidence_ref, field_hashes, field_salts, payload_digest, key_id, signature)
               VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9::uuid, $10::timestamptz, $11, $12::jsonb, $13::jsonb,
                 decode($14, 'hex'), $15, decode($16, 'hex'))`,
              [r.id, r.workspaceId, r.personId, r.purpose, r.channel, r.basis, r.method, r.noticeVersion, r.capturedBy, r.capturedAt, r.evidenceRef,
               JSON.stringify(r.fieldHashes), r.fieldSalts ? JSON.stringify(r.fieldSalts) : null, r.payloadDigest, r.keyId, r.signature],
            );
          },
          insert: async (e) => {
            await tx.query(
              `INSERT INTO consent_events (id, workspace_id, receipt_id, seq, kind, at, actor, payload_digest, prev_hash, hash)
               VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::timestamptz, $7, decode($8, 'hex'), decode($9, 'hex'), decode($10, 'hex'))`,
              [e.id, e.workspaceId, e.receiptId, e.seq, e.kind, e.at, e.actor, e.payloadDigest, e.prevHash, e.hash],
            );
          },
        };
        return fn(ltx);
      }),
    allEvents: (ws) => read(ws, `SELECT ${EVENT_COLS} FROM consent_events WHERE workspace_id = $1::uuid ORDER BY seq`, [ws], toEvent),
    allReceipts: (ws) => read(ws, `SELECT ${RECEIPT_COLS} FROM consent_receipts WHERE workspace_id = $1::uuid ORDER BY id`, [ws], toReceipt),
    // CR-02 W3-C8 (CR2-R34.1): with the receipts of the people a reviewer joined to this one from a possible match ("Same person"
    // on /review: an applied merge of rule reviewed whose value is manual:<review item>), so a returning visitor's own answers
    // on the booth form count for the person a member confirmed they are. Undo stitch (status undone) takes them back out.
    receiptsForPerson: (ws, personId) =>
      read(
        ws,
        "WITH RECURSIVE joined(id) AS (SELECT $2::uuid UNION SELECT m.merged_person_id FROM merges m JOIN joined j ON m.survivor_person_id = j.id " +
          "WHERE m.workspace_id = $1::uuid AND m.status = 'applied' AND m.rule = 'reviewed' AND (m.snapshot ->> 'value') LIKE 'manual:%') " +
          `SELECT ${RECEIPT_COLS} FROM consent_receipts WHERE workspace_id = $1::uuid AND person_id IN (SELECT id FROM joined) ORDER BY id`,
        [ws, personId],
        toReceipt,
      ),
    // people.minor_flag (AC-P11): any value but false counts as a minor, so the Consent_Gate fails closed. A person with no row
    // has no receipts either (consent_receipts.person_id references people), so the gate refuses them anyway.
    isMinor: async (ws, personId) => {
      const rows = await read(ws, "SELECT minor_flag FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, personId], (r) => r.minor_flag);
      return rows.length > 0 && rows[0] !== false;
    },
    eventsForReceipts: (ws, ids) =>
      ids.length === 0
        ? Promise.resolve([])
        : read(ws, `SELECT ${EVENT_COLS} FROM consent_events WHERE workspace_id = $1::uuid AND receipt_id = ANY($2::uuid[]) ORDER BY seq`, [ws, ids], toEvent),
  };
}

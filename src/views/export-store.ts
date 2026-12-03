// Postgres reads for the owner's exports and print pages (CR-02 W2-H3, W2-H4; CR2-R28.1, CR2-R28.2). Each function takes the
// transaction client of a withWorkspace scope (forced RLS, role ap_app) and only reads, except recordExportAudit, which writes
// the one audit row of an export with its kind and row count only (no person data, CR2-R28.1).
// A listed person follows /people's rule: a person merged into another (an applied merge) and a person only named in someone
// else's message (an identity_person fact with mentionOnly) are not listed; the survivor stands for them.
import type { WorkspaceContext } from "../platform/clock/index.ts";
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { recordAudit } from "../platform/audit/index.ts";
import { PRICE_EVIDENCE_SQL } from "./today-store.ts";
import { quoteBacksValue, type PriceEvidence } from "./today.ts";
import { receiptById } from "./public-store.ts";
import type { ConsentEvent, SignedReceipt } from "../modules/consent/types.ts";
import type { ExportKind, PeopleExportRow, PersonStatus, PipelineExportRow } from "./exports.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The most rows one export holds; the page says so when a file is cut. */
export const EXPORT_ROW_LIMIT = 10_000;

const LISTED =
  "NOT EXISTS (SELECT 1 FROM merges m WHERE m.workspace_id = p.workspace_id AND m.merged_person_id = p.id AND m.status = 'applied') " +
  "AND NOT EXISTS (SELECT 1 FROM facts mf WHERE mf.workspace_id = p.workspace_id AND mf.person_id = p.id AND mf.kind = 'identity_person' AND (mf.value ->> 'mentionOnly') = 'true')";

const identity = (kind: "phone" | "email"): string =>
  `(SELECT i.value_normalised FROM identities i WHERE i.person_id = p.id AND i.workspace_id = p.workspace_id AND i.kind = '${kind}' ORDER BY i.created_at, i.id LIMIT 1)`;

const statusOf = (v: unknown): PersonStatus => (v === "withdrawn" || v === "erased" ? v : "active");
const str = (v: unknown): string | null => (v == null ? null : String(v));

const evidenceOf = (v: unknown): PriceEvidence[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? (JSON.parse(v) as unknown[]) : []).map((e: unknown) => {
    const o = (e ?? {}) as Record<string, unknown>;
    return { value: typeof o.value === "string" ? o.value : "", quote: typeof o.quote === "string" ? o.quote : "" };
  });

export async function readPeopleRows(tx: TxClient, ws: string, limit = EXPORT_ROW_LIMIT): Promise<PeopleExportRow[]> {
  return rowsOf(
    await tx.query(
      `SELECT p.id, p.display_name, p.status, p.created_at, o.name AS org, ${identity("phone")} AS phone, ${identity("email")} AS email, ` +
        "(SELECT op.stage FROM opportunities op WHERE op.workspace_id = p.workspace_id AND op.person_id = p.id ORDER BY op.last_activity_at DESC NULLS LAST, op.created_at DESC, op.id DESC LIMIT 1) AS stage, " +
        "(SELECT max(i.occurred_at) FROM interactions i WHERE i.workspace_id = p.workspace_id AND i.person_id = p.id AND i.direction <> 'mention') AS last_at " +
        "FROM people p LEFT JOIN organisations o ON o.id = p.organisation_id AND o.workspace_id = p.workspace_id " +
        `WHERE p.workspace_id = $1::uuid AND ${LISTED} ORDER BY lower(p.display_name), p.id LIMIT $2`,
      [ws, limit],
    ),
  ).map((r) => ({
    id: String(r.id),
    name: String(r.display_name ?? ""),
    status: statusOf(r.status),
    organisation: str(r.org),
    phone: str(r.phone),
    email: str(r.email),
    stage: str(r.stage) as PeopleExportRow["stage"],
    lastInteractionAt: iso(r.last_at),
    createdAt: iso(r.created_at) ?? "",
  }));
}

/**
 * Every deal (opportunity) with its person, newest activity first; with `eventId`, only the deals of people met at that event
 * (a capture there, or a booth receipt whose evidence names it). `quoted` is the Today rule: a price fact with a quote states
 * exactly this amount in rupees.
 */
export async function readPipelineRows(tx: TxClient, ws: string, opts: { limit?: number; eventId?: string } = {}): Promise<PipelineExportRow[]> {
  const event = opts.eventId && UUID.test(opts.eventId) ? opts.eventId.toLowerCase() : null;
  return rowsOf(
    await tx.query(
      `SELECT o.id, o.stage, o.value_minor, o.currency, o.last_activity_at, o.closed_value_minor, p.display_name, p.status, org.name AS org, ${PRICE_EVIDENCE_SQL} AS evidence ` +
        "FROM opportunities o JOIN people p ON p.id = o.person_id AND p.workspace_id = o.workspace_id " +
        "LEFT JOIN organisations org ON org.id = coalesce(o.organisation_id, p.organisation_id) AND org.workspace_id = o.workspace_id " +
        `WHERE o.workspace_id = $1::uuid AND ${LISTED} ` +
        "AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM captures c WHERE c.workspace_id = o.workspace_id AND c.person_id = o.person_id AND c.event_id = $3::uuid) " +
        "  OR EXISTS (SELECT 1 FROM consent_receipts r WHERE r.workspace_id = o.workspace_id AND r.person_id = o.person_id " +
        "    AND (r.evidence_ref = 'event:' || $3::text OR starts_with(r.evidence_ref, 'event:' || $3::text || ';')))) " +
        "ORDER BY o.last_activity_at DESC NULLS LAST, o.created_at DESC, o.id DESC LIMIT $2",
      [ws, opts.limit ?? EXPORT_ROW_LIMIT, event],
    ),
  ).map((r) => {
    const value = r.value_minor == null ? null : Number(r.value_minor);
    const inr = r.currency == null || r.currency === "INR";
    return {
      id: String(r.id),
      personName: String(r.display_name ?? ""),
      personStatus: statusOf(r.status),
      organisation: str(r.org),
      stage: String(r.stage) as PipelineExportRow["stage"],
      valueMinor: value !== null && Number.isSafeInteger(value) ? value : null,
      currency: str(r.currency),
      closedValueMinor: r.closed_value_minor == null ? null : Number(r.closed_value_minor),
      quoted: value !== null && inr && quoteBacksValue(value, evidenceOf(r.evidence)),
      lastActivityAt: iso(r.last_activity_at),
    };
  });
}

/** Names and statuses of the given people (an audience's excluded people carry ids only). */
export async function readPeopleNames(tx: TxClient, ws: string, ids: readonly string[]): Promise<Map<string, { name: string; status: PersonStatus }>> {
  const clean = [...new Set(ids.filter((x) => UUID.test(x)))];
  if (clean.length === 0) return new Map();
  return new Map(
    rowsOf(await tx.query("SELECT id, display_name, status FROM people WHERE workspace_id = $1::uuid AND id = ANY($2::uuid[])", [ws, clean])).map((r) => [
      String(r.id),
      { name: String(r.display_name ?? ""), status: statusOf(r.status) },
    ]),
  );
}

/** The export's audit row: the kind and the row count, nothing about any person. */
export async function recordExportAudit(tx: TxClient, ctx: WorkspaceContext, actor: string, kind: ExportKind, rows: number): Promise<void> {
  await recordAudit(tx, ctx, { actor, action: "export.csv", entity: "export", entityId: kind, after: { kind, rows } });
}

export interface ReceiptPacket {
  receipt: SignedReceipt;
  events: ConsentEvent[];
  person: { name: string; status: PersonStatus } | null;
  business: string | null;
}

const EVENT_COLS = "id, workspace_id, receipt_id, seq, kind, at, actor, encode(payload_digest, 'hex') AS payload_digest, encode(prev_hash, 'hex') AS prev_hash, encode(hash, 'hex') AS hash";

/** One receipt of this workspace, its ledger events in order, the person's name and status, and the business name. */
export async function readReceiptPacket(client: TxClient, ws: string, id: string): Promise<ReceiptPacket | null> {
  if (!UUID.test(id)) return null;
  const receipt = await receiptById(client, ws, id);
  if (!receipt) return null;
  return withWorkspace(client, ws, async (tx) => {
    const events = rowsOf(await tx.query(`SELECT ${EVENT_COLS} FROM consent_events WHERE workspace_id = $1::uuid AND receipt_id = $2::uuid ORDER BY seq`, [ws, id])).map(
      (r): ConsentEvent => ({
        id: String(r.id),
        workspaceId: String(r.workspace_id),
        receiptId: String(r.receipt_id),
        seq: Number(r.seq),
        kind: r.kind as ConsentEvent["kind"],
        at: iso(r.at) ?? "",
        actor: String(r.actor),
        payloadDigest: String(r.payload_digest),
        prevHash: r.prev_hash == null ? "" : String(r.prev_hash),
        hash: String(r.hash),
      }),
    );
    const names = await readPeopleNames(tx, ws, [receipt.personId]);
    const business = rowsOf(await tx.query("SELECT name FROM workspaces WHERE id = $1::uuid", [ws]))[0];
    return { receipt, events, person: names.get(receipt.personId) ?? null, business: business?.name == null ? null : String(business.name) };
  });
}

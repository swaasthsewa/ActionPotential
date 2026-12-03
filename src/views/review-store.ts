// Postgres reader for the Review_Queue page. UNVERIFIED: written without a database. Reads only; RLS scopes by workspace.
// Open items only: a decided item (resolution set, migration 0019) leaves the list. Possible duplicates come from the stored
// identity proposals, minus those a reviewer already merged or rejected (review_items rows of reason possible_duplicate).
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { createPgIdentityStore } from "../modules/identity/pg-store.ts";
import { pendingViaOf } from "../modules/identity/pending-match.ts";
import { duplicateRecords, type AcceptAllRecord, type DuplicateRecord, type PendingMatchKind, type PendingMatchPerson, type PendingMatchRecord, type ReviewRecord } from "./review.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const str = (v: unknown): string | null => (v == null ? null : String(v));
export const REVIEW_LIMIT = 200;
export const DUPLICATE_LIMIT = 100;

export const toReviewRecord = (r: Row): ReviewRecord => ({
  id: String(r.id),
  importId: String(r.import_ref),
  importSource: str(r.import_source),
  reason: String(r.reason),
  detail: String(r.detail),
  fact: r.fact_kind == null ? null : { kind: String(r.fact_kind), value: String(r.fact_value ?? ""), quote: str(r.fact_quote), confidence: str(r.fact_confidence), status: str(r.fact_status), simulated: r.fact_simulated === true },
});

/**
 * The /review predicate for open review items (alias `ri`, workspace in $1): not yet decided, and not a possible duplicate,
 * because duplicates are listed from the identity proposals (openDuplicateRecords). Today counts with it too (CR1-R5.1).
 */
export const OPEN_REVIEW_ITEM_SQL = "ri.workspace_id = $1::uuid AND ri.resolution IS NULL AND ri.reason <> 'possible_duplicate'";

export async function loadReviewRecords(client: TxClient, workspaceId: string): Promise<ReviewRecord[]> {
  return withWorkspace(client, workspaceId, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT ri.id, ri.import_ref, ri.reason, ri.detail, im.source AS import_source, " +
          "f.kind AS fact_kind, f.value #>> '{}' AS fact_value, f.quote AS fact_quote, f.confidence_label AS fact_confidence, f.status AS fact_status, f.simulated AS fact_simulated " +
          "FROM review_items ri " +
          "LEFT JOIN imports im ON im.id::text = ri.import_ref AND im.workspace_id = ri.workspace_id " +
          "LEFT JOIN facts f ON f.id = ri.fact_id AND f.workspace_id = ri.workspace_id " +
          `WHERE ${OPEN_REVIEW_ITEM_SQL} ` +
          "ORDER BY ri.created_at DESC, ri.id DESC LIMIT $2",
        [workspaceId, REVIEW_LIMIT],
      ),
    ).map(toReviewRecord),
  );
}

/** Proposal ids a reviewer already decided. */
export async function loadDecidedProposals(client: TxClient, workspaceId: string): Promise<Set<string>> {
  return withWorkspace(client, workspaceId, async (tx) =>
    new Set(
      rowsOf(
        await tx.query("SELECT source_ref FROM review_items WHERE workspace_id = $1::uuid AND reason = 'possible_duplicate' AND resolution IS NOT NULL", [workspaceId]),
      ).map((r) => String(r.source_ref)),
    ),
  );
}

/** Every open duplicate proposal: the stored identity proposals minus the decided ones. */
export async function openDuplicateRecords(client: TxClient, workspaceId: string): Promise<DuplicateRecord[]> {
  const state = await createPgIdentityStore(client).load(workspaceId);
  return duplicateRecords(state, await loadDecidedProposals(client, workspaceId));
}

export async function loadDuplicateRecords(client: TxClient, workspaceId: string): Promise<DuplicateRecord[]> {
  return (await openDuplicateRecords(client, workspaceId)).slice(0, DUPLICATE_LIMIT);
}

// ---- Possible matches of a new person (CR-02 W2-C4 and W3-C8; CR2-R20.2, CR2-R34.1) ----

/**
 * The open possible matches (alias `ri`, workspace in $1): undecided review items of reason possible_duplicate whose import_ref
 * is "manual" (a quick lead, a booth form, a handshake answer or a card: src/modules/identity/pending-match-pg.ts), with the
 * pending_match fact on the new person. A side that was erased, or a new person already merged away, drops the item from the list.
 */
export const OPEN_PENDING_MATCH_SQL =
  "ri.workspace_id = $1::uuid AND ri.resolution IS NULL AND ri.reason = 'possible_duplicate' AND ri.import_ref = 'manual' " +
  "AND f.kind = 'pending_match' AND np.status <> 'erased' AND xp.status <> 'erased' " +
  "AND NOT EXISTS (SELECT 1 FROM merges m WHERE m.workspace_id = ri.workspace_id AND m.merged_person_id = np.id AND m.status = 'applied')";
const PENDING_MATCH_FROM =
  "FROM review_items ri JOIN facts f ON f.id = ri.fact_id AND f.workspace_id = ri.workspace_id " +
  "JOIN people np ON np.id = f.person_id AND np.workspace_id = ri.workspace_id " +
  "JOIN people xp ON xp.id::text = (f.value ->> 'matchedPersonId') AND xp.workspace_id = ri.workspace_id ";
export const PENDING_MATCH_LIMIT = 100;
/**
 * The new person (alias `np`) holds the visitor's own live answer: a self_qr receipt whose purpose has no later withdrawal or
 * erasure among their receipts. The decision (review-actions-store.ts) uses the same rule to make a withdrawn person active.
 */
export const SELF_CONSENT_SQL =
  "EXISTS (SELECT 1 FROM consent_receipts r JOIN consent_events g ON g.receipt_id = r.id AND g.workspace_id = r.workspace_id AND g.kind = 'granted' " +
  "WHERE r.workspace_id = np.workspace_id AND r.person_id = np.id AND r.method = 'self_qr' AND NOT EXISTS (SELECT 1 FROM consent_receipts r2 " +
  "JOIN consent_events w ON w.receipt_id = r2.id AND w.workspace_id = r2.workspace_id AND w.kind IN ('withdrawn', 'erased') " +
  "WHERE r2.workspace_id = r.workspace_id AND r2.person_id = r.person_id AND (r2.purpose = r.purpose OR w.kind = 'erased') AND w.seq > g.seq))";

const PERSON_COLS = (a: string): string =>
  `${a}.id AS ${a}_id, ${a}.display_name AS ${a}_name, ${a}.status AS ${a}_status, ${a}.minor_flag AS ${a}_minor, ` +
  `(SELECT o.name FROM organisations o WHERE o.id = ${a}.organisation_id AND o.workspace_id = ${a}.workspace_id) AS ${a}_org, ` +
  `coalesce((SELECT array_agg(i.value_normalised ORDER BY i.value_normalised) FROM identities i WHERE i.workspace_id = ${a}.workspace_id AND i.person_id = ${a}.id AND i.kind = 'email'), '{}') AS ${a}_emails, ` +
  `coalesce((SELECT array_agg(i.value_normalised ORDER BY i.value_normalised) FROM identities i WHERE i.workspace_id = ${a}.workspace_id AND i.person_id = ${a}.id AND i.kind = 'phone'), '{}') AS ${a}_phones`;

const KINDS: readonly PendingMatchKind[] = ["email", "phone", "name_organisation"];
const personOf = (r: Row, a: string): PendingMatchPerson => ({
  id: String(r[`${a}_id`]),
  name: String(r[`${a}_name`] ?? ""),
  organisation: str(r[`${a}_org`]),
  status: r[`${a}_status`] === "withdrawn" ? "withdrawn" : "active",
  emails: Array.isArray(r[`${a}_emails`]) ? (r[`${a}_emails`] as unknown[]).map(String) : [],
  phones: Array.isArray(r[`${a}_phones`]) ? (r[`${a}_phones`] as unknown[]).map(String) : [],
  minor: r[`${a}_minor`] === true,
});

export function toPendingMatchRecord(r: Row): PendingMatchRecord {
  const value = (typeof r.value === "string" ? JSON.parse(r.value) : r.value) as { kinds?: unknown; via?: unknown } | null;
  const kinds = Array.isArray(value?.kinds) ? value.kinds.filter((k): k is PendingMatchKind => (KINDS as readonly unknown[]).includes(k)) : [];
  return {
    itemId: String(r.id),
    at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    kinds,
    added: personOf(r, "np"),
    existing: personOf(r, "xp"),
    via: pendingViaOf(value?.via),
    selfConsent: r.self_consent === true,
  };
}

/** The open possible matches, newest first. */
export async function loadPendingMatches(client: TxClient, workspaceId: string): Promise<PendingMatchRecord[]> {
  return withWorkspace(client, workspaceId, async (tx) =>
    rowsOf(
      await tx.query(
        `SELECT ri.id, ri.created_at, f.value, ${PERSON_COLS("np")}, ${PERSON_COLS("xp")}, ${SELF_CONSENT_SQL} AS self_consent ${PENDING_MATCH_FROM}WHERE ${OPEN_PENDING_MATCH_SQL} ORDER BY ri.created_at DESC, ri.id DESC LIMIT $2`,
        [workspaceId, PENDING_MATCH_LIMIT],
      ),
    ).map(toPendingMatchRecord),
  );
}

/**
 * CR1-R5.1, AC-R9.4c: what /review lists, counted without its page limits: open review items (OPEN_REVIEW_ITEM_SQL), open
 * duplicate proposals and open possible matches of people added by hand (CR2-R20.2). Deciding one lowers it at once.
 */
export async function countReviewWaiting(client: TxClient, workspaceId: string): Promise<number> {
  const items = await withWorkspace(client, workspaceId, async (tx) => {
    const open = Number(rowsOf(await tx.query(`SELECT count(*) AS n FROM review_items ri WHERE ${OPEN_REVIEW_ITEM_SQL}`, [workspaceId]))[0]?.n ?? 0);
    const matches = Number(rowsOf(await tx.query(`SELECT count(*) AS n ${PENDING_MATCH_FROM}WHERE ${OPEN_PENDING_MATCH_SQL}`, [workspaceId]))[0]?.n ?? 0);
    return open + matches;
  });
  return items + (await openDuplicateRecords(client, workspaceId)).length;
}

/** Imports with high-confidence Facts still proposed (AC-R7.3), newest import first. */
export async function loadAcceptAllRecords(client: TxClient, workspaceId: string): Promise<AcceptAllRecord[]> {
  return withWorkspace(client, workspaceId, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT f.import_ref, im.source AS import_source, count(*)::int AS n, max(f.ord) AS last " +
          "FROM facts f LEFT JOIN imports im ON im.id::text = f.import_ref AND im.workspace_id = f.workspace_id " +
          "WHERE f.workspace_id = $1::uuid AND f.confidence_label = 'high' AND f.status = 'proposed' AND f.import_ref IS NOT NULL " +
          "GROUP BY f.import_ref, im.source ORDER BY last DESC LIMIT 50",
        [workspaceId],
      ),
    ).map((r) => ({ importId: String(r.import_ref), importSource: str(r.import_source), count: Number(r.n) })),
  );
}

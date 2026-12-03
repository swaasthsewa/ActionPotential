// The daily retention job (CR-02 W3-L8; CR2-R42.1; original task 36, AC-R40.1 to AC-R40.3, AC-R32.8; CR1-R50.5). Migration 0046.
// It does what the receipt page says about how long a person's details are kept (RETENTION_WORDS in src/views/public-consent.ts,
// the RETENTION table in src/modules/consent/retention.ts), with the periods taken from that table:
//   - an erasure request is completed on its due date (ERASURE_DUE_DAYS after it was made);
//   - a person who withdrew every purpose is erased WITHDRAWN_GRACE_DAYS after the last withdrawal;
//   - a person whose newest message was a clear no, with no new consent since, is erased PEOPLE_AFTER_BASIS_DAYS after it;
//   - a person with a legal hold is never erased by the job ("unless the law requires us to keep them"); only counted;
//   - source item text and author labels are removed RETENTION.source_text.days after they were stored, and the facts that
//     point at those items lose their quotes (they keep the pointer).
// An erasure is the owner's erasure (src/modules/erasure): erase_person, one `erased` event per receipt, the person's open
// requests completed, then one new checkpoint for the run. Receipts, consent events, checkpoints and the audit log are never
// deleted (append-only); the signed record is kept "for 7 years as proof", and longer.
// The job is staged (W3-L1): every erasure and every redaction batch is its own short transaction, so one person's failure
// rolls back only that person, and nothing holds the ledger lock for the whole run. A retry is idempotent: an erased person
// is not due again, a redacted item is not picked again, and the run's counts are added once (scope.once).
// Times are the workspace's Clock (now(ctx)), so a demo copy's time travel moves the job too.
import { now, type WorkspaceContext } from "../clock/index.ts";
import { recordAudit } from "../audit/index.ts";
import { withWorkspace, type TxClient } from "../tenancy/index.ts";
import type { KeyService } from "../keys/index.ts";
import { staged, type StagedHandler } from "./index.ts";
import type { Schedule } from "../../scheduler.ts";
import { RETENTION, WITHDRAWN_GRACE_DAYS } from "../../modules/consent/retention.ts";
import { createLedger } from "../../modules/consent/ledger/index.ts";
import { createPgConsentStore } from "../../modules/consent/ledger/pg-store.ts";
import { createCheckpointWriter } from "../../modules/consent/checkpoint/index.ts";
import { createPgCheckpointStore } from "../../modules/consent/checkpoint/pg-store.ts";
import { createPgErasureStore } from "../../modules/erasure/pg-store.ts";

export const RETENTION_QUEUE = "retention_daily";
/** The actor of the job's audit rows and ledger events. */
export const RETENTION_ACTOR = "system:retention";

/** "While the basis is valid, plus 365 days" (RETENTION.people.window): days kept after a clear no. */
export const PEOPLE_AFTER_BASIS_DAYS = 365;
/** Days a source item's text is kept after it was stored (RETENTION.source_text). */
export const SOURCE_TEXT_DAYS: number = RETENTION.source_text.days ?? 365;

const DAY_MS = 86_400_000;
const day = (at: Date): string => at.toISOString().slice(0, 10);

/** Once a day per workspace; the key makes a repeated tick, or two Schedulers, enqueue one job. */
export const dailyRetention: Schedule = { queue: RETENTION_QUEUE, keyFor: (at) => `daily:${day(at)}` };

export type DueReason = "erasure_request" | "withdrawn" | "clear_no";

export interface DuePerson {
  personId: string;
  reason: DueReason;
  since: string;
  held: boolean;
}

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => {
  const rows = r && typeof r === "object" ? (r as { rows?: unknown }).rows : undefined;
  return Array.isArray(rows) ? (rows as Row[]) : [];
};
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const REASONS: readonly DueReason[] = ["erasure_request", "withdrawn", "clear_no"];

/** Who the job erases at `at`, and why (retention_due, migration 0046). Call inside withWorkspace. */
export async function duePeople(tx: Pick<TxClient, "query">, workspaceId: string, at: Date, limit = 100): Promise<DuePerson[]> {
  const rows = rowsOf(
    await tx.query("SELECT person_id, reason, since, held FROM retention_due($1::uuid, $2::timestamptz, $3::integer, $4::integer, $5::integer)", [
      workspaceId, at.toISOString(), WITHDRAWN_GRACE_DAYS, PEOPLE_AFTER_BASIS_DAYS, limit,
    ]),
  );
  return rows
    .filter((r) => REASONS.includes(r.reason as DueReason))
    .map((r) => ({ personId: String(r.person_id), reason: r.reason as DueReason, since: iso(r.since), held: r.held === true }));
}

export interface RetentionDeps {
  keys: KeyService;
  /** The system clock; the workspace's offset is added to it. Injectable for tests. */
  system?: () => Date;
  /** People per batch (default 50) and batches per run (default 4): a big backlog is worked off over several days. */
  batch?: number;
  maxBatches?: number;
  /** Source items per redaction batch (default 500), with the same number of batches. */
  redactBatch?: number;
}

export interface RetentionCounts {
  erased: number;
  held: number;
  redacted: number;
}

/** Erases one person as the owner's erasure does, inside the caller's transaction. False when there was nothing to erase. */
async function eraseOne(tx: TxClient, ctx: WorkspaceContext, personId: string, deps: RetentionDeps): Promise<boolean> {
  const store = createPgErasureStore(tx);
  const out = await store.erasePerson(ctx.workspaceId, personId, RETENTION_ACTOR);
  if (!out || out.alreadyErased) return false;
  if (out.receipts.length > 0) {
    const ledger = createLedger({ store: createPgConsentStore(tx), system: deps.system });
    await ledger.appendMany(out.receipts.map((r) => ({ kind: "erased" as const, actor: RETENTION_ACTOR, receiptId: r.id, payloadDigest: r.payloadDigest })), ctx);
  }
  await store.completeOpenRequests(ctx, out.people, null, RETENTION_ACTOR, now(ctx, deps.system));
  return true;
}

/** The retention_daily handler (staged: no transaction spans the run). */
export function retentionHandler(deps: RetentionDeps): StagedHandler {
  const batch = deps.batch ?? 50;
  const batches = deps.maxBatches ?? 4;
  const redactBatch = deps.redactBatch ?? 500;
  return staged(async (job, scope) => {
    const ws = job.workspaceId;
    const ctx = await scope.tx(async (tx): Promise<WorkspaceContext> => {
      const row = rowsOf(await tx.query("SELECT clock_offset_days FROM workspaces WHERE id = $1::uuid", [ws]))[0];
      return { workspaceId: ws, clockOffsetDays: Number(row?.clock_offset_days ?? 0) };
    });
    const at = now(ctx, deps.system);
    const tried = new Set<string>();
    const held = new Set<string>();
    let erased = 0;
    let failed = 0;
    let lastFailure: unknown;
    for (let b = 0; b < batches; b++) {
      // Held people sort last, so asking for `batch` more than the held ones seen gives a full batch of people to erase.
      const due = await scope.tx((tx) => duePeople(tx, ws, at, batch + held.size));
      for (const d of due) if (d.held) held.add(d.personId);
      const todo = due.filter((d) => !d.held && !tried.has(d.personId));
      if (todo.length === 0) break;
      for (const d of todo) {
        tried.add(d.personId);
        // One person who cannot be erased does not stop the others; the job fails at the end, so it is retried.
        try {
          if (await scope.tx((tx) => eraseOne(tx, ctx, d.personId, deps))) erased++;
        } catch (e) {
          failed++;
          lastFailure = e;
        }
      }
    }
    if (erased > 0) {
      await scope.tx((tx) => createCheckpointWriter({ store: createPgCheckpointStore(tx), keys: deps.keys, system: deps.system }).writeIfMoved(ctx));
    }
    const before = new Date(at.getTime() - SOURCE_TEXT_DAYS * DAY_MS);
    let redacted = 0;
    for (let b = 0; b < batches; b++) {
      const n = await scope.tx(async (tx) =>
        Number(rowsOf(await tx.query("SELECT retention_redact_source_text($1::uuid, $2::timestamptz, $3::integer) AS n", [ws, before.toISOString(), redactBatch]))[0]?.n ?? 0),
      );
      redacted += n;
      if (n < redactBatch) break;
    }
    const counts: RetentionCounts = { erased, held: held.size, redacted };
    // Each attempt adds its own counts once, so a retry after a failure still records what it did.
    await scope.once(`record:${job.attempts}`, async (tx) => {
      await tx.query(
        "INSERT INTO retention_runs (workspace_id, run_on, last_run_at, erased_people, held_people, redacted_items) VALUES ($1::uuid, $2::date, $3::timestamptz, $4, $5, $6) " +
          "ON CONFLICT (workspace_id, run_on) DO UPDATE SET last_run_at = EXCLUDED.last_run_at, erased_people = retention_runs.erased_people + EXCLUDED.erased_people, " +
          "held_people = greatest(retention_runs.held_people, EXCLUDED.held_people), redacted_items = retention_runs.redacted_items + EXCLUDED.redacted_items",
        [ws, day(at), at.toISOString(), counts.erased, counts.held, counts.redacted],
      );
      // Counts only: no name, contact or text (CR1-R3.3).
      await recordAudit(tx, ctx, { actor: RETENTION_ACTOR, action: "retention.run", entity: "workspace", entityId: ws, after: counts }, deps.system);
      return counts;
    });
    if (failed > 0) {
      const reason = lastFailure instanceof Error ? lastFailure.message : String(lastFailure);
      throw new Error(`retention could not erase ${failed} of ${tried.size} people: ${reason}`);
    }
  });
}

export type LegalHoldResult = { ok: true; changed: boolean } | { ok: false; code: "not_found" | "bad_reason" };

/** The longest legal hold reason (migration 0046). */
export const LEGAL_HOLD_REASON_MAX = 500;

/**
 * Sets (reason) or clears (null) a person's legal hold, with one audit row. The reason is the business's own note (for example
 * the case it is kept for), 1 to 500 characters; the audit row says only that a hold was set or cleared. Owner-only is the
 * caller's check, as for erasure.
 */
export async function setLegalHold(client: TxClient, ctx: WorkspaceContext, personId: string, reason: string | null, actor: string): Promise<LegalHoldResult> {
  const text = reason === null ? null : reason.trim();
  if (text !== null && (text.length < 1 || text.length > LEGAL_HOLD_REASON_MAX)) return { ok: false, code: "bad_reason" };
  return withWorkspace(client, ctx.workspaceId, async (tx) => {
    const row = rowsOf(
      await tx.query("SELECT legal_hold_reason IS NOT NULL AS held FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid AND status <> 'erased' FOR UPDATE", [ctx.workspaceId, personId]),
    )[0];
    if (!row) return { ok: false, code: "not_found" } as const;
    const wasHeld = row.held === true;
    if (text === null && !wasHeld) return { ok: true, changed: false } as const;
    await tx.query(
      "UPDATE people SET legal_hold_reason = $3, legal_hold_at = CASE WHEN $3::text IS NULL THEN NULL ELSE $4::timestamptz END WHERE workspace_id = $1::uuid AND id = $2::uuid",
      [ctx.workspaceId, personId, text, now(ctx).toISOString()],
    );
    await recordAudit(tx, ctx, {
      actor,
      action: text === null ? "person.legal_hold_clear" : "person.legal_hold_set",
      entity: "person",
      entityId: personId,
      before: { held: wasHeld },
      after: { held: text !== null },
    });
    return { ok: true, changed: true } as const;
  });
}

// Postgres ReviewActionStore for /api/review (task 17.4, AC-R7.2, AC-R7.3, AC-R7.4, AC-R33.9). UNVERIFIED: written without a
// database. Build it on createPgTx(pool).client: each action is one workspace transaction, and the identity store calls inside
// merge join it. Every change writes one audit_log row (personal values masked by recordAudit).
// A confirmed or edited Fact feeds identity resolution (ACCEPTED_SQL in the pipeline store), so the action enqueues a
// pipeline_resolve job for the Fact's import with its own idempotency key; the Worker resolves identities again.
import { now, type WorkspaceContext } from "../platform/clock/index.ts";
import { recordAudit } from "../platform/audit/index.ts";
import { enqueue } from "../platform/jobs/index.ts";
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { QUEUES } from "../modules/extract/pipeline/index.ts";
import { applyReviewedMerge, type IdentityPerson } from "../modules/identity/index.ts";
import { manualMatchMerge, snapshotPerson } from "../modules/identity/manual-match.ts";
import { createPgIdentityStore, identityUuid } from "../modules/identity/pg-store.ts";
import { lockReviewIdentity } from "../modules/identity/pending-match-pg.ts";
import { pendingViaOf, statusAfterSamePerson, type PendingVia } from "../modules/identity/pending-match.ts";
import { SELF_CONSENT_SQL } from "./review-store.ts";
import type { ReviewActionStore, ReviewOutcome } from "./review.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

interface OpenItem {
  importRef: string;
  resolution: string | null;
  factId: string | null;
  factStatus: string | null;
  confidence: string | null;
}

async function lockItem(tx: TxClient, ws: string, itemId: string): Promise<OpenItem | null> {
  const r = rowsOf(
    await tx.query(
      "SELECT ri.import_ref, ri.resolution, ri.fact_id, f.status AS fact_status, f.confidence_label FROM review_items ri " +
        "LEFT JOIN facts f ON f.id = ri.fact_id AND f.workspace_id = ri.workspace_id " +
        "WHERE ri.workspace_id = $1::uuid AND ri.id = $2::uuid AND ri.reason <> 'possible_duplicate' FOR UPDATE OF ri",
      [ws, itemId],
    ),
  )[0];
  if (!r) return null;
  return {
    importRef: String(r.import_ref),
    resolution: r.resolution == null ? null : String(r.resolution),
    factId: r.fact_id == null ? null : String(r.fact_id),
    factStatus: r.fact_status == null ? null : String(r.fact_status),
    confidence: r.confidence_label == null ? null : String(r.confidence_label),
  };
}

const close = (tx: TxClient, ws: string, itemId: string, resolution: string, memberId: string, at: string) =>
  tx.query("UPDATE review_items SET resolution = $3, resolved_at = $4::timestamptz, resolved_by = $5::uuid WHERE workspace_id = $1::uuid AND id = $2::uuid", [
    ws,
    itemId,
    resolution,
    at,
    memberId,
  ]);

const resolveAgain = (tx: TxClient, ctx: WorkspaceContext, importId: string, key: string) =>
  enqueue(tx, { workspaceId: ctx.workspaceId, queue: QUEUES.resolve, payload: { importId, clockOffsetDays: ctx.clockOffsetDays } }, `${QUEUES.resolve}:${importId}:${key}`);

/** The decision row for an identity proposal: one per proposal, so deciding twice updates the same row. */
const decisionId = (ws: string, proposalId: string): string => identityUuid(ws, `review:${proposalId}`);

const DUPLICATE_DETAIL = { merged: "A reviewer merged these two people.", rejected: "A reviewer kept these two people apart." } as const;

/** A new person's open possible match, locked (CR2-R20.2, CR2-R34.1). Null when it is not one. */
interface MatchItem {
  resolution: string | null;
  factId: string;
  addedId: string;
  existingId: string;
  via: PendingVia;
}

async function lockMatch(tx: TxClient, ws: string, itemId: string): Promise<MatchItem | null> {
  const r = rowsOf(
    await tx.query(
      "SELECT ri.resolution, f.id AS fact_id, f.person_id, f.value ->> 'matchedPersonId' AS matched, f.value ->> 'via' AS via FROM review_items ri " +
        "JOIN facts f ON f.id = ri.fact_id AND f.workspace_id = ri.workspace_id AND f.kind = 'pending_match' " +
        "WHERE ri.workspace_id = $1::uuid AND ri.id = $2::uuid AND ri.reason = 'possible_duplicate' AND ri.import_ref = 'manual' FOR UPDATE OF ri",
      [ws, itemId],
    ),
  )[0];
  if (!r || r.person_id == null || typeof r.matched !== "string") return null;
  return { resolution: r.resolution == null ? null : String(r.resolution), factId: String(r.fact_id), addedId: String(r.person_id), existingId: r.matched, via: pendingViaOf(r.via) };
}

/**
 * The person `personId` ends up as: itself, or the person it was merged into (through any chain of applied merges). A match
 * whose existing person was merged away since is decided against the person who holds their details now.
 */
async function survivorOf(tx: TxClient, ws: string, personId: string): Promise<string> {
  const r = rowsOf(
    await tx.query(
      "WITH RECURSIVE up(id, depth) AS (SELECT $2::uuid, 0 UNION ALL SELECT m.survivor_person_id, up.depth + 1 FROM merges m JOIN up ON m.merged_person_id = up.id " +
        "WHERE m.workspace_id = $1::uuid AND m.status = 'applied' AND up.depth < 20) SELECT id FROM up ORDER BY depth DESC LIMIT 1",
      [ws, personId],
    ),
  )[0];
  return r ? String(r.id) : personId;
}

/** One person row as a Merge snapshot: a resolved person's stored IdentityPerson, or the anchor read from its rows. */
async function snapshotOf(tx: TxClient, ws: string, personId: string): Promise<IdentityPerson | null> {
  const row = rowsOf(
    await tx.query(
      "SELECT p.id, p.display_name, p.status, o.name AS org, " +
        "coalesce((SELECT array_agg(i.value_normalised) FROM identities i WHERE i.workspace_id = p.workspace_id AND i.person_id = p.id AND i.kind = 'email'), '{}') AS emails, " +
        "coalesce((SELECT array_agg(i.value_normalised) FROM identities i WHERE i.workspace_id = p.workspace_id AND i.person_id = p.id AND i.kind = 'phone'), '{}') AS phones, " +
        "(SELECT f.value FROM facts f WHERE f.workspace_id = p.workspace_id AND f.person_id = p.id AND f.kind = 'identity_person' ORDER BY f.id LIMIT 1) AS resolved " +
        "FROM people p LEFT JOIN organisations o ON o.id = p.organisation_id AND o.workspace_id = p.workspace_id WHERE p.workspace_id = $1::uuid AND p.id = $2::uuid",
      [ws, personId],
    ),
  )[0];
  if (!row || row.status === "erased") return null;
  const resolved = typeof row.resolved === "string" ? JSON.parse(row.resolved) : row.resolved;
  if (resolved && typeof resolved === "object" && typeof (resolved as IdentityPerson).id === "string") return structuredClone(resolved as IdentityPerson);
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
  return snapshotPerson({ id: String(row.id), name: row.display_name == null ? null : String(row.display_name), organisation: row.org == null ? null : String(row.org), emails: list(row.emails), phones: list(row.phones) });
}

export function createPgReviewActionStore(client: TxClient): ReviewActionStore {
  /**
   * A reviewer's decision on a new person's possible match (CR2-R20.2, CR2-R34.1, CR2-P8): a quick lead, a booth form, a
   * handshake answer or a card. "same": a Merge of the two anchors (the existing person survives, with both snapshots, so Undo
   * stitch restores them), the new person's details and deals move to the existing person, and the item closes as merged; it is
   * refused ("minor") when either side is marked as under 18, because no contact detail may be added to a minor (CR2-P5). A
   * withdrawn existing person becomes active only when the new person holds their own live answer from the booth form or the
   * handshake (CR-S05: re-activate only through a fresh self-made consent), with its own audit row. "keep": the item closes as
   * rejected and nothing else changes. Neither records consent.
   */
  const decideMatch = (itemId: string, memberId: string, ctx: WorkspaceContext, decision: "same" | "keep"): Promise<ReviewOutcome> =>
    withWorkspace(client, ctx.workspaceId, async (tx) => {
      const ws = ctx.workspaceId;
      const at = now(ctx).toISOString();
      // The lock of every identity change (the merges above, Undo stitch, pipeline_resolve, quick leads, booth forms, handshake
      // answers and cards), so two saves cannot overwrite each other and no detail moves between a match and its decision.
      await lockReviewIdentity(tx, ws);
      const item = await lockMatch(tx, ws, itemId);
      if (!item) return "gone";
      if (item.resolution !== null) return "decided";
      if (decision === "keep") {
        await tx.query("UPDATE facts SET status = 'rejected' WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, item.factId]);
        await close(tx, ws, itemId, "rejected", memberId, at);
        await recordAudit(tx, ctx, { actor: memberId, action: "review.keep_apart", entity: "person", entityId: item.addedId, before: { review_item: itemId }, after: { decision: "kept", existing: item.existingId, via: item.via } });
        return "done";
      }
      const merged = rowsOf(await tx.query("SELECT 1 FROM merges WHERE workspace_id = $1::uuid AND merged_person_id = $2::uuid AND status = 'applied'", [ws, item.addedId]))[0];
      if (merged) return "gone";
      item.existingId = await survivorOf(tx, ws, item.existingId);
      if (item.existingId === item.addedId) return "gone";
      const sides = rowsOf(
        await tx.query("SELECT id, status, minor_flag FROM people WHERE workspace_id = $1::uuid AND id = ANY($2::uuid[]) FOR UPDATE", [ws, [item.existingId, item.addedId]]),
      );
      const existingRow = sides.find((p) => String(p.id) === item.existingId);
      if (sides.some((p) => p.minor_flag === true)) return "minor";
      const survivor = await snapshotOf(tx, ws, item.existingId);
      const added = await snapshotOf(tx, ws, item.addedId);
      if (!survivor || !added || !existingRow) return "gone";
      const seq = Number(rowsOf(await tx.query("SELECT coalesce(max((snapshot ->> 'seq')::int), 0) AS n FROM merges WHERE workspace_id = $1::uuid", [ws]))[0]?.n ?? 0) + 1;
      const merge = manualMatchMerge({ reviewItemId: itemId, seq, at, survivor, merged: added });
      const mergeId = identityUuid(ws, merge.id);
      await tx.query(
        "INSERT INTO merges (id, workspace_id, survivor_person_id, merged_person_id, rule, status, snapshot, decided_by) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'reviewed', 'applied', $5::jsonb, $6::uuid) " +
          "ON CONFLICT (id) DO UPDATE SET status = 'applied', snapshot = EXCLUDED.snapshot, decided_by = EXCLUDED.decided_by",
        [mergeId, ws, item.existingId, item.addedId, JSON.stringify(merge), memberId],
      );
      // The details no one else held move to the person who survives, as a merge joins them (the snapshot keeps them for Undo).
      await tx.query("UPDATE identities SET person_id = $3::uuid WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [ws, item.addedId, item.existingId]);
      const deals = rowsOf(await tx.query("UPDATE opportunities SET person_id = $3::uuid WHERE workspace_id = $1::uuid AND person_id = $2::uuid RETURNING id", [ws, item.addedId, item.existingId]));
      await tx.query("UPDATE facts SET status = 'confirmed' WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, item.factId]);
      await close(tx, ws, itemId, "merged", memberId, at);
      await recordAudit(tx, ctx, {
        actor: memberId,
        action: "review.merge",
        entity: "merge",
        entityId: mergeId,
        before: { rule: "manual_match", review_item: itemId },
        after: { decision: "merged", rule: "reviewed", survivor: item.existingId, merged: item.addedId, moved_deals: deals.map((d) => String(d.id)), via: item.via },
      });
      // CR-S05: a person who withdrew becomes active again only through their own fresh answer, now that a reviewer joined it.
      const before = existingRow.status === "withdrawn" ? "withdrawn" : "active";
      if (before === "withdrawn") {
        const self = rowsOf(await tx.query(`SELECT ${SELF_CONSENT_SQL} AS live FROM people np WHERE np.workspace_id = $1::uuid AND np.id = $2::uuid`, [ws, item.addedId]))[0];
        if (statusAfterSamePerson({ status: before, minor: false }, self?.live === true) === "active") {
          await tx.query("UPDATE people SET status = 'active' WHERE workspace_id = $1::uuid AND id = $2::uuid AND status = 'withdrawn'", [ws, item.existingId]);
          await recordAudit(tx, ctx, {
            actor: memberId,
            action: "person.status_change",
            entity: "person",
            entityId: item.existingId,
            before: { status: "withdrawn" },
            after: { status: "active", via: "review_match", review_item: itemId, from: item.addedId },
          });
        }
      }
      return "done";
    });


  const onItem = (
    itemId: string,
    memberId: string,
    ctx: WorkspaceContext,
    act: (tx: TxClient, item: OpenItem, at: string) => Promise<ReviewOutcome>,
  ): Promise<ReviewOutcome> =>
    withWorkspace(client, ctx.workspaceId, async (tx) => {
      const item = await lockItem(tx, ctx.workspaceId, itemId);
      if (!item) return "gone";
      if (item.resolution !== null) return "decided";
      return act(tx, item, now(ctx).toISOString());
    });

  const decideProposal = (proposalId: string, memberId: string, ctx: WorkspaceContext, resolution: "merged" | "rejected"): Promise<ReviewOutcome> =>
    withWorkspace(client, ctx.workspaceId, async (tx) => {
      const ws = ctx.workspaceId;
      const at = now(ctx).toISOString();
      const id = decisionId(ws, proposalId);
      // Two reviewers deciding proposals at once would both load the identity state and the later save would drop the first merge.
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`review-identity:${ws}`]);
      const prior = rowsOf(await tx.query("SELECT resolution FROM review_items WHERE workspace_id = $1::uuid AND id = $2::uuid FOR UPDATE", [ws, id]))[0];
      if (prior && prior.resolution != null) return "decided";
      const identity = createPgIdentityStore(client);
      const state = await identity.load(ws);
      const proposal = state.proposals.find((p) => p.id === proposalId);
      if (!proposal) return "gone";
      let after: Record<string, unknown> = { decision: resolution };
      let entity = "identity_proposal";
      let entityId = id;
      if (resolution === "merged") {
        const out = applyReviewedMerge(state, proposalId, at);
        if (!out) return "gone";
        await identity.save(ws, out.state);
        entity = "merge";
        entityId = identityUuid(ws, out.merge.id);
        after = { decision: resolution, rule: out.merge.rule, survivor: identityUuid(ws, out.merge.survivorId), merged: identityUuid(ws, out.merge.mergedId) };
      }
      await tx.query(
        `INSERT INTO review_items (id, workspace_id, import_ref, reason, detail, source_ref, resolution, resolved_at, resolved_by)
         VALUES ($1::uuid, $2::uuid, 'identity', 'possible_duplicate', $3, $4, $5, $6::timestamptz, $7::uuid)
         ON CONFLICT (id) DO UPDATE SET resolution = EXCLUDED.resolution, resolved_at = EXCLUDED.resolved_at, resolved_by = EXCLUDED.resolved_by
         WHERE review_items.workspace_id = EXCLUDED.workspace_id`,
        [id, ws, DUPLICATE_DETAIL[resolution], proposalId, resolution, at, memberId],
      );
      await recordAudit(tx, ctx, { actor: memberId, action: `review.${resolution === "merged" ? "merge" : "keep_apart"}`, entity, entityId, before: { rule: proposal.rule }, after });
      return "done";
    });

  return {
    confirm: (itemId, memberId, ctx) =>
      onItem(itemId, memberId, ctx, async (tx, item, at) => {
        if (!item.factId) return "no_fact";
        await tx.query("UPDATE facts SET status = 'confirmed' WHERE workspace_id = $1::uuid AND id = $2::uuid", [ctx.workspaceId, item.factId]);
        await close(tx, ctx.workspaceId, itemId, "confirmed", memberId, at);
        await recordAudit(tx, ctx, { actor: memberId, action: "review.confirm", entity: "fact", entityId: item.factId, before: { status: item.factStatus, confidence: item.confidence }, after: { status: "confirmed", review_item: itemId } });
        await resolveAgain(tx, ctx, item.importRef, `review:${itemId}`);
        return "done";
      }),

    edit: (itemId, value, memberId, ctx) =>
      onItem(itemId, memberId, ctx, async (tx, item, at) => {
        if (!item.factId) return "no_fact";
        await tx.query(
          "UPDATE facts SET original_value = coalesce(original_value, value), value = $3::jsonb, status = 'confirmed' WHERE workspace_id = $1::uuid AND id = $2::uuid",
          [ctx.workspaceId, item.factId, JSON.stringify(value)],
        );
        await close(tx, ctx.workspaceId, itemId, "edited", memberId, at);
        // The audit row says that the value changed, not what to: personal values stay out of the log.
        await recordAudit(tx, ctx, { actor: memberId, action: "review.edit", entity: "fact", entityId: item.factId, before: { status: item.factStatus, confidence: item.confidence }, after: { status: "confirmed", edited: true, review_item: itemId } });
        await resolveAgain(tx, ctx, item.importRef, `review:${itemId}`);
        return "done";
      }),

    reject: (itemId, memberId, ctx) =>
      onItem(itemId, memberId, ctx, async (tx, item, at) => {
        if (item.factId) await tx.query("UPDATE facts SET status = 'rejected' WHERE workspace_id = $1::uuid AND id = $2::uuid", [ctx.workspaceId, item.factId]);
        await close(tx, ctx.workspaceId, itemId, "rejected", memberId, at);
        await recordAudit(tx, ctx, {
          actor: memberId,
          action: "review.reject",
          entity: item.factId ? "fact" : "review_item",
          entityId: item.factId ?? itemId,
          before: { status: item.factStatus, confidence: item.confidence },
          after: { status: "rejected", review_item: itemId },
        });
        // An open item's Fact is low confidence and was never used, so identity resolution has nothing to undo.
        return "done";
      }),

    merge: (proposalId, memberId, ctx) => decideProposal(proposalId, memberId, ctx, "merged"),
    sameMatch: (itemId, memberId, ctx) => decideMatch(itemId, memberId, ctx, "same"),
    keepMatch: (itemId, memberId, ctx) => decideMatch(itemId, memberId, ctx, "keep"),
    rejectDuplicate: (proposalId, memberId, ctx) => decideProposal(proposalId, memberId, ctx, "rejected"),

    acceptAll: (importId, memberId, ctx) =>
      withWorkspace(client, ctx.workspaceId, async (tx) => {
        const ids = rowsOf(
          await tx.query(
            "UPDATE facts SET status = 'confirmed' WHERE workspace_id = $1::uuid AND import_ref = $2 AND confidence_label = 'high' AND status = 'proposed' RETURNING id",
            [ctx.workspaceId, importId],
          ),
        ).map((r) => String(r.id));
        if (ids.length === 0) return 0;
        await recordAudit(tx, ctx, { actor: memberId, action: "review.accept_all", entity: "import", entityId: importId, before: { status: "proposed", confidence: "high" }, after: { status: "confirmed", count: ids.length, facts: ids } });
        return ids.length;
      }),
  };
}

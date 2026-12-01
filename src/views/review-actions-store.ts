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
import { applyReviewedMerge } from "../modules/identity/index.ts";
import { createPgIdentityStore, identityUuid } from "../modules/identity/pg-store.ts";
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

export function createPgReviewActionStore(client: TxClient): ReviewActionStore {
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

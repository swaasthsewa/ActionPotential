// Job dependencies for the Worker entry (task 8.5): the Postgres ImportSources and RevivalJobStore adapters, and the stand-in
// Gateway used while no live AI adapter exists. UNVERIFIED: written without a database.
import type { Gateway, SourceItem } from "./platform/ai-gateway/index.ts";
import type { StoragePort } from "./platform/ports/index.ts";
import { withWorkspace, type TxClient } from "./platform/tenancy/index.ts";
import type { PipelineDeps, ImportSources } from "./modules/extract/pipeline/index.ts";
import { createPgFactStore, createPgReviewQueue } from "./modules/extract/pipeline/pg-store.ts";
import { createIdentityResolver } from "./modules/identity/index.ts";
import { createPgIdentityStore, createPgPersonDirectory, loadAnchors } from "./modules/identity/pg-store.ts";
import { createConsentGate } from "./modules/consent/gate/index.ts";
import { createPgConsentStore } from "./modules/consent/ledger/pg-store.ts";
import { STAGES, type Opportunity } from "./modules/revival/index.ts";
import { createPgOpportunityStore } from "./modules/revival/pg-store.ts";
import { loadWorkspaceContext } from "./modules/scheduler-jobs/pg-store.ts";
import { markImportDone } from "./modules/imports/pg-store.ts";
import type { RevivalJobDeps, RevivalJobStore } from "./modules/scheduler-jobs/index.ts";
import type { ConsentGate } from "./modules/consent/gate/index.ts";
import { identityUuid } from "./modules/identity/pg-store.ts";
import { createKeyService } from "./platform/keys/index.ts";
import { createLedger } from "./modules/consent/ledger/index.ts";
import { createReceiptSigner } from "./modules/consent/receipt/index.ts";
import { createBasisRecorder } from "./modules/consent/gate/basis.ts";
import { contactFacts, createImportFollowThrough } from "./modules/imports/conversation.ts";
import { chatConversationKeys, createPgFollowThroughPort } from "./modules/imports/conversation-store.ts";
import { createNextActionStep } from "./modules/next-action/step.ts";
import { createPgNextActionStore } from "./modules/next-action/pg-store.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

/** Thrown by the stand-in Gateway. It is not a GatewayError, so the pipeline and the revival job both let it fail the job, and the job retries. */
export class GatewayUnavailableError extends Error {
  constructor() {
    super("AI gateway is not configured in this process (no live text adapter); this job will retry and succeed once one is wired");
    this.name = "GatewayUnavailableError";
  }
}

/** Fails every run with a clear, retryable error. Jobs that never call the gateway are unaffected. */
export function createUnavailableGateway(): Gateway {
  return {
    run: async () => {
      throw new GatewayUnavailableError();
    },
    estimateBatchCost: () => null,
  };
}

/** imports.source value to the AI purpose that reads it. Unknown sources fail the job instead of guessing. */
const PURPOSE_BY_SOURCE: Record<string, string> = {
  whatsapp: "chat_extract",
  // W2-G5: a pasted chat (importSnippet) is read like a WhatsApp export.
  paste: "chat_extract",
  mbox: "email_extract",
  mailbox: "email_extract",
  email: "email_extract",
  image: "card_extract",
  card: "card_extract",
};

/**
 * Reads an import's Source_Items. Text comes from source_items.text; when only a raw_ref is stored, the object is read through
 * the storage port and decoded as UTF-8. `storage` is a getter because the S3 adapter is built by compose, after these deps.
 */
export function createPgImportSources(client: TxClient, storage: () => StoragePort | undefined): ImportSources {
  return {
    load: (ws, importId) =>
      withWorkspace(client, ws, async (tx) => {
        const imp = rowsOf(await tx.query("SELECT source FROM imports WHERE id = $1::uuid AND workspace_id = $2::uuid", [importId, ws]))[0];
        if (!imp) throw new Error("import not found");
        const purpose = PURPOSE_BY_SOURCE[String(imp.source)];
        if (!purpose) throw new Error(`no AI purpose for import source ${String(imp.source)}`);
        const rows = rowsOf(
          await tx.query("SELECT id, text, raw_ref FROM source_items WHERE import_id = $1::uuid AND workspace_id = $2::uuid AND kind <> 'pending_export' ORDER BY occurred_at NULLS LAST, id", [importId, ws]),
        );
        const sources: SourceItem[] = [];
        for (const r of rows) {
          let text = r.text == null ? "" : String(r.text);
          if (!text && r.raw_ref != null) {
            const port = storage();
            if (!port) throw new Error("storage port is not ready");
            const bytes = await port.get(String(r.raw_ref));
            text = bytes ? new TextDecoder().decode(bytes) : "";
          }
          if (text.trim()) sources.push({ id: String(r.id).replace(/-/g, ""), text });
        }
        return { purpose, sources };
      }),
  };
}

/**
 * AC-R10.1: a deal is listed only when the other side's newest inbound interaction was assessed (interactions.clear_no, migration
 * 0018) and was not a clear no. No inbound interaction, or one never assessed, reads as a clear no: revival fails closed.
 */
export const clearNoOf = (v: unknown): boolean => v !== false;

/**
 * Open Opportunities with the interaction facts revival needs, at most MAX_OPEN_OPPORTUNITIES, in two queries however many there
 * are. Direction 'outbound' means we wrote last; the clear no comes from the newest inbound interaction (clearNoOf).
 * Only the open STAGES are read: a won or lost deal (migration 0022) is never scored, listed or revived (CR1-R31.1).
 */
export const MAX_OPEN_OPPORTUNITIES = 500;

/**
 * Limits the open deals to those of active adults: the daily revival job never reads a stall reason for, or scores, the deal of
 * a person who withdrew, was erased or is marked as under 18 (CR1-R37.3, AC-R12.4a, AC-R38). The Revival page and Today read
 * every open deal, because they show the protected ones by status.
 */
const REVIVABLE_PERSON_SQL =
  "AND EXISTS (SELECT 1 FROM people p WHERE p.id = o.person_id AND p.workspace_id = o.workspace_id AND p.status = 'active' AND p.minor_flag = false) ";

export function createPgRevivalStore(client: TxClient, opts: { revivableOnly?: boolean } = {}): RevivalJobStore {
  const opps = createPgOpportunityStore(client);
  const people = opts.revivableOnly ? REVIVABLE_PERSON_SQL : "";
  return {
    context: (ws) => loadWorkspaceContext(client, ws),
    saveAssessment: (ws, id, a) => opps.saveAssessment(ws, id, a),
    listOpen: (ws) =>
      withWorkspace(client, ws, async (tx): Promise<Opportunity[]> => {
        const base = rowsOf(
          await tx.query(
            "SELECT o.id, o.person_id, o.stage, o.value_minor, o.last_activity_at, " +
              "(SELECT count(*) FROM interactions i WHERE i.person_id = o.person_id AND i.workspace_id = o.workspace_id AND i.channel <> 'meeting' AND i.direction <> 'mention') AS messages, " +
              "(SELECT count(*) FROM interactions i WHERE i.person_id = o.person_id AND i.workspace_id = o.workspace_id AND i.channel = 'meeting') AS meetings, " +
              "(SELECT max(i.occurred_at) FROM interactions i WHERE i.person_id = o.person_id AND i.workspace_id = o.workspace_id AND i.direction <> 'mention') AS last_at, " +
              "(SELECT i.direction FROM interactions i WHERE i.person_id = o.person_id AND i.workspace_id = o.workspace_id AND i.direction <> 'mention' ORDER BY i.occurred_at DESC, i.id DESC LIMIT 1) AS last_dir, " +
              "(SELECT i.clear_no FROM interactions i WHERE i.person_id = o.person_id AND i.workspace_id = o.workspace_id AND i.direction = 'inbound' ORDER BY i.occurred_at DESC, i.id DESC LIMIT 1) AS last_clear_no " +
              `FROM opportunities o WHERE o.workspace_id = $1::uuid AND o.stage = ANY($2::text[]) ${people}ORDER BY o.id LIMIT $3::int`,
            [ws, [...STAGES], MAX_OPEN_OPPORTUNITIES],
          ),
        );
        const personIds = [...new Set(base.map((r) => String(r.person_id)))];
        const recentByPerson = new Map<string, Array<{ id: string; text: string }>>();
        if (personIds.length > 0) {
          const recentRows = rowsOf(
            await tx.query(
              "SELECT person_id, id, summary FROM (SELECT person_id, id, summary, " +
                "row_number() OVER (PARTITION BY person_id ORDER BY occurred_at DESC, id DESC) AS rn FROM interactions " +
                "WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) AND summary IS NOT NULL) t WHERE rn <= 5 ORDER BY person_id, rn",
              [ws, personIds],
            ),
          );
          for (const x of recentRows) {
            const list = recentByPerson.get(String(x.person_id)) ?? [];
            list.push({ id: String(x.id).replace(/-/g, ""), text: String(x.summary) });
            recentByPerson.set(String(x.person_id), list);
          }
        }
        const out: Opportunity[] = [];
        for (const r of base) {
          const last = r.last_at ?? r.last_activity_at;
          if (last == null) continue; // no recorded activity: nothing to measure a stall against
          out.push({
            id: String(r.id),
            personId: String(r.person_id),
            status: "open",
            stage: r.stage as Opportunity["stage"],
            lastInteractionAt: iso(last),
            lastMessageFrom: r.last_dir === "outbound" ? "us" : "them",
            lastMessageClearNo: clearNoOf(r.last_clear_no),
            messageCount: Number(r.messages),
            meetingCount: Number(r.meetings),
            valueQuoted: r.value_minor == null ? null : Number(r.value_minor) / 100,
            recent: recentByPerson.get(String(r.person_id)) ?? [],
          });
        }
        return out;
      }),
  };
}

export interface JobDepsInput {
  client: TxClient;
  /** Late-bound: the storage port that compose selects. */
  storage: () => StoragePort | undefined;
  /** A live Gateway when one exists. Defaults to the stand-in that fails each run with a retryable error. */
  gateway?: Gateway;
  /** CONSENT_MASTER_KEY, to sign the import_existing_conversation receipts. Without it imports record no Basis (with the reason). */
  masterKey?: string;
}

/**
 * The pipeline names people p_<sourceItem>; consent rows hold people.id (uuid). The gate is asked with the mapped id, so a
 * receipt recorded for the person's row is found (identityUuid passes a uuid through unchanged).
 */
export function uuidGate(gate: ConsentGate): ConsentGate {
  return { allow: (a, ctx) => gate.allow({ ...a, personId: identityUuid(ctx.workspaceId, a.personId) }, ctx) };
}

/** Everything compose needs for the pipeline and revival queues, built from existing Postgres adapters. */
export function buildJobDeps(i: JobDepsInput): { pipeline: PipelineDeps; revival: RevivalJobDeps } {
  const gateway = i.gateway ?? createUnavailableGateway();
  const identityStore = createPgIdentityStore(i.client);
  const consent = createPgConsentStore(i.client);
  const people = createPgPersonDirectory(i.client);
  const keys = i.masterKey ? createKeyService(i.masterKey) : null;
  const ledger = createLedger({ store: consent });
  const afterResolve = createImportFollowThrough({
    port: createPgFollowThroughPort(i.client),
    people,
    consent,
    recorder: (signingKeyId) => (keys ? createBasisRecorder({ signer: createReceiptSigner({ keys, signingKeyId }), ledger, store: consent }) : null),
  });
  const nextAction = createNextActionStep({ store: createPgNextActionStore(i.client) });
  return {
    pipeline: {
      gateway,
      sources: createPgImportSources(i.client, i.storage),
      facts: createPgFactStore(i.client),
      review: createPgReviewQueue(i.client),
      identity: createIdentityResolver({ store: identityStore }),
      identityStore,
      gate: uuidGate(createConsentGate({ store: consent })),
      people,
      sourceFacts: contactFacts,
      afterResolve,
      conversations: (ws) => chatConversationKeys(i.client, ws),
      anchors: (ws) => loadAnchors(i.client, ws),
      hooks: {
        nextAction: async (ready, ctx) => {
          await nextAction(ready, ctx);
        },
      },
      onImportDone: (ws, importId) => markImportDone(i.client, ws, importId),
    },
    revival: { store: createPgRevivalStore(i.client, { revivableOnly: true }), gateway },
  };
}

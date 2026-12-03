// The Postgres composer behind composeDraft (CR2-R9.4). createPgComposer builds the composer on a caller's client: the Web
// process and the Worker bind one on their own createPgTx client (bindComposeDraft), so a draft composed inside a workspace
// transaction joins it. defaultPgComposer is what composeDraft uses when nothing is bound: one lazily built ap_app pool from
// DATABASE_URL (src/pg-client.ts), with its own transactions. UNVERIFIED against a live pool; the SQL is tested on Postgres in
// tests/unit/compose-draft-pg.test.ts.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { createPgTx } from "../../platform/tenancy/pg-tx.ts";
import { loadConfig } from "../../platform/config/index.ts";
import { newToken } from "../../platform/security/tokens.ts";
import { runWithOrigin, type Gateway } from "../../platform/ai-gateway/index.ts";
import { ownIdentifiers } from "../../ops/contracts.ts";
import { createConsentGate } from "../consent/gate/index.ts";
import { createPgConsentStore } from "../consent/ledger/pg-store.ts";
import { createPgPersonDirectory, identityUuid } from "../identity/pg-store.ts";
import { issueReceiptToken, loadBusiness } from "../../views/public-store.ts";
import { createPgDraftStore } from "./pg-store.ts";
import { createDraftService } from "./index.ts";
import { createComposer, type ComposeFn, type DraftTextWriter } from "./compose.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/** True when the person's newest inbound interaction is a clear no (interactions.clear_no, the importers' and outcomes' rule). */
export async function lastInboundClearNo(client: TxClient, ws: string, personId: string): Promise<boolean> {
  return withWorkspace(client, ws, async (tx) => {
    const r = rowsOf(
      await tx.query(
        "SELECT i.clear_no FROM interactions i WHERE i.workspace_id = $1::uuid AND i.person_id = $2::uuid AND i.direction = 'inbound' ORDER BY i.occurred_at DESC, i.id DESC LIMIT 1",
        [ws, identityUuid(ws, personId)],
      ),
    )[0];
    return r?.clear_no === true;
  });
}

/** A writer on the AI Gateway: the follow_up_draft purpose for every Purpose, from the draft's sources. */
export function gatewayWriter(gateway: Pick<Gateway, "run" | "runTagged">): DraftTextWriter {
  return async (req, ctx) => {
    const { output, simulated } = await runWithOrigin<{ body: string; evidence_refs: string[] }>(gateway, "follow_up_draft", { sources: req.sources }, ctx);
    return { body: typeof output?.body === "string" ? output.body : "", evidenceRefs: Array.isArray(output?.evidence_refs) ? output.evidence_refs.map(String) : [], simulated };
  };
}

export interface PgComposerOptions {
  /** A createPgTx client (or any TxClient whose withWorkspace keeps one connection). */
  client: TxClient;
  /** APP_BASE_URL, for the receipt link in each draft's footer. */
  appBaseUrl: string;
  /** Who the create rows name when the request names no actor; "system" by default. */
  actor?: string;
  /** The AI Gateway, for drafts composed without a body. */
  gateway?: Pick<Gateway, "run" | "runTagged">;
  system?: () => Date;
}

/**
 * The composer on Postgres: the Consent_Gate on the ledger, the DraftService on the drafts table, the person directory, the
 * clear no of the newest inbound interaction and the workspace's Own_Identifiers. The sender is the workspace's name, and the
 * receipt link is a fresh token for the person's newest receipt (tokens are stored as hashes, so an old one cannot be read).
 */
export function createPgComposer(o: PgComposerOptions): ComposeFn {
  const consent = createPgConsentStore(o.client);
  const gate = createConsentGate({ store: consent });
  const people = createPgPersonDirectory(o.client);
  const drafts = createDraftService({
    actor: o.actor ?? "system",
    gate,
    store: createPgDraftStore(o.client),
    people,
    consent,
    ownIdentifiers,
    ...(o.system ? { system: o.system } : {}),
    senderIdentity: async (ctx) => (await loadBusiness(o.client, ctx.workspaceId))?.name ?? "Our team",
    receiptLink: async (ctx, personId) => {
      const receipts = await consent.receiptsForPerson(ctx.workspaceId, personId);
      const last = receipts[receipts.length - 1];
      if (!last) throw new Error("no receipt for this person");
      const t = newToken();
      await issueReceiptToken(o.client, ctx.workspaceId, last.id, t.hash);
      return `${o.appBaseUrl.replace(/\/+$/, "")}/c/r/${t.token}`;
    },
  });
  return createComposer({
    drafts,
    gate,
    people,
    ownIdentifiers,
    saidNo: (ws, personId) => lastInboundClearNo(o.client, ws, personId),
    ...(o.gateway ? { write: gatewayWriter(o.gateway) } : {}),
  });
}

let fallback: Promise<ComposeFn> | null = null;

/** composeDraft's composer when the process bound none: its own ap_app pool, built on the first draft. */
export function defaultPgComposer(): Promise<ComposeFn> {
  fallback ??= (async () => {
    const { createPgClient } = await import("../../pg-client.ts");
    const config = loadConfig();
    const pg = await createPgClient(config);
    return createPgComposer({ client: createPgTx(pg.pool).client, appBaseUrl: config.get("APP_BASE_URL") });
  })().catch((e: unknown) => {
    fallback = null;
    throw e;
  });
  return fallback;
}

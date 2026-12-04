// Server wiring for product pages (tasks 18.3, 23.5). UNVERIFIED: Next.js and pg are not installed here; the logic is in src/views (unit tested).
// One lazily built pool for the ap_app role (DATABASE_URL). Credentials stay on the separate ap_web_login pool in auth-server.ts.
import { redirect } from "next/navigation";
import { createPgClient, type PgClient } from "./pg-client.ts";
import type { PgPool, PgTx } from "./platform/tenancy/pg-tx.ts";
import type { TxClient } from "./platform/tenancy/index.ts";
import { loadConfig } from "./platform/config/index.ts";
import { requireSession } from "./auth-server.ts";
import type { SessionInfo } from "./platform/auth/session.ts";
import { createPgImportsReader } from "./views/imports-store.ts";
import { createPgSettingsStore } from "./views/settings-store.ts";
import { createPgMcpKeyStore } from "./modules/mcp-key/pg-store.ts";

let pg: Promise<PgClient> | undefined;
const pgClient = (): Promise<PgClient> => {
  pg ??= createPgClient(loadConfig()).catch((e) => {
    pg = undefined;
    throw e;
  });
  return pg;
};

/**
 * The autocommitting pool client. Each `query` may land on a different connection, so it must never run workspace-scoped SQL:
 * withWorkspace would send BEGIN, set_config, the query and COMMIT as separate pool calls, and under load a query can run with
 * another request's app.workspace_id (CR1-R1, N-01). Only the definer functions that resolve a public token before any workspace
 * is known may use it; tests/unit/web-store-tenancy.test.ts keeps that list closed.
 */
const unscopedClient = async (): Promise<PgClient["client"]> => (await pgClient()).client;

const txByPool = new WeakMap<PgPool, PgTx>();

/** The Web process's transaction factory: BEGIN, set_config, every query and COMMIT share one connection (AC-R25.1, CR1-R1.1). */
export const workspaceTx = async (): Promise<PgTx> => {
  const pool = (await pgClient()).pool;
  let tx = txByPool.get(pool);
  if (!tx) {
    tx = createPgTx(pool);
    txByPool.set(pool, tx);
  }
  return tx;
};

/** The client every workspace store is built on. A query outside a workspace scope is refused, never run unscoped. */
export const workspaceClient = async (): Promise<TxClient> => (await workspaceTx()).client;
// The reminder contract (src/modules/next-action/contracts.ts) runs on the Web process's workspace client (CR-02 W1-D1).
configureReminders(async () => createReminderService({ store: createPgReminderStore(await workspaceClient()) }));
// CR-02 W2-J5/W2-J6: ownIdentifiers and goLiveStatus read through the Web's workspace client.
configureOwnWorkspace(async () => createPgOwnWorkspaceStore(await workspaceClient()));
// The verification key bundle contract (CR-02 W2-I2) reads on the Web process's workspace client, inside the caller's own
// workspace scope; keys come from CONSENT_MASTER_KEY and only the public half leaves.
configureKeyBundle(async () => createKeyBundleReader({ client: await workspaceClient(), keys: createKeyService(masterKey()) }));
// CR-02 eligibleAudience (ZF, CR2-R2.3): on the Web process's transaction client, one workspace transaction per call.
configureAudience(async () => createPgAudienceReader(await workspaceTx()));
// CR-02 W2-C4: createPersonManual adds a quick lead in one workspace transaction on the Web process's workspace client.
configureManualPeople(async () => createPgManualPeople({ client: await workspaceClient(), masterKey: masterKey() }));

/** Removed (CR1-R1.2): it handed out the autocommitting pool client. Use workspaceClient(). */
export const dataClient = (): never => {
  throw new Error("dataClient() was removed: use workspaceClient(), which keeps each workspace transaction on one connection");
};

/** The pool itself, for routes that build their own createPgTx runner. */
export const dataPool = async (): Promise<PgClient["pool"]> => (await pgClient()).pool;

/** Every product page starts here: the signed-in session, or a redirect to /signin. */
export async function sessionOrRedirect(): Promise<SessionInfo> {
  const gate = await requireSession();
  if (!gate.ok) redirect(gate.redirect);
  return gate.session;
}

export const importsReader = async () => createPgImportsReader(await workspaceClient());
export const settingsStore = async () => createPgSettingsStore(await workspaceClient());
export const mcpKeyStore = async () => createPgMcpKeyStore(await workspaceClient());

import type { ReviveDeps } from "./views/revival.ts";
import { createPgReviveReads } from "./views/revival-store.ts";
import { loadWorkspaceContext } from "./modules/scheduler-jobs/pg-store.ts";

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRevivalEngine } from "./modules/revival/index.ts";
import { buildLiveGateway } from "./live-gateway.ts";
import { bedrockFactories, s3Factory } from "./composition.ts";
import { parseBudgetFile } from "./platform/ai-live/output-limits.ts";
import { createDirectUploads, type DirectUploads } from "./platform/storage/direct-upload.ts";
import { voiceNotesAvailable } from "./platform/ports/index.ts";
import { transcribeConfigured } from "./platform/ai-live/transcribe.ts";
import { aiCostRates, ec2CredentialsFromEnv, ecsCredentialsUriFromEnv } from "./platform/config/index.ts";
import { SimulatorText } from "./platform/simulators/index.ts";
import type { Gateway } from "./platform/ai-gateway/index.ts";
import { createLogger } from "./platform/log/index.ts";
import * as revivalDraft from "../prompts/revival_draft/schema.ts";

/**
 * The Web process's AI Gateway, for Revive (task 23.5). Only revival_draft is loaded: its schema and guard are imported here, so
 * the bundler includes them, and the prompt text is read from prompts/ at start. Bedrock when AI_MODE=live with credentials;
 * otherwise the Simulator, which the Gateway refuses in production outside SANDBOX_MODE.
 */
let webGateway: Promise<Gateway> | undefined;
export function gatewayForWeb(): Promise<Gateway> {
  webGateway ??= (async () => {
    const config = loadConfig();
    const live = bedrockFactories({ config, ecsCredentialsUri: ecsCredentialsUriFromEnv(), ec2Credentials: ec2CredentialsFromEnv() });
    const text = live.text ? live.text() : new SimulatorText();
    const log = createLogger((line) => console.log(line));
    const root = join(process.cwd(), "prompts");
    // The input and output budget come from prompts/revival_draft/budget.json, as for every other purpose (CR2-R38.1, CR-A02).
    const budget = parseBudgetFile("revival_draft", readFileSync(join(root, "revival_draft", "budget.json"), "utf8"));
    return buildLiveGateway({
      client: await workspaceClient(),
      promptsRoot: root,
      purposes: { revival_draft: { name: "revival_draft", systemPrompt: readFileSync(join(root, "revival_draft", "prompt.md"), "utf8"), schema: revivalDraft.schema, guard: revivalDraft.guard, maxInputTokens: budget.maxInputTokens, maxOutputTokens: budget.maxOutputTokens } },
      dailyTokenBudget: config.get("AI_DAILY_TOKEN_BUDGET"),
      allowSimulator: config.get("NODE_ENV") !== "production" || config.get("SANDBOX_MODE"),
      text: () => text,
      record: (r) => log.log(r.outcome === "ok" ? "info" : "warn", "ai call", { ...r }),
      costRates: aiCostRates(config),
    });
  })().catch((e) => {
    webGateway = undefined;
    throw e;
  });
  return webGateway;
}

let uploads: DirectUploads | null | undefined;
/**
 * Presigned browser uploads to S3 (CR2-R37.1, src/platform/storage/direct-upload.ts), or null where the Worker keeps the
 * Simulator (outside production, or without S3_BUCKET): the upload routes then keep their multipart path. Production always has
 * S3 (compose refuses to start without it), so there every upload goes straight to the bucket.
 */
export function directUploads(): DirectUploads | null {
  if (uploads !== undefined) return uploads;
  const config = loadConfig();
  const storage = config.get("NODE_ENV") === "production" ? s3Factory({ config, ecsCredentialsUri: ecsCredentialsUriFromEnv(), ec2Credentials: ec2CredentialsFromEnv() }) : undefined;
  uploads = storage ? createDirectUploads(storage()) : null;
  return uploads;
}

/** `actor` is the signed-in member, named in the audit row of the revival Draft (CR1-R3.1). */
export async function reviveDeps(workspaceId: string, actor: string): Promise<ReviveDeps> {
  const client = await workspaceClient();
  const gate = createConsentGate({ store: createPgConsentStore(client) });
  return {
    engine: createRevivalEngine({ gateway: await gatewayForWeb(), gate, drafts: await webDraftService(actor), people: createPgPersonDirectory(client) }),
    gate,
    ctx: await loadWorkspaceContext(client, workspaceId),
    // CR1-R2: the opportunity, stall reason, minor flag, last inbound clear_no and last revival, all workspace-scoped.
    ...createPgReviveReads(client),
  };
}

import { loadTodayDashboard } from "./views/today-store.ts";
import type { TodayDashboard } from "./views/today.ts";

/** The Today summary and its KPI row (CR1-R29), on the transaction-bound client. */
export async function loadToday(workspaceId: string): Promise<TodayDashboard> {
  return loadTodayDashboard(await workspaceClient(), workspaceId);
}

import { createDraftService } from "./modules/drafts/index.ts";
import { composeDraft } from "./modules/drafts/contracts.ts";
import { logFailure } from "./web-log.ts";
import { configureReminders, createReminderService } from "./modules/next-action/reminders.ts";
import { createPgReminderStore } from "./modules/next-action/reminders-pg-store.ts";
import { configureOwnWorkspace } from "./ops/workspace-reads.ts";
import { createPgOwnWorkspaceStore } from "./ops/own-workspace-pg.ts";
import { createPgDraftStore } from "./modules/drafts/pg-store.ts";
import { createPgComposer } from "./modules/drafts/compose-pg.ts";
import { bindComposeDraft } from "./modules/drafts/compose.ts";
import { bindSnippetImporter } from "./modules/imports/snippet-bind.ts";
import { createPgSnippetImporter } from "./modules/imports/snippet-pg.ts";

// CR2-R9.4: composeDraft in the Web process runs on this process's transaction client, so a draft composed inside a workspace
// transaction (the visitor form, a quick lead) joins it. Built on the first draft.
bindComposeDraft({ lazy: async () => createPgComposer({ client: await workspaceClient(), appBaseUrl: appBaseUrl() }) });
// CR2-R26.1 (W2-G5): importSnippet in the Web process runs on this process's transaction client, so each paste is one
// transaction (the import, its window, its pipeline_extract job and its audit row). Built on the first paste.
bindSnippetImporter({ lazy: async () => createPgSnippetImporter(await workspaceClient()) });
import { createPgPersonDirectory } from "./modules/identity/pg-store.ts";
import { createConsentGate } from "./modules/consent/gate/index.ts";
import { createPgConsentStore } from "./modules/consent/ledger/pg-store.ts";
import { configureKeyBundle, createKeyBundleReader } from "./modules/consent/ledger/key-bundle.ts";
import { configureAudience } from "./modules/consent/audience.ts";
import { createPgAudienceReader } from "./modules/consent/audience-pg.ts";
import { guardianHandoverContact } from "./modules/guardian/handover.ts";
import { configureManualPeople } from "./modules/people/manual.ts";
import { createPgManualPeople } from "./modules/people/manual-pg.ts";
import type { ApprovalActionDeps } from "./views/approvals.ts";

/**
 * A DraftService that can create Drafts in the Web process: the sender is the workspace's name, and the receipt link is a fresh
 * receipt token for the person's newest receipt (tokens are stored only as hashes, so an old one cannot be read back).
 */
export async function webDraftService(actor: string) {
  const client = await workspaceClient();
  const consent = createPgConsentStore(client);
  return createDraftService({
    actor,
    gate: createConsentGate({ store: consent }),
    store: createPgDraftStore(client),
    people: createPgPersonDirectory(client),
    consent,
    senderIdentity: async (ctx) => (await loadBusiness(client, ctx.workspaceId))?.name ?? "Our team",
    receiptLink: async (ctx, personId) => {
      const receipts = await consent.receiptsForPerson(ctx.workspaceId, personId);
      const last = receipts[receipts.length - 1];
      if (!last) throw new Error("no receipt for this person");
      const t = newToken();
      await issueReceiptToken(client, ctx.workspaceId, last.id, t.hash);
      return `${appBaseUrl().replace(/\/+$/, "")}/c/r/${t.token}`;
    },
  });
}

/**
 * Approve, skip, edit and hand over need no sender identity or receipt link (create does, and the Web process does not create
 * Drafts). Edit asks for a receipt link only for a Draft with no footer, which the service never writes; the stand-in throws, and
 * approvalAction answers "could not be done right now" (docs/decisions.md).
 */
export async function approvalDeps(session: SessionInfo): Promise<ApprovalActionDeps> {
  const client = await workspaceClient();
  const consent = createPgConsentStore(client);
  return {
    memberId: session.memberId,
    ctx: await loadWorkspaceContext(client, session.workspaceId),
    service: createDraftService({
      actor: session.memberId,
      gate: createConsentGate({ store: consent }),
      store: createPgDraftStore(client),
      people: createPgPersonDirectory(client),
      consent,
      senderIdentity: () => Promise.reject(new Error("sender identity is not wired in the Web process")),
      receiptLink: () => Promise.reject(new Error("receipt link is not wired in the Web process")),
      // CR2-R25.2 (W2-F3): a guardian draft hands over to the guardian's own contact.
      guardianContact: (ctx, personId) => guardianHandoverContact(client, masterKey(), ctx.workspaceId, personId),
    }),
  };
}

import { createPgEventStore } from "./views/events-store.ts";
export const eventStore = async () => createPgEventStore(await workspaceClient());
export const masterKey = (): string => loadConfig().get("CONSENT_MASTER_KEY");
export const appBaseUrl = (): string => loadConfig().get("APP_BASE_URL");
/** The sales and pricing contact for /pricing (CR1-R52.5), or null when PUBLIC_CONTACT_EMAIL is not set. */
export const publicContact = (): string | null => loadConfig().get("PUBLIC_CONTACT_EMAIL") ?? null;
/** The one sign-up rule (CR2-R8.2, D5): every page that offers sign-up reads this. */
export const signupOpen = (): boolean => loadConfig().get("SIGNUP_OPEN");

import { createPgTx } from "./platform/tenancy/pg-tx.ts";
import { createKeyService } from "./platform/keys/index.ts";
import { createLedger } from "./modules/consent/ledger/index.ts";
import { createReceiptSigner } from "./modules/consent/receipt/index.ts";
import { createBasisRecorder } from "./modules/consent/gate/basis.ts";
import { createWithdrawalService } from "./modules/drafts/index.ts";
import { createPgAuditWriter } from "./platform/audit/index.ts";
import { now, systemNow } from "./platform/clock/index.ts";
import { countVisitorForm } from "./platform/limits/enforce.ts";
import {
  createPgEventContextLoader,
  createPgHandshake,
  createPgPersonWriter,
  createPgPublicResolver,
  issueReceiptToken,
  loadBusiness,
  receiptById,
} from "./views/public-store.ts";
import type { ReceiptDeps, VisitorDeps } from "./views/public-consent.ts";
import type { GuardianPageDeps } from "./views/guardian.ts";
import { createPgGuardianStore, guardianPerson } from "./modules/guardian/pg-store.ts";

/**
 * Deps for /c/e/[eventToken] and /c/r/[receiptToken]. No session: the token is the only credential, resolved through
 * resolve_public_token. Writes join one workspace transaction (createPgTx), so a failed submit or withdrawal stores nothing.
 */
import { createPgImportWriteStore, importFacts as readImportFacts } from "./modules/imports/pg-store.ts";

/** The import start and answer store (task 18.3). Each call is one workspace transaction. */
export const importWriteStore = async () => createPgImportWriteStore((await workspaceTx()).client);
export const importFacts = async (ws: string, importId: string) => readImportFacts(await workspaceClient(), ws, importId);

import type { ConsentDeps } from "./views/consent.ts";
import { createLedgerExporter } from "./modules/consent/verifier/index.ts";

/** Deps for /consent and its export and verify routes (task 24). Reads only; keys are derived here from CONSENT_MASTER_KEY. */
export async function consentDeps(): Promise<ConsentDeps> {
  const client = await workspaceClient();
  const store = createPgConsentStore(client);
  const keys = createKeyService(masterKey());
  // Checkpoints go into the export and the stored check (original task 33.1, AC-R12.8).
  const checkpoints = createPgCheckpointStore(client);
  return {
    store,
    keys,
    exporter: createLedgerExporter({ store, keys, checkpoints }),
    signingKeyId: async (ws) => (await loadBusiness(client, ws))?.signingKeyId ?? null,
    latestCheckpoint: (ws) => checkpoints.latest(ws),
  };
}

export async function publicDeps(): Promise<{ visitor: VisitorDeps; receipt: ReceiptDeps; guardian: GuardianPageDeps }> {
  // The resolver calls resolve_public_token (a definer function) before any workspace is known: the one unscoped use.
  const client = await unscopedClient();
  const tx = await workspaceTx();
  const consent = createPgConsentStore(tx.client);
  const keys = createKeyService(masterKey());
  const ledger = createLedger({ store: consent });
  const recorderFor = (signingKeyId: string) => createBasisRecorder({ signer: createReceiptSigner({ keys, signingKeyId }), ledger, store: consent });
  const resolver = createPgPublicResolver(client);
  const loadEvent = createPgEventContextLoader(tx.client);
  // Guardian_Requests (CR1-R46.1): the college fair form's under-18 path and the guardian page /c/g/[token].
  const guardians = createPgGuardianStore(tx.client, { masterKey: masterKey() });
  return {
    guardian: {
      resolver,
      store: guardians,
      business: (ws) => loadBusiness(tx.client, ws),
      loadEvent,
      person: (ws, id) => guardianPerson(tx.client, ws, id),
      recorderFor,
      receipt: (ws, id) => receiptById(tx.client, ws, id),
      issueReceiptToken: (ws, receiptId, hash) => issueReceiptToken(tx.client, ws, receiptId, hash),
      tx: tx.runner,
      baseUrl: appBaseUrl(),
      masterKey: masterKey(),
      // CR2-R25.1 (W2-F3): the admissions update to the guardian, through composeDraft (origin guardian), after the commit.
      compose: { draft: composeDraft, failed: (e) => logFailure("guardian draft", e) },
    },
    visitor: {
      resolver,
      loadEvent,
      people: createPgPersonWriter(tx.client),
      recorderFor,
      issueReceiptToken: (ws, receiptId, hash) => issueReceiptToken(tx.client, ws, receiptId, hash),
      guardian: guardians,
      // CR2-R23.2 (W2-F4): ?capture=<token> from the handshake QR links the form to that capture.
      handshake: createPgHandshake(tx.client),
      // CR1-R56.6: one capture of the month per stored form, in the form's transaction; never refused.
      countVisit: (ws, ctx) => countVisitorForm(tx.client, ws, now(ctx)),
      // CR2-R13.1 (W1-F1): one waiting draft per ticked purpose through composeDraft, after the receipts are stored.
      compose: {
        draft: composeDraft,
        existing: (ws, personId) => createPgDraftStore(tx.client).forPerson(ws, personId),
        failed: (e) => logFailure("visitor draft", e),
      },
      tx: tx.runner,
      powSecret: masterKey(),
      nowMs: () => systemNow().getTime(),
    },
    receipt: {
      resolver,
      consent,
      receiptById: (ws, id) => receiptById(tx.client, ws, id),
      business: (ws) => loadBusiness(tx.client, ws),
      loadEvent,
      withdrawal: createWithdrawalService({
        recorder: recorderFor("withdrawal"),
        consent,
        store: createPgDraftStore(tx.client),
        people: createPgPersonDirectory(tx.client),
        tx: tx.runner,
        audit: createPgAuditWriter(tx.client),
      }),
      // The passport's holder line and live record card (CR1-R41.1, CR1-R41.3): salted-hash matching and the stored-ledger check.
      holder: createPgHolderStore(tx.client),
      chainCheck: async (ws) => {
        const r = await createLedgerVerifier({ store: consent, keys, checkpoints: createPgCheckpointStore(tx.client) }).verifyStored({ workspaceId: ws });
        return r.ok ? { ok: true, brokenAt: null } : { ok: false, brokenAt: r.firstBreakSeq };
      },
      isDemoCopy: (ws) => readIsDemoCopy(tx.client, ws),
    },
  };
}

// ---------- demo (tasks 25.2, 25.3) ----------

import { demoAuthDeps } from "./auth-server.ts";
import { createPgDemoStore, demoBoothEvent, demoPersonByName, isDemoCopy as readIsDemoCopy } from "./modules/demo/pg-store.ts";
import type { DemoNextLookups } from "./views/demo-next.ts";
import type { DemoStore } from "./modules/demo/index.ts";
import type { DemoActionDeps } from "./modules/demo/actions.ts";
import { buildSeed } from "../seed/index.ts";
import { OWNER as SEED_OWNER } from "../seed/whatsapp.ts";
import { OWNER_ADDRESS as SEED_OWNER_ADDRESS } from "../seed/mailbox.ts";
import { answerMailbox, answerWhatsapp, startImport } from "./modules/imports/index.ts";
import { createLedgerVerifier } from "./modules/consent/verifier/index.ts";
import { eventToken } from "./views/events.ts";
import { newToken } from "./platform/security/tokens.ts";

export const demoEnabled = (): boolean => loadConfig().get("DEMO_ENABLED");
/**
 * Expo Mode offers voice notes only where the speech port can answer (CR-01 task 50.3, src/platform/ports/index.ts): with live
 * AI that is Amazon Transcribe, once it is switched on and configured (CR2-R37.2, D8).
 */
export const voiceNotesOffered = (): boolean => {
  const config = loadConfig();
  return voiceNotesAvailable(config, transcribeConfigured(config, config.get("TRANSCRIBE_ENABLED")));
};
export const isDemoCopy = async (workspaceId: string): Promise<boolean> => readIsDemoCopy(await workspaceClient(), workspaceId);

export async function demoStore(): Promise<DemoStore> {
  // appBaseUrl: the receipt link in the footer of the sample campaign's drafts (CR2-R31.3).
  return createPgDemoStore((await workspaceTx()).client, (await demoAuthDeps()).auth, { masterKey: masterKey(), appBaseUrl: appBaseUrl() });
}

/** The copy-only pages a demo sign-in or a Judge_Tour step opens (src/views/demo-next.ts): Expo Mode and a sample person. */
export async function demoNextLookups(workspaceId: string): Promise<DemoNextLookups> {
  const client = await workspaceClient();
  return { boothEvent: () => demoBoothEvent(client, workspaceId), personByName: (name) => demoPersonByName(client, workspaceId, name) };
}

/**
 * Demo_Actions run through the same paths as real use: the import start and answer flow (as the seed's owner), the Visitor_Form
 * and Receipt_Page deps, the DraftService (so the Consent_Gate decides), and the ledger exporter and verifier.
 */
export async function demoActionDeps(session: SessionInfo): Promise<DemoActionDeps> {
  const client = await workspaceClient();
  const pub = await publicDeps();
  const consent = createPgConsentStore(client);
  const keys = createKeyService(masterKey());
  const imports = await importWriteStore();
  const run = async (kind: "whatsapp" | "mbox", text: string, answer: (id: string) => Promise<unknown>) => {
    const r = await startImport(imports, session.workspaceId, session.memberId, kind, new TextEncoder().encode(text));
    if (!r.ok) throw new Error(`sample import refused: ${r.code}`);
    if (!r.duplicate) await answer(r.id);
    return { importId: r.id };
  };
  return {
    seed: buildSeed(systemNow()),
    importer: {
      importChat: (_ctx, _name, text) => run("whatsapp", text, (id) => answerWhatsapp(imports, session.workspaceId, id, session.memberId, { me: SEED_OWNER })),
      importMailbox: (_ctx, _name, mbox) => run("mbox", mbox, (id) => answerMailbox(imports, session.workspaceId, id, session.memberId, [SEED_OWNER_ADDRESS])),
    },
    visitor: pub.visitor,
    receipt: pub.receipt,
    compose: createPgComposer({ client, appBaseUrl: appBaseUrl(), actor: session.memberId }),
    consent,
    exporter: createLedgerExporter({ store: consent, keys, checkpoints: createPgCheckpointStore(client) }),
    verifier: createLedgerVerifier({ store: consent, keys, checkpoints: createPgCheckpointStore(client) }),
    boothToken: async (ctx) => {
      const id = await demoBoothEvent(client, ctx.workspaceId);
      if (!id) throw new Error("the demo copy has no trade show event");
      return eventToken(masterKey(), ctx.workspaceId, id).token;
    },
    powSecret: masterKey(),
    nowMs: () => systemNow().getTime(),
  };
}

// ---------- Expo_Mode (tasks 21.2 to 21.5) ----------

import { createPgCaptureStore, listCaptures as readCaptures } from "./modules/capture/pg-store.ts";

export const captureStore = async () => createPgCaptureStore((await workspaceTx()).client);
export const listCaptures = async (ws: string, eventId: string) => readCaptures(await workspaceClient(), ws, eventId);

// The event recap and the Expo Mode button label (CR-01 tasks 40.1 and 40.2; CR1-R43.2, CR1-R43.3).
import { loadEventRecap, recentCaptureMedian } from "./views/event-recap-store.ts";
export const eventRecapFor = async (ws: string, eventId: string) => loadEventRecap(await workspaceClient(), ws, eventId);
export const workspaceCaptureMedian = async (ws: string) => recentCaptureMedian(await workspaceClient(), ws);

// ---------- checkpoints, export and erasure (original tasks 33 and 35; CR1-R40.1, CR1-R42) ----------

import { createPgCheckpointStore, loadLatestCheckpoint } from "./modules/consent/checkpoint/pg-store.ts";
import { createCheckpointWriter } from "./modules/consent/checkpoint/index.ts";
import { createErasureService, type ErasureService, type OpenErasureRequest } from "./modules/erasure/index.ts";
import { createPgErasureStore, openErasureRequests as readOpenErasureRequests } from "./modules/erasure/pg-store.ts";
import type { ReceiptErasureDeps } from "./views/erasure.ts";
import { createPgHolderStore } from "./views/holder-store.ts";
import type { LedgerCheckpoint } from "./modules/consent/types.ts";

/** The latest signed Ledger_Checkpoint, for `/consent` (AC-R12.8). Null before the first one. */
export const latestCheckpoint = async (workspaceId: string): Promise<LedgerCheckpoint | null> => loadLatestCheckpoint(await workspaceClient(), workspaceId);

/** Open erasure requests for Today and `/admin` (CR1-R42.4), oldest due first. */
export const openErasureRequests = async (workspaceId: string): Promise<OpenErasureRequest[]> => readOpenErasureRequests(await workspaceClient(), workspaceId);

/**
 * The ErasureService on one createPgTx client: erase_person, the `erased` events, the request completion and the new checkpoint
 * share one workspace transaction. Keys are derived from CONSENT_MASTER_KEY, as for receipts.
 */
export async function erasureService(): Promise<ErasureService> {
  const tx = await workspaceTx();
  const keys = createKeyService(masterKey());
  return createErasureService({
    tx: tx.runner,
    store: createPgErasureStore(tx.client),
    ledger: createLedger({ store: createPgConsentStore(tx.client) }),
    checkpoints: createCheckpointWriter({ store: createPgCheckpointStore(tx.client), keys }),
    isDemoCopy: (ws) => readIsDemoCopy(tx.client, ws),
  });
}

/** Deps for the receipt page's export and erase routes. No session: the receipt token is the only credential. */
export async function receiptErasureDeps(): Promise<ReceiptErasureDeps & { isDemoCopy(workspaceId: string): Promise<boolean> }> {
  // The token resolver of publicDeps, the only user of the unscoped client (tests/unit/web-store-tenancy.test.ts).
  const { receipt } = await publicDeps();
  const tx = await workspaceTx();
  return {
    resolver: receipt.resolver,
    receiptById: (ws, id) => receiptById(tx.client, ws, id),
    business: (ws) => loadBusiness(tx.client, ws),
    service: await erasureService(),
    consent: createPgConsentStore(tx.client),
    holder: createPgHolderStore(tx.client),
    isDemoCopy: (ws) => readIsDemoCopy(tx.client, ws),
  };
}

// ---------- /admin members and invites (CR-01 task 52.2, original task 38) ----------

import { authDeps, authLoginClient } from "./auth-server.ts";
import { createPgMembersStore } from "./views/admin-members-store.ts";
import { createPgPlanUsageStore } from "./views/admin-plan-store.ts";
import { createPgInviteStore } from "./views/invite-accept-store.ts";
import type { InviteAcceptDeps, InviteStore } from "./views/invite-accept.ts";

/** The Members and roles tab and the /admin header counts. Each call is one workspace transaction. */
export const membersStore = async () => createPgMembersStore((await workspaceTx()).client);

/** The Plan and usage tab and "Request a plan change" (CR-01 task 65.2). Each call is one workspace transaction. */
export const planUsageStore = async () => createPgPlanUsageStore((await workspaceTx()).client);

/**
 * The invite lookup for /invite/[token] and its POST route: the token resolver of publicDeps (the only user of the unscoped
 * client, tests/unit/web-store-tenancy.test.ts), the invite read under RLS, and the two accept definers on the ap_web_login pool.
 */
export async function inviteStore(): Promise<InviteStore> {
  const { receipt } = await publicDeps();
  return createPgInviteStore({ resolver: receipt.resolver, app: (await workspaceTx()).client, login: await authLoginClient() });
}

/** Deps for POST /api/invite/[token]: the sign-up or sign-in limiters and AuthStore of /api/auth/*, plus the invite store. */
export async function inviteAcceptDeps(mode: "signup" | "signin"): Promise<InviteAcceptDeps> {
  return { ...(await authDeps(mode)), invites: await inviteStore() };
}

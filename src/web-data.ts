// Server wiring for product pages (tasks 18.3, 23.5). UNVERIFIED: Next.js and pg are not installed here; the logic is in src/views (unit tested).
// One lazily built pool for the ap_app role (DATABASE_URL). Credentials stay on the separate ap_web_login pool in auth-server.ts.
import { redirect } from "next/navigation";
import { createPgClient, type PgClient } from "./pg-client.ts";
import { loadConfig } from "./platform/config/index.ts";
import { requireSession } from "./auth-server.ts";
import type { SessionInfo } from "./platform/auth/session.ts";
import { createPgImportsReader } from "./views/imports-store.ts";
import { createPgSettingsStore } from "./views/settings-store.ts";
import { createPgMcpKeyStore } from "./modules/mcp-key/pg-store.ts";

let pg: Promise<PgClient> | undefined;
export const dataClient = async (): Promise<PgClient["client"]> => {
  pg ??= createPgClient(loadConfig()).catch((e) => {
    pg = undefined;
    throw e;
  });
  return (await pg).client;
};

/** The pool itself, for createPgTx (the public consent routes need one transaction per request). */
export const dataPool = async (): Promise<PgClient["pool"]> => {
  await dataClient();
  return (await pg!).pool;
};

/** Every product page starts here: the signed-in session, or a redirect to /signin. */
export async function sessionOrRedirect(): Promise<SessionInfo> {
  const gate = await requireSession();
  if (!gate.ok) redirect(gate.redirect);
  return gate.session;
}

export const importsReader = async () => createPgImportsReader(await dataClient());
export const settingsStore = async () => createPgSettingsStore(await dataClient());
export const mcpKeyStore = async () => createPgMcpKeyStore(await dataClient());

import type { ReviveDeps } from "./views/revival.ts";
import { createPgRevivalStore } from "./job-deps.ts";
import { createPgOpportunityStore } from "./modules/revival/pg-store.ts";
import { lastDraftSince } from "./views/revival-store.ts";
import { loadWorkspaceContext } from "./modules/scheduler-jobs/pg-store.ts";

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRevivalEngine } from "./modules/revival/index.ts";
import { buildLiveGateway } from "./live-gateway.ts";
import { bedrockFactories } from "./composition.ts";
import { ec2CredentialsFromEnv, ecsCredentialsUriFromEnv } from "./platform/config/index.ts";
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
    return buildLiveGateway({
      client: await dataClient(),
      promptsRoot: root,
      purposes: { revival_draft: { name: "revival_draft", systemPrompt: readFileSync(join(root, "revival_draft", "prompt.md"), "utf8"), schema: revivalDraft.schema, guard: revivalDraft.guard, maxInputTokens: 1500 } },
      dailyTokenBudget: config.get("AI_DAILY_TOKEN_BUDGET"),
      allowSimulator: config.get("NODE_ENV") !== "production" || config.get("SANDBOX_MODE"),
      text: () => text,
      record: (r) => log.log(r.outcome === "ok" ? "info" : "warn", "ai call", { ...r }),
    });
  })().catch((e) => {
    webGateway = undefined;
    throw e;
  });
  return webGateway;
}

export async function reviveDeps(workspaceId: string): Promise<ReviveDeps> {
  const client = await dataClient();
  const revival = createPgRevivalStore(client);
  const opps = createPgOpportunityStore(client);
  const consent = createPgConsentStore(client);
  return {
    engine: createRevivalEngine({ gateway: await gatewayForWeb(), gate: createConsentGate({ store: consent }), drafts: await webDraftService(), people: createPgPersonDirectory(client) }),
    ctx: await loadWorkspaceContext(client, workspaceId),
    loadOpportunity: async (ws, id) => (await revival.listOpen(ws)).find((o) => o.id === id) ?? null,
    stallReason: async (ws, id) => (await opps.listOpen(ws)).find((o) => o.id === id)?.stallReason ?? null,
    lastRevivedAt: (ws, personId, since) => lastDraftSince(client, ws, personId, since),
  };
}

import { todaySummary } from "./modules/today/index.ts";
import { createPgTodayStore } from "./views/today-store.ts";
import type { TodaySummary } from "./modules/today/index.ts";

export async function loadToday(workspaceId: string): Promise<TodaySummary> {
  const client = await dataClient();
  return todaySummary(createPgTodayStore(client), await loadWorkspaceContext(client, workspaceId));
}

import { createDraftService } from "./modules/drafts/index.ts";
import { createPgDraftStore } from "./modules/drafts/pg-store.ts";
import { createPgPersonDirectory } from "./modules/identity/pg-store.ts";
import { createConsentGate } from "./modules/consent/gate/index.ts";
import { createPgConsentStore } from "./modules/consent/ledger/pg-store.ts";
import type { ApprovalActionDeps } from "./views/approvals.ts";

/**
 * A DraftService that can create Drafts in the Web process: the sender is the workspace's name, and the receipt link is a fresh
 * receipt token for the person's newest receipt (tokens are stored only as hashes, so an old one cannot be read back).
 */
export async function webDraftService() {
  const client = await dataClient();
  const consent = createPgConsentStore(client);
  return createDraftService({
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
  const client = await dataClient();
  const consent = createPgConsentStore(client);
  return {
    memberId: session.memberId,
    ctx: await loadWorkspaceContext(client, session.workspaceId),
    service: createDraftService({
      gate: createConsentGate({ store: consent }),
      store: createPgDraftStore(client),
      people: createPgPersonDirectory(client),
      consent,
      senderIdentity: () => Promise.reject(new Error("sender identity is not wired in the Web process")),
      receiptLink: () => Promise.reject(new Error("receipt link is not wired in the Web process")),
    }),
  };
}

import { createPgEventStore } from "./views/events-store.ts";
export const eventStore = async () => createPgEventStore(await dataClient());
export const masterKey = (): string => loadConfig().get("CONSENT_MASTER_KEY");
export const appBaseUrl = (): string => loadConfig().get("APP_BASE_URL");

import { createPgTx } from "./platform/tenancy/pg-tx.ts";
import { createKeyService } from "./platform/keys/index.ts";
import { createLedger } from "./modules/consent/ledger/index.ts";
import { createReceiptSigner } from "./modules/consent/receipt/index.ts";
import { createBasisRecorder } from "./modules/consent/gate/basis.ts";
import { createWithdrawalService } from "./modules/drafts/index.ts";
import { systemNow } from "./platform/clock/index.ts";
import {
  createPgEventContextLoader,
  createPgPersonWriter,
  createPgPublicResolver,
  issueReceiptToken,
  loadBusiness,
  receiptById,
} from "./views/public-store.ts";
import type { ReceiptDeps, VisitorDeps } from "./views/public-consent.ts";

/**
 * Deps for /c/e/[eventToken] and /c/r/[receiptToken]. No session: the token is the only credential, resolved through
 * resolve_public_token. Writes join one workspace transaction (createPgTx), so a failed submit or withdrawal stores nothing.
 */
import { createPgImportWriteStore, importFacts as readImportFacts } from "./modules/imports/pg-store.ts";

/** The import start and answer store (task 18.3). Each call is one workspace transaction. */
export const importWriteStore = async () => createPgImportWriteStore(createPgTx(await dataPool()).client);
export const importFacts = async (ws: string, importId: string) => readImportFacts(await dataClient(), ws, importId);

import type { ConsentDeps } from "./views/consent.ts";
import { createLedgerExporter } from "./modules/consent/verifier/index.ts";

/** Deps for /consent and its export and verify routes (task 24). Reads only; keys are derived here from CONSENT_MASTER_KEY. */
export async function consentDeps(): Promise<ConsentDeps> {
  const client = await dataClient();
  const store = createPgConsentStore(client);
  const keys = createKeyService(masterKey());
  return {
    store,
    keys,
    exporter: createLedgerExporter({ store, keys }),
    signingKeyId: async (ws) => (await loadBusiness(client, ws))?.signingKeyId ?? null,
  };
}

export async function publicDeps(): Promise<{ visitor: VisitorDeps; receipt: ReceiptDeps }> {
  const client = await dataClient();
  const tx = createPgTx(await dataPool());
  const consent = createPgConsentStore(tx.client);
  const keys = createKeyService(masterKey());
  const ledger = createLedger({ store: consent });
  const recorderFor = (signingKeyId: string) => createBasisRecorder({ signer: createReceiptSigner({ keys, signingKeyId }), ledger, store: consent });
  const resolver = createPgPublicResolver(client);
  const loadEvent = createPgEventContextLoader(tx.client);
  return {
    visitor: {
      resolver,
      loadEvent,
      people: createPgPersonWriter(tx.client),
      recorderFor,
      issueReceiptToken: (ws, receiptId, hash) => issueReceiptToken(tx.client, ws, receiptId, hash),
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
      }),
    },
  };
}

// ---------- demo (tasks 25.2, 25.3) ----------

import { demoAuthDeps } from "./auth-server.ts";
import { createPgDemoStore, demoBoothEvent, isDemoCopy as readIsDemoCopy } from "./modules/demo/pg-store.ts";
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
export const isDemoCopy = async (workspaceId: string): Promise<boolean> => readIsDemoCopy(await dataClient(), workspaceId);

export async function demoStore(): Promise<DemoStore> {
  return createPgDemoStore(createPgTx(await dataPool()).client, (await demoAuthDeps()).auth, { masterKey: masterKey() });
}

/**
 * Demo_Actions run through the same paths as real use: the import start and answer flow (as the seed's owner), the Visitor_Form
 * and Receipt_Page deps, the DraftService (so the Consent_Gate decides), and the ledger exporter and verifier.
 */
export async function demoActionDeps(session: SessionInfo): Promise<DemoActionDeps> {
  const client = await dataClient();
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
    drafts: await webDraftService(),
    consent,
    exporter: createLedgerExporter({ store: consent, keys }),
    verifier: createLedgerVerifier({ store: consent, keys }),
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

export const captureStore = async () => createPgCaptureStore(createPgTx(await dataPool()).client);
export const listCaptures = async (ws: string, eventId: string) => readCaptures(await dataClient(), ws, eventId);

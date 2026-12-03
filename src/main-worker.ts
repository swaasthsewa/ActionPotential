// Process entry for the Worker (task 8.5): `npm run start:worker`. UNVERIFIED: written without `pg`, Postgres or S3.
// Reads config once, opens the ap_app pool, composes the handlers and runs the claim loop until SIGTERM or SIGINT. The Scheduler
// is its own process (src/main-scheduler.ts, CR-02 W3-L2).
//
// Job dependencies come from src/job-deps.ts. The AI Gateway comes from src/live-gateway.ts: all prompts/ purposes, the Postgres daily
// token budget and the text port compose selects (Simulator, or Bedrock when AI_MODE=live).
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { createPgClient } from "./pg-client.ts";
import { createPgTx } from "./platform/tenancy/pg-tx.ts";
import type { TxClient } from "./platform/tenancy/index.ts";
import { compose } from "./composition.ts";
import { buildJobDeps } from "./job-deps.ts";
import { buildLiveGateway } from "./live-gateway.ts";
import type { Ports } from "./platform/ports/index.ts";
import { aiCostRates, ec2CredentialsFromEnv, ecsCredentialsUriFromEnv, loadConfig, type Config } from "./platform/config/index.ts";
import { createLogger } from "./platform/log/index.ts";
import { systemNow } from "./platform/clock/index.ts";
import { createPgDemoCopyStore } from "./modules/scheduler-jobs/pg-store.ts";
import { runProcesses } from "./processes.ts";
import { captureHandlers } from "./modules/capture/pg-store.ts";
import { bindComposeDraft } from "./modules/drafts/compose.ts";
import { configureOwnWorkspace } from "./ops/workspace-reads.ts";
import { createPgOwnWorkspaceStore } from "./ops/own-workspace-pg.ts";
import { createPgComposer } from "./modules/drafts/compose-pg.ts";
import { voiceHandlers } from "./modules/capture/voice-pg-store.ts";
import { createCardReader, CARD_READ } from "./modules/cards/reader.ts";
import { loadPurpose } from "./platform/ai-gateway/load-purpose.ts";
import { createSqlBudgetStore } from "./platform/ai-gateway/budget-store.ts";
import { abortableSleep, abortOnSignals } from "./worker.ts";
import { isMain } from "./platform/entry/index.ts";
import { jobTransactionOpen } from "./platform/jobs/index.ts";
import { instanceId } from "./platform/heartbeat/index.ts";
import { createPgHeartbeatStore } from "./platform/heartbeat/pg-store.ts";
import { directUploadsFor } from "./platform/storage/direct-upload.ts";
import { STORAGE_DELETE_QUEUE, storageDeleteHandler } from "./platform/storage/delete-job.ts";
import { importReceiveHandlers } from "./modules/imports/receive-job.ts";

export async function main(config: Config = loadConfig()): Promise<void> {
  const log = createLogger((line) => console.log(line));
  const pg = await createPgClient(config, { onError: (e) => log.log("error", "pool error", { error: e instanceof Error ? e.message : String(e) }) });
  // claim() runs on the autocommitting pool; withWorkspace scopes (a classic job, a staged job's steps) get one transaction each.
  const tx = createPgTx(pg.pool);
  const client: TxClient = { query: (sql, params) => pg.client.query(sql, params), scoped: tx.client.scoped };
  const controller = new AbortController();
  const detach = abortOnSignals(controller, process);
  try {
    let ports: Ports | undefined;
    // Simulator text port in dev and SANDBOX_MODE, Bedrock when AI_MODE=live. Either way the Gateway enforces the daily budget and output checks.
    const gateway = await buildLiveGateway({
      client,
      promptsRoot: fileURLToPath(new URL("../prompts", import.meta.url)),
      dailyTokenBudget: config.get("AI_DAILY_TOKEN_BUDGET"),
      allowSimulator: config.get("NODE_ENV") !== "production" || config.get("SANDBOX_MODE"),
      text: () => ports?.text,
      record: (r) => log.log(r.outcome === "ok" ? "info" : "warn", "ai call", { ...r }),
      costRates: aiCostRates(config),
      // CR2-P9 (W3-L1): an AI call from inside a job's transaction is refused; staged handlers make their calls outside one.
      transactionOpen: jobTransactionOpen,
    });
    // CR2-R9.4: composeDraft in the Worker runs on the job client (one transaction per workspace scope) and its Gateway.
    bindComposeDraft(createPgComposer({ client, appBaseUrl: config.get("APP_BASE_URL"), gateway }));
    // CR-02 W2-J5/W2-J6: the number check reads Own_Identifiers through the job client.
    configureOwnWorkspace(async () => createPgOwnWorkspaceStore(client));
    const composition = compose({
      config,
      ecsCredentialsUri: ecsCredentialsUriFromEnv(),
      ec2Credentials: ec2CredentialsFromEnv(),
      ...buildJobDeps({ client, storage: () => ports?.storage, gateway, masterKey: config.get("CONSENT_MASTER_KEY") }),
      demoCleanup: { store: createPgDemoCopyStore(pg.client, (id) => log.log("info", "demo copy purged", { workspaceId: id })), now: systemNow },
      // Expo_Mode after-sync processing (task 21.3). Simulated card reading whenever the AI runs on the Simulators.
      // Voice notes (CR-01 task 50.3): the speech port compose selects, then voice_transcribe; the recording is deleted after.
      extraHandlers: {
        // CR2-R37.1: an uploaded object whose row let it go (migration 0048's trigger) is deleted from S3 after that commit.
        [STORAGE_DELETE_QUEUE]: storageDeleteHandler({ storage: () => ports?.storage }),
        // An import file the browser put in S3 is read, checked and decoded here, not in the Web process (CR2-R37.1).
        ...importReceiveHandlers({ client, uploads: () => directUploadsFor(ports?.storage) }),
        ...voiceHandlers({
          client,
          // A voice note the phone put in S3 (CR2-R37.1) is read from there; late-bound like the other ports.
          uploads: () => directUploadsFor(ports?.storage),
          gateway,
          speech: () => ports?.speech,
          allowSimulator: config.get("NODE_ENV") !== "production" || config.get("SANDBOX_MODE"),
          record: async (r) => log.log(r.outcome === "ok" ? "info" : "warn", "ai call", { ...r }),
          clockMs: () => performance.now(),
        }),
        ...captureHandlers({
          client,
          gateway,
          // A card photo the phone put in S3 (CR2-R37.1) is read from there with the photo limit.
          uploads: () => directUploadsFor(ports?.storage),
          masterKey: config.get("CONSENT_MASTER_KEY"),
          appBaseUrl: config.get("APP_BASE_URL"),
          // Bedrock vision when AI_MODE=live with credentials; otherwise the Vision Simulator, refused in production outside SANDBOX_MODE.
          reader: createCardReader({
            vision: () => ports?.vision,
            purpose: await loadPurpose(fileURLToPath(new URL("../prompts", import.meta.url)), CARD_READ),
            budget: createSqlBudgetStore(client),
            dailyTokenBudget: config.get("AI_DAILY_TOKEN_BUDGET"),
            record: async (r) => log.log(r.outcome === "ok" ? "info" : "warn", "ai call", { ...r }),
            clockMs: () => performance.now(),
            allowSimulator: config.get("NODE_ENV") !== "production" || config.get("SANDBOX_MODE"),
            costRates: aiCostRates(config),
          }),
        }),
      },
    });
    ports = composition.ports;
    // One line at start, so operators (and the Playwright webServer wait) can tell the loops are running.
    log.log("info", "worker started", { queues: Object.keys(composition.handlers).length });
    await runProcesses({
      composition,
      client,
      renewClient: pg.client,
      now: systemNow,
      sleep: abortableSleep,
      signal: controller.signal,
      // The worker heartbeat (CR1-R54.1), one instance id per process start, on the autocommitting pool.
      heartbeat: { store: createPgHeartbeatStore(pg.client), instance: instanceId(hostname(), randomUUID()), commit: config.get("APP_COMMIT") },
      onError: (what, e, workspaceId) => log.log("error", `${what} error`, { workspaceId, error: e instanceof Error ? e.message : String(e) }),
    });
  } finally {
    detach();
    await pg.close();
  }
}

if (isMain(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  });
}

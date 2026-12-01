// Process entry for the Worker and Scheduler (task 8.5): `npm run start:worker`. UNVERIFIED: written without `pg`, Postgres or S3.
// Reads config once, opens the ap_app pool, composes the handlers and runs both loops until SIGTERM or SIGINT.
//
// Job dependencies come from src/job-deps.ts. The AI Gateway has no live text adapter yet, so the pipeline and revival queues
// fail each job with a retryable GatewayUnavailableError while the Worker, the Scheduler and the demo cleanup run normally.
import { createPgClient } from "./pg-client.ts";
import { createPgTx } from "./platform/tenancy/pg-tx.ts";
import type { TxClient } from "./platform/tenancy/index.ts";
import { compose } from "./composition.ts";
import { buildJobDeps } from "./job-deps.ts";
import type { Ports } from "./platform/ports/index.ts";
import { ec2CredentialsFromEnv, ecsCredentialsUriFromEnv, loadConfig, type Config } from "./platform/config/index.ts";
import { createLogger } from "./platform/log/index.ts";
import { systemNow } from "./platform/clock/index.ts";
import { createPgDemoCopyStore, createPgWorkspaceLister } from "./modules/scheduler-jobs/pg-store.ts";
import { runProcesses } from "./processes.ts";
import { abortableSleep, abortOnSignals } from "./worker.ts";

const HOUR_MS = 3_600_000;

export async function main(config: Config = loadConfig()): Promise<void> {
  const log = createLogger((line) => console.log(line));
  const pg = await createPgClient(config, { onError: (e) => log.log("error", "pool error", { error: e instanceof Error ? e.message : String(e) }) });
  // claim() and the Scheduler listing run on the autocommitting pool; withWorkspace scopes (job runs, ticks) get one transaction each.
  const tx = createPgTx(pg.pool);
  const client: TxClient = { query: (sql, params) => pg.client.query(sql, params), scoped: tx.client.scoped };
  const controller = new AbortController();
  const detach = abortOnSignals(controller, process);
  try {
    let ports: Ports | undefined;
    const composition = compose({
      config,
      ecsCredentialsUri: ecsCredentialsUriFromEnv(),
      ec2Credentials: ec2CredentialsFromEnv(),
      ...buildJobDeps({ client, storage: () => ports?.storage }),
      demoCleanup: { store: createPgDemoCopyStore(pg.client, (id) => log.log("info", "demo copy purged", { workspaceId: id })), now: systemNow },
    });
    ports = composition.ports;
    log.log("warn", "AI gateway not wired: pipeline and revival jobs will fail and retry until a live adapter exists", {});
    await runProcesses({
      composition,
      client,
      renewClient: pg.client,
      listWorkspaceIds: createPgWorkspaceLister(pg.client),
      now: systemNow,
      sleep: abortableSleep,
      signal: controller.signal,
      purgeSessionsEveryMs: HOUR_MS,
      onError: (what, e, workspaceId) => log.log("error", `${what} error`, { workspaceId, error: e instanceof Error ? e.message : String(e) }),
    });
  } finally {
    detach();
    await pg.close();
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  });
}

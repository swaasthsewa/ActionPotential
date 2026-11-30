// Process entry for the Worker and Scheduler (task 8.5): `npm run start:worker`. UNVERIFIED: written without `pg`, Postgres or S3.
// Reads config once, opens the ap_app pool, composes the handlers and runs both loops until SIGTERM or SIGINT.
//
// OPEN GAP: `jobDeps` below cannot be built yet. The pipeline needs an ImportSources adapter and a Gateway with its purposes and
// text port, and the revival job needs a RevivalJobStore that joins interactions; none of these exist in Postgres form (see
// docs/decisions.md, "Worker and Scheduler entry"). The entry fails at start-up with that message rather than run without them.
import { createPgClient } from "./pg-client.ts";
import { createPgTx } from "./platform/tenancy/pg-tx.ts";
import type { TxClient } from "./platform/tenancy/index.ts";
import { compose, type CompositionOptions } from "./composition.ts";
import { ecsCredentialsUriFromEnv, loadConfig, type Config } from "./platform/config/index.ts";
import { createLogger } from "./platform/log/index.ts";
import { systemNow } from "./platform/clock/index.ts";
import { createPgDemoCopyStore, createPgWorkspaceLister } from "./modules/scheduler-jobs/pg-store.ts";
import { runProcesses } from "./processes.ts";
import { abortableSleep, abortOnSignals } from "./worker.ts";

const HOUR_MS = 3_600_000;

/** The dependencies that have no Postgres adapter yet. */
export function jobDeps(): Pick<CompositionOptions, "pipeline" | "revival"> {
  throw new Error("worker start-up: pipeline (ImportSources, Gateway) and revival (RevivalJobStore) dependencies are not wired to Postgres yet");
}

export async function main(config: Config = loadConfig()): Promise<void> {
  const log = createLogger((line) => console.log(line));
  const pg = await createPgClient(config, { onError: (e) => log.log("error", "pool error", { error: e instanceof Error ? e.message : String(e) }) });
  // claim() and the Scheduler listing run on the autocommitting pool; withWorkspace scopes (job runs, ticks) get one transaction each.
  const tx = createPgTx(pg.pool);
  const client: TxClient = { query: (sql, params) => pg.client.query(sql, params), scoped: tx.client.scoped };
  const controller = new AbortController();
  const detach = abortOnSignals(controller, process);
  try {
    const composition = compose({
      config,
      ecsCredentialsUri: ecsCredentialsUriFromEnv(),
      ...jobDeps(),
      demoCleanup: { store: createPgDemoCopyStore(pg.client, (id) => log.log("info", "demo copy purged", { workspaceId: id })), now: systemNow },
    });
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

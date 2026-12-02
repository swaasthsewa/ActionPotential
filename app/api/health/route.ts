// GET /api/health (task 7.4, CR1-R54.1, CR-O02). UNVERIFIED: Next.js is not run here; the logic lives in src/platform/health and
// src/platform/heartbeat (unit and Postgres tested).
// The probe also writes the Web process's heartbeat, at most once per 20 seconds: Docker's HEALTHCHECK calls this route every
// 30 seconds, so the Web beats as often as the Worker and the Scheduler without a loop of its own.
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { createPgClient, type PgClient } from "../../../src/pg-client.ts";
import { loadConfig } from "../../../src/platform/config/index.ts";
import { createLogger } from "../../../src/platform/log/index.ts";
import { systemNow } from "../../../src/platform/clock/index.ts";
import { checkHealth } from "../../../src/platform/health/index.ts";
import { instanceId, readStatuses, throttledBeat } from "../../../src/platform/heartbeat/index.ts";
import { createPgHeartbeatStore } from "../../../src/platform/heartbeat/pg-store.ts";

export const dynamic = "force-dynamic";

const WEB_BEAT_MIN_INTERVAL_MS = 20_000;

interface Probe {
  pg: PgClient;
  beat: () => Promise<void>;
}

let probe: Promise<Probe> | undefined;
const getProbe = (): Promise<Probe> => {
  // A failed start is not cached, so the next probe retries.
  probe ??= (async () => {
    const config = loadConfig();
    const pg = await createPgClient(config);
    const store = createPgHeartbeatStore(pg.client);
    const instance = instanceId(hostname(), randomUUID());
    const beat = throttledBeat({ store, process: "web", instance, commit: config.get("APP_COMMIT"), now: systemNow, minIntervalMs: WEB_BEAT_MIN_INTERVAL_MS });
    return { pg, beat };
  })().catch((e) => {
    probe = undefined;
    throw e;
  });
  return probe;
};

export async function GET(): Promise<Response> {
  const log = createLogger((line) => console.log(line));
  const result = await checkHealth({
    pingDatabase: async () => {
      await (await getProbe()).pg.client.query("SELECT 1");
    },
    processes: async () => readStatuses(createPgHeartbeatStore((await getProbe()).pg.client), ["worker", "scheduler"], systemNow()),
    onError: (e) => log.log("error", "health: check failed", { error: e instanceof Error ? e.name : "unknown" }),
  });
  if (result.body.database === "up") {
    try {
      await (await getProbe()).beat();
    } catch (e) {
      log.log("warn", "health: web heartbeat not written", { error: e instanceof Error ? e.name : "unknown" });
    }
  }
  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

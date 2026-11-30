// GET /api/health (task 7.4). UNVERIFIED: Next.js is not installed here; the logic lives in src/platform/health (unit tested).
import { createPgClient, type PgClient } from "../../../src/pg-client.ts";
import { loadConfig } from "../../../src/platform/config/index.ts";
import { createLogger } from "../../../src/platform/log/index.ts";
import { checkHealth } from "../../../src/platform/health/index.ts";

export const dynamic = "force-dynamic";

let pg: Promise<PgClient> | undefined;
const getPg = (): Promise<PgClient> => {
  // A failed start is not cached, so the next probe retries.
  pg ??= createPgClient(loadConfig()).catch((e) => {
    pg = undefined;
    throw e;
  });
  return pg;
};

export async function GET(): Promise<Response> {
  const log = createLogger((line) => console.log(line));
  const result = await checkHealth({
    pingDatabase: async () => {
      await (await getPg()).client.query("SELECT 1");
    },
    onError: (e) => log.log("error", "health: database unreachable", { error: e instanceof Error ? e.name : "unknown" }),
  });
  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

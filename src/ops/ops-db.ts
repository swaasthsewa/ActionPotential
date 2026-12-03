// The operator console's Postgres pool (CR1-R53.6, design "Operator console"): OPS_DATABASE_URL, a login user in role
// ap_ops. It is separate from the workspace pools of src/web-data.ts (ap_app) and src/auth-server.ts (ap_web_login), and
// ops code never goes through workspaceClient(): ap_ops has no grant on any workspace table, and every cross-workspace
// figure comes from the ops_ definer functions. One lazily built pool per Web process, as web-data.ts does.
// Server-only: needs `pg` and the whole Web config.
import { createPgClient, type PgClient } from "../pg-client.ts";
import { loadConfig } from "../platform/config/index.ts";
import { logFailure } from "../web-log.ts";
import { createOpsAuthStore, type OpsAuthStore } from "./auth-store.ts";
import { createOpsPgStore, type OpsStore } from "./pg-store.ts";
import { createPgOpsResetStore } from "../platform/auth/reset-pg.ts";
import type { OpsResetStore } from "../platform/auth/reset.ts";

let pg: Promise<PgClient> | undefined;

// Few operators use the console, so a small pool is enough and keeps it from taking connections from the workspace pools.
const OPS_POOL_MAX = 3;

const opsPg = (): Promise<PgClient> => {
  pg ??= createPgClient(loadConfig(), { urlKey: "OPS_DATABASE_URL", max: OPS_POOL_MAX, onError: (e) => logFailure("ops pool", e) }).catch((e) => {
    pg = undefined;
    throw e;
  });
  return pg;
};

/** Sign-in, sessions and their audit rows. */
export async function opsAuthStore(): Promise<OpsAuthStore> {
  const c = await opsPg();
  return createOpsAuthStore({ query: c.client.query, connect: () => c.pool.connect() });
}

/**
 * The console's store (src/ops/pg-store.ts) for the tab pages: the reads and workspace writes through the definer functions,
 * and the catalogue writes, each in its own transaction on a pooled connection.
 */
export async function opsReadStore(): Promise<OpsStore> {
  const c = await opsPg();
  return createOpsPgStore({ query: c.client.query, connect: () => c.pool.connect() });
}

/** An Operator's reset link for a workspace owner (CR2-R18.2): ops_issue_owner_reset only, on the ap_ops pool. */
export async function opsResetStore(): Promise<OpsResetStore> {
  const c = await opsPg();
  return createPgOpsResetStore({ query: c.client.query });
}

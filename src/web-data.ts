// Server wiring for product pages (tasks 18.3, 23.5). UNVERIFIED: Next.js and pg are not installed here; the logic is in src/views (unit tested).
// One lazily built pool for the ap_app role (DATABASE_URL). Credentials stay on the separate ap_web_login pool in auth-server.ts.
import { redirect } from "next/navigation";
import { createPgClient, type PgClient } from "./pg-client.ts";
import { loadConfig } from "./platform/config/index.ts";
import { requireSession } from "./auth-server.ts";
import type { SessionInfo } from "./platform/auth/session.ts";
import { createPgImportsReader } from "./views/imports-store.ts";

let pg: Promise<PgClient> | undefined;
export const dataClient = async (): Promise<PgClient["client"]> => {
  pg ??= createPgClient(loadConfig()).catch((e) => {
    pg = undefined;
    throw e;
  });
  return (await pg).client;
};

/** Every product page starts here: the signed-in session, or a redirect to /signin. */
export async function sessionOrRedirect(): Promise<SessionInfo> {
  const gate = await requireSession();
  if (!gate.ok) redirect(gate.redirect);
  return gate.session;
}

export const importsReader = async () => createPgImportsReader(await dataClient());

import type { RevivalEngine } from "./modules/revival/index.ts";
import type { ReviveDeps } from "./views/revival.ts";
import { createPgRevivalStore } from "./job-deps.ts";
import { createPgOpportunityStore } from "./modules/revival/pg-store.ts";
import { loadWorkspaceContext } from "./modules/scheduler-jobs/pg-store.ts";

/**
 * The Revival_Engine needs a live AI Gateway, a sender identity and a receipt link, none of which the Web process has yet
 * (docs/decisions.md). Until they exist the engine throws, and reviveAction answers "Drafting is not available right now".
 */
const unavailableEngine: RevivalEngine = {
  draftRevival: () => Promise.reject(new Error("revival engine is not wired in the Web process")),
};

export async function reviveDeps(workspaceId: string): Promise<ReviveDeps> {
  const client = await dataClient();
  const revival = createPgRevivalStore(client);
  const opps = createPgOpportunityStore(client);
  return {
    engine: unavailableEngine,
    ctx: await loadWorkspaceContext(client, workspaceId),
    loadOpportunity: async (ws, id) => (await revival.listOpen(ws)).find((o) => o.id === id) ?? null,
    stallReason: async (ws, id) => (await opps.listOpen(ws)).find((o) => o.id === id)?.stallReason ?? null,
  };
}

import { todaySummary } from "./modules/today/index.ts";
import { createPgTodayStore } from "./views/today-store.ts";
import type { TodaySummary } from "./modules/today/index.ts";

export async function loadToday(workspaceId: string): Promise<TodaySummary> {
  const client = await dataClient();
  return todaySummary(createPgTodayStore(client), await loadWorkspaceContext(client, workspaceId));
}

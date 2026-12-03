// The Postgres importer behind importSnippet (W2-G5, CR2-R26.1). createPgSnippetImporter builds it on a caller's client: the
// Web process binds one on its own workspace transaction client (bindSnippetImporter in src/web-data.ts), so each paste is one
// transaction on one connection. defaultPgSnippetImporter is what importSnippet uses when nothing is bound: one lazily built
// ap_app pool from DATABASE_URL (src/pg-client.ts). The Worker runs the pipeline from the pipeline_extract job the create
// enqueues; its job deps read source "paste" with the chat_extract purpose (src/job-deps.ts).
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { createPgTx } from "../../platform/tenancy/pg-tx.ts";
import { loadConfig } from "../../platform/config/index.ts";
import { createPgImportWriteStore } from "./pg-store.ts";
import { runSnippet } from "./snippet.ts";
import type { SnippetImporter } from "./snippet-bind.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/** workspaces.timezone of the workspace, or null. */
export async function workspaceTimeZone(client: TxClient, ws: string): Promise<string | null> {
  return withWorkspace(client, ws, async (tx) => {
    const tz = rowsOf(await tx.query("SELECT timezone FROM workspaces WHERE id = $1::uuid", [ws]))[0]?.timezone;
    return tz == null ? null : String(tz);
  });
}

/** `client` must support `scoped` (createPgTx(pool).client), as createPgImportWriteStore needs. */
export function createPgSnippetImporter(client: TxClient, opts: { system?: () => Date } = {}): SnippetImporter {
  const store = createPgImportWriteStore(client);
  return (input, ctx) => runSnippet({ store, timeZone: (ws) => workspaceTimeZone(client, ws), ...(opts.system ? { system: opts.system } : {}) }, input, ctx);
}

let fallback: Promise<SnippetImporter> | null = null;

/** importSnippet's importer when the process bound none: its own ap_app pool, built on the first paste. */
export function defaultPgSnippetImporter(): Promise<SnippetImporter> {
  fallback ??= (async () => {
    const { createPgClient } = await import("../../pg-client.ts");
    const pg = await createPgClient(loadConfig());
    return createPgSnippetImporter(createPgTx(pg.pool).client);
  })().catch((e: unknown) => {
    fallback = null;
    throw e;
  });
  return fallback;
}

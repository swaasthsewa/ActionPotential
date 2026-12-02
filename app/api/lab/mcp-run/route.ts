// POST /api/lab/mcp-run (CR-01 task 42.2; CR1-R45.2, CR1-R45.3, CR1-R56.9, AC-R19). The Kiro Lab privacy check. UNVERIFIED:
// Next.js is not installed here; the logic is labRunAction in src/views/lab-mcp.ts (unit tested) and the sandbox store in
// src/views/lab-sandbox-store.ts (Postgres tested).
// Public, same-site only, 30 requests a minute per IP (the edge guard, OPEN_LIMITED_ROUTES). No body is read. It makes, or
// reuses for 24 hours, the sandbox workspace built from the seed, then calls the MCP tools `today` and `search_people` through
// the MCP_Server in this process (mcp/server.ts over the ports of mcp/pg-adapters.ts) with the sandbox's own MCP key. The
// answer is JSON: { ok, prompt, calls: [{ tool, args, why, result }], tokens: { input, output, note }, injectionFindings, note }.
// The token counts are logged with the safe keys `tokens`, `inputTokens` and `outputTokens` (CR-A01).
import { logFailure } from "../../../../src/web-log.ts";
import { isSameOrigin } from "../../../../src/platform/auth/handlers.ts";
import { loadConfig } from "../../../../src/platform/config/index.ts";
import { createLogger } from "../../../../src/platform/log/index.ts";
import { appBaseUrl, dataPool, masterKey, workspaceTx } from "../../../../src/web-data.ts";
import { createMcpServer } from "../../../../mcp/server.ts";
import { createPgMcpScope } from "../../../../mcp/pg-adapters.ts";
import { createLabKeyStore, ensureLabSandbox } from "../../../../src/views/lab-sandbox-store.ts";
import { loadAiTokenTotals } from "../../../../src/views/ai-usage-store.ts";
import { LAB_ERRORS, labRunAction, type LabRunDeps } from "../../../../src/views/lab-mcp.ts";

export const dynamic = "force-dynamic";

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

/** The sandbox, and the MCP_Server bound to the sandbox's own key, on the Web process's ap_app pool (forced RLS). */
function labRunDeps(): LabRunDeps {
  return {
    async open() {
      const tx = await workspaceTx();
      const key = masterKey();
      const sandbox = await ensureLabSandbox({ tx, masterKey: key });
      const server = createMcpServer({
        keys: createLabKeyStore(tx.client, sandbox.workspaceId),
        scope: createPgMcpScope({ pool: await dataPool(), masterKey: key, appBaseUrl: appBaseUrl(), sandboxMode: loadConfig().get("SANDBOX_MODE") }),
      });
      return { server, key: sandbox.key, tokens: () => loadAiTokenTotals(tx.client, sandbox.workspaceId) };
    },
  };
}

export async function POST(req: Request): Promise<Response> {
  // The same check as crossSite() in src/auth-server.ts, without loading the auth database module on this public route.
  if (!isSameOrigin(req.headers.get("origin"), req.headers.get("host"))) return json(403, { ok: false, reason: LAB_ERRORS.cross_site });
  const r = await labRunAction(labRunDeps(), (where, e) => logFailure(where, e));
  if (r.status === 200) {
    const { input, output } = r.body.tokens;
    createLogger((line) => console.log(line)).log("info", "kiro lab run", { tools: r.body.calls.map((c) => c.tool), tokens: input + output, inputTokens: input, outputTokens: output });
  }
  return json(r.status, r.body);
}

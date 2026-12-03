// POST /api/settings/mcp-key (task 26.1; CR-01 task 52.3, CR-U07; CR-02 W2-J6, CR2-R30.4): the owner creates the MCP_Key. The
// logic is in src/modules/mcp-key. The key is returned in this response only (never in a URL, a cookie or a page of its own),
// with no-store, and cannot be read again. The Integrations tab's island asks for JSON (Accept: application/json) and shows the
// key once, inside /admin, in a copyable box. A form post without script makes no key: it is sent back to the tab with a
// fixed notice, because the key could only be shown there by putting it in a URL or a cookie.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { apiLimitResponse } from "../../../../src/api-limit.ts";
import { mcpKeyStore } from "../../../../src/web-data.ts";
import { createMcpKey } from "../../../../src/modules/mcp-key/index.ts";
import { CREATE_ACCEPT } from "../../../../src/views/mcp-key-client.ts";
import { integrationsResultHref } from "../../../../src/views/admin-integrations.ts";
import { isLimitRefused } from "../../../../src/platform/limits/enforce.ts";
import { limitErrorCode } from "../../../../src/views/limit-notices.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const wantsJson = (req.headers.get("accept") ?? "").includes(CREATE_ACCEPT);
  const gate = await requireSession();
  if (!gate.ok && gate.limited && wantsJson) return apiLimitResponse(gate.limited);
  if (!gate.ok) return wantsJson ? json(401, { ok: false }) : see(gate.redirect);
  // CR2-R30.4: no bare page with the key. Without the island nothing is made, and the tab says why.
  if (!wantsJson) return see(integrationsResultHref("needs_script"));
  try {
    const result = await createMcpKey(await mcpKeyStore(), gate.session);
    if (!result.ok) return json(403, { ok: false, message: result.message });
    return json(200, { ok: true, key: result.key, notice: result.notice, replaced: result.replaced });
  } catch (e) {
    // CR1-R56.5: the plan's hard mcp_keys limit refused the key; the old key stays. The tab builds the words from the current
    // values for the fixed code: the island goes there on code limit_mcp_keys (a 403).
    if (isLimitRefused(e)) return json(403, { ok: false, code: limitErrorCode(e.key) });
    logFailure("/api/settings/mcp-key", e);
    return json(503, { ok: false });
  }
}

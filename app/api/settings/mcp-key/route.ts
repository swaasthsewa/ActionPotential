// POST /api/settings/mcp-key (task 26.1; CR-01 task 52.3, CR-U07): the owner creates the MCP_Key. The logic is in
// src/modules/mcp-key. The key is returned in this response only (never in a URL), with no-store, and cannot be read again.
// The Integrations tab's island asks for JSON (Accept: application/json) and shows the key in a copyable box; a form post
// without script gets a small HTML page with the key and a link back to the tab.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { apiLimitResponse } from "../../../../src/api-limit.ts";
import { mcpKeyStore } from "../../../../src/web-data.ts";
import { createMcpKey } from "../../../../src/modules/mcp-key/index.ts";
import { CREATE_ACCEPT } from "../../../../src/views/mcp-key-client.ts";
import { INTEGRATIONS_HREF, integrationsResultHref } from "../../../../src/views/admin-integrations.ts";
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
  try {
    const result = await createMcpKey(await mcpKeyStore(), gate.session);
    if (!result.ok) {
      if (wantsJson) return json(403, { ok: false, message: result.message });
      return new Response(result.message, { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }
    if (wantsJson) return json(200, { ok: true, key: result.key, notice: result.notice, replaced: result.replaced });
    // The key is base64url with a fixed prefix, so it needs no HTML escaping.
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Your MCP key</title></head><body><main><h1>Your MCP key</h1><p>${result.notice}</p><p><code>${result.key}</code></p><p><a href="${INTEGRATIONS_HREF}">Back to Integrations</a></p></main></body></html>`;
    return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  } catch (e) {
    // CR1-R56.5: the plan's hard mcp_keys limit refused the key; the old key stays. The tab builds the words from the current
    // values for the fixed code: the island goes there on code limit_mcp_keys (a 403), the form post is sent there.
    if (isLimitRefused(e)) {
      const code = limitErrorCode(e.key);
      return wantsJson ? json(403, { ok: false, code }) : see(`${INTEGRATIONS_HREF}&error=${code}`);
    }
    logFailure("/api/settings/mcp-key", e);
    return wantsJson ? json(503, { ok: false }) : see(integrationsResultHref("unavailable"));
  }
}

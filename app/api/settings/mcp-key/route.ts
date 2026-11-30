// POST /api/settings/mcp-key (task 26.1): the owner creates the MCP_Key. UNVERIFIED: Next.js is not installed here; the logic is in src/modules/mcp-key.
// The key is returned in this response only (never in a URL), with no-store, and cannot be read again.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { mcpKeyStore } from "../../../../src/web-data.ts";
import { createMcpKey } from "../../../../src/modules/mcp-key/index.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  try {
    const result = await createMcpKey(await mcpKeyStore(), gate.session);
    if (!result.ok) return new Response(result.message, { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    // The key is base64url with a fixed prefix, so it needs no HTML escaping.
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Your MCP key</title></head><body><main><h1>Your MCP key</h1><p>${result.notice}</p><p><code>${result.key}</code></p><p><a href="/settings">Back to settings</a></p></main></body></html>`;
    return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  } catch (e) {
    logFailure("/api/settings/mcp-key", e);
    return see("/settings?error=unavailable");
  }
}

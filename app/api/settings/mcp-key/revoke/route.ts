// POST /api/settings/mcp-key/revoke (original task 34; CR-01 task 52.3, CR1-R51.2, CR1-R51.3; AC-R14.4b, AC-R19.3): the owner
// revokes one active MCP_Key from the Integrations tab. Form field `id`: the key's row id (never the key). One transaction sets
// revoked_at and writes one audit row; the MCP_Server then refuses the key and says the owner revoked it. Answers 303 to
// /admin?tab=integrations with ?saved=key-revoked or ?error=<code> (INTEGRATION_RESULTS in src/views/admin-integrations.ts).
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { mcpKeyStore } from "../../../../../src/web-data.ts";
import { revokeMcpKey } from "../../../../../src/modules/mcp-key/index.ts";
import { integrationsResultHref } from "../../../../../src/views/admin-integrations.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  try {
    const id = (await req.formData()).get("id");
    const result = await revokeMcpKey(await mcpKeyStore(), gate.session, typeof id === "string" ? id : "");
    if (result.ok) return see(integrationsResultHref("revoked"));
    if (result.reason === "owner_only") {
      return new Response(`Only the owner can revoke an MCP key: ${result.message}.`, { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }
    return see(integrationsResultHref("not_found"));
  } catch (e) {
    logFailure("/api/settings/mcp-key/revoke", e);
    return see(integrationsResultHref("unavailable"));
  }
}

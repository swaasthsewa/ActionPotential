// POST /api/imports/[id]/contact (W1-G2, CR2-R14.2): the WhatsApp number of a chat's other person when the chat has none (a
// contact saved by name). The number becomes a phone Fact on the chat, with an audit row, and the import's steps run again
// to record the basis and plan the follow-up. Answers 303 with a fixed ?error= or ?done= code (src/views/import-flows.ts).
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { workspaceClient } from "../../../../../src/web-data.ts";
import { parseContactPhone } from "../../../../../src/modules/imports/conversation.ts";
import { addCounterpartPhone } from "../../../../../src/modules/imports/conversation-store.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { id } = await ctx.params;
  const here = `/imports/${encodeURIComponent(id)}`;
  try {
    const data = await req.formData();
    // parseContactPhone refuses anything that is not text of at most 40 characters.
    const phone = parseContactPhone(data.get("phone"));
    if (!phone.ok) return see(`${here}?error=${phone.code === "empty" ? "contact_empty" : "contact_invalid"}#contact-h`);
    const { workspaceId, memberId } = gate.session;
    const r = await addCounterpartPhone(await workspaceClient(), workspaceId, id, memberId, phone.e164);
    if (r === "not_found") return see("/imports");
    if (r === "not_needed") return see(`${here}?error=contact_closed`);
    return see(`${here}?done=contact#contact-h`);
  } catch (e) {
    logFailure("/api/imports/[id]/contact", e);
    return see(`${here}?error=contact_unavailable#contact-h`);
  }
}

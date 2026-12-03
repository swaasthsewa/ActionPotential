// POST /api/imports/[id]/answer (tasks 19.3, 20.2): "Which of these is you?" and the date order for a chat, or the user's own
// addresses for a mailbox. On a full answer the Source_Items are written and the pipeline starts. Logic in src/modules/imports.
// CR-02 W3-G7: a group chat also sends the ticked buyers ("buyer", one value each) or "close"; the business's own numbers,
// addresses and name (Own_Identifiers, read here) are never imported as people. A failed read changes nothing.
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { importWriteStore } from "../../../../../src/web-data.ts";
import { answerMailbox, answerWhatsapp } from "../../../../../src/modules/imports/index.ts";
import { ownIdentifiers } from "../../../../../src/ops/contracts.ts";

/** More values than a WhatsApp group can have members are not read. */
const MAX_BUYER_FIELDS = 1100;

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
    const str = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" && v.length <= 300 ? v : undefined;
    };
    const store = await importWriteStore();
    const { workspaceId, memberId } = gate.session;
    const own = await ownIdentifiers(workspaceId);
    const buyers = data
      .getAll("buyer")
      .slice(0, MAX_BUYER_FIELDS)
      .filter((v): v is string => typeof v === "string" && v.length <= 300);
    const r =
      str("source") === "mbox"
        ? await answerMailbox(store, workspaceId, id, memberId, data.getAll("mine").filter((v): v is string => typeof v === "string" && v.length <= 254), own)
        : await answerWhatsapp(store, workspaceId, id, memberId, { me: str("me"), dateOrder: str("dateOrder"), buyers, close: str("close") === "group" }, own);
    if (r.ok) return see(here);
    if (r.code === "question") {
      const q = new URLSearchParams({ error: "question" });
      const order = str("dateOrder");
      if (order === "dayFirst" || order === "monthFirst") q.set("dateOrder", order);
      return see(`${here}?${q}`);
    }
    return see(r.code === "not_found" ? "/imports" : here);
  } catch (e) {
    logFailure("/api/imports/[id]/answer", e);
    return see(`${here}?error=unavailable`);
  }
}

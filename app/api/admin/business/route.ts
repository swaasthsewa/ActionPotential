// POST /api/admin/business (CR-02 task W2-J6; CR2-R30.3): add or remove one of the business's own phones, emails, GSTIN or
// product codes on the Business details tab of /admin. Refuses another site's post, then needs a session; the logic is
// businessAction in src/views/admin-business.ts (owner only, each value checked and normalised) and the store is
// src/ops/own-workspace-pg.ts (one workspace transaction with its masked audit row). Answers 303 to /admin?tab=business with a
// fixed ?saved= or ?error= code.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { workspaceClient } from "../../../../src/web-data.ts";
import { createPgOwnWorkspaceStore } from "../../../../src/ops/own-workspace-pg.ts";
import { businessAction, businessResultHref } from "../../../../src/views/admin-business.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  let data: FormData;
  try {
    data = await req.formData();
  } catch {
    return see(businessResultHref("bad_request"));
  }
  const field = (k: string): string | undefined => {
    const v = data.get(k);
    return typeof v === "string" ? v : undefined;
  };
  try {
    const store = createPgOwnWorkspaceStore(await workspaceClient());
    return see(await businessAction(store, gate.session, { action: field("action"), kind: field("kind"), value: field("value"), id: field("id") }));
  } catch (e) {
    logFailure("/api/admin/business", e);
    return see(businessResultHref("unavailable"));
  }
}

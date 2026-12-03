// POST /api/demo/action (task 25.3): runs one Demo_Action inside the signed-in Demo_Copy. Refused outside a live Demo_Copy.
// The booth simulation's receipt token is kept in an HttpOnly cookie scoped to this route, so "Withdraw as a visitor" can use it.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { workspaceClient, workspaceTx, demoActionDeps, isDemoCopy } from "../../../../src/web-data.ts";
import { runDemoAction } from "../../../../src/views/demo.ts";
import { loadWorkspaceContext } from "../../../../src/modules/scheduler-jobs/pg-store.ts";
import { startSampleCardBatch } from "../../../../src/modules/cards/batch-pg.ts";
import { siteEstimateBasis } from "../../../../src/modules/cards/batch-site.ts";
import { now, type WorkspaceContext } from "../../../../src/platform/clock/index.ts";

export const dynamic = "force-dynamic";

const RECEIPT_COOKIE = "ap_demo_receipt";
const see = (location: string, cookie?: string): Response => {
  const h = new Headers({ Location: location, "Cache-Control": "no-store" });
  if (cookie) h.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers: h });
};
const readCookie = (req: Request, name: string): string | null => {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return /^[A-Za-z0-9_-]{16,64}$/.test(v.join("=")) ? v.join("=") : null;
  }
  return null;
};

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const s = gate.session;
  try {
    if (!(await isDemoCopy(s.workspaceId))) return see("/?demo_error=not_demo#demo-actions");
    const action = (await req.formData()).get("action");
    const ctx = await loadWorkspaceContext(await workspaceClient(), s.workspaceId);
    // CR-02 W2-E6: "Upload 12 sample cards" starts ZE's sample batch on the copy's own transaction client.
    const deps = {
      ...(await demoActionDeps(s)),
      sampleCards: async (c: WorkspaceContext) => startSampleCardBatch((await workspaceTx()).client, c, s.memberId, siteEstimateBasis(now(c).toISOString().slice(0, 10))),
    };
    const r = await runDemoAction(action, s.role, ctx, deps, readCookie(req, RECEIPT_COOKIE));
    if (!r.ok) return see(`/?demo_error=${r.code}#demo-actions`);
    const cookie = r.receiptToken ? `${RECEIPT_COOKIE}=${r.receiptToken}; Path=/api/demo; HttpOnly; Secure; SameSite=Lax; Max-Age=86400` : undefined;
    return see(r.location, cookie);
  } catch (e) {
    logFailure("/api/demo/action", e);
    return see("/?demo_error=failed#demo-actions");
  }
}

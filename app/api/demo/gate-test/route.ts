// POST /api/demo/gate-test (CR-01 task 25.3, CR1-R33.5): the Stitch_Board's "Test consent gate block" and "Record new consent
// (demo)" buttons. Form fields: `personId` and `action` (block or restore). Refused with 403 outside a live Demo_Copy, before
// any change. Answers 303 to /people/<id> with `?gate=blocked|restored`, or with `?error=<code>` (GATE_TEST_ERRORS in
// src/views/gate-test.ts). UNVERIFIED: Next.js is not installed here; the logic is in src/views/gate-test.ts and the writes in
// src/views/gate-test-store.ts.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { masterKey, workspaceTx } from "../../../../src/web-data.ts";
import { createKeyService } from "../../../../src/platform/keys/index.ts";
import { loadWorkspaceContext } from "../../../../src/modules/scheduler-jobs/pg-store.ts";
import { createGateTestDeps } from "../../../../src/views/gate-test-store.ts";
import { gateTestAction } from "../../../../src/views/gate-test.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const s = gate.session;
  let personId: string | undefined;
  try {
    const data = await req.formData();
    const field = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    personId = field("personId");
    const tx = await workspaceTx();
    const { workspaceId, clockOffsetDays } = await loadWorkspaceContext(tx.client, s.workspaceId);
    const r = await gateTestAction(createGateTestDeps(tx, createKeyService(masterKey()), { workspaceId, clockOffsetDays }, s.memberId), { personId, action: field("action") });
    if (r.status === 403) return new Response(r.body, { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    return see(r.location);
  } catch (e) {
    logFailure("/api/demo/gate-test", e);
    return see(personId && UUID.test(personId) ? `/people/${personId.toLowerCase()}?error=gate_unavailable` : "/people");
  }
}

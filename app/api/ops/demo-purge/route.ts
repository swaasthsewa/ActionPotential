// POST /api/ops/demo-purge (CR-01 task 59.1; CR1-R54.4, CR1-R53.5, CR1-P12): "Run demo purge now" on the Demo copies tab.
// Refuses another site's post, then needs a signed-in operator; queues the existing demo_cleanup job through
// ops_queue_demo_purge, which writes one ops_audit row, and answers 303 back to /ops/demo-copies with a fixed code.
// The logic is in src/ops/demo-purge.ts.
import { CROSS_SITE_REFUSAL, operatorForRoute, opsCrossSite, toOpsResponse } from "../../../../src/ops/ops-server.ts";
import { opsReadStore } from "../../../../src/ops/ops-db.ts";
import { handleDemoPurge } from "../../../../src/ops/demo-purge.ts";
import { logFailure } from "../../../../src/web-log.ts";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  if (opsCrossSite(req)) return new Response(CROSS_SITE_REFUSAL, { status: 403 });
  const auth = await operatorForRoute(req);
  if (!auth.ok) return auth.response;
  return toOpsResponse(await handleDemoPurge({ store: opsReadStore, logFailure }, auth.operator.operatorId));
}

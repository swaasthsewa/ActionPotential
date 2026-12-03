// POST /api/ops/limits, the operator console's Limits tab: save a draft's limit values and modes (CR-01 task 63.1; CR1-R56.1).
// Refuses another site's post, then needs a signed-in operator; the form is read strictly by handleLimitsAction in
// src/ops/console-actions.ts, which makes at most one store write (with exactly one ops_audit row, CR1-R53.5, CR1-P12) and
// answers 303 back to the tab with a fixed code.
import { CROSS_SITE_REFUSAL, operatorForRoute, opsCrossSite, toOpsResponse } from "../../../../src/ops/ops-server.ts";
import { opsReadStore } from "../../../../src/ops/ops-db.ts";
import { handleLimitsAction } from "../../../../src/ops/console-actions.ts";
import { readForm } from "../../../../src/ops/console-forms.ts";
import { logFailure } from "../../../../src/web-log.ts";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  if (opsCrossSite(req)) return new Response(CROSS_SITE_REFUSAL, { status: 403 });
  const auth = await operatorForRoute(req);
  if (!auth.ok) return auth.response;
  return toOpsResponse(await handleLimitsAction({ store: opsReadStore, logFailure }, auth.operator.operatorId, await readForm(req)));
}

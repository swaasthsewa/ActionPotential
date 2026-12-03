// POST /api/ops/unit-costs, the operator console's Unit costs tab: add a rate with its effective date (CR-01 task 64.1; CR1-R57.1).
// Refuses another site's post, then needs a signed-in operator; the form is read strictly by handleUnitCostAction in
// src/ops/console-actions.ts, which makes at most one store write (with exactly one ops_audit row, CR1-R53.5, CR1-P12) and
// answers 303 back to the tab with a fixed code.
import { CROSS_SITE_REFUSAL, operatorForRoute, opsCrossSite, toOpsResponse } from "../../../../src/ops/ops-server.ts";
import { opsReadStore } from "../../../../src/ops/ops-db.ts";
import { handleUnitCostAction } from "../../../../src/ops/console-actions.ts";
import { readForm } from "../../../../src/ops/console-forms.ts";
import { logFailure } from "../../../../src/web-log.ts";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  if (opsCrossSite(req)) return new Response(CROSS_SITE_REFUSAL, { status: 403 });
  const auth = await operatorForRoute(req);
  if (!auth.ok) return auth.response;
  return toOpsResponse(await handleUnitCostAction({ store: opsReadStore, logFailure }, auth.operator.operatorId, await readForm(req)));
}

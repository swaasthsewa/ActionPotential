// POST /api/ops/workspaces, the operator console's Workspaces tab: Assign plan and Add service charge (CR-01 tasks 62.1 and 65.1; CR1-R54.6, CR1-R55.4, CR1-R58.3),
// Go live and Return to sandbox with a reason (CR-02 W2-J5, CR2-R30.1), and Make a reset link (CR-02 W2-A6, CR2-R18.2).
// Refuses another site's post, then needs a signed-in operator; the form is read strictly by handleWorkspaceAction in
// src/ops/console-actions.ts, which makes at most one store write (with exactly one ops_audit row, CR1-R53.5, CR1-P12) and
// answers 303 back to the tab with a fixed code.
import { CROSS_SITE_REFUSAL, operatorForRoute, opsCrossSite, toOpsResponse } from "../../../../src/ops/ops-server.ts";
import { opsReadStore, opsResetStore } from "../../../../src/ops/ops-db.ts";
import { handleWorkspaceAction } from "../../../../src/ops/console-actions.ts";
import { readForm } from "../../../../src/ops/console-forms.ts";
import { logFailure } from "../../../../src/web-log.ts";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  if (opsCrossSite(req)) return new Response(CROSS_SITE_REFUSAL, { status: 403 });
  const auth = await operatorForRoute(req);
  if (!auth.ok) return auth.response;
  return toOpsResponse(await handleWorkspaceAction({ store: opsReadStore, resetStore: opsResetStore, logFailure }, auth.operator.operatorId, await readForm(req)));
}

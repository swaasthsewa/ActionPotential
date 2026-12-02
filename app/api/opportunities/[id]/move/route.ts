// POST /api/opportunities/[id]/move (task 19.3, CR1-R31.4): move a deal to another stage. Form fields: `to` (a stored stage:
// new, contacted, quoted, negotiating, won or lost) and an optional `back` (an allow-listed same-site path, /pipeline by
// default). Answers 303 to `back` with `?moved=<stage>&deal=<id>`, or with `?error=<code>` (MOVE_ERRORS in
// src/views/stage-move.ts). The write is moveStage (src/modules/pipeline/pg-store.ts): one transaction with the basis check,
// the history row and the audit row. UNVERIFIED: Next.js is not installed here; the logic is in src/views/stage-move.ts.
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { workspaceTx } from "../../../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { moveStage } from "../../../../../src/modules/pipeline/pg-store.ts";
import { moveAction, safeBack, withQuery } from "../../../../../src/views/stage-move.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { id } = await params;
  let back: unknown;
  try {
    const data = await req.formData();
    const field = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    back = field("back");
    const client = (await workspaceTx()).client;
    const session = gate.session;
    const result = await moveAction(
      {
        move: async (opportunityId, to) => {
          const { workspaceId, clockOffsetDays } = await loadWorkspaceContext(client, session.workspaceId);
          return moveStage(client, { workspaceId, clockOffsetDays }, opportunityId, to, session.memberId);
        },
      },
      id,
      { to: field("to"), back },
    );
    return see(result.location);
  } catch (e) {
    logFailure("/api/opportunities/[id]/move", e);
    return see(withQuery(safeBack(back), { error: "unavailable" }));
  }
}

// POST /api/drafts/[id]/outcome (task 20.2, CR1-R32.3): record what happened after a Draft was handed over. Form fields:
// `outcome` (sent, replied, clear_no, won or lost), `note` (the pasted reply for replied; optional otherwise, at most 2000
// characters), `value` (won: rupees, prefilled from the quote) and `reason` (lost). Answers 303 to
// `/approvals?outcome=<kind>&draft=<id>`, or to `/approvals?error=<code>` (OUTCOME_ERRORS in src/views/outcome.ts). The write
// is recordOutcome (src/modules/outcomes/pg-store.ts): one transaction with one audit row.
// UNVERIFIED: Next.js is not installed here; the logic is in src/views/outcome.ts.
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { workspaceTx } from "../../../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { recordOutcome } from "../../../../../src/modules/outcomes/pg-store.ts";
import { outcomeAction, OUTCOME_BACK } from "../../../../../src/views/outcome.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { id } = await params;
  try {
    const data = await req.formData();
    const field = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    const client = (await workspaceTx()).client;
    const session = gate.session;
    const result = await outcomeAction(
      {
        record: async (draftId, outcome, input) => {
          const { workspaceId, clockOffsetDays } = await loadWorkspaceContext(client, session.workspaceId);
          return recordOutcome(client, { workspaceId, clockOffsetDays }, draftId, outcome, input, session.memberId);
        },
      },
      id,
      { outcome: field("outcome"), note: field("note"), value: field("value"), reason: field("reason") },
    );
    return see(result.location);
  } catch (e) {
    logFailure("/api/drafts/[id]/outcome", e);
    return see(`${OUTCOME_BACK}?error=unavailable`);
  }
}

// POST /api/drafts/compose (CR-02 W2-B4; CR2-R19.1): Save on the manual composer (components/approvals/composer.tsx). Form
// fields: personId, purpose, channel, subject (email only), body and back (the page the form came from). Same-site and session
// checked; then composeAction (src/modules/drafts/compose-form.ts) loads the person's own sources on the server and calls
// composeDraft with origin "manual" and the signed-in member as the actor, in one workspace transaction. Answers 303 to
// `<back>?done=composed` (the composer page goes on to /approvals, where the draft waits), or back with a fixed
// `?error=compose_<code>`. A refusal stores nothing. Nothing is sent. UNVERIFIED under Next.js; the logic is unit tested.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { workspaceTx } from "../../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../../src/modules/scheduler-jobs/pg-store.ts";
import { composeDraft } from "../../../../src/modules/drafts/contracts.ts";
import { loadComposeProfile } from "../../../../src/modules/drafts/compose-options.ts";
import { composeAction, DESK } from "../../../../src/modules/drafts/compose-form.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  try {
    const data = await req.formData();
    const field = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    const session = gate.session;
    const tx = await workspaceTx();
    // One transaction: the source read, the gate, the receipt token of the footer and the insert commit together or not at all.
    let failed: string | null = null;
    const result = await tx.runner.run(session.workspaceId, async () => {
      const { workspaceId, clockOffsetDays } = await loadWorkspaceContext(tx.client, session.workspaceId);
      const r = await composeAction(
        {
          compose: composeDraft,
          ctx: { workspaceId, clockOffsetDays },
          memberId: session.memberId,
          sources: async (personId) => (await loadComposeProfile(tx.client, workspaceId, personId))?.sources ?? null,
        },
        { personId: field("personId"), purpose: field("purpose"), channel: field("channel"), subject: field("subject"), body: field("body"), back: field("back") },
      );
      // A failure part way (composeAction answers compose_unavailable) rolls back whatever the transaction wrote so far.
      if (r.error === "compose_unavailable") {
        failed = r.location;
        throw r.cause instanceof Error ? r.cause : new Error("the draft could not be saved");
      }
      return r;
    }).catch((e: unknown) => {
      if (failed === null) throw e;
      logFailure("/api/drafts/compose", e);
      return { location: failed };
    });
    return see(result.location);
  } catch (e) {
    logFailure("/api/drafts/compose", e);
    return see(`${DESK}?error=compose_unavailable`);
  }
}

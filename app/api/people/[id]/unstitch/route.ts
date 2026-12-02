// POST /api/people/[id]/unstitch (CR-01 task 24.1: CR1-R34a.1, CR1-R34a.2, AC-R8.3): "Undo stitch / split source". Form fields:
// `mergeId` (merges.id, a UUID) and an optional `back` (`/review` or `/people/<uuid>`; the person's own page by default).
// Answers 303 to `back` with `?unstitched=1`, or with `?error=<code>` (UNSTITCH_ERRORS in src/views/unstitch.ts). The write is
// unstitchMerge (src/views/unstitch-store.ts): the restore, the keep-apart and one masked audit row in one transaction.
// UNVERIFIED: Next.js is not installed here; the logic is in src/views/unstitch.ts.
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { workspaceTx } from "../../../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { unstitchMerge } from "../../../../../src/views/unstitch-store.ts";
import { unstitchAction, unstitchBack } from "../../../../../src/views/unstitch.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { id } = await params;
  if (!UUID.test(id)) return see("/people");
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
    const result = await unstitchAction(
      {
        unstitch: async (personId, mergeId) => {
          const { workspaceId, clockOffsetDays } = await loadWorkspaceContext(client, session.workspaceId);
          return unstitchMerge(client, { workspaceId, clockOffsetDays }, session.memberId, personId, mergeId);
        },
      },
      id,
      { mergeId: field("mergeId"), back },
    );
    return see(result.location);
  } catch (e) {
    logFailure("/api/people/[id]/unstitch", e);
    return see(`${unstitchBack(back, id)}?error=unstitch_unavailable`);
  }
}

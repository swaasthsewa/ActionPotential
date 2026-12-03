// POST /api/demo/paste (CR-02 W2-K5; CR2-R26.3, WIN-02): the paste box on /demo. Two intents:
// - `intent=paste` with `text`: importSnippet (ZG's contract, the same call POST /api/imports/paste makes, with pastedBy naming
//   the member), then back to /demo?pasted=<import id>#paste, where the board shows the import being read, then the sources
//   joining one person. Refusals keep ZG's fixed codes and words (SNIPPET_REFUSALS), shown on /demo.
// - `intent=draft` with `importId`: "Draft a reply" for the person the paste joined, through composeDraft (origin demo).
// This route is separate from /api/imports/paste because that one answers with the import's own page and /imports/new; the
// demo board needs /demo. It runs only in a live demo copy, so the demo page can never import into a real workspace.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { isDemoCopy, workspaceClient } from "../../../../src/web-data.ts";
import { checkContentLength } from "../../../../src/modules/upload/content-length.ts";
import { importSnippet } from "../../../../src/modules/imports/contracts.ts";
import { pastedBy } from "../../../../src/modules/imports/snippet-bind.ts";
import { isSnippetRefused, PASTE_BODY_LIMIT, SNIPPET_REFUSALS } from "../../../../src/modules/imports/snippet.ts";
import { isLimitRefused } from "../../../../src/platform/limits/enforce.ts";
import { limitErrorCode } from "../../../../src/views/limit-notices.ts";
import { loadWorkspaceContext } from "../../../../src/modules/scheduler-jobs/pg-store.ts";
import { parsePastedId } from "../../../../src/views/demo-paste.ts";
import { draftPasteReply } from "../../../../src/views/demo-paste-store.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
const back = (code: string, importId?: string | null) => see(`/demo?${importId ? `pasted=${encodeURIComponent(importId)}&` : ""}paste_error=${encodeURIComponent(code)}#paste`);
const result = (importId: string) => see(`/demo?pasted=${encodeURIComponent(importId)}#paste`);

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { workspaceId, memberId } = gate.session;
  const length = checkContentLength(req.headers.get("content-length"), PASTE_BODY_LIMIT, SNIPPET_REFUSALS.paste_too_large);
  if (!length.ok) {
    if (length.status === 413) return back("paste_too_large");
    return new Response(length.reason, { status: length.status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  let importId: string | null = null;
  try {
    if (!(await isDemoCopy(workspaceId))) return back("not_demo");
    const data = await req.formData();
    const client = await workspaceClient();
    const { clockOffsetDays } = await loadWorkspaceContext(client, workspaceId);
    const ctx = { workspaceId, clockOffsetDays };
    if (data.get("intent") === "draft") {
      importId = parsePastedId(data.get("importId"));
      if (!importId) return back("not_found");
      const r = await draftPasteReply(client, ctx, importId, memberId);
      return r.ok ? result(importId) : back(r.code, importId);
    }
    const text = data.get("text");
    const r = await importSnippet({ text: typeof text === "string" ? text : "" }, pastedBy(ctx, memberId));
    return result(r.importId);
  } catch (e) {
    if (isSnippetRefused(e)) return back(e.code);
    if (isLimitRefused(e)) return back(limitErrorCode(e.key));
    logFailure("/api/demo/paste", e);
    return back(importId ? "draft_failed" : "paste_unavailable", importId);
  }
}

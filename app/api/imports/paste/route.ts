// POST /api/imports/paste (W2-G5, CR2-R26.1, WIN-02): the "Paste a chat" form on /imports/new. The text goes to importSnippet,
// which reads it like a WhatsApp export (or as one message from the person it names) and starts the normal pipeline; the
// result is the import's page, which links to the person it joined. The body is refused on its Content-Length before a byte is
// read (PASTE_BODY_LIMIT, CR1-R8.1). Every refusal redirects with a fixed code whose words /imports/new shows; a hard plan
// limit (import_max_mb, storage_mb, imports_month) refuses inside the import's transaction with limit_<key>. The form sends no
// photo; a direct post with one is refused by importSnippet with fixed words.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { settingsStore, workspaceClient } from "../../../../src/web-data.ts";
import { requireGrievanceContact } from "../../../../src/views/settings.ts";
import { checkContentLength } from "../../../../src/modules/upload/content-length.ts";
import { importSnippet } from "../../../../src/modules/imports/contracts.ts";
import { isDuplicateSnippet, pastedBy } from "../../../../src/modules/imports/snippet-bind.ts";
import { isSnippetRefused, PASTE_BODY_LIMIT, SNIPPET_REFUSALS } from "../../../../src/modules/imports/snippet.ts";
import { isLimitRefused } from "../../../../src/platform/limits/enforce.ts";
import { limitErrorCode } from "../../../../src/views/limit-notices.ts";
import { loadWorkspaceContext } from "../../../../src/modules/scheduler-jobs/pg-store.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
const back = (code: string) => see(`/imports/new?error=${encodeURIComponent(code)}`);

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { workspaceId, memberId } = gate.session;
  const length = checkContentLength(req.headers.get("content-length"), PASTE_BODY_LIMIT, SNIPPET_REFUSALS.paste_too_large);
  if (!length.ok) {
    // A form post that is simply too long goes back to the form with its words; a request with no usable length is refused
    // outright, because a browser always sends one for a form post.
    if (length.status === 413) return back("paste_too_large");
    return new Response(length.reason, { status: length.status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  try {
    if (!requireGrievanceContact(await (await settingsStore()).get(workspaceId)).ok) return back("grievance");
    const data = await req.formData();
    const text = data.get("text");
    const photo = data.get("photo");
    const bytes = photo && typeof photo !== "string" && photo.size > 0 ? new Uint8Array(await photo.arrayBuffer()) : undefined;
    const { clockOffsetDays } = await loadWorkspaceContext(await workspaceClient(), workspaceId);
    const ctx = pastedBy({ workspaceId, clockOffsetDays }, memberId);
    const r = await importSnippet({ text: typeof text === "string" ? text : "", ...(bytes ? { photo: bytes } : {}) }, ctx);
    return see(`/imports/${encodeURIComponent(r.importId)}${isDuplicateSnippet(r) ? "?duplicate=1" : ""}`);
  } catch (e) {
    if (isSnippetRefused(e)) return back(e.code);
    if (isLimitRefused(e)) return back(limitErrorCode(e.key));
    logFailure("/api/imports/paste", e);
    return back("paste_unavailable");
  }
}

// POST /api/drafts/check (CR-01 task 29.1, CR1-R38.2): the Approval desk's live number check. JSON in ({ draftId, body }),
// JSON out ({ ok, missing, matched, message }). Same-site and session checked, limited per session, and read-only: it loads one
// draft of the session's workspace and runs the draft guard's number rule on the text. UNVERIFIED under Next.js; the logic is in
// src/views/draft-number-check.ts.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { workspaceClient } from "../../../../src/web-data.ts";
import { createPgDraftStore } from "../../../../src/modules/drafts/pg-store.ts";
import { ownIdentifiers } from "../../../../src/ops/contracts.ts";
import { checkContentLength } from "../../../../src/modules/upload/content-length.ts";
import { createRateLimiter } from "../../../../src/platform/security/rate-limit.ts";
import { systemNow } from "../../../../src/platform/clock/index.ts";
import { CHECK_ERRORS, CHECK_LIMIT_PER_MINUTE, MAX_CHECK_BYTES, draftCheckAction } from "../../../../src/views/draft-number-check.ts";

export const dynamic = "force-dynamic";

// One limiter per Web process (AC-R32.3), keyed by the signed-in user and workspace.
const limiter = createRateLimiter(CHECK_LIMIT_PER_MINUTE, 60_000, () => systemNow().getTime());

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return json(403, { ok: false, error: "cross_site", message: "Requests from another site are refused." });
  const gate = await requireSession();
  // CR1-R56.3: the workspace's API limit answers as this route's own limiter does, so the island shows its fixed words.
  if (!gate.ok && gate.limited) return json(429, { ok: false, error: "rate_limited", message: CHECK_ERRORS.rate_limited }, { "Retry-After": String(gate.limited.retryAfterSeconds) });
  if (!gate.ok) return json(401, { ok: false, error: "signed_out", message: "Sign in again to check this draft." });
  const hit = limiter.hit(`draft-check:${gate.session.userId}:${gate.session.workspaceId}`);
  if (!hit.allowed) return json(429, { ok: false, error: "rate_limited", message: CHECK_ERRORS.rate_limited }, { "Retry-After": String(hit.retryAfterSeconds) });
  const size = checkContentLength(req.headers.get("content-length"), MAX_CHECK_BYTES);
  if (!size.ok) return json(size.status, { ok: false, error: "bad_request", message: CHECK_ERRORS.bad_request });
  let parsed: unknown;
  try {
    parsed = JSON.parse(await req.text());
  } catch {
    return json(400, { ok: false, error: "bad_request", message: CHECK_ERRORS.bad_request });
  }
  try {
    const store = createPgDraftStore(await workspaceClient());
    const answer = await draftCheckAction({ workspaceId: gate.session.workspaceId, loadDraft: (ws, id) => store.get(ws, id), ownIdentifiers }, parsed);
    return json(answer.status, answer.body);
  } catch (e) {
    logFailure("/api/drafts/check", e);
    return json(503, { ok: false, error: "unavailable", message: CHECK_ERRORS.unavailable });
  }
}

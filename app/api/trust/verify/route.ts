// POST /api/trust/verify (CR1-R40.2, original task 44, AC-R12.11): the public verifier on `/trust`. UNVERIFIED: Next.js is not
// installed here; the logic is trustVerifyAction in src/views/trust.ts.
// Public, same-site only, a JSON body of up to 256 KB (Content-Length checked before the body is read), 20 requests a minute per
// IP (the edge guard, OPEN_LIMITED_ROUTES). The copy is checked against the published sample key only. No database is opened and
// nothing is stored; the answer is { ok, brokenAt, reason } in plain words.
import { logFailure } from "../../../../src/web-log.ts";
import { checkContentLength } from "../../../../src/modules/upload/content-length.ts";
import { isSameOrigin } from "../../../../src/platform/auth/handlers.ts";
import { TRUST_ERRORS, TRUST_MAX_BYTES, trustVerifyAction } from "../../../../src/views/trust.ts";

export const dynamic = "force-dynamic";

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const refuse = (status: number, reason: string): Response => json(status, { ok: false, brokenAt: null, reason });

export async function POST(req: Request): Promise<Response> {
  // The same check as crossSite() in src/auth-server.ts, without loading the auth database module on this public route.
  if (!isSameOrigin(req.headers.get("origin"), req.headers.get("host"))) return refuse(403, "Requests from another site are refused.");
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return refuse(415, "Send the copy as JSON.");
  const size = checkContentLength(req.headers.get("content-length"), TRUST_MAX_BYTES, TRUST_ERRORS.too_big);
  if (!size.ok) return refuse(size.status, size.status === 411 ? TRUST_ERRORS.length : size.reason);
  try {
    const r = trustVerifyAction(await req.text());
    return json(r.status, r.body);
  } catch (e) {
    logFailure("/api/trust/verify", e);
    return refuse(503, TRUST_ERRORS.unavailable);
  }
}

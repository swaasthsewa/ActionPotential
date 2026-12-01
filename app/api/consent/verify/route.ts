// POST /api/consent/verify (task 24, AC-R12.6a): the owner uploads a Ledger_Export and sees whether it checks out.
// Nothing is stored and nothing is written. The result goes back to /consent as fixed codes only. Logic in src/views/consent.ts.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { consentDeps } from "../../../../src/web-data.ts";
import { checkUpload, MAX_EXPORT_BYTES, uploadLocation } from "../../../../src/views/consent.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  try {
    // Refuse a large body before reading it; the form adds a little multipart overhead to the file itself.
    const declared = Number(req.headers.get("content-length") ?? "0");
    if (declared > MAX_EXPORT_BYTES + 64 * 1024) return see(uploadLocation({ code: "too_big" }));
    const data = await req.formData();
    const f = data.get("export");
    const file = f && typeof f !== "string" ? { size: f.size, text: f.size > MAX_EXPORT_BYTES ? "" : await f.text() } : null;
    return see(uploadLocation(checkUpload(gate.session.role, gate.session.workspaceId, (await consentDeps()).keys, file)));
  } catch (e) {
    logFailure("/api/consent/verify", e);
    return see("/consent?check=unavailable#upload-result");
  }
}

// POST /api/admin/signing-key (CR-02 task W3-L8; CR2-R42.2, AC-R14.3, original task 57): "Rotate the signing key" on the /admin
// Data and privacy tab. Refuses another site's post, then needs a session; only the owner may rotate. rotateSigningKey
// (src/platform/keys) calls rotate_signing_key (migration 0045), the one writer of workspaces.signing_key_id: it checks again
// that the member is a current owner, holds the ledger lock and writes one audit row. Receipts and checkpoints keep the key id
// they were signed with, so they still verify. Answers 303 to /admin?tab=privacy with a fixed ?key= or ?error= code.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { workspaceClient } from "../../../../src/web-data.ts";
import { rotateSigningKey } from "../../../../src/platform/keys/index.ts";
import { rotateKeyLocation } from "../../../../src/views/admin-privacy.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  if (gate.session.role !== "owner") return see(rotateKeyLocation("key_owner_only"));
  try {
    const r = await rotateSigningKey(await workspaceClient(), gate.session.workspaceId, gate.session.memberId);
    return see(rotateKeyLocation(r.ok ? "rotated" : r.code === "not_owner" ? "key_owner_only" : "key_unavailable"));
  } catch (e) {
    logFailure("/api/admin/signing-key", e);
    return see(rotateKeyLocation("key_unavailable"));
  }
}

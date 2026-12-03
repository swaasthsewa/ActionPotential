// GET /api/captures/[id]/image (task 21.1, AC-R4.5): the kept card photo for the card review screen. Members of the workspace
// only (RLS scopes the read). Never cached: the photo is personal data and is deleted when the card is confirmed.
// UNVERIFIED: Next.js is not installed here.
import { logFailure } from "../../../../../src/web-log.ts";
import { requireSession } from "../../../../../src/auth-server.ts";
import { apiLimitResponse } from "../../../../../src/api-limit.ts";
import { dataPool, directUploads } from "../../../../../src/web-data.ts";
import { createPgTx } from "../../../../../src/platform/tenancy/pg-tx.ts";
import { readCaptureImage } from "../../../../../src/modules/capture/pg-store.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const text = (status: number, body: string): Response => new Response(body, { status, headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" } });

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const gate = await requireSession();
  if (!gate.ok && gate.limited) return apiLimitResponse(gate.limited);
  if (!gate.ok) return text(401, "You are signed out.");
  const { id } = await params;
  if (!UUID.test(id)) return text(404, "No photo here.");
  try {
    // A photo in S3 (CR2-R37.1) is streamed through from the bucket, not held in memory.
    const img = await readCaptureImage(createPgTx(await dataPool()).client, gate.session.workspaceId, id, directUploads());
    if (!img) return text(404, "No photo here. It is deleted once the card is confirmed.");
    return new Response(img.bytes instanceof Uint8Array ? new Uint8Array(img.bytes) : img.bytes, {
      status: 200,
      headers: { ...NO_STORE, "Content-Type": img.type === "png" ? "image/png" : "image/jpeg", "Content-Disposition": "inline" },
    });
  } catch (e) {
    logFailure("/api/captures/[id]/image", e);
    return text(503, "The photo could not be loaded right now.");
  }
}

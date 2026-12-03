// POST /api/captures/upload (CR-02 W3-L3; CR2-R37.1): a ticket for one card photo or voice note that Expo Mode or the card
// batch upload PUTs straight to the S3 bucket. JSON in: { purpose: "card_photo" | "voice_note", contentType, sizeBytes }.
// JSON out: { ok: true, ticket } (src/platform/storage/direct-upload.ts) or { ok: false, code, message } with a fixed code.
// The phone then posts the capture to /api/captures with imageKey or audioKey instead of the file. Without S3 (local, tests,
// e2e) it answers 404 code "not_direct", and the phone keeps posting the file itself.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { apiLimitResponse } from "../../../../src/api-limit.ts";
import { directUploads } from "../../../../src/web-data.ts";
import { CARD_PHOTO_UPLOAD, SYNC_MESSAGES } from "../../../../src/modules/capture/index.ts";
import { VOICE_NOTE_UPLOAD } from "../../../../src/modules/capture/voice-note.ts";
import { parseTicketRequest, readTicketBody } from "../../../../src/platform/storage/direct-upload.ts";

export const dynamic = "force-dynamic";

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const refuse = (status: number, code: string, message: string): Response => json(status, { ok: false, code, message });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return refuse(403, "cross_site", "Requests from another site are refused.");
  const gate = await requireSession();
  if (!gate.ok && gate.limited) return apiLimitResponse(gate.limited);
  if (!gate.ok) return refuse(401, "signed_out", "You are signed out. Sign in again; your captures stay saved on this phone.");
  const uploads = directUploads();
  if (!uploads) return refuse(404, "not_direct", "Send the file with the capture.");
  try {
    const body = await readTicketBody(req);
    if (!body.ok) return refuse(400, "invalid", "This upload request could not be read.");
    const rule = body.body.purpose === "voice_note" ? VOICE_NOTE_UPLOAD : body.body.purpose === "card_photo" ? CARD_PHOTO_UPLOAD : null;
    const ask = parseTicketRequest(body.body);
    if (!rule || !ask) return refuse(400, "invalid", "This upload request could not be read.");
    const r = await uploads.ticket(gate.session.workspaceId, rule, ask);
    if (r.ok) return json(200, r);
    const photo = rule.purpose === "card_photo";
    const code = r.code === "too_large" ? (photo ? "image_too_large" : "audio_too_large") : r.code === "type" ? (photo ? "not_image" : "not_audio") : photo ? "image_missing" : "not_audio";
    return refuse(422, code, SYNC_MESSAGES[code]);
  } catch (e) {
    logFailure("/api/captures/upload", e);
    return refuse(503, "unavailable", "The capture could not be sent right now. It stays saved on this phone and is sent again shortly.");
  }
}

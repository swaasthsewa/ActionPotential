// POST /api/captures (task 21.3, AC-R3.5): Expo_Mode sends one queued Capture. Multipart: clientCaptureId, eventId, tag,
// agreement, note, capturedAt, startedAt, savedAt (CR-01 task 40.1), image; badgeText (a Badge QR capture's code text, sent
// instead of the photo) and audio (a voice note, up to 5 MB) since CR-01 tasks 50.2 and 50.3. Answers JSON, because the caller
// is the page's sync script, not a form.
// The same clientCaptureId sent again answers { ok: true, duplicate: true } and stores nothing new (AC-P7).
// CR-02 W2-E6: ?batch=<batchId>&event=<eventId> is a card batch upload, handled by ./batch-upload.ts.
import { logFailure } from "../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../src/auth-server.ts";
import { apiLimitResponse } from "../../../src/api-limit.ts";
import { captureStore } from "../../../src/web-data.ts";
import { MAX_IMAGE_BYTES, syncCapture } from "../../../src/modules/capture/index.ts";
import { MAX_AUDIO_BYTES } from "../../../src/modules/capture/voice-note.ts";
import { systemNow } from "../../../src/platform/clock/index.ts";
import { UPLOAD_BODY_LIMITS, checkContentLength, megabytes } from "../../../src/modules/upload/content-length.ts";
import { see, wantsJson } from "../../../src/views/event-cards-http.ts";
import { batchUpload } from "./batch-upload.ts";

export const dynamic = "force-dynamic";

const IMAGE_TOO_LARGE = `This capture is over ${megabytes(UPLOAD_BODY_LIMITS.captures)}: a photo of up to ${megabytes(MAX_IMAGE_BYTES)} and a voice note of up to ${megabytes(MAX_AUDIO_BYTES)}. Take the photo again at a lower resolution or record a shorter note.`;

/** A file part's bytes; one over `max` reads as max + 1 bytes, so the sync refuses it by size without reading it. */
async function fileBytes(f: FormDataEntryValue | null, max: number): Promise<Uint8Array | null> {
  if (!f || typeof f === "string") return null;
  return f.size <= max ? new Uint8Array(await f.arrayBuffer()) : new Uint8Array(max + 1);
}

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return json(403, { ok: false, code: "cross_site", message: "Requests from another site are refused." });
  const gate = await requireSession();
  // CR1-R56.3: over the workspace's API limit the phone keeps the capture and sends it again later (a 429, as when busy).
  if (!gate.ok && gate.limited) return apiLimitResponse(gate.limited);
  // CR2-R22.2 (W2-E6): a card batch's photos come here too, so they share this path's body limit (./batch-upload.ts).
  const batch = new URL(req.url).searchParams.get("batch");
  if (batch !== null) {
    if (!gate.ok && !wantsJson(req)) return see(gate.redirect);
    if (!gate.ok) return json(401, { ok: false, code: "signed_out", message: "You are signed out. Sign in again and upload the rest of this batch." });
    return batchUpload(req, gate.session, batch, new URL(req.url).searchParams.get("event"));
  }
  if (!gate.ok) return json(401, { ok: false, code: "signed_out", message: "You are signed out. Sign in again; your captures stay saved on this phone." });
  try {
    // Refuse a missing, malformed or oversize Content-Length before reading the body (CR1-R8.1).
    const length = checkContentLength(req.headers.get("content-length"), UPLOAD_BODY_LIMITS.captures, IMAGE_TOO_LARGE);
    if (!length.ok) return json(length.status, { ok: false, code: length.code === "too_large" ? "image_too_large" : length.code, message: length.reason });
    const data = await req.formData();
    const s = (k: string): unknown => data.get(k);
    const image = await fileBytes(data.get("image"), MAX_IMAGE_BYTES);
    const audio = await fileBytes(data.get("audio"), MAX_AUDIO_BYTES);
    const r = await syncCapture(await captureStore(), gate.session.workspaceId, gate.session.memberId, {
      clientCaptureId: s("clientCaptureId"),
      eventId: s("eventId"),
      tag: s("tag"),
      agreement: s("agreement"),
      note: s("note"),
      capturedAt: s("capturedAt"),
      // Checked in validateSync (src/views/capture-timing.ts): an implausible pair is stored as no timing (CR1-R43.2).
      startedAt: s("startedAt"),
      savedAt: s("savedAt"),
      // College fair only (AC-R38.6): "yes" or "no", and for a "no" the guardian's contact if staff typed it.
      adult: s("adult"),
      guardianContact: s("guardianContact"),
      // Badge QR (AC-R3.6): parsed again on the server; a vCard or MECARD replaces the photo.
      badgeText: s("badgeText"),
      image,
      audio,
    }, systemNow().toISOString());
    return r.ok ? json(200, r) : json(422, r);
  } catch (e) {
    logFailure("/api/captures", e);
    return json(503, { ok: false, code: "unavailable", message: "The capture could not be sent right now. It stays saved on this phone and is sent again shortly." });
  }
}

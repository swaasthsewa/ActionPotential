// POST /api/captures (task 21.3, AC-R3.5): Expo_Mode sends one queued Capture. Multipart: clientCaptureId, eventId, tag,
// agreement, note, capturedAt, startedAt, savedAt (CR-01 task 40.1), image. Answers JSON, because the caller is the page's
// sync script, not a form.
// The same clientCaptureId sent again answers { ok: true, duplicate: true } and stores nothing new (AC-P7).
import { logFailure } from "../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../src/auth-server.ts";
import { captureStore } from "../../../src/web-data.ts";
import { MAX_IMAGE_BYTES, syncCapture } from "../../../src/modules/capture/index.ts";
import { systemNow } from "../../../src/platform/clock/index.ts";
import { UPLOAD_BODY_LIMITS, checkContentLength, megabytes } from "../../../src/modules/upload/content-length.ts";

export const dynamic = "force-dynamic";

const IMAGE_TOO_LARGE = `This photo is over ${megabytes(MAX_IMAGE_BYTES)}. Take it again at a lower resolution.`;

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return json(403, { ok: false, code: "cross_site", message: "Requests from another site are refused." });
  const gate = await requireSession();
  if (!gate.ok) return json(401, { ok: false, code: "signed_out", message: "You are signed out. Sign in again; your captures stay saved on this phone." });
  try {
    // Refuse a missing, malformed or oversize Content-Length before reading the body (CR1-R8.1).
    const length = checkContentLength(req.headers.get("content-length"), UPLOAD_BODY_LIMITS.captures, IMAGE_TOO_LARGE);
    if (!length.ok) return json(length.status, { ok: false, code: length.code === "too_large" ? "image_too_large" : length.code, message: length.reason });
    const data = await req.formData();
    const s = (k: string): unknown => data.get(k);
    const f = data.get("image");
    const image = f && typeof f !== "string" && f.size <= MAX_IMAGE_BYTES ? new Uint8Array(await f.arrayBuffer()) : f && typeof f !== "string" ? new Uint8Array(MAX_IMAGE_BYTES + 1) : null;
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
      image,
    }, systemNow().toISOString());
    return r.ok ? json(200, r) : json(422, r);
  } catch (e) {
    logFailure("/api/captures", e);
    return json(503, { ok: false, code: "unavailable", message: "The capture could not be sent right now. It stays saved on this phone and is sent again shortly." });
  }
}

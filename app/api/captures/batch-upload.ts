// POST /api/captures?batch=<batchId>&event=<eventId> (CR-02 task W2-E6; CR2-R22.2; AC-R4.1): photos for a confirmed card
// batch. Not a route file: app/api/captures/route.ts hands a request with ?batch= here after its own checks. It shares that
// path so the batch upload stays inside the capture route's request body limit (UPLOAD_BODY_LIMITS.captures, and the
// Caddyfile's /api/captures limit): no request is larger than one Expo Mode capture.
//   * The upload island sends one photo per request: fields `index` (its place in the batch) and `image`, with
//     `Accept: application/json`, and gets JSON back, so it shows progress file by file and can send a photo again safely.
//   * The no-script form sends up to FILES_PER_POST photos as `image` fields and gets 303 to the batch page with a fixed code.
// Each photo is checked as an Expo Mode capture is (JPEG or PNG by content, 10 MB each) and becomes an ordinary capture of
// the batch (src/modules/cards/batch-pg.ts addBatchCards).
// CR-02 W3-L3 (CR2-R37.1): with S3 the island PUTs each photo straight to the bucket (/api/captures/upload) and sends its
// `imageKey` with the `index`; the object is checked by size, type and first bytes without being read. A refused or repeated
// photo's object is deleted at once. The no-script form posts files and works only where S3 is not set up.
import { logFailure } from "../../../src/web-log.ts";
import { directUploads, workspaceTx } from "../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../src/modules/scheduler-jobs/pg-store.ts";
import { CARD_PHOTO_UPLOAD, MAX_IMAGE_BYTES, type UploadedRef } from "../../../src/modules/capture/index.ts";
import { addBatchCards } from "../../../src/modules/cards/batch-pg.ts";
import { FILES_PER_POST, MAX_BATCH_CARDS } from "../../../src/modules/cards/batch-words.ts";
import { UPLOAD_BODY_LIMITS, checkContentLength } from "../../../src/modules/upload/content-length.ts";
import { BATCH_ERRORS, batchPath, cardsPath } from "../../../src/views/event-cards.ts";
import { done, json, refuse, see } from "../../../src/views/event-cards-http.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A file part's bytes; one over the limit reads as limit + 1 bytes, so it is refused by size without being read. */
async function fileBytes(f: FormDataEntryValue): Promise<Uint8Array | null> {
  if (typeof f === "string") return null;
  return f.size <= MAX_IMAGE_BYTES ? new Uint8Array(await f.arrayBuffer()) : new Uint8Array(MAX_IMAGE_BYTES + 1);
}

export async function batchUpload(req: Request, session: { workspaceId: string; memberId: string }, batchId: string, eventId: string | null): Promise<Response> {
  if (!eventId || !UUID.test(eventId)) return json(404, { ok: false, code: "not_found", message: BATCH_ERRORS.not_found });
  if (!UUID.test(batchId)) return refuse(req, cardsPath(eventId), "not_found", 404);
  const page = batchPath(eventId, batchId);
  try {
    const length = checkContentLength(req.headers.get("content-length"), UPLOAD_BODY_LIMITS.captures, BATCH_ERRORS.too_large);
    if (!length.ok) return refuse(req, page, length.code === "too_large" ? "too_large" : "failed", length.status);
    const data = await req.formData();
    const uploads = directUploads();
    const key = data.get("imageKey");
    const parts = uploads ? [] : data.getAll("image").filter((p) => typeof p !== "string" && p.size > 0);
    const count = uploads ? (typeof key === "string" && key !== "" ? 1 : 0) : parts.length;
    if (count === 0) return refuse(req, page, "no_files");
    if (count > FILES_PER_POST) return refuse(req, page, "too_large", 413);
    const rawIndex = data.get("index");
    let index: number | null = null;
    if (typeof rawIndex === "string" && rawIndex !== "") {
      if (!/^\d{1,3}$/.test(rawIndex) || Number(rawIndex) >= MAX_BATCH_CARDS || count !== 1) return refuse(req, page, "index");
      index = Number(rawIndex);
    }
    let imageRef: UploadedRef | null = null;
    if (uploads) {
      const got = await uploads.received(session.workspaceId, CARD_PHOTO_UPLOAD, key);
      if (!got.ok) return refuse(req, page, got.code === "too_large" ? "image_too_large" : got.code === "type" ? "not_image" : "image_missing");
      imageRef = { key: got.key, sizeBytes: got.sizeBytes, firstBytes: got.firstBytes };
    }
    const files = imageRef ? [{ index, image: null, imageRef }] : await Promise.all(parts.map(async (p) => ({ index, image: await fileBytes(p) })));
    const tx = await workspaceTx();
    const ctx = await loadWorkspaceContext(tx.client, session.workspaceId);
    const r = await addBatchCards(tx.client, ctx, session.memberId, eventId, batchId, files);
    // The photo's object stays only when it became a card; a refused or repeated photo's goes (the raw/ rule is the backstop).
    if (imageRef && uploads && !(r.ok && r.added === 1)) await uploads.discard(imageRef.key).catch(() => undefined);
    if (!r.ok) return refuse(req, r.code === "not_found" ? cardsPath(eventId) : page, r.code, r.code === "not_found" ? 404 : 422);
    // The island sent one photo: a refusal is that photo's, so it answers 422 with the Expo Mode words for it.
    if (r.refused && r.added === 0 && r.repeated === 0) return refuse(req, page, r.refused);
    const extra = { added: r.added, repeated: r.repeated, uploaded: r.uploaded, count: r.count, refused: r.refused };
    return r.refused ? (req.headers.get("accept")?.includes("application/json") ? json(200, { ok: true, location: page, ...extra }) : see(`${page}?error=${r.refused}`)) : done(req, page, "added", extra);
  } catch (e) {
    logFailure("/api/captures?batch", e);
    return refuse(req, page, "failed", 503);
  }
}

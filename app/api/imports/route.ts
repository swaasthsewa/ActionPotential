// POST /api/imports (task 18.3): the user sends a WhatsApp chat or a mailbox file. The file is checked and read in this request and
// not kept; its text waits for the user's answer on /imports/[id] (docs/decisions.md 2026-12-01). Logic in src/modules/imports.
// A hard plan limit (import_max_mb, storage_mb, imports_month; CR1-R56.5) refuses inside the store's transaction, and the form
// shows the fixed code limit_<key>, whose words /imports/new builds from the current values.
// CR-02 W3-L3 (CR2-R37.1): with S3 the browser PUTs the file straight to the bucket (./upload/route.ts) and posts only `kind`
// and `key`; this route checks the object (size and type, without reading it) and starts the import as "pending", and the
// Worker reads the file (import_receive). A file in the body is then refused: the Web process never receives an upload.
import { logFailure } from "../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../src/auth-server.ts";
import { directUploads, importWriteStore, settingsStore } from "../../../src/web-data.ts";
import { requireGrievanceContact } from "../../../src/views/settings.ts";
import { IMPORT_KINDS, IMPORT_UPLOAD_RULES, startImport, startUploadedImport, type FileImportKind } from "../../../src/modules/imports/index.ts";
import { SIZE_LIMITS } from "../../../src/modules/upload/index.ts";
import { UPLOAD_BODY_LIMITS, checkContentLength, megabytes } from "../../../src/modules/upload/content-length.ts";
import { isLimitRefused } from "../../../src/platform/limits/enforce.ts";
import { limitErrorCode } from "../../../src/views/limit-notices.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
const back = (code: string) => see(`/imports/new?error=${code}`);
const TOO_LARGE = `That file is over the size limit: up to ${megabytes(SIZE_LIMITS.mbox)} for a mailbox file and ${megabytes(SIZE_LIMITS.whatsapp)} for a WhatsApp chat. Export a shorter period, or a chat without media.`;

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { workspaceId, memberId } = gate.session;
  // Refuse a missing, malformed or oversize Content-Length before reading the body (CR1-R8.1).
  const length = checkContentLength(req.headers.get("content-length"), UPLOAD_BODY_LIMITS.imports, TOO_LARGE);
  if (!length.ok) {
    // A browser form that is simply too big goes back to the form with its message; a request with no usable length is refused
    // outright, because a browser always sends one for a form post.
    if (length.status === 413) return back("too_large");
    return new Response(length.reason, { status: length.status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  try {
    if (!requireGrievanceContact(await (await settingsStore()).get(workspaceId)).ok) return back("grievance");
    const data = await req.formData();
    const kind = data.get("kind");
    const file = data.get("file");
    if (typeof kind !== "string" || !IMPORT_KINDS.includes(kind as FileImportKind)) return back("kind");
    const uploads = directUploads();
    if (uploads) {
      const got = await uploads.received(workspaceId, IMPORT_UPLOAD_RULES[kind as FileImportKind], data.get("key"));
      if (!got.ok) return back(got.code === "too_large" ? "too_large" : got.code === "empty" ? "empty" : got.code === "type" ? "unsupported_type" : got.code === "missing" || got.code === "foreign" ? "unknown_file" : "no_file");
      // A refusal (a plan limit included) deletes the object at once; the bucket's raw/ rule is the backstop.
      const started = await startUploadedImport(await importWriteStore(), workspaceId, memberId, kind, got).catch(async (e: unknown) => {
        await uploads.discard(got.key).catch(() => undefined);
        throw e;
      });
      if (!started.ok) {
        await uploads.discard(got.key).catch(() => undefined);
        return back(started.code);
      }
      return see(`/imports/${started.id}`);
    }
    if (!file || typeof file === "string" || file.size === 0) return back(file && typeof file !== "string" ? "empty" : "no_file");
    if (file.size > SIZE_LIMITS[kind as FileImportKind]) return back("too_large");
    const r = await startImport(await importWriteStore(), workspaceId, memberId, kind, new Uint8Array(await file.arrayBuffer()));
    if (!r.ok) return back(r.code);
    return see(`/imports/${r.id}${r.duplicate ? "?duplicate=1" : ""}`);
  } catch (e) {
    if (isLimitRefused(e)) return back(limitErrorCode(e.key));
    logFailure("/api/imports", e);
    return back("unavailable");
  }
}

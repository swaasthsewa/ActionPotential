// POST /api/imports/upload (CR-02 W3-L3; CR2-R37.1): a ticket for one import file that /imports/new PUTs straight to the S3
// bucket. JSON in: { kind: "whatsapp" | "mbox", contentType, sizeBytes }. JSON out: { ok: true, ticket } or
// { ok: false, code, message } with a fixed code of /imports/new. The form then posts kind and key to /api/imports. Without
// S3 (local, tests, e2e) it answers 404 code "not_direct", and the form posts the file itself.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { directUploads, settingsStore } from "../../../../src/web-data.ts";
import { requireGrievanceContact } from "../../../../src/views/settings.ts";
import { IMPORT_ERRORS } from "../../../../src/views/imports-new.ts";
import { IMPORT_KINDS, IMPORT_UPLOAD_RULES, type FileImportKind } from "../../../../src/modules/imports/index.ts";
import { parseTicketRequest, readTicketBody } from "../../../../src/platform/storage/direct-upload.ts";

export const dynamic = "force-dynamic";

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const refuse = (status: number, code: keyof typeof IMPORT_ERRORS | "not_direct" | "signed_out" | "cross_site"): Response =>
  json(status, { ok: false, code, message: code in IMPORT_ERRORS ? IMPORT_ERRORS[code as keyof typeof IMPORT_ERRORS] : "Send the file with the form." });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return refuse(403, "cross_site");
  const gate = await requireSession();
  if (!gate.ok) return refuse(401, "signed_out");
  const uploads = directUploads();
  if (!uploads) return refuse(404, "not_direct");
  try {
    if (!requireGrievanceContact(await (await settingsStore()).get(gate.session.workspaceId)).ok) return refuse(422, "grievance");
    const body = await readTicketBody(req);
    if (!body.ok) return refuse(400, "no_file");
    const kind = body.body.kind;
    if (typeof kind !== "string" || !IMPORT_KINDS.includes(kind as FileImportKind)) return refuse(422, "kind");
    const ask = parseTicketRequest(body.body);
    if (!ask) return refuse(400, "no_file");
    const r = await uploads.ticket(gate.session.workspaceId, IMPORT_UPLOAD_RULES[kind as FileImportKind], ask);
    if (r.ok) return json(200, r);
    return refuse(422, r.code === "too_large" ? "too_large" : r.code === "empty" ? "empty" : "unsupported_type");
  } catch (e) {
    logFailure("/api/imports/upload", e);
    return refuse(503, "unavailable");
  }
}

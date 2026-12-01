// POST /api/imports (task 18.3): the user sends a WhatsApp chat or a mailbox file. The file is checked and read in this request and
// not kept; its text waits for the user's answer on /imports/[id] (docs/decisions.md 2026-12-01). Logic in src/modules/imports.
import { logFailure } from "../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../src/auth-server.ts";
import { importWriteStore, settingsStore } from "../../../src/web-data.ts";
import { requireGrievanceContact } from "../../../src/views/settings.ts";
import { IMPORT_KINDS, startImport, type ImportSourceKind } from "../../../src/modules/imports/index.ts";
import { SIZE_LIMITS } from "../../../src/modules/upload/index.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
const back = (code: string) => see(`/imports/new?error=${code}`);
/** Room for the multipart boundaries and the kind field around the file. */
const OVERHEAD = 1024 * 1024;

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { workspaceId, memberId } = gate.session;
  try {
    if (!requireGrievanceContact(await (await settingsStore()).get(workspaceId)).ok) return back("grievance");
    // The largest limit applies before the kind is known; the kind's own limit is checked on the file.
    const declared = Number(req.headers.get("content-length") ?? "0");
    if (declared > Math.max(...IMPORT_KINDS.map((k) => SIZE_LIMITS[k])) + OVERHEAD) return back("too_large");
    const data = await req.formData();
    const kind = data.get("kind");
    const file = data.get("file");
    if (typeof kind !== "string" || !IMPORT_KINDS.includes(kind as ImportSourceKind)) return back("kind");
    if (!file || typeof file === "string" || file.size === 0) return back(file && typeof file !== "string" ? "empty" : "no_file");
    if (file.size > SIZE_LIMITS[kind as ImportSourceKind]) return back("too_large");
    const r = await startImport(await importWriteStore(), workspaceId, memberId, kind, new Uint8Array(await file.arrayBuffer()));
    if (!r.ok) return back(r.code);
    return see(`/imports/${r.id}${r.duplicate ? "?duplicate=1" : ""}`);
  } catch (e) {
    logFailure("/api/imports", e);
    return back("unavailable");
  }
}

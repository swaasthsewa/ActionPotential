// POST /api/captures/[id]/note (CR-01 task 40.2; CR1-R15.2, CR-U08, AC-R3.7b): a member edits a capture's booth note after it
// synced. Members of the workspace only (owner or staff); RLS scopes the capture. The form logic is parseCaptureNote in
// src/views/capture-note.ts and the write is updateCaptureNote in src/modules/capture/pg-store.ts (the note and one masked
// audit row `capture.note_edit` in one transaction). Answers a 303 to /captures/[id] with a fixed ?note=<code>.
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { workspaceClient } from "../../../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { updateCaptureNote } from "../../../../../src/modules/capture/pg-store.ts";
import { noteResultCode, parseCaptureNote, type CaptureNoteCode } from "../../../../../src/views/capture-note.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { id } = await params;
  if (!UUID.test(id)) return see("/events");
  const back = (code: CaptureNoteCode) => see(`/captures/${id.toLowerCase()}?note=${code}#capture-note`);
  try {
    const parsed = parseCaptureNote((await req.formData()).get("note"));
    if (!parsed.ok) return back(parsed.code);
    const client = await workspaceClient();
    const ws = gate.session.workspaceId;
    const { clockOffsetDays } = await loadWorkspaceContext(client, ws);
    const r = await updateCaptureNote(client, { workspaceId: ws, clockOffsetDays }, id, gate.session.memberId, parsed.note);
    if (r === "gone") return see("/events");
    return back(noteResultCode(r, parsed.note));
  } catch (e) {
    logFailure("/api/captures/[id]/note", e);
    return back("note_unavailable");
  }
}

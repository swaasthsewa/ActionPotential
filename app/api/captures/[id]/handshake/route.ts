// /api/captures/[id]/handshake (CR-02 W2-E7; CR2-R23.1; design "Handshake QR"): the rep's phone asks for this visitor's QR after
// a not-asked capture has synced. Here [id] is the capture's CLIENT id, the one Expo Mode queued it under (the sibling routes
// take the server id), so the phone can ask before it knows the server's id and a capture not on the server yet reads as
// not_found. Only the member who captured the card may ask. JSON answers, for the island's fetch (components/expo/handshake-qr.tsx).
//   POST: issueCaptureHandshake (src/modules/capture/handshake-pg.ts): one token per capture, inside the capture's workspace
//         transaction, single use, 30 minutes; never for a minor's or an asked capture. 200 with the QR of
//         <APP_BASE_URL>/c/e/<event token>?capture=<token> drawn on the server (src/views/booth-qr.ts), its address and expiry;
//         404 not_found, 409 asked, minor or issued; 401 signed out; 503 when it could not be made.
//   GET:  the token's status (none, waiting, answered, expired), polled while the QR shows. It reads no person data.
// Every answer is no-store: the 200 carries a secret the visitor's form needs, shown once.
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { apiLimitResponse } from "../../../../../src/api-limit.ts";
import { appBaseUrl, masterKey, workspaceClient } from "../../../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { CLIENT_CAPTURE_ID, handshakeStatus, issueCaptureHandshake } from "../../../../../src/modules/capture/handshake-pg.ts";
import { handshakePath } from "../../../../../src/modules/consent/handshake.ts";
import { eventToken } from "../../../../../src/views/events.ts";
import { boothQr } from "../../../../../src/views/booth-qr.ts";

export const dynamic = "force-dynamic";

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const SIGNED_OUT = { ok: false, code: "signed_out", message: "You are signed out. Sign in again to show this visitor's QR." };
const UNAVAILABLE = { ok: false, code: "unavailable", message: "The QR could not be made right now. Try again, or show the booth QR instead." };

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return json(403, { ok: false, code: "cross_site", message: "Requests from another site are refused." });
  const gate = await requireSession();
  if (!gate.ok && gate.limited) return apiLimitResponse(gate.limited);
  if (!gate.ok) return json(401, SIGNED_OUT);
  const { id } = await params;
  if (!CLIENT_CAPTURE_ID.test(id)) return json(404, { ok: false, code: "not_found" });
  try {
    const client = await workspaceClient();
    const ws = gate.session.workspaceId;
    const ctx = await loadWorkspaceContext(client, ws);
    const r = await issueCaptureHandshake(client, ctx, gate.session.memberId, id);
    if (!r.ok) return json(r.code === "not_found" ? 404 : 409, { ok: false, code: r.code });
    const url = `${appBaseUrl().replace(/\/+$/, "")}${handshakePath(eventToken(masterKey(), ws, r.eventId).token, r.token)}`;
    const qr = boothQr(url);
    if (!qr) throw new Error("the handshake address could not be drawn as a QR");
    return json(200, { ok: true, url, size: qr.size, path: qr.path, expiresAt: r.expiresAt.toISOString() });
  } catch (e) {
    logFailure("/api/captures/[id]/handshake", e);
    return json(503, UNAVAILABLE);
  }
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return json(403, { ok: false, code: "cross_site" });
  const gate = await requireSession();
  if (!gate.ok && gate.limited) return apiLimitResponse(gate.limited);
  if (!gate.ok) return json(401, SIGNED_OUT);
  const { id } = await params;
  if (!CLIENT_CAPTURE_ID.test(id)) return json(200, { ok: true, state: "none" });
  try {
    const state = await handshakeStatus(await workspaceClient(), gate.session.workspaceId, gate.session.memberId, id);
    return json(200, { ok: true, state });
  } catch (e) {
    logFailure("/api/captures/[id]/handshake status", e);
    return json(503, { ok: false, code: "unavailable" });
  }
}

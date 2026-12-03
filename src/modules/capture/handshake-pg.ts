// The booth handshake on the Expo Mode side (CR-02 W2-E7; CR2-R23.1, CR2-R23.2, CR2-P6; design "Handshake QR"). Zone ZF owns the
// token itself (src/modules/consent/handshake.ts, migration 0041) and the visitor's form; this module is what the rep's phone
// asks for through /api/captures/[id]/handshake, where [id] is the capture's client id (the id the phone queued it under).
//
// issueCaptureHandshake: one token per capture, ever. In one workspace transaction it locks the capture (so two taps cannot
// both issue), checks that the member asking is the one who captured it, refuses a capture that already had a token, calls
// issueHandshakeToken (which refuses a minor's or an asked capture, and stores only the token's hash, valid 30 minutes) and
// writes one audit row with ids and the expiry only. The token itself is returned once and never stored or logged here.
// handshakeStatus: what became of that token (unused, answered, expired), for the phone's open QR. It reads no person data.
// captureVisitorAnswer: for /captures/[id], the visitor's own answer through the handshake: when, the receipts recorded with
// this capture (consent_receipts.evidence_ref ends in ";capture:<id>", src/views/public-consent.ts) and the visitor_qr drafts
// of the capture's person.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { HandshakeRefused, issueHandshakeToken, type HandshakeRefusal } from "../consent/handshake.ts";

/** The client id rule of the sync (CLIENT_ID in ./index.ts). */
export const CLIENT_CAPTURE_ID = /^[A-Za-z0-9_-]{8,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** ZF's refusals, and "issued": this capture already had its one token. */
export type CaptureHandshakeRefusal = HandshakeRefusal | "issued";

export type IssueHandshakeResult =
  | { ok: true; token: string; expiresAt: Date; captureId: string; eventId: string }
  | { ok: false; code: CaptureHandshakeRefusal };

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const dateOf = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));

/** A handshake token for the capture this member queued under `clientCaptureId`; see the file comment for the rules. */
export async function issueCaptureHandshake(client: TxClient, ctx: WorkspaceContext, memberId: string, clientCaptureId: string): Promise<IssueHandshakeResult> {
  const ws = ctx.workspaceId;
  if (!UUID.test(memberId) || !CLIENT_CAPTURE_ID.test(clientCaptureId)) return { ok: false, code: "not_found" };
  return withWorkspace(client, ws, async (tx): Promise<IssueHandshakeResult> => {
    const c = rowsOf(
      await tx.query("SELECT id, event_id FROM captures WHERE workspace_id = $1::uuid AND client_capture_id = $2 AND captured_by = $3::uuid FOR UPDATE", [ws, clientCaptureId, memberId]),
    )[0];
    if (!c) return { ok: false, code: "not_found" };
    const captureId = String(c.id);
    const prior = rowsOf(await tx.query("SELECT 1 AS one FROM capture_handshake_tokens WHERE workspace_id = $1::uuid AND capture_id = $2::uuid LIMIT 1", [ws, captureId]))[0];
    if (prior) return { ok: false, code: "issued" };
    let t: { token: string; expiresAt: Date };
    try {
      t = await issueHandshakeToken(tx, ws, captureId);
    } catch (e) {
      if (e instanceof HandshakeRefused) return { ok: false, code: e.code };
      throw e;
    }
    // Ids and the expiry only: the token is a secret and stays out of the audit row.
    await recordAudit(tx, ctx, {
      actor: memberId,
      action: "capture.handshake_issue",
      entity: "capture",
      entityId: captureId,
      before: null,
      after: { expires_at: t.expiresAt.toISOString() },
    });
    return { ok: true, token: t.token, expiresAt: t.expiresAt, captureId, eventId: String(c.event_id) };
  });
}

/** What became of the capture's token: none yet, unused (waiting), answered (used) or expired unused. */
export type HandshakeStatus = "none" | "waiting" | "answered" | "expired";

/** The status of the token of the capture this member queued under `clientCaptureId`. "none" for anything not found. */
export async function handshakeStatus(client: TxClient, ws: string, memberId: string, clientCaptureId: string): Promise<HandshakeStatus> {
  if (!UUID.test(memberId) || !CLIENT_CAPTURE_ID.test(clientCaptureId)) return "none";
  return withWorkspace(client, ws, async (tx) => {
    const r = rowsOf(
      await tx.query(
        "SELECT t.used_at IS NOT NULL AS used, t.expires_at <= now() AS expired FROM capture_handshake_tokens t " +
          "JOIN captures c ON c.id = t.capture_id AND c.workspace_id = t.workspace_id " +
          "WHERE t.workspace_id = $1::uuid AND c.client_capture_id = $2 AND c.captured_by = $3::uuid ORDER BY t.created_at DESC LIMIT 1",
        [ws, clientCaptureId, memberId],
      ),
    )[0];
    if (!r) return "none";
    if (r.used === true) return "answered";
    return r.expired === true ? "expired" : "waiting";
  });
}

export interface VisitorAnswer {
  /** When the visitor used the handshake QR. */
  answeredAt: string;
  /** The receipts recorded with this capture, oldest first. */
  receipts: { purpose: string; channel: string; at: string }[];
  /** The capture's person's drafts made from the visitor's own answer (origin visitor_qr). */
  drafts: { purpose: string; status: string }[];
  /** The workspace's time zone (workspaces.timezone), for the time shown. */
  timeZone: string | null;
}

/** The visitor's own answer through this capture's handshake QR, or null when there was none. */
export async function captureVisitorAnswer(client: TxClient, ws: string, captureId: string): Promise<VisitorAnswer | null> {
  if (!UUID.test(captureId)) return null;
  return withWorkspace(client, ws, async (tx) => {
    const t = rowsOf(
      await tx.query(
        "SELECT t.used_at, c.person_id FROM capture_handshake_tokens t JOIN captures c ON c.id = t.capture_id AND c.workspace_id = t.workspace_id " +
          "WHERE t.workspace_id = $1::uuid AND t.capture_id = $2::uuid AND t.used_at IS NOT NULL ORDER BY t.used_at DESC LIMIT 1",
        [ws, captureId],
      ),
    )[0];
    if (!t) return null;
    const personId = t.person_id == null ? null : String(t.person_id);
    const receipts =
      personId === null
        ? []
        : rowsOf(
            await tx.query(
              "SELECT purpose, channel, created_at FROM consent_receipts WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND evidence_ref LIKE $3 ORDER BY created_at, id",
              [ws, personId, `%;capture:${captureId.toLowerCase()}`],
            ),
          ).map((r) => ({ purpose: String(r.purpose), channel: String(r.channel), at: dateOf(r.created_at).toISOString() }));
    const drafts =
      personId === null
        ? []
        : rowsOf(
            await tx.query("SELECT purpose, status FROM drafts WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND origin = 'visitor_qr' ORDER BY created_at, id", [ws, personId]),
          ).map((r) => ({ purpose: String(r.purpose), status: String(r.status) }));
    const zone = rowsOf(await tx.query("SELECT timezone FROM workspaces WHERE id = $1::uuid", [ws]))[0]?.timezone;
    return { answeredAt: dateOf(t.used_at).toISOString(), receipts, drafts, timeZone: zone == null ? null : String(zone) };
  });
}

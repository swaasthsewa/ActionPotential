// The booth handshake token (CR-02 tasks W2-F4 and W2-E7; CR2-R23.1 to CR2-R23.3, CR2-P6; design "Handshake QR"). After a
// not-asked capture, Expo Mode (zone ZE) calls issueHandshakeToken and shows /c/e/<event>?capture=<token> as a full-screen QR.
// The visitor's own booth form then records their own basis on that capture's person (src/views/public-consent.ts
// submitVisitor), issues the signed receipt, marks the token used and calls composeDraft (origin visitor_qr).
//
// The token is 32 random bytes (base64url, 43 characters); only its SHA-256 hash is stored (capture_handshake_tokens, 0041),
// valid for 30 minutes and one use. It is found through resolve_capture_handshake, a narrow definer function that returns only
// the workspace id, the capture id and the capture's event id, for an unused token before its expiry. A used, expired,
// unknown or wrong-event token gives the plain booth form, with nothing that says which (CR2-R23.2), and the page never shows
// anything about the capture's person or anyone else (CR2-R23.3).
import { randomBytes } from "node:crypto";
import type { TxClient } from "../../platform/tenancy/index.ts";
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { hashToken } from "../../platform/security/tokens.ts";

export const HANDSHAKE_MINUTES = 30;
/** 32 bytes in base64url without padding. */
export const HANDSHAKE_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Why a capture cannot have a handshake token. Fixed codes for Expo Mode's own words. */
export const HANDSHAKE_REFUSALS = {
  not_found: "The capture was not found in this workspace.",
  asked: "This visitor was already asked: the handshake is only for a capture marked Not asked.",
  minor: "This visitor is under 18: ask for their guardian's contact instead of showing the handshake code.",
} as const;
export type HandshakeRefusal = keyof typeof HANDSHAKE_REFUSALS;

export class HandshakeRefused extends Error {
  readonly code: HandshakeRefusal;
  constructor(code: HandshakeRefusal) {
    super(HANDSHAKE_REFUSALS[code]);
    this.name = "HandshakeRefused";
    this.code = code;
  }
}

export function newHandshakeToken(random: (n: number) => Buffer = randomBytes): { token: string; hash: Buffer } {
  const token = random(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

/** The booth form path the QR opens: the event's Booth_QR token (src/views/events.ts eventToken) and the handshake token. */
export const handshakePath = (eventToken: string, token: string): string => `/c/e/${encodeURIComponent(eventToken)}?capture=${encodeURIComponent(token)}`;

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/**
 * A new handshake token for a not-asked adult capture (or one whose age was not asked). Call it inside the workspace
 * transaction (`tx` runs as ap_app with app.workspace_id set, as createMinorPerson takes it). The expiry is set by Postgres
 * (created_at + 30 minutes, 0041), the same clock resolve_capture_handshake reads. Throws HandshakeRefused for a capture that
 * is not in the workspace, was already asked, or is a minor's.
 */
export async function issueHandshakeToken(tx: TxClient, ws: string, captureId: string): Promise<{ token: string; expiresAt: Date }> {
  if (!UUID.test(ws)) throw new Error("workspace id must be a UUID");
  if (!UUID.test(captureId)) throw new HandshakeRefused("not_found");
  const c = rowsOf(await tx.query("SELECT agreement, adult FROM captures WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, captureId]))[0];
  if (!c) throw new HandshakeRefused("not_found");
  if (c.adult === false) throw new HandshakeRefused("minor");
  if (c.agreement !== "not_asked") throw new HandshakeRefused("asked");
  const t = newHandshakeToken();
  const row = rowsOf(
    await tx.query("INSERT INTO capture_handshake_tokens (workspace_id, capture_id, token_hash) VALUES ($1::uuid, $2::uuid, $3) RETURNING expires_at", [ws, captureId, t.hash]),
  )[0];
  if (!row) throw new Error("the handshake token was not stored");
  const expiresAt = row.expires_at instanceof Date ? row.expires_at : new Date(String(row.expires_at));
  return { token: t.token, expiresAt };
}

/** A handshake token that resolved for the form's own workspace and event. */
export interface HandshakeLink {
  captureId: string;
  tokenHash: Buffer;
}

/** What the visitor typed, for the capture's person (the same values the plain form records). */
export interface HandshakeVisitor {
  name: string;
  organisation: string | null;
  phone: string | null;
  email: string | null;
}

/** The handshake's port for the booth form (src/views/public-consent.ts). Postgres: createPgHandshake in src/views/public-store.ts. */
export interface HandshakePort {
  /**
   * resolve_capture_handshake for an unused, unexpired token, read inside `workspaceId`'s scope. Null unless the token belongs
   * to that workspace and its capture to `eventId`.
   */
  resolve(workspaceId: string, eventId: string, tokenHash: Buffer): Promise<HandshakeLink | null>;
  /**
   * Inside the submit transaction: marks the token used and returns the person to record on: the capture's own person (an
   * adult, not erased), or, for a capture with no person yet, the person the visitor's details find or make, linked to the
   * capture. Null when the token was used or expired meanwhile, or the capture cannot take it (a minor's, an erased person):
   * the submit then goes on as the plain booth form.
   */
  claim(workspaceId: string, link: HandshakeLink, visitor: HandshakeVisitor, ctx: WorkspaceContext): Promise<string | null>;
}

/** The token from the page's `?capture=` value, or null for anything that is not one. */
export const handshakeTokenOf = (raw: unknown): string | null => (typeof raw === "string" && HANDSHAKE_TOKEN.test(raw) ? raw : null);

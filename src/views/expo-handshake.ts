// The handshake QR on the rep's phone (CR-02 W2-E7; CR2-R23.1; design "Handshake QR"). Pure: no I/O, no React, no clock, no
// Node built-ins, because the phone (components/expo/handshake-qr.tsx) runs it.
//
// The flow. After a not-asked save, "Ask now" offers a QR for this one visitor. Its token can exist only once the capture is on
// the server (the sync makes the capture), so the full-screen dialog:
//   * offline: says the QR needs the card on the server first and shows the event's booth QR, whose answer is not linked to
//     this card;
//   * online, the capture not synced yet: says it is sending the card, and asks for the QR as soon as the queue shows it synced;
//   * synced: POSTs /api/captures/<client capture id>/handshake once, and shows the answer: the QR of
//     /c/e/<event token>?capture=<token> with its expiry in words, or the refusal's words with the booth QR;
//   * while the QR shows, it asks the same route (GET) every HANDSHAKE_POLL_SECONDS whether the visitor has answered, and says so
//     when they have. At the expiry it says the QR has expired.
// "Show the booth QR instead" is always one tap away, for a visitor whose phone cannot read the code.

/** How often the open QR asks whether the visitor answered. */
export const HANDSHAKE_POLL_SECONDS = 4;

/** The "Ask now" button. The other button there, SHOW_VISITOR_QR, shows the event's booth QR, which links to no card. */
export const SHOW_HANDSHAKE_QR = "Show a QR linked to this card";
export const HANDSHAKE_TITLE = "Ask the visitor to scan this";
export const HANDSHAKE_QR_LABEL = "QR code that opens the booth form for this visitor";
export const BOOTH_QR_INSTEAD = "Show the booth QR instead";
export const BACK_TO_HANDSHAKE = "Show this visitor's QR again";
export const HANDSHAKE_CLOSE = "Close";
export const HANDSHAKE_RETRY = "Try again";
export const OPEN_THIS_CARD = "Open this card";
export const BOOTH_QR_NOTE = "The booth QR opens the plain booth form. The visitor can still choose what they agree to, but their answer is not linked to this card.";

/** The route's refusal codes (app/api/captures/[id]/handshake/route.ts and src/modules/capture/handshake-pg.ts). */
export const HANDSHAKE_REFUSAL_CODES = ["not_found", "asked", "minor", "issued", "signed_out"] as const;
export type HandshakeRefusalCode = (typeof HANDSHAKE_REFUSAL_CODES)[number];

export type HandshakeState =
  | { kind: "offline" }
  | { kind: "waiting" }
  | { kind: "loading" }
  | { kind: "ready"; url: string; size: number; path: string; expiresAt: string }
  | { kind: "answered" }
  | { kind: "expired" }
  | { kind: "refused"; code: HandshakeRefusalCode }
  | { kind: "failed" };

export const HANDSHAKE_WORDS = {
  offline:
    "Offline: this visitor's QR needs the card on the server first, and it is saved on this phone for now. Show the booth QR instead: the visitor can still answer, but their answer is not linked to this card.",
  waiting: "Sending this card first. The QR appears once the card reaches the server.",
  loading: "Making a QR for this visitor.",
  ready: "The visitor scans this with their own phone camera. They can save our contact and choose what they agree to. Their answer is recorded with this card.",
  answered: "The visitor answered on their phone. What they agreed to is recorded with this card, and any follow-up waits on the Approval desk for you.",
  expired: "This QR has expired, so it opens only the plain booth form now. Show the booth QR instead.",
  failed: "The QR could not be made right now. Try again, or show the booth QR instead.",
} as const;

export const HANDSHAKE_REFUSAL_WORDS: Record<HandshakeRefusalCode, string> = {
  not_found: "This card is not on the server under your name, so there is no QR for it. Show the booth QR instead.",
  asked: "This card already records how the visitor agreed, so no QR is needed.",
  minor: "This visitor is under 18, so there is no QR for them. Ask for their guardian's phone or email instead.",
  issued: "A QR was already made for this card, and each card gets one. Show the booth QR instead.",
  signed_out: "You are signed out, so the QR cannot be made. Sign in again, or show the booth QR instead.",
};

/** The words for a state; for "ready" the expiry line is separate (expiryWords). */
export function handshakeLine(s: HandshakeState): string {
  return s.kind === "refused" ? HANDSHAKE_REFUSAL_WORDS[s.code] : HANDSHAKE_WORDS[s.kind];
}

/** True when the state offers "Try again". */
export const canRetry = (s: HandshakeState): boolean => s.kind === "failed";

/** True when the dialog should show the booth QR at once, with no tap: there is no QR for this visitor. */
export function boothQrFirst(s: HandshakeState): boolean {
  return s.kind === "offline" || s.kind === "expired" || (s.kind === "refused" && s.code !== "asked" && s.code !== "minor") || s.kind === "failed";
}

/** What the dialog does next for its capture, read from the phone's queue record and the network. */
export function handshakeNext(input: { online: boolean; synced: boolean; refusedOnSync: boolean }): "offline" | "waiting" | "request" | "not_found" {
  if (input.refusedOnSync) return "not_found";
  if (input.synced) return input.online ? "request" : "offline";
  return input.online ? "waiting" : "offline";
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const SVG_PATH = /^[MmHhVvZz0-9 .-]*$/;

/**
 * The state for the POST's answer. A 200 must carry the QR (url, size, path) and an expiry still ahead of `nowMs`; a 401 is
 * signed out; a refusal carries one of the known codes; anything else is "failed".
 */
export function parseIssueAnswer(status: number, body: unknown, nowMs: number): HandshakeState {
  if (status === 401) return { kind: "refused", code: "signed_out" };
  if (!isObject(body)) return { kind: "failed" };
  if (status === 200 && body.ok === true) {
    const { url, size, path, expiresAt } = body;
    const at = typeof expiresAt === "string" ? Date.parse(expiresAt) : Number.NaN;
    if (typeof url !== "string" || !/^https?:\/\/[^\s]+\/c\/e\/[A-Za-z0-9_%-]+\?capture=[A-Za-z0-9_-]{43}$/.test(url)) return { kind: "failed" };
    if (typeof size !== "number" || !Number.isInteger(size) || size < 21 || size > 200) return { kind: "failed" };
    if (typeof path !== "string" || path === "" || !SVG_PATH.test(path)) return { kind: "failed" };
    if (!Number.isFinite(at)) return { kind: "failed" };
    if (at <= nowMs) return { kind: "expired" };
    return { kind: "ready", url, size, path, expiresAt: new Date(at).toISOString() };
  }
  const code = body.code;
  if (typeof code === "string" && (HANDSHAKE_REFUSAL_CODES as readonly string[]).includes(code)) return { kind: "refused", code: code as HandshakeRefusalCode };
  return { kind: "failed" };
}

/** The GET's answer while the QR shows: the next state, or null to keep showing the QR. */
export function parseStatusAnswer(status: number, body: unknown): HandshakeState | null {
  if (status !== 200 || !isObject(body) || body.ok !== true) return null;
  if (body.state === "answered") return { kind: "answered" };
  if (body.state === "expired") return { kind: "expired" };
  return null;
}

/** The ready state once its expiry has passed. */
export function expiredBy(s: HandshakeState, nowMs: number): HandshakeState {
  return s.kind === "ready" && Date.parse(s.expiresAt) <= nowMs ? { kind: "expired" } : s;
}

/**
 * The expiry in words, for example "Works once, until 14:35 (28 minutes left)." `clock` is the phone's own time of day for the
 * expiry (formatted by the caller in the phone's time zone).
 */
export function expiryWords(expiresAt: string, nowMs: number, clock: string): string {
  const ms = Date.parse(expiresAt) - nowMs;
  if (!Number.isFinite(ms) || ms <= 0) return "This QR has expired.";
  const minutes = Math.floor(ms / 60_000);
  const left = minutes < 1 ? "less than a minute left" : minutes === 1 ? "1 minute left" : `${minutes} minutes left`;
  return `Works once, until ${clock} (${left}).`;
}

"use client";
// The handshake QR dialog (CR-02 W2-E7; CR2-R23.1; design "Handshake QR"). After a not-asked save, "Ask now" opens it: a native
// <dialog> opened with showModal() (the browser traps focus, makes the page behind it inert and closes it on Esc) that fills
// the screen, so the code is large enough to scan from a phone at arm's length. It shows this visitor's QR for
// /c/e/<event token>?capture=<token> with the expiry in words, a Close button and "Show the booth QR instead" for a visitor
// whose phone cannot read it. The flow and every word are in src/views/expo-handshake.ts:
//   * the token exists only once the capture is on the server, so the dialog waits for the sync (or, offline, says so and
//     shows the event's booth QR);
//   * it POSTs /api/captures/<client capture id>/handshake once per capture (the server makes one token per capture);
//   * while the QR shows, it asks the same route every few seconds whether the visitor answered, and says so when they did.
// A click on the dialog's own backdrop does not close it, so a visitor's tap while scanning cannot. No inline styles: the
// sizes are in styles/pages/expo.css (.expo-hs).
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { systemNow } from "../../src/platform/clock/index.ts";
import { dialogStep, focusReturnTarget } from "../../src/platform/ui/modal-model.ts";
import {
  BACK_TO_HANDSHAKE,
  BOOTH_QR_INSTEAD,
  BOOTH_QR_NOTE,
  HANDSHAKE_CLOSE,
  HANDSHAKE_POLL_SECONDS,
  HANDSHAKE_QR_LABEL,
  HANDSHAKE_RETRY,
  HANDSHAKE_TITLE,
  OPEN_THIS_CARD,
  boothQrFirst,
  canRetry,
  expiredBy,
  expiryWords,
  handshakeLine,
  handshakeNext,
  parseIssueAnswer,
  parseStatusAnswer,
  type HandshakeState,
} from "../../src/views/expo-handshake.ts";
import { NO_VISITOR_QR, VISITOR_QR_LABEL } from "../../src/views/expo-consent.ts";
import { BoothQrImage } from "../booth-qr-image.tsx";

export interface HandshakeQrProps {
  open: boolean;
  onClose: () => void;
  /** The capture's client id: the id the phone queued it under. */
  clientCaptureId: string;
  /** The queue record says the server stored it. */
  synced: boolean;
  /** The server refused the capture itself on sync, so it will never be there. */
  refusedOnSync: boolean;
  online: boolean;
  /** The server's id once synced, for "Open this card". */
  serverId: string | null;
  /** The event's booth QR (the visitor QR), or null when it could not be drawn. */
  boothQr: { url: string; size: number; path: string } | null;
}

const nowMs = (): number => systemNow().getTime();
const clockOf = (iso: string): string => {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(Date.parse(iso));
  } catch {
    return iso.slice(11, 16);
  }
};

export function HandshakeQr({ open, onClose, clientCaptureId, synced, refusedOnSync, online, serverId, boothQr }: HandshakeQrProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const requested = useRef(false);
  const titleId = useId();
  const lineId = useId();
  const [state, setState] = useState<HandshakeState | null>(null);
  const [showBooth, setShowBooth] = useState(false);
  // Bumped every few seconds while the QR shows, so the expiry words follow the clock.
  const [, setTick] = useState(0);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    const step = dialogStep(open, d.open);
    if (step === "show") {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      d.showModal();
    } else if (step === "close") d.close();
  }, [open]);

  const request = useCallback(async () => {
    if (requested.current) return;
    requested.current = true;
    setState({ kind: "loading" });
    try {
      const res = await fetch(`/api/captures/${encodeURIComponent(clientCaptureId)}/handshake`, { method: "POST", credentials: "same-origin", redirect: "manual" });
      const body: unknown = await res.json().catch(() => null);
      const next = parseIssueAnswer(res.type === "opaqueredirect" ? 401 : res.status, body, nowMs());
      // A failure may be tried again; any answer the server gave stands (each card gets one QR).
      if (next.kind === "failed") requested.current = false;
      setState(next);
    } catch {
      requested.current = false;
      setState({ kind: "failed" });
    }
  }, [clientCaptureId]);

  // What to do next, whenever the dialog opens or the queue or the network changes. A QR already shown stays: the visitor's
  // phone uses its own network, so it works while this phone is offline.
  useEffect(() => {
    if (!open) return;
    if (state !== null && state.kind !== "offline" && state.kind !== "waiting") return;
    const next = handshakeNext({ online, synced, refusedOnSync });
    if (next === "request") void request();
    else if (next === "not_found") setState({ kind: "refused", code: "not_found" });
    else if (state?.kind !== next) setState({ kind: next });
  }, [open, online, synced, refusedOnSync, state, request]);

  // While the QR shows: did the visitor answer, and has it expired?
  useEffect(() => {
    if (!open || state?.kind !== "ready") return;
    const timer = window.setInterval(() => {
      setTick((n) => n + 1);
      setState((s) => (s ? expiredBy(s, nowMs()) : s));
      if (!navigator.onLine) return;
      void fetch(`/api/captures/${encodeURIComponent(clientCaptureId)}/handshake`, { credentials: "same-origin", redirect: "manual" })
        .then(async (res) => parseStatusAnswer(res.status, await res.json().catch(() => null)))
        .then((next) => {
          if (next) setState((s) => (s?.kind === "ready" ? next : s));
        })
        .catch(() => undefined);
    }, HANDSHAKE_POLL_SECONDS * 1000);
    return () => window.clearInterval(timer);
  }, [open, state?.kind, clientCaptureId]);

  // Esc, the Close button and a close from the `open` prop all end here; focus goes back to the button that opened it.
  const handleClose = (): void => {
    const target = focusReturnTarget(opener.current, null);
    opener.current = null;
    target?.focus();
    onClose();
  };

  const s: HandshakeState = state ?? { kind: "loading" };
  const ready = s.kind === "ready" ? s : null;
  const boothShown = s.kind !== "answered" && (showBooth || boothQrFirst(s));
  const qrShown = ready !== null && !boothShown;
  const expiry = ready ? expiryWords(ready.expiresAt, nowMs(), clockOf(ready.expiresAt)) : "";

  return (
    <dialog ref={dialog} className="expo-hs" aria-labelledby={titleId} aria-describedby={lineId} onClose={handleClose}>
      <div className="expo-hs-panel">
        <div className="expo-hs-head">
          <h2 id={titleId} className="expo-hs-title">
            {HANDSHAKE_TITLE}
          </h2>
          <button type="button" className="btn line expo-hs-close" onClick={() => dialog.current?.close()}>
            {HANDSHAKE_CLOSE}
          </button>
        </div>
        <p id={lineId} className="expo-hs-line" role="status" aria-live="polite">
          {boothShown && ready ? BOOTH_QR_NOTE : handshakeLine(s)}
        </p>
        {qrShown && ready ? (
          <figure className="expo-hs-figure">
            <BoothQrImage className="expo-hs-qr" size={ready.size} path={ready.path} label={HANDSHAKE_QR_LABEL} />
            <figcaption className="expo-hs-expiry">{expiry}</figcaption>
            <p className="expo-hs-path">{ready.url}</p>
          </figure>
        ) : null}
        {boothShown ? (
          boothQr ? (
            <figure className="expo-hs-figure">
              <BoothQrImage className="expo-hs-qr" size={boothQr.size} path={boothQr.path} label={VISITOR_QR_LABEL} />
              {ready ? null : <figcaption className="expo-hs-expiry">{BOOTH_QR_NOTE}</figcaption>}
              <p className="expo-hs-path">{boothQr.url}</p>
            </figure>
          ) : (
            <p className="small">{NO_VISITOR_QR}</p>
          )
        ) : null}
        <div className="expo-hs-actions">
          {canRetry(s) ? (
            <button type="button" className="btn primary expo-hs-action" onClick={() => void request()}>
              {HANDSHAKE_RETRY}
            </button>
          ) : null}
          {ready ? (
            <button type="button" className="btn line expo-hs-action" onClick={() => setShowBooth((b) => !b)}>
              {showBooth ? BACK_TO_HANDSHAKE : BOOTH_QR_INSTEAD}
            </button>
          ) : !boothShown && s.kind !== "answered" ? (
            <button type="button" className="btn line expo-hs-action" onClick={() => setShowBooth(true)}>
              {BOOTH_QR_INSTEAD}
            </button>
          ) : null}
          {s.kind === "answered" && serverId ? (
            <a className="btn primary expo-hs-action" href={`/captures/${encodeURIComponent(serverId)}#visitor-answer`}>
              {OPEN_THIS_CARD}
            </a>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}

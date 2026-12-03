"use client";
// The card batch upload island on /events/[id]/cards (CR-02 task W2-E6; CR2-R22.1, CR2-R22.2; AC-R4.1, AC-R4.2a, AC-R4.2b,
// AC-R4.8, AC-R29.6). Steps:
//   1. The member picks up to 200 card photos. Nothing is sent yet.
//   2. The island shows the estimated AI cost for that many cards (the server's basis, passed in, so the figure is the one the
//      server stores; ₹0 and why with the Simulator) and the question "These people gave me their cards for a follow-up",
//      unchecked by default.
//   3. "Confirm and read N cards" starts the batch (POST /api/events/[id]/cards) and confirms it (…/confirm). Only then are the
//      photos sent, one per request (POST /api/captures?batch=…&event=…, with each photo's place in the batch), so no request
//      is larger than one Expo Mode capture. A progress bar and a live status follow each photo. A HEIC photo is turned into
//      a JPEG on the phone where the browser can decode it, otherwise it is refused with Expo Mode's words (photo-prep.ts).
//      A photo the server refuses is listed with the reason, and the others carry on; a busy answer is tried again once.
// Without JavaScript the picker stays disabled and the page's own form (a number of cards, then a few photos per post) works.
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { estimateWords, MAX_BATCH_CARDS, TOO_MANY_WORDS, CARD_GIVEN_HINT, CARD_GIVEN_LABEL, cardsWord, type EstimateBasis } from "../../src/modules/cards/batch-words.ts";
import { preparePhoto } from "./photo-prep.ts";
import { createUploader } from "../../src/platform/storage/browser-upload.ts";

export interface CardBatchUploadProps {
  eventId: string;
  basis: EstimateBasis;
  createAction: string;
}

type Phase = "pick" | "sending" | "done" | "stopped";

interface Failure {
  name: string;
  message: string;
}

interface Answer {
  ok?: boolean;
  code?: string;
  message?: string;
  batchId?: string;
  location?: string;
}

async function post(url: string, body: FormData): Promise<{ status: number; answer: Answer }> {
  const res = await fetch(url, { method: "POST", body, headers: { Accept: "application/json" }, credentials: "same-origin", redirect: "manual" });
  // A redirect means the session ended (sign-in): treated as signed out.
  if (res.type === "opaqueredirect") return { status: 401, answer: { ok: false, code: "signed_out" } };
  let answer: Answer = {};
  try {
    answer = (await res.json()) as Answer;
  } catch {
    // A body that is not JSON (a proxy's page) is read as a failure with no words.
  }
  return { status: res.status, answer };
}

const SIGNED_OUT = "You are signed out. Sign in again, then open this batch to upload the rest.";
const NOT_SENT = "This photo could not be sent right now.";

export function CardBatchUpload({ eventId, basis, createAction }: CardBatchUploadProps) {
  const [ready, setReady] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [cardGiven, setCardGiven] = useState(false);
  const [phase, setPhase] = useState<Phase>("pick");
  const [sent, setSent] = useState(0);
  const [failures, setFailures] = useState<Failure[]>([]);
  const [problem, setProblem] = useState("");
  const [batchHref, setBatchHref] = useState<string | null>(null);
  const sending = useRef(false);

  useEffect(() => setReady(true), []);
  // While photos are being sent, leaving the page asks first (the rest can still be added from the batch page).
  useEffect(() => {
    if (phase !== "sending") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [phase]);

  const n = files.length;
  const tooMany = n > MAX_BATCH_CARDS;

  function pick(e: ChangeEvent<HTMLInputElement>) {
    setProblem("");
    setFailures([]);
    setSent(0);
    setPhase("pick");
    setBatchHref(null);
    setFiles(Array.from(e.target.files ?? []));
  }

  async function confirm() {
    if (sending.current || n === 0 || tooMany) return;
    sending.current = true;
    setProblem("");
    setPhase("sending");
    try {
      const start = new FormData();
      start.set("count", String(n));
      const made = await post(createAction, start);
      if (made.status === 401) return stop(SIGNED_OUT);
      if (!made.answer.ok || !made.answer.batchId || !made.answer.location) return stop(made.answer.message ?? NOT_SENT);
      const batchId = made.answer.batchId;
      setBatchHref(made.answer.location);
      const yes = new FormData();
      if (cardGiven) yes.set("cardGiven", "yes");
      const confirmed = await post(`${createAction}/${batchId}/confirm`, yes);
      if (confirmed.status === 401) return stop(SIGNED_OUT);
      if (!confirmed.answer.ok) return stop(confirmed.answer.message ?? NOT_SENT);
      const upload = `/api/captures?batch=${encodeURIComponent(batchId)}&event=${encodeURIComponent(eventId)}`;
      // CR2-R37.1: with S3 each photo goes straight to the bucket and the request carries its key; without it, the photo itself.
      const uploader = createUploader("/api/captures/upload", (u, i) => fetch(u, i));
      let done = 0;
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        if (!f) continue;
        const photo = await preparePhoto(f);
        if (!photo.ok) {
          setFailures((xs) => [...xs, { name: f.name || `Photo ${i + 1}`, message: photo.message }]);
          continue;
        }
        let up = await uploader.upload(photo.blob, { purpose: "card_photo" });
        if (!up.ok && up.reason === "offline") up = await uploader.upload(photo.blob, { purpose: "card_photo" });
        if (!up.ok && up.reason === "signed_out") return stop(SIGNED_OUT);
        if (!up.ok) {
          setFailures((xs) => [...xs, { name: f.name || `Photo ${i + 1}`, message: up.reason === "refused" ? (up.message ?? NOT_SENT) : NOT_SENT }]);
          continue;
        }
        const body = new FormData();
        body.set("index", String(i));
        if (up.key) body.set("imageKey", up.key);
        else body.set("image", photo.blob, f.name || "card.jpg");
        let r = await post(upload, body).catch(() => ({ status: 0, answer: {} as Answer }));
        // A busy or lost answer is tried once more: the same place in the batch is the same card, so a repeat is harmless.
        if (r.status === 0 || r.status === 429 || r.status >= 500) r = await post(upload, body).catch(() => ({ status: 0, answer: {} as Answer }));
        if (r.status === 401) return stop(SIGNED_OUT);
        if (r.answer.ok) {
          done++;
          setSent(done);
        } else {
          setFailures((xs) => [...xs, { name: f.name || `Photo ${i + 1}`, message: r.answer.message ?? NOT_SENT }]);
        }
      }
      setPhase("done");
    } catch {
      stop(NOT_SENT);
    } finally {
      sending.current = false;
    }
  }

  function stop(message: string) {
    setProblem(message);
    setPhase("stopped");
    sending.current = false;
  }

  const simulated = basis.mode !== "live";
  return (
    <section className="card pad stack cb-island" aria-labelledby="cb-pick-h" data-ready={ready ? "true" : undefined}>
      <h2 id="cb-pick-h">Pick the card photos</h2>
      {ready ? null : <p className="small muted">The photo picker needs JavaScript. Without it, use the form below: type the number of cards, then add the photos a few at a time.</p>}
      <div className="field">
        <label htmlFor="cb-files">Card photos (JPEG or PNG, up to {MAX_BATCH_CARDS})</label>
        <input id="cb-files" type="file" multiple accept="image/jpeg,image/png,image/heic,image/heif,.heic,.heif" disabled={!ready || phase === "sending"} onChange={pick} aria-describedby="cb-files-hint" />
        <p id="cb-files-hint" className="small muted">
          Nothing is sent until you confirm the estimate. An iPhone HEIC photo is turned into a JPEG on this device where the browser can read it.
        </p>
      </div>
      {tooMany ? (
        <p role="alert" className="app-error">
          {TOO_MANY_WORDS}
        </p>
      ) : null}
      {n > 0 && !tooMany ? (
        <div className="stack cb-estimate">
          <p className="cb-estimate-words">
            {estimateWords(n, basis)} {simulated ? <span className="sim-tag">Simulated</span> : null}
          </p>
          <div className="cb-given">
            <input id="cb-given" type="checkbox" checked={cardGiven} disabled={phase !== "pick"} onChange={(e) => setCardGiven(e.target.checked)} aria-describedby="cb-given-hint" />
            <label htmlFor="cb-given">{CARD_GIVEN_LABEL}</label>
          </div>
          <p id="cb-given-hint" className="small muted">
            {CARD_GIVEN_HINT}
          </p>
          {phase === "pick" ? (
            <div>
              <button type="button" className="btn primary" onClick={confirm}>
                Confirm and read {cardsWord(n)}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {phase !== "pick" ? (
        <div className="stack cb-progress">
          <progress className="cb-progress-bar" max={n} value={sent} aria-label="Cards uploaded" />
          <p role="status" className="cb-progress-words">
            {phase === "done" ? `Uploaded ${sent} of ${cardsWord(n)}. Each card is read in the background and then waits for your review.` : `Uploaded ${sent} of ${cardsWord(n)}.`}
          </p>
        </div>
      ) : null}
      {problem ? (
        <p role="alert" className="app-error">
          {problem}
        </p>
      ) : null}
      {failures.length > 0 ? (
        <div className="stack">
          <p className="cb-failed-h">{failures.length === 1 ? "1 photo was not added:" : `${failures.length} photos were not added:`}</p>
          <ul className="cb-failed">
            {failures.map((f, i) => (
              <li key={`${i}-${f.name}`}>
                {f.name}: {f.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {batchHref && phase !== "sending" ? (
        <p>
          <a className="btn line" href={batchHref}>
            Open this batch
          </a>
        </p>
      ) : null}
    </section>
  );
}

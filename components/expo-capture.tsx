"use client";
// Expo_Mode capture (task 21.2; AC-R3.1 to AC-R3.4b, AC-R3.7a, AC-R3.7b, AC-R3.10, AC-R33.6, AC-R34.10), restyled to the D6
// layout in CR-01 task 40.1 (CR1-R43.1, CR1-R43.2, CR1-R15.1, OD-T = A). Client component, one hand at 360 px:
//   * top row: "Expo Mode · {event}" and the network pill, which follows navigator.onLine and the online and offline events.
//     In a demo copy a tap on the pill toggles a simulated offline, which keeps every save in the IndexedDB queue;
//   * Step 1 mode chips (Card photo; Badge QR and Voice note are "Coming soon" until phase J);
//   * Step 2 Hot, Warm and Cold (48 px or more); Step 3 the optional note; the capture button (the camera);
//   * the queue card: "Sync now" and one pill per capture, "Queued offline" or "Synced once".
// Still two taps: photo then tag, or tag then photo. The second tap saves the Capture to IndexedDB at once and shows "Saved",
// online or offline. At a college fair (CR-01 task 44.1; AC-R2.3, AC-R3.7a, AC-R38.6, AC-R38.8) the age answer ("Are you 18
// or older?") is a third tap in any order, and the third tap saves. For "Under 18" no agreement or note is taken (only the
// name is kept), the guardian's phone or email may be typed instead, and Voice note stays off.
// A sync loop then sends each waiting Capture to POST /api/captures with its client id, so a repeat is
// harmless. A synced Capture keeps a small record here (no photo) so the queue can show "Synced once".
// Timing (CR1-R43.2): started_at is when this screen opened or the previous capture was saved, saved_at is the save; both go
// through the queue to the server, which keeps only a plausible pair. The button promises "under 10 seconds" only when the
// measured median says so (src/views/capture-timing.ts).
// HEIC (CR1-R15.1): the phone decodes the photo with createImageBitmap and exports a JPEG from a canvas; only when it cannot
// does the page ask for a JPEG photo (src/views/heic.ts). Photos over 10 MB are scaled down in the browser first.
// The Offline_Queue survives a reload and a browser restart; the service worker (/sw.js) keeps this page available offline.
import { useCallback, useEffect, useRef, useState } from "react";
import { systemNow } from "../src/platform/clock/index.ts";
import { toast } from "../src/platform/ui/toast-bus.ts";
import { captureButtonLabel, captureSeconds, parseDeviceTimings, pushDeviceTiming } from "../src/views/capture-timing.ts";
import { HEIC_REFUSED, MAX_PHOTO_BYTES, NOT_A_PHOTO, PHOTO_TOO_LARGE, SCALED_JPEG_QUALITY, canvasSize, classifyPhoto, heicExports, heicOutcome } from "../src/views/heic.ts";

type Tag = "hot" | "warm" | "cold";
type Agreement = "not_asked" | "card_given" | "staff_verbal";
interface Queued {
  id: string;
  eventId: string;
  tag: Tag;
  agreement: Agreement;
  note: string;
  capturedAt: string;
  /** Missing on captures queued before CR-01 task 40.1; they sync with no timing. */
  startedAt?: string | null;
  savedAt?: string | null;
  /** Dropped once the capture has synced. */
  image?: Blob;
  error?: string;
  /** Set when the server stored it; the record stays (without its photo) to show "Synced once". */
  syncedAt?: string;
  /** The server's capture id, for the review page where the note can still be edited. */
  serverId?: string;
  /** College fair only: the age answer (true: 18 or older). Absent elsewhere. */
  adult?: boolean | null;
  /** College fair, under 18 only: the guardian's phone or email, if typed. */
  guardianContact?: string;
}

const AGREEMENTS: { value: Agreement; label: string }[] = [
  { value: "not_asked", label: "Not asked" },
  { value: "card_given", label: "They gave me their card for a follow-up" },
  { value: "staff_verbal", label: "They agreed verbally to updates" },
];
const TAG_LABELS: Record<Tag, string> = { hot: "Hot", warm: "Warm", cold: "Cold" };
const TAGS = Object.keys(TAG_LABELS) as Tag[];
const AGE_QUESTION = "Are you 18 or older?";
const AGE_LABELS = { adult: "18 or older", minor: "Under 18" } as const;
const MINOR_LINE = "Under 18: only the name on the card is kept. No agreement, note or voice note is taken, and a guardian is asked first.";
const MODES: { id: string; label: string; ready: boolean }[] = [
  { id: "card_photo", label: "Card photo", ready: true },
  { id: "badge_qr", label: "Badge QR", ready: false },
  { id: "voice_note", label: "Voice note", ready: false },
];
const DB = "ap-expo";
const STORE = "captures";
const TIMINGS_KEY = "ap-expo-timings";
/** Synced records kept per event to show "Synced once"; older ones are removed from the phone. */
const KEEP_SYNCED = 10;

const SAVED_OFFLINE = "Saved offline on this phone";
const BACK_ONLINE = "Back online. Queued captures synced once";
const SWITCH_ONLINE = "Switch to online first to sync queued captures";
const HEIC_WORKING = "Converting the HEIC photo to JPEG on this phone.";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => {
      db.close();
      resolve(req.result);
    };
    t.onerror = () => reject(t.error);
  });
}
const allQueued = () => tx<Queued[]>("readonly", (s) => s.getAll() as IDBRequest<Queued[]>);
const putQueued = (q: Queued) => tx("readwrite", (s) => s.put(q));
const deleteQueued = (id: string) => tx("readwrite", (s) => s.delete(id));

const newId = (): string => {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
};

const waitingToSync = (q: Queued): boolean => !q.error && !q.syncedAt && q.image instanceof Blob;

function toJpeg(c: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => c.toBlob((b) => resolve(b), "image/jpeg", quality));
}

function draw(bmp: ImageBitmap, size: { width: number; height: number }): HTMLCanvasElement | null {
  const c = document.createElement("canvas");
  c.width = size.width;
  c.height = size.height;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

/** CR1-R15.1: decode the HEIC photo on the phone and export a JPEG (0.9), scaled down when it would pass 10 MB. */
async function heicToJpeg(f: File): Promise<{ ok: true; blob: Blob } | { ok: false; message: string }> {
  let bmp: ImageBitmap | null = null;
  try {
    bmp = await createImageBitmap(f);
  } catch {
    // This browser cannot decode HEIC: ask for a JPEG photo (the only case that does).
  }
  if (!bmp) {
    const r = heicOutcome(false, []);
    return r.ok ? { ok: false, message: HEIC_REFUSED } : r;
  }
  const blobs: (Blob | null)[] = [];
  try {
    for (const plan of heicExports(bmp.width, bmp.height)) {
      const c = draw(bmp, plan);
      const b = c ? await toJpeg(c, plan.quality) : null;
      blobs.push(b);
      if (b && b.size > 0 && b.size <= MAX_PHOTO_BYTES) break;
    }
  } finally {
    bmp.close();
  }
  const r = heicOutcome(true, blobs.map((b) => (b ? b.size : null)));
  if (!r.ok) return r;
  const blob = blobs[r.exportIndex];
  return blob ? { ok: true, blob } : { ok: false, message: PHOTO_TOO_LARGE };
}

/** Scales a JPEG or PNG over 10 MB down to a JPEG in the browser. */
async function fitPhoto(f: File): Promise<Blob> {
  if (f.size <= MAX_PHOTO_BYTES) return f;
  const bmp = await createImageBitmap(f);
  try {
    const c = draw(bmp, canvasSize(bmp.width, bmp.height, true));
    const b = c ? await toJpeg(c, SCALED_JPEG_QUALITY) : null;
    if (!b || b.size > MAX_PHOTO_BYTES) throw new Error("scale failed");
    return b;
  } finally {
    bmp.close();
  }
}

export interface ExpoCaptureProps {
  eventId: string;
  eventName: string;
  /** A demo copy: the network pill can simulate offline (CR1-R43.1). */
  demo: boolean;
  /** The workspace's median over its last 20 timed captures, for a phone with no timing of its own yet (CR1-R43.2). */
  workspaceMedianSeconds: number | null;
  /** A college fair: every capture asks "Are you 18 or older?" (AC-R2.3, AC-R38.6). */
  askAge?: boolean;
}

export function ExpoCapture({ eventId, eventName, demo, workspaceMedianSeconds, askAge = false }: ExpoCaptureProps) {
  const agreeKey = `ap-expo-agree:${eventId}`;
  const [online, setOnline] = useState(true);
  const [simOffline, setSimOffline] = useState(false);
  const [queue, setQueue] = useState<Queued[]>([]);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [agreement, setAgreement] = useState<Agreement>("not_asked");
  const [tag, setTag] = useState<Tag | null>(null);
  const [adult, setAdult] = useState<boolean | null>(null);
  const [guardianContact, setGuardianContact] = useState("");
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState("");
  const [problem, setProblem] = useState("");
  const [working, setWorking] = useState("");
  const [sent, setSent] = useState(0);
  const [timings, setTimings] = useState<number[]>([]);
  const syncing = useRef(false);
  const simOfflineRef = useRef(false);
  const startedAt = useRef<Date>(systemNow());
  const fileRef = useRef<HTMLInputElement>(null);

  const offlineNow = (): boolean => simOfflineRef.current || !navigator.onLine;

  const reload = useCallback(async () => {
    const mine = (await allQueued()).filter((q) => q.eventId === eventId).sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
    // Keep the newest synced records only; their photos are already gone.
    const old = mine.filter((q) => q.syncedAt).slice(KEEP_SYNCED);
    for (const q of old) await deleteQueued(q.id);
    setQueue(mine.filter((q) => !old.includes(q)));
  }, [eventId]);

  /** Sends every waiting capture once. Null when a sync is already running or the phone is (or acts) offline. */
  const sync = useCallback(async (): Promise<{ sent: number; waiting: number } | null> => {
    if (syncing.current || simOfflineRef.current || !navigator.onLine) return null;
    syncing.current = true;
    let count = 0;
    try {
      for (const q of (await allQueued()).filter((x) => x.eventId === eventId && waitingToSync(x))) {
        if (simOfflineRef.current) break;
        const fd = new FormData();
        fd.set("clientCaptureId", q.id);
        fd.set("eventId", q.eventId);
        fd.set("tag", q.tag);
        fd.set("agreement", q.agreement);
        fd.set("note", q.note);
        fd.set("capturedAt", q.capturedAt);
        fd.set("startedAt", q.startedAt ?? "");
        fd.set("savedAt", q.savedAt ?? "");
        fd.set("adult", q.adult === true ? "yes" : q.adult === false ? "no" : "");
        fd.set("guardianContact", q.adult === false ? (q.guardianContact ?? "") : "");
        const image = q.image as Blob;
        fd.set("image", image, image.type === "image/png" ? "card.png" : "card.jpg");
        let res: Response;
        try {
          res = await fetch("/api/captures", { method: "POST", body: fd, credentials: "same-origin" });
        } catch {
          break; // offline again: try later
        }
        const body = (await res.json().catch(() => ({}))) as { ok?: boolean; id?: string; message?: string };
        if (res.ok && body.ok) {
          await putQueued({ ...q, image: undefined, syncedAt: systemNow().toISOString(), ...(typeof body.id === "string" ? { serverId: body.id } : {}) });
          count += 1;
          setSent((n) => n + 1);
        } else if (res.status === 422 || res.status === 413) {
          await putQueued({ ...q, error: body.message ?? "This capture was refused." });
        } else {
          break; // signed out or the server is busy: keep everything and try again later
        }
      }
    } finally {
      syncing.current = false;
      await reload();
    }
    const waiting = (await allQueued()).filter((x) => x.eventId === eventId && waitingToSync(x)).length;
    return { sent: count, waiting };
  }, [eventId, reload]);

  const syncAfterReconnect = useCallback(async () => {
    const r = await sync();
    if (r && r.sent > 0) toast(BACK_ONLINE);
  }, [sync]);

  useEffect(() => {
    const last = localStorage.getItem(agreeKey);
    if (last === "card_given" || last === "staff_verbal" || last === "not_asked") setAgreement(last);
    setTimings(parseDeviceTimings(localStorage.getItem(TIMINGS_KEY)));
    setOnline(navigator.onLine);
    const up = () => {
      setOnline(true);
      void syncAfterReconnect();
    };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    void reload().then(sync);
    const timer = window.setInterval(() => void sync(), 15_000);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js")
        .then(async () => {
          const reg = await navigator.serviceWorker.ready;
          // Keep this page's own scripts and styles so it opens with no network next time.
          const urls = [location.pathname, ...Array.from(document.querySelectorAll("script[src],link[rel=stylesheet]"), (el) => (el as HTMLScriptElement).src || (el as HTMLLinkElement).href)];
          reg.active?.postMessage({ type: "precache", urls });
        })
        .catch(() => undefined);
    }
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
      window.clearInterval(timer);
    };
  }, [agreeKey, reload, sync, syncAfterReconnect]);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  function toggleSimulatedOffline() {
    const next = !simOfflineRef.current;
    simOfflineRef.current = next;
    setSimOffline(next);
    if (!next) void syncAfterReconnect();
  }

  async function syncNow() {
    if (offlineNow()) {
      toast(SWITCH_ONLINE);
      return;
    }
    const r = await sync();
    if (!r) return;
    if (r.sent > 0) toast(`${r.sent} queued ${r.sent === 1 ? "capture" : "captures"} synced once`);
    else if (r.waiting === 0) toast("Nothing is waiting to sync");
    else toast("The queued captures could not be sent right now. They stay on this phone.");
  }

  /** True when the next tap completes the capture: a tag, a photo and, at a college fair, the age answer. */
  const complete = (t: Tag | null, image: Blob | null, a: boolean | null): boolean => t !== null && image !== null && (!askAge || a !== null);

  async function saveCapture(t: Tag, image: Blob, a: boolean | null) {
    const at = systemNow();
    const start = startedAt.current;
    const minor = askAge && a === false;
    const q: Queued = {
      id: newId(),
      eventId,
      tag: t,
      // A minor gets no basis and no note (AC-R38.2): only the name on the card is kept.
      agreement: minor ? "not_asked" : agreement,
      note: minor ? "" : note.trim(),
      capturedAt: at.toISOString(),
      startedAt: start.toISOString(),
      savedAt: at.toISOString(),
      image,
      ...(askAge ? { adult: a, ...(minor && guardianContact.trim() !== "" ? { guardianContact: guardianContact.trim() } : {}) } : {}),
    };
    await putQueued(q);
    // The next capture's clock starts right after this save (CR1-R43.2).
    startedAt.current = systemNow();
    if (!minor) localStorage.setItem(agreeKey, agreement);
    const nextTimings = pushDeviceTiming(timings, captureSeconds(q.startedAt, q.savedAt));
    localStorage.setItem(TIMINGS_KEY, JSON.stringify(nextTimings));
    setTimings(nextTimings);
    const offline = offlineNow();
    setSaved(`Saved: ${TAG_LABELS[t]}. ${offline ? "It will be sent when you are back online." : "Sending now."}`);
    if (offline) toast(SAVED_OFFLINE);
    setPhoto(null);
    setPreview(null);
    setNote("");
    setTag(null);
    // Every visitor is asked again.
    setAdult(null);
    setGuardianContact("");
    if (fileRef.current) fileRef.current.value = "";
    await reload();
    void sync();
  }

  async function onPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    setSaved("");
    setProblem("");
    const input = e.target;
    const f = input.files?.[0];
    if (!f) return;
    const refuse = (message: string) => {
      setWorking("");
      setProblem(message);
      input.value = "";
    };
    const head = new Uint8Array(await f.slice(0, 16).arrayBuffer());
    const kind = classifyPhoto({ type: f.type, name: f.name, head });
    if (kind === "other") return refuse(NOT_A_PHOTO);
    let image: Blob;
    if (kind === "heic") {
      setWorking(HEIC_WORKING);
      const r = await heicToJpeg(f);
      if (!r.ok) return refuse(r.message);
      image = r.blob;
    } else {
      try {
        image = await fitPhoto(f);
      } catch {
        return refuse(PHOTO_TOO_LARGE);
      }
    }
    setWorking("");
    // A tag (and at a college fair the age) chosen first saves at once: the photo is the last tap.
    if (tag && complete(tag, image, adult)) {
      await saveCapture(tag, image, adult);
      return;
    }
    setPhoto(image);
    setPreview(URL.createObjectURL(image));
  }

  function onTag(t: Tag) {
    if (photo && complete(t, photo, adult)) {
      void saveCapture(t, photo, adult);
      return;
    }
    setSaved("");
    // With the photo taken the tag is kept until the age is answered; without it a second tap clears the tag.
    setTag((cur) => (cur === t && !photo ? null : t));
  }

  /** The age answer at a college fair (AC-R38.6): one tap, counted in the three-tap limit. */
  function onAge(a: boolean) {
    if (tag && photo && complete(tag, photo, a)) {
      void saveCapture(tag, photo, a);
      return;
    }
    setSaved("");
    setAdult(a);
  }

  async function saveNote(q: Queued, text: string) {
    await putQueued({ ...q, note: text.slice(0, 1000) });
    await reload();
  }

  const isOnline = online && !simOffline;
  const waiting = queue.filter(waitingToSync).length;
  const status = isOnline
    ? waiting === 0
      ? `Online. Nothing waiting to sync.${sent > 0 ? ` ${sent} sent from this phone.` : ""}`
      : `Online. ${waiting} waiting to sync.`
    : `Offline. ${waiting} waiting to sync. They are kept on this phone and sent when you are back online.`;
  const pillText = isOnline ? "Online" : "Offline: saving on this phone";
  const pillClass = `pill ${isOnline ? "leaf" : "coral"} expo-net`;
  const label = photo ? "Retake the photo" : captureButtonLabel(timings, workspaceMedianSeconds);
  const minorNow = askAge && adult === false;
  const missing = askAge
    ? [tag ? null : "Hot, Warm or Cold", adult === null ? `${AGE_LABELS.adult} or ${AGE_LABELS.minor}` : null, photo ? null : "the photo"].filter((x): x is string => x !== null)
    : [];
  const hint = askAge
    ? missing.length === 3
      ? `Ask "${AGE_QUESTION}", choose Hot, Warm or Cold and take the photo, in any order. The third tap saves.`
      : `Now ${missing.length === 1 ? "tap" : "choose"} ${missing.join(" and ")}${missing.length === 1 ? " and it saves at once." : "."}`
    : photo
      ? "Photo ready. Tap Hot, Warm or Cold to save it."
      : tag
        ? `${TAG_LABELS[tag]} is chosen. Take the photo and it saves at once.`
        : "Choose Hot, Warm or Cold, then take the photo. Or take the photo first.";

  return (
    <div className="expo">
      <div className="expo-top">
        <h1 className="expo-title">Expo Mode · {eventName}</h1>
        {demo ? (
          <button type="button" className={pillClass} onClick={toggleSimulatedOffline} aria-describedby="expo-net-hint">
            {pillText}
          </button>
        ) : (
          <span className={pillClass}>{pillText}</span>
        )}
      </div>
      {demo ? (
        <p id="expo-net-hint" className="expo-sim">
          <span className="sim-tag">Demo copy: tap the network pill to simulate offline</span>
        </p>
      ) : null}

      <section className="card pad tint-bg2 expo-step" aria-labelledby="expo-step1">
        <p id="expo-step1" className="expo-step-label">
          Step 1: choose capture mode
        </p>
        <div className="flex-wrap" role="group" aria-labelledby="expo-step1">
          {MODES.map((m) =>
            // AC-R38.8: no voice note for a minor, whatever the mode's own state.
            m.ready && !(m.id === "voice_note" && minorNow) ? (
              <button key={m.id} type="button" className="chip on" aria-pressed="true">
                {m.label}
              </button>
            ) : (
              <button key={m.id} type="button" className="chip expo-soon" disabled>
                {m.label} <span className="expo-soon-note">{m.id === "voice_note" && minorNow ? "Not for under 18s" : "Coming soon"}</span>
              </button>
            ),
          )}
        </div>
      </section>

      {askAge ? (
        <section className="expo-step" aria-labelledby="expo-age">
          <p id="expo-age" className="expo-step-label">
            Ask: {AGE_QUESTION}
          </p>
          <div className="expo-tags expo-age" role="group" aria-labelledby="expo-age">
            {([true, false] as const).map((a) => (
              <button key={String(a)} type="button" className={`expo-tag${adult === a ? " on" : ""}`} aria-pressed={adult === a} onClick={() => onAge(a)}>
                {a ? AGE_LABELS.adult : AGE_LABELS.minor}
              </button>
            ))}
          </div>
          {minorNow ? <p className="small muted">{MINOR_LINE}</p> : null}
        </section>
      ) : null}

      <section className="expo-step" aria-labelledby="expo-step2">
        <p id="expo-step2" className="expo-step-label">
          Step 2: tag the visitor
        </p>
        <div className="expo-tags" role="group" aria-labelledby="expo-step2">
          {TAGS.map((t) => (
            <button key={t} type="button" className={`expo-tag${tag === t ? " on" : ""}`} aria-pressed={tag === t} onClick={() => onTag(t)}>
              {TAG_LABELS[t]}
            </button>
          ))}
        </div>
      </section>

      {minorNow ? (
        <div className="field expo-step">
          <label htmlFor="expo-guardian" className="expo-step-label">
            Step 3: guardian&apos;s phone or email (optional)
          </label>
          <input
            id="expo-guardian"
            type="text"
            value={guardianContact}
            maxLength={254}
            autoComplete="off"
            placeholder="+91 phone or email the student gives"
            aria-describedby="expo-guardian-hint"
            onChange={(e) => setGuardianContact(e.target.value)}
          />
          <p id="expo-guardian-hint" className="small muted">
            With it, a guardian link is made. The App sends nothing: copy the link from the person page and hand it over.
          </p>
        </div>
      ) : (
        <>
          <fieldset className="expo-agree">
            <legend>How did they agree?</legend>
            {AGREEMENTS.map((a) => (
              <label key={a.value} className="public-tick">
                <input type="radio" name="agreement" value={a.value} checked={agreement === a.value} onChange={() => setAgreement(a.value)} />
                {a.label}
              </label>
            ))}
          </fieldset>

          <div className="field expo-step">
            <label htmlFor="expo-note" className="expo-step-label">
              Step 3: optional quick note
            </label>
            <input id="expo-note" type="text" value={note} maxLength={1000} placeholder="Optional quick note" onChange={(e) => setNote(e.target.value)} />
          </div>
        </>
      )}

      {preview ? <img className="expo-preview" src={preview} alt="The card you just photographed" /> : null}
      <label className="btn primary expo-shutter">
        <span>{label}</span>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/heic,image/heif,image/*" capture="environment" onChange={onPhoto} aria-describedby="expo-photo-hint" />
      </label>
      <p id="expo-photo-hint" className="small muted">
        {working || hint}
      </p>
      {problem ? (
        <p role="alert" className="app-error">
          {problem}
        </p>
      ) : null}
      <p role="status" aria-live="assertive" className="expo-saved">
        {saved}
      </p>

      <section className="card pad tint-bg2 expo-queue" aria-labelledby="expo-queue-h">
        <div className="flex-between">
          <h2 id="expo-queue-h" className="expo-queue-title">
            Offline queue (each capture syncs once)
          </h2>
          <button type="button" className="btn line sm" onClick={() => void syncNow()}>
            Sync now
          </button>
        </div>
        <p className={`expo-status ${isOnline ? "expo-online" : "expo-offline"}`} role="status" aria-live="polite">
          {status}
        </p>
        {queue.length === 0 ? (
          <p className="small muted">Nothing on this phone yet.</p>
        ) : (
          <ul className="expo-queue-list">
            {queue.map((q) => (
              <li key={q.id} className="card pad expo-item">
                <div className="flex-between">
                  <strong className="small">Card photo · {TAG_LABELS[q.tag]}</strong>
                  {q.error ? <span className="pill coral">Refused</span> : q.syncedAt ? <span className="pill leaf">Synced once</span> : <span className="pill sun">Queued offline</span>}
                </div>
                <p className="small muted">{q.adult === false ? AGE_LABELS.minor : AGREEMENTS.find((a) => a.value === q.agreement)?.label}</p>
                {q.error ? (
                  <>
                    <p className="app-error">{q.error}</p>
                    <button type="button" className="btn line sm" onClick={() => void deleteQueued(q.id).then(reload)}>
                      Remove from this phone
                    </button>
                  </>
                ) : q.syncedAt ? (
                  <>
                    {q.note ? <p className="small">Note: {q.note}</p> : null}
                    {q.serverId ? (
                      <a className="small" href={`/captures/${encodeURIComponent(q.serverId)}#capture-note`}>
                        {q.note ? "Edit the note" : "Add a note"}
                      </a>
                    ) : null}
                  </>
                ) : (
                  <div className="field">
                    <label htmlFor={`expo-note-${q.id}`}>Note</label>
                    <input id={`expo-note-${q.id}`} type="text" defaultValue={q.note} maxLength={1000} onBlur={(e) => void saveNote(q, e.target.value)} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="small muted">Each capture is sent once, even when Sync now is tapped again. Photos leave this phone once synced.</p>
      </section>
    </div>
  );
}

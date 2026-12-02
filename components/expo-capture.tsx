"use client";
// Expo_Mode capture (task 21.2; AC-R3.1 to AC-R3.4b, AC-R3.7a, AC-R3.7b, AC-R3.10, AC-R33.6, AC-R34.10). Client component.
// Two taps: the shutter (a camera file input) and a tag. The tag saves the Capture to IndexedDB at once and shows "Saved", online
// or offline; a sync loop then sends each waiting Capture to POST /api/captures with its client id, so a repeat is harmless.
// The Offline_Queue survives a reload and a browser restart; the service worker (/sw.js) keeps this page available offline.
// HEIC photos are refused with a request for JPEG or PNG. Photos over 10 MB are scaled down in the browser first.
import { useCallback, useEffect, useRef, useState } from "react";
import { systemNow } from "../src/platform/clock/index.ts";

type Tag = "hot" | "warm" | "cold";
type Agreement = "not_asked" | "card_given" | "staff_verbal";
interface Queued {
  id: string;
  eventId: string;
  tag: Tag;
  agreement: Agreement;
  note: string;
  capturedAt: string;
  image: Blob;
  error?: string;
}

const AGREEMENTS: { value: Agreement; label: string }[] = [
  { value: "not_asked", label: "Not asked" },
  { value: "card_given", label: "They gave me their card for a follow-up" },
  { value: "staff_verbal", label: "They agreed verbally to updates" },
];
const TAG_LABELS: Record<Tag, string> = { hot: "Hot", warm: "Warm", cold: "Cold" };
const MAX_BYTES = 10 * 1024 * 1024;
const DB = "ap-expo";
const STORE = "captures";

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

async function isHeic(f: File): Promise<boolean> {
  if (/heic|heif/i.test(f.type) || /\.(heic|heif)$/i.test(f.name)) return true;
  const head = new Uint8Array(await f.slice(0, 12).arrayBuffer());
  const brand = String.fromCharCode(...head.slice(4, 12));
  return brand.startsWith("ftyphei") || brand.startsWith("ftypmif") || brand.startsWith("ftyphev");
}

/** Scales a photo over 10 MB down to JPEG in the browser. */
async function fitPhoto(f: File): Promise<Blob> {
  if (f.size <= MAX_BYTES) return f;
  const bmp = await createImageBitmap(f);
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext("2d")?.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("scale failed"))), "image/jpeg", 0.85));
}

export function ExpoCapture({ eventId, eventName }: { eventId: string; eventName: string }) {
  const agreeKey = `ap-expo-agree:${eventId}`;
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState<Queued[]>([]);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [agreement, setAgreement] = useState<Agreement>("not_asked");
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState("");
  const [problem, setProblem] = useState("");
  const [sent, setSent] = useState(0);
  const syncing = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const reload = useCallback(async () => setQueue((await allQueued()).filter((q) => q.eventId === eventId).sort((a, b) => a.capturedAt.localeCompare(b.capturedAt))), [eventId]);

  const sync = useCallback(async () => {
    if (syncing.current || !navigator.onLine) return;
    syncing.current = true;
    try {
      for (const q of (await allQueued()).filter((x) => x.eventId === eventId && !x.error)) {
        const fd = new FormData();
        fd.set("clientCaptureId", q.id);
        fd.set("eventId", q.eventId);
        fd.set("tag", q.tag);
        fd.set("agreement", q.agreement);
        fd.set("note", q.note);
        fd.set("capturedAt", q.capturedAt);
        fd.set("image", q.image, q.image.type === "image/png" ? "card.png" : "card.jpg");
        let res: Response;
        try {
          res = await fetch("/api/captures", { method: "POST", body: fd, credentials: "same-origin" });
        } catch {
          break; // offline again: try later
        }
        const body = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
        if (res.ok && body.ok) {
          await deleteQueued(q.id);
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
  }, [eventId, reload]);

  useEffect(() => {
    const last = localStorage.getItem(agreeKey);
    if (last === "card_given" || last === "staff_verbal" || last === "not_asked") setAgreement(last);
    setOnline(navigator.onLine);
    const up = () => {
      setOnline(true);
      void sync();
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
  }, [agreeKey, reload, sync]);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  async function onPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    setSaved("");
    setProblem("");
    const f = e.target.files?.[0];
    if (!f) return;
    if (await isHeic(f)) {
      setProblem("This photo is in HEIC format, which cannot be read here. Set the camera to JPEG (Most Compatible) and take it again.");
      e.target.value = "";
      return;
    }
    if (!/^image\/(jpeg|png)$/.test(f.type) && f.type !== "") {
      setProblem("Take the photo as a JPEG or PNG.");
      e.target.value = "";
      return;
    }
    const fitted = await fitPhoto(f);
    setPhoto(fitted);
    setPreview(URL.createObjectURL(fitted));
  }

  async function onTag(tag: Tag) {
    if (!photo) return;
    const q: Queued = { id: newId(), eventId, tag, agreement, note: note.trim(), capturedAt: systemNow().toISOString(), image: photo };
    await putQueued(q);
    localStorage.setItem(agreeKey, agreement);
    setSaved(`Saved: ${TAG_LABELS[tag]}. ${navigator.onLine ? "Sending now." : "It will be sent when you are back online."}`);
    setPhoto(null);
    setPreview(null);
    setNote("");
    if (fileRef.current) fileRef.current.value = "";
    await reload();
    void sync();
  }

  async function saveNote(q: Queued, text: string) {
    await putQueued({ ...q, note: text.slice(0, 1000) });
    await reload();
  }

  const waiting = queue.filter((q) => !q.error).length;
  const status = online
    ? waiting === 0
      ? `Online. Nothing waiting to sync.${sent > 0 ? ` ${sent} sent from this phone.` : ""}`
      : `Online. ${waiting} waiting to sync.`
    : `Offline. ${waiting} waiting to sync. They are kept on this phone and sent when you are back online.`;

  return (
    <div className="expo">
      <p className={`expo-status ${online ? "expo-online spark-live" : "expo-offline"}`} role="status" aria-live="polite">
        {status}
      </p>
      <fieldset className="expo-agree">
        <legend>How did they agree?</legend>
        {AGREEMENTS.map((a) => (
          <label key={a.value} className="public-tick">
            <input type="radio" name="agreement" value={a.value} checked={agreement === a.value} onChange={() => setAgreement(a.value)} />
            {a.label}
          </label>
        ))}
      </fieldset>
      <label className="expo-shutter">
        <span>{photo ? "Retake the photo" : "Take a photo of the card"}</span>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/*" capture="environment" onChange={onPhoto} aria-describedby="expo-photo-hint" />
      </label>
      <p id="expo-photo-hint" className="app-muted">
        {photo ? "Photo ready. Tap a tag to save it." : `Booth: ${eventName}. Then tap Hot, Warm or Cold.`}
      </p>
      {preview ? <img className="expo-preview" src={preview} alt="The card you just photographed" /> : null}
      {problem ? (
        <p role="alert" className="app-error">
          {problem}
        </p>
      ) : null}
      <div className="expo-tags" role="group" aria-label="Tag and save">
        {(Object.keys(TAG_LABELS) as Tag[]).map((t) => (
          <button key={t} type="button" className={`expo-tag expo-tag-${t}`} disabled={!photo} onClick={() => void onTag(t)}>
            {TAG_LABELS[t]}
          </button>
        ))}
      </div>
      <label className="expo-note">
        Note (optional)
        <textarea value={note} maxLength={1000} rows={2} onChange={(e) => setNote(e.target.value)} />
      </label>
      <p role="status" aria-live="assertive" className="expo-saved">
        {saved}
      </p>
      {queue.length > 0 ? (
        <section aria-labelledby="expo-queue-h">
          <h2 id="expo-queue-h">On this phone</h2>
          <ul className="app-list">
            {queue.map((q) => (
              <li key={q.id} className="app-card">
                <p>
                  {TAG_LABELS[q.tag]}, {AGREEMENTS.find((a) => a.value === q.agreement)?.label}. {q.error ? "Refused" : "Waiting to sync"}.
                </p>
                {q.error ? (
                  <>
                    <p className="app-error">{q.error}</p>
                    <button type="button" onClick={() => void deleteQueued(q.id).then(reload)}>
                      Remove from this phone
                    </button>
                  </>
                ) : (
                  <label className="expo-note">
                    Note
                    <input defaultValue={q.note} maxLength={1000} onBlur={(e) => void saveNote(q, e.target.value)} />
                  </label>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

"use client";
// Expo_Mode capture (task 21.2; AC-R3.1 to AC-R3.4b, AC-R3.7a, AC-R3.7b, AC-R3.10, AC-R33.6, AC-R34.10), restyled to the D6
// layout in CR-01 task 40.1 (CR1-R43.1, CR1-R43.2, CR1-R15.1, OD-T = A). Client component, one hand at 360 px:
//   * top row: the network pill, which follows navigator.onLine and the online and offline events. Since CR-02 W2-E9 the
//     heading "Expo Mode: {event}" is the page's AppPage h1 (app/capture/[eventId]/page.tsx), drawn compact above this row.
//     In a demo copy a tap on the pill toggles a simulated offline, which keeps every save in the IndexedDB queue;
//   * Step 1 mode chips: Card photo, Badge QR and Voice note (CR-01 tasks 50.2 and 50.3, src/views/expo-modes.ts). A mode that
//     cannot run on this phone or site is disabled with its reason;
//   * Step 2 Hot, Warm and Cold (48 px or more); Step 3 the optional note (or the voice note); the capture button (the camera);
//   * the queue card: "Sync now" and one pill per capture, "Queued offline" or "Synced once".
// Still two taps: photo then tag, or tag then photo. The second tap saves the Capture to IndexedDB at once and shows "Saved",
// online or offline. At a college fair (CR-01 task 44.1; AC-R2.3, AC-R3.7a, AC-R38.6, AC-R38.8) the age answer ("Are you 18
// or older?") is a third tap in any order, and the third tap saves. For "Under 18" no agreement or note is taken (only the
// name is kept), the guardian's phone or email may be typed instead, and Voice note is disabled with its reason.
// Badge QR (original task 47, AC-R3.6): the photo of the badge is decoded on the phone, with the native BarcodeDetector where
// there is one and the jsqr decoder (Apache-2.0, loaded in the background so it is cached for offline use) otherwise. A vCard
// or MECARD (src/modules/cards/badge-qr.ts) is queued as the code's text and no photo is sent; the server parses it again. A
// code with only a link or text, or no code, keeps the photo path and says so.
// Voice note (original task 48.2, AC-R3.3c): the microphone is asked for only when Record is tapped. MediaRecorder records up
// to 60 seconds with a visible countdown, a Stop button and a "Recording" live status; the pulsing dot is a bounded animation
// that the motion levels stop. The recording is queued with the capture (IndexedDB, 5 MB each and 40 MB in all) and sent with
// it; the server turns it into the note and deletes it.
// A sync loop then sends each waiting Capture to POST /api/captures with its client id, so a repeat is
// harmless. A synced Capture keeps a small record here (no photo, recording or badge text) so the queue can show "Synced once".
// Timing (CR1-R43.2): started_at is when this screen opened or the previous capture was saved, saved_at is the save; both go
// through the queue to the server, which keeps only a plausible pair. The button promises "under 10 seconds" only when the
// measured median says so (src/views/capture-timing.ts).
// HEIC (CR1-R15.1): the phone decodes the photo with createImageBitmap and exports a JPEG from a canvas; only when it cannot
// does the page ask for a JPEG photo (src/views/heic.ts). Photos over 10 MB are scaled down in the browser first.
// The Offline_Queue survives a reload and a browser restart; the service worker (/sw.js) keeps this page available offline.
// CR-02 W1-E1 (CR2-R12.1): "Not asked" is no longer preselected. The agreement stays optional and outside the tap limit
// (AC-R3.7b), so the shutter and the tag still save (plus the age at a college fair: at most three taps, AC-R3.7a). A capture
// saved with no answer or with "Not asked" shows "No follow-up will be drafted. Ask now" with a button that shows the event's
// booth QR (the visitor QR) on this screen: one tap away, and on the cached page offline too (src/views/expo-consent.ts).
// CR-02 W1-E3 (CR2-R12.3): a sync that answers 401 (or is sent to /signin) shows "Sign in again to sync N cards" with a
// sign-in link back to this page; a 503 or any other busy answer shows "Will retry". The queue keeps every capture with its
// photo and recording in both cases (src/views/expo-sync.ts).
// CR-02 W2-E7 (CR2-R23.1): "Ask now" also offers "Show a QR linked to this card": a full-screen dialog
// (components/expo/handshake-qr.tsx) with a single-use, 30-minute QR for /c/e/<event>?capture=<token>, made once the capture
// has synced (offline it shows the booth QR and says the answer is not linked). The visitor answers on their own phone and the
// card gains their receipt and draft. The booth QR stays one tap away, inline and in the dialog.
import { useCallback, useEffect, useRef, useState } from "react";
import { systemNow } from "../src/platform/clock/index.ts";
import { toast } from "../src/platform/ui/toast-bus.ts";
import { captureButtonLabel, captureSeconds, parseDeviceTimings, pushDeviceTiming } from "../src/views/capture-timing.ts";
import { NOT_A_PHOTO, PHOTO_TOO_LARGE, classifyPhoto } from "../src/views/heic.ts";
import { draw, fitPhoto, heicToJpeg, preparePhoto, stitchSides } from "./expo/photo-prep.ts";
import { BACK_WORDS, offersBack } from "../src/views/expo-sides.ts";
import { BADGE_FALLBACK_WORDS, parseBadgeQr, type BadgeContact } from "../src/modules/cards/badge-qr.ts";
import { MAX_VOICE_SECONDS } from "../src/modules/capture/voice-note.ts";
import { createUploader } from "../src/platform/storage/browser-upload.ts";
import { AGREEMENT_CHOICES, ASK_NOW, HIDE_VISITOR_QR, NO_VISITOR_QR, SHOW_VISITOR_QR, VISITOR_QR_LABEL, VISITOR_QR_NOTE, agreementHint, asksNow, nextCaptureState, storedAgreement, type Agreement } from "../src/views/expo-consent.ts";
import { SYNC_RETRY_SECONDS, syncAnswerKind, syncBanner } from "../src/views/expo-sync.ts";
import { BoothQrImage } from "./booth-qr-image.tsx";
import { HandshakeQr } from "./expo/handshake-qr.tsx";
import { SHOW_HANDSHAKE_QR } from "../src/views/expo-handshake.ts";
import {
  MIC_FAILED,
  MODE_LABELS,
  VOICE_NO_RECORDER,
  activeMode,
  audioFileName,
  audioFits,
  captureHint,
  countdownText,
  modeChips,
  micRefusal,
  qrCanvasSize,
  recorderMime,
  secondsLeft,
  secondsText,
  shutterLabel,
  type CaptureMode,
  type DeviceSupport,
} from "../src/views/expo-modes.ts";

type Tag = "hot" | "warm" | "cold";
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
  /** Dropped once the capture has synced. Absent for a badge capture, whose details come from its code. */
  image?: Blob;
  /** 2 when the photo holds the back of the card under its front (CR2-R43.1). */
  sides?: 2;
  /** Badge QR: the text of the badge's QR code (a vCard or MECARD). Dropped once synced. */
  badge?: string;
  /** Voice note: the recording and its length. Dropped once synced. */
  audio?: Blob;
  audioMs?: number;
  /** The mode the capture was taken in; absent on captures queued before CR-01 phase J (Card photo). */
  mode?: CaptureMode;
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

/** What the capture button has taken: a photo, or a badge QR that held a contact card. */
// CR2-R43.1: `sides` 2 when the image holds the back of the card under its front (components/expo/photo-prep.ts stitchSides).
type Shot = { kind: "photo"; image: Blob; sides?: 2 } | { kind: "badge"; text: string; contact: BadgeContact };

interface Recorder {
  recorder: MediaRecorder;
  stream: MediaStream;
  chunks: Blob[];
  started: number;
  timer: number;
}

const AGREEMENTS = AGREEMENT_CHOICES;
const TAG_LABELS: Record<Tag, string> = { hot: "Hot", warm: "Warm", cold: "Cold" };
const TAGS = Object.keys(TAG_LABELS) as Tag[];
const AGE_QUESTION = "Are you 18 or older?";
const AGE_LABELS = { adult: "18 or older", minor: "Under 18" } as const;
const MINOR_LINE = "Under 18: only the name on the card is kept. No agreement, note or voice note is taken, and a guardian is asked first.";
const DB = "ap-expo";
const STORE = "captures";
const TIMINGS_KEY = "ap-expo-timings";
/** Synced records kept per event to show "Synced once"; older ones are removed from the phone. */
const KEEP_SYNCED = 10;

const SAVED_OFFLINE = "Saved offline on this phone";
const BACK_ONLINE = "Back online. Queued captures synced once";
const SWITCH_ONLINE = "Switch to online first to sync queued captures";
const HEIC_WORKING = "Converting the HEIC photo to JPEG on this phone.";
const QR_WORKING = "Reading the badge QR on this phone.";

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

const waitingToSync = (q: Queued): boolean => !q.error && !q.syncedAt && (q.image instanceof Blob || typeof q.badge === "string");

// ---------- QR reading on the phone ----------

interface NativeBarcodeDetector {
  detect(source: ImageBitmap): Promise<{ rawValue?: unknown }[]>;
}
interface NativeBarcodeDetectorClass {
  new (opts: { formats: string[] }): NativeBarcodeDetector;
  getSupportedFormats?(): Promise<string[]>;
}
const nativeDetector = (): NativeBarcodeDetectorClass | undefined => (globalThis as { BarcodeDetector?: NativeBarcodeDetectorClass }).BarcodeDetector;

/** The jsqr decoder, loaded once. Fetched in the background when the page opens, so the service worker keeps it for offline use. */
let jsqr: Promise<typeof import("jsqr").default> | null = null;
const loadJsqr = () => (jsqr ??= import("jsqr").then((m) => m.default));

/** Reads one QR code from a photo on the phone, or null when none is found or the photo cannot be decoded here. */
async function readQr(f: Blob): Promise<string | null> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(f);
  } catch {
    return null; // for example a HEIC photo this browser cannot decode: the photo path handles it
  }
  try {
    const Native = nativeDetector();
    if (Native) {
      try {
        const formats = Native.getSupportedFormats ? await Native.getSupportedFormats() : ["qr_code"];
        if (formats.includes("qr_code")) {
          const found = (await new Native({ formats: ["qr_code"] }).detect(bmp)).find((c) => typeof c.rawValue === "string" && c.rawValue !== "");
          if (found) return found.rawValue as string;
        }
      } catch {
        // The native detector failed on this photo: try the decoder below.
      }
    }
    const size = qrCanvasSize(bmp.width, bmp.height);
    const c = draw(bmp, size);
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return null;
    const pixels = ctx.getImageData(0, 0, c.width, c.height);
    const decode = await loadJsqr();
    return decode(pixels.data, pixels.width, pixels.height, { inversionAttempts: "attemptBoth" })?.data ?? null;
  } finally {
    bmp.close();
  }
}

/** What this browser can do, read after hydration. */
function readSupport(): DeviceSupport {
  const canvas = typeof createImageBitmap === "function" && typeof document !== "undefined" && !!document.createElement("canvas").getContext;
  return {
    recorder: typeof MediaRecorder !== "undefined" && typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function",
    qr: canvas || nativeDetector() !== undefined,
  };
}

export interface ExpoCaptureProps {
  eventId: string;
  /** The event's name. The page's AppPage heading shows it since CR-02 W2-E9; kept so callers need not change. */
  eventName?: string;
  /** A demo copy: the network pill can simulate offline (CR1-R43.1). */
  demo: boolean;
  /** The workspace's median over its last 20 timed captures, for a phone with no timing of its own yet (CR1-R43.2). */
  workspaceMedianSeconds: number | null;
  /** A college fair: every capture asks "Are you 18 or older?" (AC-R2.3, AC-R38.6). */
  askAge?: boolean;
  /** The site can turn voice notes into text (voiceNotesAvailable in src/platform/ports/index.ts). */
  voiceNotes?: boolean;
  /** The event's booth QR (the visitor QR), shown after a not-asked save (CR2-R12.1); null when it could not be drawn. */
  visitorQr?: { url: string; size: number; path: string } | null;
}

export function ExpoCapture({ eventId, demo, workspaceMedianSeconds, askAge = false, voiceNotes = false, visitorQr = null }: ExpoCaptureProps) {
  const agreeKey = `ap-expo-agree:${eventId}`;
  const [online, setOnline] = useState(true);
  const [simOffline, setSimOffline] = useState(false);
  const [queue, setQueue] = useState<Queued[]>([]);
  const [shot, setShot] = useState<Shot | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  // CR2-R12.1: nothing is chosen until staff choose (or chose earlier at this event on this phone).
  const [agreement, setAgreement] = useState<Agreement | null>(null);
  // After a not-asked save: "No follow-up will be drafted. Ask now", and whether the visitor QR is open.
  const [askNow, setAskNow] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  // CR2-R23.1: the client id of the capture "Ask now" is for, and whether its handshake QR dialog is open.
  const [askFor, setAskFor] = useState<string | null>(null);
  const [handshakeOpen, setHandshakeOpen] = useState(false);
  // Why the last sync stopped with captures still waiting (CR2-R12.3), and how many wait.
  const [stopped, setStopped] = useState<"signed_out" | "busy" | null>(null);
  const [tag, setTag] = useState<Tag | null>(null);
  const [adult, setAdult] = useState<boolean | null>(null);
  const [guardianContact, setGuardianContact] = useState("");
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState("");
  const [problem, setProblem] = useState("");
  // Set once the island has hydrated, so a test can wait for the handlers before it picks a file (data-ready on the root).
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState("");
  const [sent, setSent] = useState(0);
  const [timings, setTimings] = useState<number[]>([]);
  const [selected, setSelected] = useState<CaptureMode>("card_photo");
  const [support, setSupport] = useState<DeviceSupport | null>(null);
  const [recording, setRecording] = useState(false);
  const [left, setLeft] = useState(MAX_VOICE_SECONDS);
  const [voice, setVoice] = useState<{ blob: Blob; ms: number } | null>(null);
  const [micProblem, setMicProblem] = useState("");
  const syncing = useRef(false);
  const simOfflineRef = useRef(false);
  const startedAt = useRef<Date>(systemNow());
  const fileRef = useRef<HTMLInputElement>(null);
  const backRef = useRef<HTMLInputElement>(null);
  const recRef = useRef<Recorder | null>(null);
  // CR2-R37.1: with S3 the photo and the recording go straight to the bucket and the capture carries their keys; without it
  // (the ticket route answers not_direct) the files go with the capture as before.
  const uploader = useRef(createUploader("/api/captures/upload", (u, i) => fetch(u, i)));

  const offlineNow = (): boolean => simOfflineRef.current || !navigator.onLine;
  const minorNow = askAge && adult === false;
  const modeInput = { selected, minor: minorNow, support, voiceOffered: voiceNotes };
  const mode = activeMode(modeInput);
  const chips = modeChips(modeInput);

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
        // A badge capture sends the code's text instead of the photo (AC-R3.6).
        const photo = typeof q.badge === "string" ? null : q.image instanceof Blob ? q.image : null;
        // AC-R38.8: never a voice note for a minor, whatever was queued.
        const recording = q.audio instanceof Blob && q.adult !== false ? q.audio : null;
        const imageUp = photo ? await uploader.current.upload(photo, { purpose: "card_photo" }) : null;
        const audioUp = recording && (!imageUp || imageUp.ok) ? await uploader.current.upload(recording, { purpose: "voice_note" }) : null;
        const failed = [imageUp, audioUp].find((x) => x && !x.ok);
        if (failed && !failed.ok) {
          if (failed.reason === "offline") break; // try later
          if (failed.reason === "signed_out") {
            setStopped("signed_out");
            break;
          }
          await putQueued({ ...q, error: (failed.reason === "refused" ? failed.message : undefined) ?? "This capture was refused. Take the photo or the recording again." });
          continue;
        }
        if (typeof q.badge === "string") fd.set("badgeText", q.badge);
        else if (imageUp?.ok && imageUp.key) fd.set("imageKey", imageUp.key);
        else if (photo) fd.set("image", photo, photo.type === "image/png" ? "card.png" : "card.jpg");
        // CR2-R43.1: the photo holds both sides of the card.
        if (photo && q.sides === 2) fd.set("sides", "2");
        if (audioUp?.ok && audioUp.key) fd.set("audioKey", audioUp.key);
        else if (recording) fd.set("audio", recording, audioFileName(recording.type));
        let res: Response;
        try {
          // A missing cookie is answered with a redirect to /signin: kept manual, so it reads as signed out (CR2-R12.3).
          res = await fetch("/api/captures", { method: "POST", body: fd, credentials: "same-origin", redirect: "manual" });
        } catch {
          break; // offline again: try later
        }
        const body = (await res.json().catch(() => ({}))) as { ok?: boolean; id?: string; message?: string };
        const kind = syncAnswerKind({ status: res.status, type: res.type, redirected: res.redirected, url: res.url, bodyOk: body.ok === true });
        if (kind === "stored") {
          // The photo, the recording and the badge text leave the phone once the server has them.
          await putQueued({ ...q, image: undefined, audio: undefined, badge: undefined, syncedAt: systemNow().toISOString(), ...(typeof body.id === "string" ? { serverId: body.id } : {}) });
          count += 1;
          setSent((n) => n + 1);
          setStopped(null);
        } else if (kind === "refused") {
          await putQueued({ ...q, error: body.message ?? "This capture was refused." });
        } else {
          // Signed out or the server is busy: keep everything, say so, and try again later (CR2-R12.3).
          setStopped(kind);
          break;
        }
      }
    } finally {
      syncing.current = false;
      await reload();
    }
    const waiting = (await allQueued()).filter((x) => x.eventId === eventId && waitingToSync(x)).length;
    if (waiting === 0) setStopped(null);
    return { sent: count, waiting };
  }, [eventId, reload]);

  const syncAfterReconnect = useCallback(async () => {
    const r = await sync();
    if (r && r.sent > 0) toast(BACK_ONLINE);
  }, [sync]);

  useEffect(() => {
    // CR2-R12.6 (W5-01): nothing is chosen for a new capture, and an answer an older version kept on this phone is forgotten.
    setAgreement(null);
    localStorage.removeItem(agreeKey);
    setTimings(parseDeviceTimings(localStorage.getItem(TIMINGS_KEY)));
    setOnline(navigator.onLine);
    const found = readSupport();
    setSupport(found);
    // Fetch the QR decoder now, while online, so the service worker has it when the network drops.
    if (found.qr && !nativeDetector()) void loadJsqr().catch(() => undefined);
    const up = () => {
      setOnline(true);
      void syncAfterReconnect();
    };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    void reload().then(sync);
    const timer = window.setInterval(() => void sync(), SYNC_RETRY_SECONDS * 1000);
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

  /** Stops the microphone; with `keep` false the recording is thrown away. */
  const endRecording = useCallback((keep: boolean) => {
    const r = recRef.current;
    if (!r) return;
    if (!keep) r.recorder.ondataavailable = null;
    if (!keep) r.recorder.onstop = () => r.stream.getTracks().forEach((t) => t.stop());
    window.clearInterval(r.timer);
    if (r.recorder.state !== "inactive") r.recorder.stop();
    else r.stream.getTracks().forEach((t) => t.stop());
    if (!keep) {
      recRef.current = null;
      setRecording(false);
    }
  }, []);

  // Leaving the page stops the microphone.
  useEffect(() => () => endRecording(false), [endRecording]);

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

  function clearShot() {
    setShot(null);
    setPreview(null);
    setNotice("");
    if (fileRef.current) fileRef.current.value = "";
    if (backRef.current) backRef.current.value = "";
  }

  /** CR2-R43.1: the back of the card, put under the front in one photo on this phone; the tag still saves the capture. */
  async function onBack(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const f = input.files?.[0];
    const front = shot;
    if (!f || !front || front.kind !== "photo" || front.sides === 2) return;
    setProblem("");
    setNotice("");
    setWorking(BACK_WORDS.working);
    const back = await preparePhoto(f);
    if (!back.ok) {
      setWorking("");
      setProblem(back.message);
      input.value = "";
      return;
    }
    try {
      const both = await stitchSides(front.image, back.blob);
      setShot({ kind: "photo", image: both, sides: 2 });
      setPreview(URL.createObjectURL(both));
      setNotice(BACK_WORDS.added);
    } catch {
      setProblem(BACK_WORDS.failed);
    }
    setWorking("");
    input.value = "";
  }

  function chooseMode(m: CaptureMode) {
    if (m === selected) return;
    // A badge reading belongs to Badge QR mode; a recording belongs to Voice note mode.
    if (shot?.kind === "badge") clearShot();
    if (m !== "voice_note") {
      endRecording(false);
      setVoice(null);
      setMicProblem("");
    }
    setSaved("");
    setProblem("");
    setNotice("");
    setSelected(m);
  }

  /** True when the next tap completes the capture: a tag, a photo or badge and, at a college fair, the age answer. */
  const complete = (t: Tag | null, s: Shot | null, a: boolean | null): boolean => t !== null && s !== null && (!askAge || a !== null);

  async function saveCapture(t: Tag, s: Shot, a: boolean | null) {
    const at = systemNow();
    const start = startedAt.current;
    const minor = askAge && a === false;
    // AC-R38.8: a minor's capture never carries a voice note.
    const audio = !minor && mode === "voice_note" && voice ? voice : null;
    const q: Queued = {
      id: newId(),
      eventId,
      tag: t,
      // A minor gets no basis and no note (AC-R38.2): only the name on the card is kept. No answer is stored as not asked.
      agreement: storedAgreement(agreement, minor),
      note: minor ? "" : note.trim(),
      capturedAt: at.toISOString(),
      startedAt: start.toISOString(),
      savedAt: at.toISOString(),
      // A badge that held no contact card is read from its photo, like a card photo.
      mode: s.kind === "badge" ? "badge_qr" : mode === "badge_qr" ? "card_photo" : mode,
      ...(s.kind === "badge" ? { badge: s.text } : { image: s.image, ...(s.sides === 2 ? { sides: 2 as const } : {}) }),
      ...(audio ? { audio: audio.blob, audioMs: audio.ms } : {}),
      ...(askAge ? { adult: a, ...(minor && guardianContact.trim() !== "" ? { guardianContact: guardianContact.trim() } : {}) } : {}),
    };
    await putQueued(q);
    // The next capture's clock starts right after this save (CR1-R43.2).
    startedAt.current = systemNow();
    // CR2-R12.1: a not-asked save is never silent; the visitor QR is one tap away.
    setAskNow(asksNow(agreement, minor));
    setQrOpen(false);
    setHandshakeOpen(false);
    setAskFor(asksNow(agreement, minor) ? q.id : null);
    const nextTimings = pushDeviceTiming(timings, captureSeconds(q.startedAt, q.savedAt));
    localStorage.setItem(TIMINGS_KEY, JSON.stringify(nextTimings));
    setTimings(nextTimings);
    const offline = offlineNow();
    setSaved(`Saved: ${TAG_LABELS[t]}${audio ? ", with a voice note" : ""}. ${offline ? "It will be sent when you are back online." : "Sending now."}`);
    if (offline) toast(SAVED_OFFLINE);
    clearShot();
    setVoice(null);
    // Every visitor is asked again, the agreement included (CR2-R12.6): nothing from this visitor carries over.
    const next = nextCaptureState();
    setAgreement(next.agreement);
    setAdult(next.adult);
    setGuardianContact(next.guardianContact);
    setNote(next.note);
    setTag(next.tag);
    await reload();
    void sync();
  }

  /** The tag (and at a college fair the age) chosen first saves at once: the shot is the last tap. */
  async function takeShot(s: Shot) {
    setWorking("");
    if (tag && complete(tag, s, adult)) {
      await saveCapture(tag, s, adult);
      return;
    }
    setShot(s);
    setPreview(s.kind === "photo" ? URL.createObjectURL(s.image) : null);
  }

  async function onPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    setSaved("");
    setProblem("");
    setNotice("");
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
    if (mode === "badge_qr") {
      // AC-R3.6: a vCard or MECARD in the code gives the details; anything else keeps the photo path.
      setWorking(QR_WORKING);
      const text = await readQr(f).catch(() => null);
      const reading = text === null ? null : parseBadgeQr(text);
      if (text !== null && reading?.kind === "contact") {
        await takeShot({ kind: "badge", text, contact: reading.contact });
        return;
      }
      setWorking("");
      setNotice(reading && reading.kind !== "contact" ? BADGE_FALLBACK_WORDS[reading.kind] : BADGE_FALLBACK_WORDS.none);
    }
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
    await takeShot({ kind: "photo", image });
  }

  function onTag(t: Tag) {
    if (shot && complete(t, shot, adult)) {
      void saveCapture(t, shot, adult);
      return;
    }
    setSaved("");
    // With the shot taken the tag is kept until the age is answered; without it a second tap clears the tag.
    setTag((cur) => (cur === t && !shot ? null : t));
  }

  /** The age answer at a college fair (AC-R38.6): one tap, counted in the three-tap limit. */
  function onAge(a: boolean) {
    if (a === false) {
      // AC-R38.8: no voice note for a minor, so a recording made for this visitor is thrown away.
      endRecording(false);
      setVoice(null);
      setMicProblem("");
    }
    if (tag && shot && complete(tag, shot, a)) {
      void saveCapture(tag, shot, a);
      return;
    }
    setSaved("");
    setAdult(a);
  }

  async function startRecording() {
    setMicProblem("");
    setSaved("");
    if (recRef.current) return;
    if (!readSupport().recorder) {
      setMicProblem(VOICE_NO_RECORDER);
      return;
    }
    let stream: MediaStream;
    try {
      // The permission request happens here, on the tap, and nowhere else.
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setMicProblem(micRefusal(err instanceof Error ? err.name : ""));
      return;
    }
    const mime = recorderMime((t) => MediaRecorder.isTypeSupported(t));
    let recorder: MediaRecorder;
    try {
      recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      setMicProblem(MIC_FAILED);
      return;
    }
    const chunks: Blob[] = [];
    const started = performance.now();
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      recRef.current = null;
      setRecording(false);
      const ms = Math.min(MAX_VOICE_SECONDS * 1000, performance.now() - started);
      void keepRecording(new Blob(chunks, { type: recorder.mimeType || mime || "audio/webm" }), ms);
    };
    const timer = window.setInterval(() => {
      const elapsed = performance.now() - started;
      setLeft(secondsLeft(elapsed));
      // AC-R3.3c: a voice note is at most 60 seconds; the recorder stops itself.
      if (elapsed >= MAX_VOICE_SECONDS * 1000 && recorder.state !== "inactive") {
        window.clearInterval(timer);
        recorder.stop();
      }
    }, 250);
    recRef.current = { recorder, stream, chunks, started, timer };
    setLeft(MAX_VOICE_SECONDS);
    setVoice(null);
    recorder.start(1000);
    setRecording(true);
  }

  async function keepRecording(blob: Blob, ms: number) {
    const queuedBytes = (await allQueued()).reduce((n, q) => n + (q.audio instanceof Blob && !q.syncedAt ? q.audio.size : 0), 0);
    const fits = audioFits(queuedBytes, blob.size);
    if (!fits.ok) {
      setMicProblem(fits.message);
      return;
    }
    setVoice({ blob, ms });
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
  const banner = isOnline ? syncBanner(stopped, waiting, eventId) : null;
  const pillText = isOnline ? "Online" : "Offline: saving on this phone";
  const pillClass = `pill ${isOnline ? "leaf" : "coral"} expo-net`;
  const label = shutterLabel(mode, shot?.kind ?? null, captureButtonLabel(timings, workspaceMedianSeconds));
  const hint = captureHint({ mode, askAge, tag, tagLabel: tag ? TAG_LABELS[tag] : null, shot: shot?.kind ?? null, adult, recording, ageQuestion: AGE_QUESTION, ageLabels: AGE_LABELS });
  const reasons = chips.filter((c) => c.reason !== null);
  const badgeShot = shot?.kind === "badge" ? shot.contact : null;
  const asked = askFor ? (queue.find((q) => q.id === askFor) ?? null) : null;

  return (
    <div className="expo" data-ready={ready ? "true" : undefined}>
      {/* The page's AppPage h1 names the mode and the event (CR2-R32.1); this row keeps the network pill under it. */}
      <div className="expo-top">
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
          {chips.map((m) =>
            m.ready ? (
              <button key={m.id} type="button" className={`chip${m.pressed ? " on" : ""}`} aria-pressed={m.pressed} disabled={recording && m.id !== "voice_note"} onClick={() => chooseMode(m.id)}>
                {m.label}
              </button>
            ) : (
              <button key={m.id} type="button" className="chip expo-soon" disabled aria-describedby={`expo-mode-why-${m.id}`}>
                {m.label} <span className="expo-soon-note">{m.note}</span>
              </button>
            ),
          )}
        </div>
        {reasons.map((m) => (
          <p key={m.id} id={`expo-mode-why-${m.id}`} className="small muted expo-mode-why">
            {m.reason}
          </p>
        ))}
      </section>

      {askAge ? (
        <section className="expo-step" aria-labelledby="expo-age">
          <p id="expo-age" className="expo-step-label">
            Ask: {AGE_QUESTION}
          </p>
          <div className="expo-tags expo-age" role="group" aria-labelledby="expo-age">
            {([true, false] as const).map((a) => (
              <button key={String(a)} type="button" className={`expo-tag${adult === a ? " on" : ""}`} aria-pressed={adult === a} disabled={recording} onClick={() => onAge(a)}>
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
            <button key={t} type="button" className={`expo-tag${tag === t ? " on" : ""}`} aria-pressed={tag === t} disabled={recording} onClick={() => onTag(t)}>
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
          <fieldset className="expo-agree" aria-describedby="expo-agree-hint">
            <legend>How did they agree?</legend>
            {AGREEMENTS.map((a) => (
              <label key={a.value} className="public-tick">
                <input type="radio" name="agreement" value={a.value} checked={agreement === a.value} onChange={() => setAgreement(a.value)} />
                {a.label}
              </label>
            ))}
            <p id="expo-agree-hint" className="small muted expo-agree-hint">
              {agreementHint(agreement)}
            </p>
          </fieldset>

          {mode === "voice_note" ? (
            <section className="expo-step expo-voice" aria-labelledby="expo-voice-h">
              <p id="expo-voice-h" className="expo-step-label">
                Step 3: voice note (optional, up to {MAX_VOICE_SECONDS} seconds)
              </p>
              {/* One live region that stays mounted, so "Recording" and "Voice note ready" are announced when they appear. */}
              <p className="expo-rec-status" role="status" aria-live="polite">
                {recording ? (
                  <>
                    <span className="expo-rec-dot" aria-hidden="true" /> Recording
                  </>
                ) : voice ? (
                  `Voice note ready: ${secondsText(voice.ms)}. It is sent with this capture, turned into text, and then deleted.`
                ) : null}
              </p>
              {recording ? (
                <div className="expo-rec">
                  <p className="expo-rec-left" role="timer">
                    {countdownText(left)}
                  </p>
                  <button type="button" className="btn primary expo-rec-stop" onClick={() => endRecording(true)}>
                    Stop recording
                  </button>
                </div>
              ) : voice ? (
                <div className="expo-rec">
                  <div className="flex-wrap">
                    <button type="button" className="btn line sm" onClick={() => void startRecording()}>
                      Record again
                    </button>
                    <button type="button" className="btn line sm" onClick={() => setVoice(null)}>
                      Remove voice note
                    </button>
                  </div>
                </div>
              ) : (
                <button type="button" className="btn line expo-rec-start" onClick={() => void startRecording()} aria-describedby="expo-voice-hint">
                  Record a voice note
                </button>
              )}
              <p id="expo-voice-hint" className="small muted">
                The phone asks for the microphone only when you tap Record. The recording is deleted once it is turned into text.
              </p>
              {micProblem ? (
                <p role="alert" className="app-error">
                  {micProblem}
                </p>
              ) : null}
            </section>
          ) : (
            <div className="field expo-step">
              <label htmlFor="expo-note" className="expo-step-label">
                Step 3: optional quick note
              </label>
              <input id="expo-note" type="text" value={note} maxLength={1000} placeholder="Optional quick note" onChange={(e) => setNote(e.target.value)} />
            </div>
          )}
        </>
      )}

      {preview ? <img className="expo-preview" src={preview} alt={mode === "badge_qr" ? "The badge you just photographed" : "The card you just photographed"} /> : null}
      {badgeShot ? (
        <div className="card pad expo-badge">
          <p className="small">
            <strong>From the badge QR</strong>
          </p>
          <p className="small">{[badgeShot.name, badgeShot.organisation].filter((x) => x !== null).join(" · ") || "A contact card"}</p>
        </div>
      ) : null}
      <label className="btn primary expo-shutter">
        <span>{label}</span>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/heic,image/heif,image/*" capture="environment" disabled={recording} onChange={onPhoto} aria-describedby="expo-photo-hint" />
      </label>
      <p id="expo-photo-hint" className="small muted">
        {working || hint}
      </p>
      {offersBack(shot) ? (
        <div className="btn line expo-back">
          <label htmlFor="expo-back-photo">
            <span>{BACK_WORDS.button}</span>
          </label>
          <input ref={backRef} id="expo-back-photo" type="file" accept="image/jpeg,image/png,image/heic,image/heif,image/*" capture="environment" disabled={recording} onChange={onBack} aria-describedby="expo-back-hint" />
        </div>
      ) : null}
      {offersBack(shot) ? (
        <p id="expo-back-hint" className="small muted">
          {BACK_WORDS.hint}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="small expo-notice">
          {notice}
        </p>
      ) : null}
      {problem ? (
        <p role="alert" className="app-error">
          {problem}
        </p>
      ) : null}
      <p role="status" aria-live="assertive" className="expo-saved">
        {saved}
      </p>
      {askNow && saved ? (
        <section className="card pad expo-ask" aria-labelledby="expo-ask-h">
          <p id="expo-ask-h" className="expo-ask-line">
            {ASK_NOW}
          </p>
          {askFor ? (
            <button type="button" className="btn primary expo-ask-handshake" aria-haspopup="dialog" onClick={() => setHandshakeOpen(true)}>
              {SHOW_HANDSHAKE_QR}
            </button>
          ) : null}
          <button type="button" className="btn line expo-ask-toggle" aria-expanded={qrOpen} aria-controls="expo-ask-qr" onClick={() => setQrOpen((o) => !o)}>
            {qrOpen ? HIDE_VISITOR_QR : SHOW_VISITOR_QR}
          </button>
          <div id="expo-ask-qr" className="expo-ask-qr" hidden={!qrOpen}>
            {visitorQr ? (
              <figure className="standee-qr expo-ask-figure">
                <BoothQrImage className="standee-qr-img expo-ask-img" size={visitorQr.size} path={visitorQr.path} label={VISITOR_QR_LABEL} />
                <figcaption className="standee-note">{VISITOR_QR_NOTE}</figcaption>
                <p className="standee-path">{visitorQr.url}</p>
              </figure>
            ) : (
              <p className="small">{NO_VISITOR_QR}</p>
            )}
          </div>
        </section>
      ) : null}

      {askFor ? (
        <HandshakeQr
          key={askFor}
          open={handshakeOpen}
          onClose={() => setHandshakeOpen(false)}
          clientCaptureId={askFor}
          synced={Boolean(asked?.syncedAt)}
          refusedOnSync={Boolean(asked?.error)}
          online={isOnline}
          serverId={asked?.serverId ?? null}
          boothQr={visitorQr}
        />
      ) : null}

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
        {/* CR2-R12.3: why the queue is not moving, and what to do. Mounted always, so the change is announced. */}
        <div className="expo-sync-banner-slot" role="status" aria-live="polite">
          {banner ? (
            <p className={`expo-sync-banner expo-sync-${banner.kind}`}>
              {banner.text}
              {banner.link ? (
                <>
                  {" "}
                  <a href={banner.link.href}>{banner.link.label}</a>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
        {queue.length === 0 ? (
          <p className="small muted">Nothing on this phone yet.</p>
        ) : (
          <ul className="expo-queue-list">
            {queue.map((q) => (
              <li key={q.id} className="card pad expo-item">
                <div className="flex-between">
                  <strong className="small">
                    {MODE_LABELS[q.mode ?? "card_photo"]} · {TAG_LABELS[q.tag]}
                  </strong>
                  {q.error ? <span className="pill coral">Refused</span> : q.syncedAt ? <span className="pill leaf">Synced once</span> : <span className="pill sun">Queued offline</span>}
                </div>
                <p className="small muted">{q.adult === false ? AGE_LABELS.minor : AGREEMENTS.find((a) => a.value === q.agreement)?.label}</p>
                {q.audioMs !== undefined && q.adult !== false ? <p className="small muted">Voice note: {secondsText(q.audioMs)}{q.syncedAt ? ", sent to be turned into text" : ""}</p> : null}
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
                        {q.note || q.audioMs !== undefined ? "Edit the note" : "Add a note"}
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
        <p className="small muted">Each capture is sent once, even when Sync now is tapped again. Photos and voice notes leave this phone once synced.</p>
      </section>
    </div>
  );
}

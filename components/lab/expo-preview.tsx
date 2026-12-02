"use client";
// The phone-frame Expo Mode preview on /lab (CR-01 task 42.1; CR1-R45.4, CR1-R44.1, Addendum 15.14 D6). A read-only stand-in
// built from Sample_Data: it never imports the real Expo island (components/expo-capture.tsx), opens no camera, stores nothing
// and makes no request. Everything it does is local state: the network pill switches between online and offline, a capture
// joins the queue as "Queued offline" while offline and "Synced once" while online, and going online or "Sync now" syncs the
// queue once. Badge QR and Voice note are disabled with "Coming soon" until original tasks 47 and 48 (CR1-R44.1). The button
// reads "Capture": the "under 10 seconds" wording waits until capture time is measured (OD-S). Messages are a live region.
import { useId, useState } from "react";
import type { ExpoPreviewData, ExpoPreviewItem, PreviewTag } from "../../src/views/lab.ts";

const TAGS: { tag: PreviewTag; label: string }[] = [
  { tag: "hot", label: "Hot" },
  { tag: "warm", label: "Warm" },
  { tag: "cold", label: "Cold" },
];
const TAG_LABEL: Record<PreviewTag, string> = { hot: "Hot", warm: "Warm", cold: "Cold" };

interface QueueItem extends ExpoPreviewItem {
  synced: boolean;
}

const MESSAGES = {
  savedOffline: "Saved offline on this phone",
  savedOnline: "Saved and synced once",
  backOnline: "Back online. Queued captures synced once",
  goOnline: "Switch to online first to sync queued captures",
  nothingQueued: "Nothing is waiting to sync",
  offline: "Offline: captures are saved on this phone until you are back online",
} as const;

export function ExpoPreview({ data }: { data: ExpoPreviewData }) {
  const id = useId();
  const [online, setOnline] = useState(true);
  const [tag, setTag] = useState<PreviewTag>("hot");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  // Newest first, as Expo Mode lists its queue. The sample's captures all synced at the booth.
  const [queue, setQueue] = useState<QueueItem[]>(() => [...data.items].reverse().map((i) => ({ ...i, synced: true })));
  const [count, setCount] = useState(0);

  const syncAll = (): number => {
    const waiting = queue.filter((q) => !q.synced).length;
    if (waiting > 0) setQueue((q) => q.map((x) => ({ ...x, synced: true })));
    return waiting;
  };

  const toggleNetwork = () => {
    if (online) {
      setOnline(false);
      setMessage(MESSAGES.offline);
      return;
    }
    setOnline(true);
    setMessage(syncAll() > 0 ? MESSAGES.backOnline : MESSAGES.nothingQueued);
  };

  const capture = () => {
    const n = count + 1;
    setCount(n);
    setQueue((q) => [{ id: `preview-${n}`, mode: "Card photo", tag, note: note.trim(), synced: online }, ...q]);
    setNote("");
    setMessage(online ? MESSAGES.savedOnline : MESSAGES.savedOffline);
  };

  const syncNow = () => {
    if (!online) {
      setMessage(MESSAGES.goOnline);
      return;
    }
    setMessage(syncAll() > 0 ? MESSAGES.backOnline : MESSAGES.nothingQueued);
  };

  const queued = queue.filter((q) => !q.synced).length;
  return (
    <div className="klab-phone" role="group" aria-label={`Expo Mode preview in a phone frame, ${data.eventName}`}>
      <div className="klab-notch" aria-hidden="true" />
      <div className="klab-phone-top">
        <strong className="klab-phone-title">Expo Mode · {data.eventName}</strong>
        <button
          type="button"
          className={online ? "pill leaf klab-net" : "pill coral klab-net"}
          aria-pressed={!online}
          aria-label={online ? "Online. Choose to preview offline" : "Offline: saving on this phone. Choose to go back online"}
          onClick={toggleNetwork}
        >
          {online ? "Online" : "Offline: saving on this phone"}
        </button>
      </div>

      <div className="card pad tint-bg2 klab-step">
        <p className="klab-step-label">Step 1: choose capture mode</p>
        <div className="klab-chips" role="group" aria-label="Capture mode">
          <button type="button" className="chip on" aria-pressed="true">
            Card photo
          </button>
          <button type="button" className="chip" disabled aria-describedby={`${id}-soon`}>
            Badge QR
          </button>
          <button type="button" className="chip" disabled aria-describedby={`${id}-soon`}>
            Voice note
          </button>
        </div>
        <p id={`${id}-soon`} className="klab-soon muted">
          This preview shows Card photo only. Badge QR and Voice note work in Expo Mode on a phone.
        </p>
      </div>

      <div className="klab-step">
        <p className="klab-step-label" id={`${id}-tag`}>
          Step 2: tag the lead
        </p>
        <div className="klab-tag-row" role="group" aria-labelledby={`${id}-tag`}>
          {TAGS.map((t) => (
            <button key={t.tag} type="button" className="klab-tag-btn" aria-pressed={tag === t.tag} onClick={() => setTag(t.tag)}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="field klab-step">
        <label htmlFor={`${id}-note`}>Step 3: optional quick note</label>
        <input id={`${id}-note`} type="text" maxLength={200} value={note} placeholder="Optional quick note" onChange={(e) => setNote(e.target.value)} />
      </div>

      <button type="button" className="btn primary klab-capture" onClick={capture}>
        Capture
      </button>

      <p className="klab-status" role="status" aria-live="polite">
        {message}
      </p>

      <div className="card pad klab-queue">
        <div className="klab-queue-head">
          <strong className="small">Offline queue (each capture syncs once)</strong>
          <button type="button" className="btn line sm" onClick={syncNow}>
            Sync now
          </button>
        </div>
        <ul className="klab-queue-list" aria-label={`Captures, newest first. ${queued} queued offline.`}>
          {queue.map((q) => (
            <li key={q.id} className="card pad klab-queue-item">
              <div className="klab-queue-row">
                <strong className="small">
                  {q.mode} · {TAG_LABEL[q.tag]}
                </strong>
                <span className={q.synced ? "pill leaf" : "pill sun"}>{q.synced ? "Synced once" : "Queued offline"}</span>
              </div>
              {q.note ? <p className="small muted">{q.note}</p> : null}
            </li>
          ))}
        </ul>
        <p className="small muted">Preview with sample data: nothing here is saved or sent, and no camera opens.</p>
      </div>
    </div>
  );
}

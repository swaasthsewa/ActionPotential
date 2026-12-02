// The post-event recap on /events/[id] (CR-01 task 40.2; CR1-R43.3 to CR1-R43.5, OD-Q = A, OD-S = A). Pure: no I/O, no React.
// The loader is src/views/event-recap-store.ts. Three measured numbers, each null (shown "Not measured yet") without data:
//   * median capture seconds: over this event's captures with a valid started_at and saved_at pair (capture-timing.ts);
//   * cards captured: this event's captures;
//   * visitor QR self-consent share: the people who filled in this booth's visitor form themselves (receipts with
//     method 'self_qr' whose evidence names this event), divided by every person reached at this event: those people plus
//     the people read from cards captured here. A person in both groups counts once in each.
// "Copy visitor link" copies the booth's public form link /c/e/{token} (OD-Q = A); no receipt token is issued or copied.
import { median } from "./capture-timing.ts";

export const NOT_MEASURED = "Not measured yet";

export interface EventRecapInput {
  /** Seconds from start to save of this event's timed captures. */
  captureSeconds: readonly number[];
  /** Every capture of this event, timed or not. */
  cardsCaptured: number;
  /** Person ids read from this event's captures (null ids already dropped; repeats allowed). */
  capturedPersonIds: readonly string[];
  /** Person ids holding a self_qr receipt from this event's visitor form (repeats allowed: one per purpose ticked). */
  selfQrPersonIds: readonly string[];
}

export interface EventRecap {
  medianCaptureSeconds: number | null;
  cardsCaptured: number | null;
  /** 0 to 1. */
  selfConsentShare: number | null;
  /** The two counts behind the share, for the sentence under it. */
  selfConsentPeople: number;
  reachedPeople: number;
}

export function eventRecap(i: EventRecapInput): EventRecap {
  const self = new Set(i.selfQrPersonIds.map((x) => x.toLowerCase()));
  const reached = new Set([...self, ...i.capturedPersonIds.map((x) => x.toLowerCase())]);
  const cards = Number.isInteger(i.cardsCaptured) && i.cardsCaptured > 0 ? i.cardsCaptured : null;
  return {
    medianCaptureSeconds: median(i.captureSeconds),
    cardsCaptured: cards,
    selfConsentShare: reached.size === 0 ? null : self.size / reached.size,
    selfConsentPeople: self.size,
    reachedPeople: reached.size,
  };
}

export interface RecapMetricView {
  id: "capture_time" | "cards" | "self_consent";
  value: string;
  measured: boolean;
  label: string;
  /** The design's colour for the number: leaf for time, coral for the share, plain ink for the count. */
  tone: "leaf" | "ink" | "coral";
  detail: string | null;
}

/** "8.4 s" with one decimal; "12 s" from 10 seconds up. */
export function secondsText(s: number): string {
  return s < 10 ? `${(Math.round(s * 10) / 10).toFixed(1)} s` : `${Math.round(s)} s`;
}

/** A whole percent, but never "0%" for a share above zero or "100%" for one below one. */
export function percentText(share: number): string {
  const p = Math.round(share * 100);
  const clamped = share > 0 && p === 0 ? 1 : share < 1 && p === 100 ? 99 : p;
  return `${clamped}%`;
}

export function recapMetrics(r: EventRecap): RecapMetricView[] {
  return [
    {
      id: "capture_time",
      value: r.medianCaptureSeconds === null ? NOT_MEASURED : secondsText(r.medianCaptureSeconds),
      measured: r.medianCaptureSeconds !== null,
      label: "Average capture time (median), from opening Expo Mode to saved",
      tone: "leaf",
      detail: null,
    },
    {
      id: "cards",
      value: r.cardsCaptured === null ? NOT_MEASURED : String(r.cardsCaptured),
      measured: r.cardsCaptured !== null,
      label: r.cardsCaptured === 1 ? "Card captured in Expo Mode" : "Cards captured in Expo Mode",
      tone: "ink",
      detail: null,
    },
    {
      id: "self_consent",
      value: r.selfConsentShare === null ? NOT_MEASURED : percentText(r.selfConsentShare),
      measured: r.selfConsentShare !== null,
      label: "Visitor QR self-consent share",
      tone: "coral",
      detail: r.selfConsentShare === null ? null : `${r.selfConsentPeople} of ${r.reachedPeople} ${r.reachedPeople === 1 ? "person" : "people"} reached here filled in the booth form themselves`,
    },
  ];
}

/** The standee words (CR1-R43.4). */
export function standeeTitle(workspaceName: string): string {
  return `Booth self-consent standee QR (${workspaceName})`;
}
export const STANDEE_NOTE = "Show on a tablet or print A5 when the venue Wi-Fi drops";

/** The booth's public form path, from its full address: what "Copy visitor link" copies is the full address. */
export function boothPath(url: string): string {
  const m = /\/c\/e\/[A-Za-z0-9_-]+$/.exec(url);
  return m ? m[0] : url;
}

/** OD-Q = A: the copied link must be a booth form link, never a receipt link. */
export const isVisitorFormLink = (url: string): boolean => /^https?:\/\/[^\s/]+(\/[^\s]*)?\/c\/e\/[A-Za-z0-9_-]+$/.test(url) && !url.includes("/c/r/");

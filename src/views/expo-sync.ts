// What Expo Mode says when a sync cannot send its queue (CR-02 W1-E3; CR2-R12.3). Pure: no I/O, no React, no Node built-ins,
// because the phone (components/expo-capture.tsx) runs it.
// Each answer of POST /api/captures is read as one of four kinds:
//   * stored: the server has the capture (200 with ok), so the phone drops its photo and recording;
//   * refused: the server will never take it as it is (422, 413), so it is marked Refused with the server's words;
//   * signed_out: the session is gone (401, or a redirect to /signin when the cookie is missing). The sync stops and shows
//     "Sign in again to sync N cards" with a sign-in link that comes back to this capture page;
//   * busy: anything else (503, 429, a 5xx, an answer that is not the route's JSON). The sync stops and shows "Will retry".
// In both stopped cases every queued capture stays on the phone with its photo and recording: nothing is lost.

export type SyncAnswerKind = "stored" | "refused" | "signed_out" | "busy";

export interface SyncAnswer {
  status: number;
  /** Response.type: "opaqueredirect" when the request was sent with redirect: "manual" and the server redirected. */
  type?: string;
  /** Response.redirected and Response.url, for a redirect that was followed. */
  redirected?: boolean;
  url?: string;
  /** The JSON body's `ok`, when the body was the route's JSON. */
  bodyOk?: boolean;
}

const pathOf = (url: string | undefined): string | null => {
  if (!url) return null;
  try {
    return new URL(url, "http://localhost").pathname;
  } catch {
    return null;
  }
};

/** Reads one answer of the capture sync. */
export function syncAnswerKind(a: SyncAnswer): SyncAnswerKind {
  if (a.type === "opaqueredirect") return "signed_out";
  if (a.redirected === true && pathOf(a.url) === "/signin") return "signed_out";
  if (a.status === 401) return "signed_out";
  if (a.status >= 200 && a.status < 300 && a.bodyOk === true) return "stored";
  if (a.status === 422 || a.status === 413) return "refused";
  return "busy";
}

/** How often the page tries the queue again on its own (components/expo-capture.tsx). */
export const SYNC_RETRY_SECONDS = 15;

const cards = (n: number): string => `${n} ${n === 1 ? "card" : "cards"}`;

/** The capture page a sign-in comes back to. Only a capture page of an event id is ever built. */
export function capturePath(eventId: string): string {
  return `/capture/${encodeURIComponent(eventId)}`;
}

/** The sign-in link of the banner: /signin with `next` naming this capture page (the sign-in form returns there). */
export function signInHref(eventId: string): string {
  return `/signin?next=${encodeURIComponent(capturePath(eventId))}`;
}

export interface SyncBanner {
  kind: "signed_out" | "busy";
  text: string;
  /** The sign-in link, for signed_out only. */
  link: { href: string; label: string } | null;
}

/**
 * The banner over the queue after a sync stopped, or null when there is nothing to say: the last sync was not stopped, or
 * nothing is waiting any more. `waiting` counts the captures still on the phone to send.
 */
export function syncBanner(stopped: "signed_out" | "busy" | null, waiting: number, eventId: string): SyncBanner | null {
  if (stopped === null || waiting <= 0) return null;
  if (stopped === "signed_out") {
    return {
      kind: "signed_out",
      text: `Sign in again to sync ${cards(waiting)}. They stay saved on this phone until then.`,
      link: { href: signInHref(eventId), label: "Sign in again" },
    };
  }
  return {
    kind: "busy",
    text: `The server is busy, so ${cards(waiting)} ${waiting === 1 ? "waits" : "wait"} on this phone. Will retry in ${SYNC_RETRY_SECONDS} seconds.`,
    link: null,
  };
}

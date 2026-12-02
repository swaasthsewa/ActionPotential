// Toast event bus (task 15.2, CR1-R18.4). Any client code calls toast("Saved"); the one Toaster in app/layout.tsx listens
// for the window event and shows one message at a time for 2.6 seconds. Pure apart from toast(), which needs a window, so
// the queue rules and the event contract are unit tested with a plain EventTarget. The text is always rendered as a React
// text node, never as HTML.

export const TOAST_EVENT = "aptoast";
/** How long one message stays up (CR1-R18.4). */
export const TOAST_MS = 2600;
/** Longer messages are cut, so a toast never covers the page. */
export const TOAST_MAX_CHARS = 140;
/** Messages that wait behind the one on screen; older waiting ones are dropped first. */
export const TOAST_QUEUE_MAX = 3;

export interface ToastDetail {
  message: string;
}

/** Collapses whitespace and cuts long text at a word where it can. Blank or non-string input gives null (no toast). */
export function toastText(message: unknown): string | null {
  if (typeof message !== "string") return null;
  const s = message.replace(/\s+/g, " ").trim();
  if (s === "") return null;
  if (s.length <= TOAST_MAX_CHARS) return s;
  const cut = s.slice(0, TOAST_MAX_CHARS - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > TOAST_MAX_CHARS / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Fires one toast on the given target. Returns false (and fires nothing) for blank text. */
export function emitToast(target: Pick<EventTarget, "dispatchEvent">, message: string): boolean {
  const text = toastText(message);
  if (text === null) return false;
  target.dispatchEvent(new CustomEvent<ToastDetail>(TOAST_EVENT, { detail: { message: text } }));
  return true;
}

/** Shows a short status message at the bottom of the screen. Does nothing on the server. */
export function toast(message: string): boolean {
  if (typeof window === "undefined") return false;
  return emitToast(window, message);
}

/** Calls the handler with the text of every toast fired on the target. Returns the unsubscribe function. */
export function onToast(target: Pick<EventTarget, "addEventListener" | "removeEventListener">, handler: (text: string) => void): () => void {
  const listener = (e: Event): void => {
    const text = toastText(e instanceof CustomEvent ? (e.detail as Partial<ToastDetail> | null)?.message : undefined);
    if (text !== null) handler(text);
  };
  target.addEventListener(TOAST_EVENT, listener);
  return () => target.removeEventListener(TOAST_EVENT, listener);
}

export interface ToastItem {
  /** Changes for every message shown, so the same text twice in a row still restarts the timer and the slide-in. */
  id: number;
  text: string;
}

export interface ToastQueue {
  current: ToastItem | null;
  waiting: ToastItem[];
  nextId: number;
}

export const EMPTY_TOAST_QUEUE: ToastQueue = { current: null, waiting: [], nextId: 1 };

/**
 * Adds a message. It shows at once when nothing is on screen, otherwise it waits. A message equal to the last one queued
 * (or to the one on screen when nothing waits) is dropped, so a double click gives one toast.
 */
export function enqueueToast(q: ToastQueue, text: string): ToastQueue {
  const last = q.waiting.at(-1) ?? q.current;
  if (last?.text === text) return q;
  const item: ToastItem = { id: q.nextId, text };
  if (!q.current) return { current: item, waiting: q.waiting, nextId: q.nextId + 1 };
  return { current: q.current, waiting: [...q.waiting, item].slice(-TOAST_QUEUE_MAX), nextId: q.nextId + 1 };
}

/** The message on screen has had its time: show the next one, or nothing. */
export function advanceToast(q: ToastQueue): ToastQueue {
  const [next, ...rest] = q.waiting;
  return { current: next ?? null, waiting: rest, nextId: q.nextId };
}

// The booth note on the card review page, editable after sync (CR-01 task 40.2; CR1-R15.2, CR-U08, AC-R3.7b). Pure.
// POST /api/captures/[id]/note reads the form with parseCaptureNote and answers a 303 to /captures/[id] with a fixed
// ?note=<code>; the page shows only the text of that code, never text taken from the URL.

/** The same limit as Expo Mode and the captures.note column (migration 0017). */
export const MAX_NOTE_CHARS = 1000;

export type CaptureNoteParse = { ok: true; note: string | null } | { ok: false; code: "note_too_long" | "note_missing" };

/** Trims the note; an empty one clears it (null). A missing field or one over 1000 characters is refused. */
export function parseCaptureNote(raw: unknown): CaptureNoteParse {
  if (typeof raw !== "string") return { ok: false, code: "note_missing" };
  const note = raw.replace(/\r\n?/g, "\n").trim();
  if (note.length > MAX_NOTE_CHARS) return { ok: false, code: "note_too_long" };
  return { ok: true, note: note === "" ? null : note };
}

export const CAPTURE_NOTE_FLASH = {
  saved: { tone: "ok", text: "Note saved. Only your team sees it." },
  cleared: { tone: "ok", text: "Note removed." },
  same: { tone: "ok", text: "The note was already saved as it is." },
  note_too_long: { tone: "error", text: "Keep the note under 1,000 characters. Nothing was changed." },
  note_missing: { tone: "error", text: "Something was missing from the form. Nothing was changed." },
  note_unavailable: { tone: "error", text: "The note could not be saved right now. Nothing was changed. Try again later." },
} as const;
export type CaptureNoteCode = keyof typeof CAPTURE_NOTE_FLASH;

/** The flash for a ?note= code, or null for none or an unknown code. */
export function captureNoteFlash(code: string | undefined): { tone: "ok" | "error"; text: string } | null {
  return code !== undefined && Object.hasOwn(CAPTURE_NOTE_FLASH, code) ? CAPTURE_NOTE_FLASH[code as CaptureNoteCode] : null;
}

/** The redirect code after a store result. */
export function noteResultCode(r: "done" | "same", note: string | null): CaptureNoteCode {
  if (r === "same") return "same";
  return note === null ? "cleared" : "saved";
}

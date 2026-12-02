// Outcome loop rules (CR1-R32.1, CR1-R32.3, CR1-R32.5, OD-M = A). Pure: no I/O.
// After a Draft is handed over the user records what happened: sent, replied, clear_no, won or lost. recordOutcome
// (pg-store.ts) writes it; this module holds the rule for a second Outcome, the input limits, and every fixed text.
export const OUTCOMES = ["sent", "replied", "clear_no", "won", "lost"] as const;
export type Outcome = (typeof OUTCOMES)[number];
export const isOutcome = (v: unknown): v is Outcome => typeof v === "string" && (OUTCOMES as readonly string[]).includes(v);

export const MAX_NOTE_CHARS = 2000;
export const MAX_LOST_REASON_CHARS = 500;
/** "Sent" asks to be reminded after this many days (D4: "Sent · remind me in 3 days"). */
export const SENT_REMINDER_DAYS = 3;
/** The reason on the next action a "sent" Outcome creates. A later replied, won or lost closes that action. */
export const SENT_REMINDER_REASON = "You sent the message 3 days ago. Check whether they replied.";
/** Largest value accepted, in rupees (₹1,00,000 crore), so a typing slip cannot store an absurd number. */
export const MAX_VALUE_RUPEES = 1_000_000_000_000;

/** Why an Outcome is refused. The keys are the `?error=` codes of the outcome route; the text is shown as is. */
export const OUTCOME_REFUSALS = {
  not_found: "That draft could not be found.",
  bad_outcome: "Choose what happened.",
  not_handed_over: "Hand the draft over first.",
  already_recorded: "An outcome is already recorded.",
  no_open_deal: "There is no open deal for this person, so it cannot be marked won or lost.",
  reply_needed: "Paste their reply first.",
  note_too_long: `Keep the note under ${MAX_NOTE_CHARS} characters.`,
  value_needed: "Enter the deal value in rupees, for example 45000.",
  reason_needed: "Say why the deal was lost.",
  reason_too_long: `Keep the reason under ${MAX_LOST_REASON_CHARS} characters.`,
} as const;
export type OutcomeRefusal = keyof typeof OUTCOME_REFUSALS;

/** What changed, in plain words, for the confirmation after an Outcome is recorded. */
export const OUTCOME_NOTICES: Record<Outcome, string> = {
  sent: `Recorded as sent. A reminder to check for their reply is due in ${SENT_REMINDER_DAYS} days.`,
  replied: "Their reply was added to their timeline.",
  clear_no: "Recorded their clear no. This deal will not be offered for revival.",
  won: "Marked the deal as won. It left the revival queue.",
  lost: "Marked the deal as lost. It left the revival queue.",
};

/**
 * A second Outcome on the same Draft. Only "sent" may be followed, and only by replied, won or lost (it replaces "sent");
 * anything else keeps the first Outcome. Null when `next` may be recorded.
 */
export function outcomeRefusal(draftStatus: string, current: Outcome | null, next: Outcome): "not_handed_over" | "already_recorded" | null {
  if (draftStatus !== "handed_over") return "not_handed_over";
  if (current === null) return null;
  if (current === "sent" && (next === "replied" || next === "won" || next === "lost")) return null;
  return "already_recorded";
}

export interface OutcomeInput {
  /** The pasted reply (replied), the words of the no (clear_no), or the user's note. Trimmed; null when empty. */
  note: string | null;
  /** Won: the value the user confirmed, in paise. */
  valueMinor: number | null;
  /** Lost: the user's reason. */
  lostReason: string | null;
}

/** Raw form values. Absent fields are undefined. */
export interface OutcomeFields {
  note?: unknown;
  value?: unknown;
  reason?: unknown;
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/**
 * Rupees as typed into the value box, in paise: digits with optional thousands commas, up to two decimals, an optional ₹, Rs or
 * INR in front. Null for anything else, for zero, and above MAX_VALUE_RUPEES.
 */
export function parseRupees(v: unknown): number | null {
  const s = text(v).replace(/^(₹|rs\.?|inr)\s*/i, "").replace(/,/g, "");
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const rupees = Number(m[1]);
  if (rupees > MAX_VALUE_RUPEES) return null;
  const paise = rupees * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return paise > 0 ? paise : null;
}

/** The value box's prefill from the quoted value (paise): "45000" or "45000.50"; empty when nothing was quoted. */
export function rupeesField(valueMinor: number | null): string {
  if (valueMinor === null || !Number.isFinite(valueMinor) || valueMinor <= 0) return "";
  const r = Math.floor(valueMinor / 100);
  const p = Math.round(valueMinor % 100);
  return p === 0 ? String(r) : `${r}.${String(p).padStart(2, "0")}`;
}

/** Checks the fields an Outcome needs: a reply for replied, a value for won, a reason for lost; every note within its limit. */
export function parseOutcomeInput(outcome: Outcome, f: OutcomeFields): { ok: true; input: OutcomeInput } | { ok: false; code: OutcomeRefusal } {
  const note = text(f.note);
  if (note.length > MAX_NOTE_CHARS) return { ok: false, code: "note_too_long" };
  if (outcome === "replied" && note === "") return { ok: false, code: "reply_needed" };
  let valueMinor: number | null = null;
  if (outcome === "won") {
    valueMinor = parseRupees(f.value);
    if (valueMinor === null) return { ok: false, code: "value_needed" };
  }
  let lostReason: string | null = null;
  if (outcome === "lost") {
    lostReason = text(f.reason);
    if (lostReason === "") return { ok: false, code: "reason_needed" };
    if (lostReason.length > MAX_LOST_REASON_CHARS) return { ok: false, code: "reason_too_long" };
  }
  return { ok: true, input: { note: note === "" ? null : note, valueMinor, lostReason } };
}

/** The local calendar date (YYYY-MM-DD) `days` after `at`, at a UTC offset in minutes. */
export function dueOnAfter(at: Date, days: number, offsetMinutes: number): string {
  return new Date(at.getTime() + days * 86_400_000 + offsetMinutes * 60_000).toISOString().slice(0, 10);
}

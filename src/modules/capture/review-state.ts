// The review of a capture with no readable name (CR-02 W1-E5; CR2-R12.5). Pure, with no imports, so the capture job
// (./index.ts), the review page (src/views/card-review.ts, also read by a client island) and the event list share it.
// captures.fields.review: "no_name" (kept for review with its photo), "naming" (a member typed the name; the capture job makes
// the person), "named" (done), "discarded" (removed on review; nothing kept). fields.reviewed holds the typed details until the
// job uses them; a minor's hold the name only.

/** fields.review on a capture with no readable name (CR2-R12.5). */
export const REVIEW_STATES = ["no_name", "naming", "named", "discarded"] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];
export const reviewStateOf = (fields: Record<string, unknown> | null | undefined): ReviewState | null => {
  const v = fields?.review;
  return typeof v === "string" && (REVIEW_STATES as readonly string[]).includes(v) ? (v as ReviewState) : null;
};

/** What a member typed on the review of a nameless capture (fields.reviewed until the job uses it); a minor has a name only. */
export interface ReviewedDetails {
  name: string;
  phone: string | null;
  email: string | null;
}

export function reviewedDetailsOf(fields: Record<string, unknown> | null | undefined): ReviewedDetails | null {
  const r = fields?.reviewed;
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, 300) : null);
  const name = text(o.name);
  return name ? { name, phone: text(o.phone), email: text(o.email) } : null;
}

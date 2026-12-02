// Unstitch: undo a merge from the Person page or the Review page (CR-01 task 24.1: CR1-R34a.1, CR1-R34a.2, AC-R8.3). Pure: the
// route passes the store call in (src/views/unstitch-store.ts). The browser goes back to `/people/<id>` or `/review` with
// `?unstitched=1`, or with `?error=<code>` whose text comes from the fixed table below, as src/views/stage-move.ts does.

/** One row of the merges table, read with its snapshot (src/modules/identity/index.ts Merge). */
export interface MergeSnapshotRecord {
  /** merges.id (uuid). */
  id: string;
  /** The Merge id inside the identity state (merge_p_...), which undoMerge takes. */
  domainId: string;
  seq: number;
  rule: string;
  /** The matched value (an address, a number, a conversation key or a proposal id). Shown to members, never written to the audit log. */
  value: string;
  status: "applied" | "undone";
  at: string;
  survivorUuid: string;
  mergedUuid: string;
  survivorDomainId: string;
  mergedDomainId: string;
  survivorName: string | null;
  mergedName: string | null;
}

/**
 * Why a merge cannot be undone now, or null. As in undoMerge: a later merge that changed either person must be undone first,
 * so each undo restores exactly the two snapshots it holds.
 */
export function mergeUndoBlock(m: MergeSnapshotRecord, all: readonly MergeSnapshotRecord[]): string | null {
  if (m.status === "undone") return "This merge was already undone.";
  const people = new Set([m.survivorDomainId, m.mergedDomainId]);
  const later = all
    .filter((x) => x.status === "applied" && x.seq > m.seq && (people.has(x.survivorDomainId) || people.has(x.mergedDomainId)))
    .sort((a, b) => b.seq - a.seq)[0];
  if (!later) return null;
  return `Undo the later merge with ${later.mergedName ?? "another person"} first: it changed one of these people after this merge.`;
}

export const UNSTITCH_ERRORS = {
  unstitch_bad: "That merge could not be read from the form. Nothing was changed.",
  unstitch_gone: "That merge was not found for this person. Nothing was changed.",
  unstitch_done: "That merge was already undone. Nothing was changed.",
  unstitch_later: "Undo the later merge first: it changed one of these people after this one. Nothing was changed.",
  unstitch_unavailable: "The merge could not be undone right now. Nothing was changed. Try again later.",
} as const;
export type UnstitchErrorCode = keyof typeof UNSTITCH_ERRORS;

export const UNSTITCHED_NOTICE = "Unstitched: both people are back as they were before the merge, and they will not be merged again automatically.";

/** The page shows only text from the fixed table above, never text taken from the URL. */
export const unstitchErrorMessage = (code: string | undefined): string | null =>
  code !== undefined && Object.hasOwn(UNSTITCH_ERRORS, code) ? UNSTITCH_ERRORS[code as UnstitchErrorCode] : null;
export const unstitchedNotice = (v: string | undefined): string | null => (v === "1" ? UNSTITCHED_NOTICE : null);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERSON_PATH = /^\/people\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BACK_CHARS = 200;

/**
 * Where to go back: `/review` or a `/people/<uuid>` path exactly (no query, no fragment). Anything else, including absolute
 * and protocol-relative URLs, goes to the person's own page.
 */
export function unstitchBack(v: unknown, personId: string): string {
  const own = `/people/${personId.toLowerCase()}`;
  if (typeof v !== "string" || v.length === 0 || v.length > MAX_BACK_CHARS) return own;
  if (v === "/review") return v;
  return PERSON_PATH.test(v) ? v.toLowerCase() : own;
}

export type UnstitchResult = { ok: true } | { ok: false; code: "gone" | "done" | "later" };

export interface UnstitchDeps {
  /** Undoes the merge in one workspace transaction with its audit row (unstitchMerge in src/views/unstitch-store.ts). */
  unstitch(personId: string, mergeId: string): Promise<UnstitchResult>;
}

export interface UnstitchForm {
  mergeId?: unknown;
  back?: unknown;
}

const CODES: Record<Exclude<UnstitchResult, { ok: true }>["code"], UnstitchErrorCode> = { gone: "unstitch_gone", done: "unstitch_done", later: "unstitch_later" };

/** The caller has already checked the same-site rule, the session and that `personId` is a UUID. */
export async function unstitchAction(deps: UnstitchDeps, personId: string, form: UnstitchForm): Promise<{ location: string; error?: string }> {
  const back = unstitchBack(form.back, personId);
  const fail = (code: UnstitchErrorCode) => ({ location: `${back}?error=${code}`, error: UNSTITCH_ERRORS[code] });
  if (!UUID.test(personId) || typeof form.mergeId !== "string" || !UUID.test(form.mergeId)) return fail("unstitch_bad");
  let r: UnstitchResult;
  try {
    r = await deps.unstitch(personId.toLowerCase(), form.mergeId.toLowerCase());
  } catch {
    return fail("unstitch_unavailable");
  }
  if (!r.ok) return fail(CODES[r.code]);
  return { location: `${back}?unstitched=1` };
}

// ---------- the merge history on /review (CR1-R34a.2) ----------

export interface MergeHistoryRow {
  id: string;
  /** The person the form posts to: the survivor. */
  personId: string;
  title: string;
  sentence: string;
  value: string | null;
  at: string;
  undoBlocked: string | null;
}

export const MERGE_HISTORY_LIMIT = 50;

const KIND: Record<string, string> = { shared_email: "the email address", shared_phone: "the phone number", same_conversation: "one conversation in the import" };

export function mergeHistoryRows(all: readonly MergeSnapshotRecord[]): MergeHistoryRow[] {
  return all
    .filter((m) => m.status === "applied")
    .sort((a, b) => b.seq - a.seq || b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
    .slice(0, MERGE_HISTORY_LIMIT)
    .map((m) => ({
      id: m.id,
      personId: m.survivorUuid,
      title: `${m.survivorName ?? "A person"} and ${m.mergedName ?? "a person from an import"}`,
      sentence: m.rule === "reviewed" ? "Joined by a reviewer from a possible duplicate." : `Matched on ${KIND[m.rule] ?? "a shared detail"} and the normalised name.`,
      value: m.rule === "shared_email" || m.rule === "shared_phone" ? m.value : null,
      at: m.at.slice(0, 10),
      undoBlocked: mergeUndoBlock(m, all),
    }));
}

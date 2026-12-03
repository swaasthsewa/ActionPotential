// View-model for the /admin Data and privacy tab (CR-01 task 52.4; CR1-R51.2, OD-W tab 5). Pure.
// Open erasure requests reuse erasureRequestViews and the ErasureRequests component (CR1-R42.4); their "Complete erasure" posts
// carry `?back=admin`, so the route answers on this tab. "Export a person" is a GET search (`?find=`) listing people, each linking
// to the owner export /api/people/<id>/export (AC-R12.7). The retention table is RETENTION (src/modules/consent/retention.ts),
// the checkpoint is checkpointView (signature checked with the key derived from CONSENT_MASTER_KEY), and the signing key id is
// workspaces.signing_key_id. "Rotate the signing key" (CR-02 W3-L8, CR2-R42.2, original task 57) posts to /api/admin/signing-key,
// which calls rotateSigningKey (src/platform/keys, migration 0045's audited path) and answers on this tab with ?key= or ?error=.
import { RETENTION, type RetentionRule } from "../modules/consent/retention.ts";
import type { CheckpointView } from "../modules/consent/checkpoint/index.ts";
import type { ErasureRequestView } from "./erasure.ts";
import { erasureResultText } from "./erasure.ts";
import { adminTabHref } from "./admin-hrefs.ts";
import { zonedDateTime } from "./zoned-time.ts";

export const PRIVACY_HREF = adminTabHref("privacy");
export const CONSENT_HREF = "/consent";
export const EXPORT_PICKER_LIMIT = 20;
export const MAX_FIND_CHARS = 80;

export const KEY_ROTATION_NOTE =
  "Rotating gives the workspace a new signing key for new receipts and checkpoints. Receipts and checkpoints signed with an earlier key still verify.";
export const ROTATE_KEY_ACTION = "/api/admin/signing-key";
export const ROTATE_KEY_LABEL = "Rotate the signing key";

/** The fixed words after "Rotate the signing key" (?key= on success, ?error= on a refusal). */
export const KEY_RESULTS = {
  rotated: "The signing key was rotated. New receipts and checkpoints use the new key, and earlier ones still verify.",
  key_owner_only: "Only the owner of the workspace can rotate the signing key. Nothing was changed.",
  key_unavailable: "The signing key could not be rotated just now. Nothing was changed. Try again in a minute.",
} as const;
export type KeyResult = keyof typeof KEY_RESULTS;

const isKeyResult = (v: unknown): v is KeyResult => typeof v === "string" && Object.hasOwn(KEY_RESULTS, v);

/** Where the rotate route answers: this tab with the result code. */
export const rotateKeyLocation = (result: KeyResult): string =>
  result === "rotated" ? adminTabHref("privacy", { key: result }) : adminTabHref("privacy", { error: result });
export const LEDGER_LINK_TEXT = "Open the full consent ledger and the tamper lab";

export interface ExportCandidate {
  id: string;
  name: string;
  status: "active" | "withdrawn";
}

/** The `?find=` text, trimmed, single-spaced and cut to MAX_FIND_CHARS; null when there is nothing to search for. */
export function exportSearch(q: { find?: string }): string | null {
  const s = (q.find ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_FIND_CHARS);
  return s === "" ? null : s;
}

export interface ExportPickerView {
  search: string;
  results: { id: string; name: string; status: string | null; href: string }[];
  message: string | null;
}

export function exportPickerView(search: string | null, found: ExportCandidate[] | null): ExportPickerView {
  if (search === null) return { search: "", results: [], message: null };
  if (found === null) return { search, results: [], message: "The search could not run right now. Nothing was changed. Try again in a moment." };
  const results = found.map((p) => ({
    id: p.id,
    name: p.name,
    status: p.status === "withdrawn" ? "Withdrew" : null,
    href: `/api/people/${encodeURIComponent(p.id)}/export`,
  }));
  const message =
    results.length === 0
      ? "No one with that name. Erased people are not listed: their details are gone."
      : results.length >= EXPORT_PICKER_LIMIT
        ? `The first ${EXPORT_PICKER_LIMIT} matches. Type more of the name to narrow the list.`
        : null;
  return { search, results, message };
}

export interface RetentionRowView {
  key: string;
  label: string;
  window: string;
  note: string;
  ref: string;
}

export const retentionRows = (rules: Readonly<Record<string, RetentionRule>> = RETENTION): RetentionRowView[] =>
  Object.values(rules).map((r) => ({ key: r.data, label: r.label, window: r.window, note: r.note, ref: r.ref }));

export interface CheckpointSummaryView {
  seq: number;
  hashShort: string;
  at: string;
  atIso: string;
  valid: boolean;
  sentence: string;
}

export function checkpointSummary(c: CheckpointView | null, timeZone: string): CheckpointSummaryView | null {
  if (!c) return null;
  return { seq: c.seq, hashShort: c.headHashShort, at: zonedDateTime(c.at, timeZone), atIso: c.at, valid: c.signatureValid, sentence: c.sentence };
}

export const NO_CHECKPOINT = "No checkpoint has been signed yet. One is signed every hour while new events arrive, and after each erasure.";

/** Erasure rows whose "Complete erasure" answers on this tab rather than on Today. */
export const adminErasureViews = (rows: ErasureRequestView[]): ErasureRequestView[] => rows.map((r) => ({ ...r, completeAction: `${r.completeAction}?back=admin` }));

/**
 * The complete-erasure route's answer when the request came from this tab (`?back=admin`): the same result code on
 * /admin?tab=privacy instead of Today. Any other location is returned unchanged.
 */
export function erasureLocationFor(back: string | null, location: string): string {
  if (back !== "admin") return location;
  const m = /^\/\?(erasure|error)=([a-z_]+)$/.exec(location);
  return m ? adminTabHref("privacy", { [m[1]]: m[2] }) : PRIVACY_HREF;
}

/** The notice for `?erasure=` or `?error=` after "Complete erasure", in the fixed words of ERASURE_RESULTS. */
export function privacyNotice(q: { erasure?: string; error?: string; key?: string }): { kind: "status" | "alert"; text: string } | null {
  if (isKeyResult(q.error) && q.error !== "rotated") return { kind: "alert", text: KEY_RESULTS[q.error] };
  if (q.key === "rotated") return { kind: "status", text: KEY_RESULTS.rotated };
  const err = erasureResultText(q.error);
  if (err) return { kind: "alert", text: err };
  const done = erasureResultText(q.erasure);
  return done ? { kind: "status", text: done } : null;
}

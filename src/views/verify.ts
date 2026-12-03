// View-model and action for /verify (CR-02 W2-I2; CR2-R29.1, CR2-R29.3, decision D2: nothing public). Pure: no I/O, no React.
// A signed-in member uploads or pastes a Ledger_Export of their own workspace; it is checked against the workspace's verification
// key bundle (verificationKeyBundle: its key id, Ed25519 public key and stored checkpoints) and the page names the first line of
// the ledger, the event, that breaks the chain. The file is read in memory and not kept; nothing is written. The redirect after a
// check carries fixed codes and whole numbers only, so no text from the file or the URL reaches the page.
import type { VerificationKeyBundle } from "../modules/consent/ledger/contracts.ts";
import { bundlePublicKeyPem } from "../modules/consent/ledger/key-bundle.ts";
import { checkExportAgainstBundle, type BundleBreakKind } from "../modules/consent/verifier/bundle.ts";
import type { WorkspaceContext } from "../platform/clock/index.ts";
import { BREAK_REASONS, fingerprint, formatUtc, MAX_EXPORT_BYTES } from "./consent.ts";

/** The largest export read, the same as the owner's check on /consent (10 MB). */
export const VERIFY_MAX_BYTES = MAX_EXPORT_BYTES;
/** The largest form body read: the export plus room for the multipart framing (Caddy allows 11 MiB on /api/consent/verify). */
export const VERIFY_BODY_LIMIT = VERIFY_MAX_BYTES + 64 * 1024;
/** The form posts here with `?to=verify`; the route is the never-limited ledger export check (CR1-P10). */
export const VERIFY_ACTION = "/api/consent/verify?to=verify";
/** Newest checkpoints listed on the page; the check uses them all. */
export const VERIFY_CHECKPOINTS_SHOWN = 5;

/** Fixed words for every refusal. */
export const VERIFY_ERRORS = {
  no_file: "Choose an export file or paste its text first.",
  too_big: "That export is larger than 10 MB, so it was not read.",
  length: "The upload did not say how large it is, so it was refused before it was read. Choose the file again.",
  not_json: "That text is not valid JSON, so it was not checked. Use the .json file downloaded from the consent ledger page.",
  not_export: "That file is not a ledger export. Use the .json file downloaded from the consent ledger page.",
  other_workspace: "That export is from another workspace, so it was not checked. Here you can check exports of this workspace only.",
  unavailable: "The export could not be checked right now. Nothing was changed. Try again in a moment.",
} as const;
export type VerifyErrorCode = keyof typeof VERIFY_ERRORS;

/** Why a line breaks the chain, in fixed words: the owner check's reasons, worded for this workspace's own key. */
export const VERIFY_BREAK_REASONS: Record<BundleBreakKind, string> = {
  ...BREAK_REASONS,
  key_missing: "A receipt or checkpoint names a signing key that is not this workspace's, so it was signed elsewhere or changed.",
  bundle_mismatch: "The export differs from a checkpoint stored in this workspace, so an event was changed and the chain recomputed.",
};

export type VerifyCheck =
  | { code: "ok"; events: number; matched: number; newer: number | null }
  | { code: "break"; seq: number; reason: BundleBreakKind; to?: number }
  | { code: VerifyErrorCode };

/** The context the bundle is read for: the session's own workspace, never a value from the request. */
export const sessionContext = (session: { workspaceId: string }): WorkspaceContext => ({ workspaceId: session.workspaceId, clockOffsetDays: 0 });

export interface VerifyInput {
  size: number;
  text: string;
}

/** A chosen file wins; otherwise the pasted text; otherwise nothing. A file over the limit is not read (its text is empty). */
export function pickVerifyInput(file: VerifyInput | null, pasted: string | null): VerifyInput | null {
  if (file && file.size > 0) return file;
  if (typeof pasted === "string" && pasted.trim() !== "") return { size: Buffer.byteLength(pasted, "utf8"), text: pasted };
  return null;
}

/**
 * Checks one export of `workspaceId` against its bundle. Total: never throws on any input. `bundle` null (it could not be read)
 * answers unavailable. Reads nothing stored and writes nothing.
 */
export function checkWorkspaceExport(workspaceId: string, bundle: VerificationKeyBundle | null, input: VerifyInput | null): VerifyCheck {
  if (!input || input.size === 0) return { code: "no_file" };
  if (input.size > VERIFY_MAX_BYTES) return { code: "too_big" };
  if (!bundle) return { code: "unavailable" };
  let data: unknown;
  try {
    data = JSON.parse(input.text);
  } catch {
    return { code: "not_json" };
  }
  const r = checkExportAgainstBundle(data, workspaceId, bundle);
  if (r.ok) return { code: "ok", events: r.events, matched: r.matched, newer: r.newer };
  if ("refused" in r) return { code: r.refused === "no_key" ? "unavailable" : r.refused };
  return r.checkpointSeq ? { code: "break", seq: r.seq, reason: r.kind, to: r.checkpointSeq } : { code: "break", seq: r.seq, reason: r.kind };
}

/** The session gate's answer, as requireSession gives it. */
export type VerifyGate = { ok: true; session: { workspaceId: string } } | { ok: false; redirect: string };

/** What the route hands over from the request: the declared length, and a reader for the form (called at most once). */
export interface VerifyFormRequest {
  contentLength: string | null;
  form: () => Promise<{ file: { size: number; text: () => Promise<string> } | null; pasted: string | null }>;
}

/**
 * POST /api/consent/verify?to=verify (CR2-R29.1, CR2-R29.3): the Location to answer with. Without a session it answers the gate's
 * redirect and reads neither the body nor any bundle. With one, the bundle is read for the session's workspace only (no value from
 * the form can name another), and only when there is something to check. A body that does not declare its length, or declares
 * more than the limit, is refused before it is read; a file over 10 MB is never read. Nothing is kept and nothing is written.
 */
export async function verifyFormAction(gate: VerifyGate, req: VerifyFormRequest, bundleFor: (ctx: WorkspaceContext) => Promise<VerificationKeyBundle | null>): Promise<string> {
  if (!gate.ok) return gate.redirect;
  const declared = req.contentLength;
  if (declared === null || !/^\d{1,12}$/.test(declared.trim())) return verifyLocation({ code: "length" });
  if (Number(declared) > VERIFY_BODY_LIMIT) return verifyLocation({ code: "too_big" });
  const form = await req.form();
  const file = form.file && form.file.size > 0 ? { size: form.file.size, text: form.file.size > VERIFY_MAX_BYTES ? "" : await form.file.text() } : null;
  const input = pickVerifyInput(file, form.pasted);
  if (!input || input.size === 0) return verifyLocation({ code: "no_file" });
  if (input.size > VERIFY_MAX_BYTES) return verifyLocation({ code: "too_big" });
  let bundle: VerificationKeyBundle | null;
  try {
    bundle = await bundleFor(sessionContext(gate.session));
  } catch {
    return verifyLocation({ code: "unavailable" });
  }
  return verifyLocation(checkWorkspaceExport(gate.session.workspaceId, bundle, input));
}

export function verifyLocation(c: VerifyCheck): string {
  const q = new URLSearchParams({ check: c.code });
  if (c.code === "ok") {
    q.set("events", String(c.events));
    q.set("matched", String(c.matched));
    if (c.newer !== null) q.set("newer", String(c.newer));
  }
  if (c.code === "break") {
    q.set("seq", String(c.seq));
    q.set("reason", c.reason);
    if (c.to !== undefined) q.set("to", String(c.to));
  }
  return `/verify?${q.toString()}#verify-result`;
}

export interface VerifyResultView {
  ok: boolean;
  title: string;
  message: string;
  /** A second sentence for a pass on an export older than the newest stored checkpoint. */
  note: string | null;
}

const whole = (v: string | undefined, min: number): number | null => {
  if (!v || !/^\d{1,9}$/.test(v)) return null;
  const n = Number(v);
  return n >= min ? n : null;
};
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Reads only fixed codes and whole numbers from the query. Anything else shows nothing. */
export function verifyResultView(q: { check?: string; events?: string; matched?: string; newer?: string; seq?: string; reason?: string; to?: string }): VerifyResultView | null {
  if (!q.check) return null;
  if (q.check === "ok") {
    const events = whole(q.events, 0);
    const matched = whole(q.matched, 0) ?? 0;
    const newer = whole(q.newer, 1);
    if (events === null) return null;
    const against = matched > 0 ? `, and it matches ${plural(matched, "signed checkpoint", "signed checkpoints")} stored in this workspace` : "";
    return {
      ok: true,
      title: "No break found in the export",
      message: `Every hash link and signature in the export's ${plural(events, "event", "events")} checks out against this workspace's signing key${against}.`,
      note:
        newer !== null && newer > events
          ? `The export ends at event ${events}, but this workspace has a signed checkpoint up to event ${newer}. The export is older than the ledger, or its newest events were removed. Download a new export and check it too.`
          : null,
    };
  }
  if (q.check === "break") {
    const seq = whole(q.seq, 1);
    const reason = (q.reason && q.reason in VERIFY_BREAK_REASONS ? q.reason : "other") as BundleBreakKind | "other";
    const words = reason === "other" ? BREAK_REASONS.other : VERIFY_BREAK_REASONS[reason];
    if (seq === null) return { ok: false, title: "Break found in the export", message: words, note: null };
    const to = whole(q.to, seq);
    const where =
      reason === "bundle_mismatch" && to !== null && to > seq
        ? `The first line of the ledger that can break the chain is event ${seq}: the change is in events ${seq} to ${to}, the stored checkpoint it differs from.`
        : `The first line of the ledger that breaks the chain is event ${seq}.`;
    return { ok: false, title: `Break found at event ${seq}`, message: `${where} ${words}`, note: null };
  }
  const message = (VERIFY_ERRORS as Record<string, string>)[q.check];
  return message ? { ok: false, title: "The export was not checked", message, note: null } : null;
}

export interface CheckpointLine {
  seq: number;
  headHashShort: string;
  signedAt: string;
}

export interface VerifyPageView {
  state: "ready" | "error";
  sentence: string;
  keyId: string | null;
  /** The raw Ed25519 public key, base64url, as the bundle carries it. */
  publicKey: string | null;
  /** The same fingerprint /consent shows for this key: SHA-256 of the SPKI DER in groups of four. */
  fingerprint: string | null;
  checkpoints: CheckpointLine[];
  totalCheckpoints: number;
}

export const checkpointLines = (bundle: VerificationKeyBundle, limit: number): CheckpointLine[] =>
  [...bundle.checkpoints]
    .sort((a, b) => b.seq - a.seq)
    .slice(0, limit)
    .map((c) => ({ seq: c.seq, headHashShort: c.headHash.slice(0, 16), signedAt: formatUtc(c.signedAt) }));

export function verifyPageView(bundle: VerificationKeyBundle | null): VerifyPageView {
  if (!bundle) {
    return {
      state: "error",
      sentence: "This workspace's signing key could not be loaded right now. Nothing was changed. Try again in a moment.",
      keyId: null,
      publicKey: null,
      fingerprint: null,
      checkpoints: [],
      totalCheckpoints: 0,
    };
  }
  const pem = bundlePublicKeyPem(bundle);
  const lines = checkpointLines(bundle, VERIFY_CHECKPOINTS_SHOWN);
  const n = bundle.checkpoints.length;
  const newest = lines[0];
  return {
    state: "ready",
    sentence: newest
      ? `Check an export of this workspace against its signing key and ${plural(n, "signed checkpoint", "signed checkpoints")}; the newest covers events 1 to ${newest.seq}.`
      : "Check an export of this workspace against its signing key. No checkpoint has been signed yet; one is written within the hour after new events.",
    keyId: bundle.keyId,
    publicKey: bundle.publicKey,
    fingerprint: pem ? fingerprint(pem) : null,
    checkpoints: lines,
    totalCheckpoints: n,
  };
}

export const VERIFY_WHAT_IT_FINDS =
  "The check recomputes every hash link, checks every receipt and checkpoint signature against this workspace's own key, and compares the export with the checkpoints stored here. It names the first event that breaks the chain: one that was changed, reordered or removed.";
export const VERIFY_NOT_KEPT = "The export is read once to check it and is not kept. Nothing in the ledger changes.";

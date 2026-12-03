// Checks a Ledger_Export against the workspace's own verification key bundle (CR-02 W2-I2; CR2-R29.1, CR2-R29.3, CR2-P6). Pure:
// no database, no KeyService, nothing written. The export must be this workspace's: a copy of another workspace is refused before
// anything in it is checked, so no result about another workspace is ever produced here.
// Two layers. The chain's own first break is reported when it lies at or before the first stored checkpoint that differs (it
// is exact); otherwise the mismatch is, as the first event after the last matching checkpoint:
//   1. verifyLedger with the bundle's keys pinned (the current key and the earlier ones of a key rotation, W3-L8): every hash
//      link, every receipt signature and every checkpoint the file carries. A receipt or checkpoint naming any other key id has
//      no trusted key, so a re-signed file fails.
//   2. the checkpoints stored in the workspace (the bundle's): each one the file reaches must hold the file's hash at its seq. This
//      finds an event that was changed and the chain recomputed even when the file's own checkpoints were stripped.
// A file that ends before the newest stored checkpoint is not a break by itself (an export downloaded earlier ends there too);
// the result says so, so the page can tell the owner to check a fresh export.
import type { VerificationKeyBundle } from "../ledger/contracts.ts";
import { bundleTrustedKeys } from "../ledger/key-bundle.ts";
import { verifyLedger, type BreakKind, type LedgerExport } from "./index.ts";

export type BundleBreakKind = BreakKind | "bundle_mismatch";

export type BundleCheck =
  | {
      ok: true;
      /** Events in the file. */
      events: number;
      /** Stored checkpoints the file reaches, each matched. */
      matched: number;
      /** The newest stored checkpoint's seq when it lies beyond the file's last event, else null. */
      newer: number | null;
    }
  | {
      ok: false;
      /** The first event that breaks the chain (for a stored-checkpoint mismatch, the first event the mismatch can be in). */
      seq: number;
      kind: BundleBreakKind;
      /** For bundle_mismatch: the stored checkpoint that differs. */
      checkpointSeq?: number;
    }
  | { ok: false; refused: "not_export" | "other_workspace" | "no_key" };

/** True when `v` has the outline of a Ledger_Export: an object with a workspace id and an events list. */
export function looksLikeExport(v: unknown): v is LedgerExport {
  const o = v as Record<string, unknown> | null;
  return !!o && typeof o === "object" && !Array.isArray(o) && typeof o.workspaceId === "string" && Array.isArray(o.events);
}

export function checkExportAgainstBundle(data: unknown, workspaceId: string, bundle: VerificationKeyBundle): BundleCheck {
  if (!looksLikeExport(data)) return { ok: false, refused: "not_export" };
  if (data.workspaceId !== workspaceId) return { ok: false, refused: "other_workspace" };
  const trusted = bundleTrustedKeys(bundle);
  if (!trusted) return { ok: false, refused: "no_key" };

  // 1. The file's own chain, signatures and checkpoints, against this workspace's own keys only.
  const r = verifyLedger(data, { trustedPublicKeys: trusted });
  const events = data.events;

  // 2. The stored checkpoints the file reaches, oldest first. The file's hash at each one's seq must be the stored head hash. The
  // first mismatch says the change lies between the last matching checkpoint and this one.
  const stored = [...bundle.checkpoints].sort((a, b) => a.seq - b.seq);
  let lastGood = 0;
  let mismatch: { ok: false; seq: number; kind: "bundle_mismatch"; checkpointSeq: number } | null = null;
  for (const c of stored) {
    if (c.seq > events.length) break;
    const e = events[c.seq - 1] as { hash?: unknown } | null | undefined;
    if (!e || typeof e !== "object" || e.hash !== c.headHash) {
      mismatch = { ok: false, seq: lastGood + 1, kind: "bundle_mismatch", checkpointSeq: c.seq };
      break;
    }
    lastGood = c.seq;
  }

  // The chain's own break is exact: prefer it whenever it lies within the range a stored-checkpoint mismatch points at.
  if (!r.ok && (!mismatch || r.firstBreakSeq <= mismatch.checkpointSeq)) return { ok: false, seq: r.firstBreakSeq, kind: r.kind };
  if (mismatch) return mismatch;
  const newest = stored.at(-1)?.seq ?? 0;
  return { ok: true, events: events.length, matched: stored.filter((c) => c.seq <= events.length).length, newer: newest > events.length ? newest : null };
}

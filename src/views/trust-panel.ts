// The Trust panel on /consent (CR-02 W2-I2; CR2-R29.2). Pure: no I/O, no React. It shows the chain head (the newest event's seq
// and hash), the latest signed checkpoints from the workspace's verification key bundle, and the way to /verify. In a demo copy it
// carries the Judge Mode highlight (a judge follows the tour in their own copy, decision D2); in a real workspace it never does.
import type { VerificationKeyBundle } from "../modules/consent/ledger/contracts.ts";
import { checkpointLines, type CheckpointLine } from "./verify.ts";

/** Checkpoints listed in the panel; /verify lists more. */
export const TRUST_PANEL_CHECKPOINTS = 3;
export const TRUST_PANEL_ID = "trust-panel";
export const JUDGE_SPOT_WORDS = "Judge Mode: verify this demo copy's own export. Change one line in the file and the check names it.";

export interface TrustPanelView {
  id: typeof TRUST_PANEL_ID;
  sentence: string;
  head: { seq: number; hashShort: string } | null;
  keyId: string | null;
  checkpoints: CheckpointLine[];
  /** True when the bundle could not be read: the panel says so and still offers /verify. */
  unavailable: boolean;
  /** The Judge Mode highlight, only in a demo copy. */
  judge: string | null;
  verifyHref: "/verify";
}

export function trustPanelView(input: { head: { seq: number; hash: string } | null; bundle: VerificationKeyBundle | null | "error"; demo: boolean }): TrustPanelView {
  const bundle = input.bundle === "error" ? null : input.bundle;
  const lines = bundle ? checkpointLines(bundle, TRUST_PANEL_CHECKPOINTS) : [];
  const head = input.head ? { seq: input.head.seq, hashShort: input.head.hash.slice(0, 16) } : null;
  const newest = lines[0];
  let sentence: string;
  if (!head) sentence = "No consent event yet, so the chain has no head. Once people agree, download an export and verify it.";
  else if (input.bundle === "error" || !bundle) sentence = `The chain head is event ${head.seq}. The checkpoints could not be loaded right now.`;
  else if (!newest) sentence = `The chain head is event ${head.seq}. No checkpoint has been signed yet; one is written within the hour.`;
  else if (newest.seq >= head.seq) sentence = `The chain head is event ${head.seq}, and the latest signed checkpoint covers every event up to it.`;
  else sentence = `The chain head is event ${head.seq}, and the latest signed checkpoint covers events 1 to ${newest.seq}. The next one is written within the hour.`;
  return {
    id: TRUST_PANEL_ID,
    sentence,
    head,
    keyId: bundle?.keyId ?? null,
    checkpoints: lines,
    unavailable: input.bundle === "error",
    judge: input.demo ? JUDGE_SPOT_WORDS : null,
    verifyHref: "/verify",
  };
}

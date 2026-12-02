// The data the public showcase components receive (CR-01 tasks 37.2 to 37.5). The home page builds these from Sample_Data
// (generated/sample-data.json, scripts/build-sample.ts) on the public page, or from the workspace in a demo copy.
// Type-only module: safe for browser islands.

/** One region of the Venn (Addendum 15.14 D1). */
export type VennRegionId = "memory" | "evidence" | "consent" | "gate" | "core";

export interface VennCounts {
  /** People found across chats, mail and cards. */
  memory: number;
  /** Facts with a quote or card region behind them. */
  evidence: number;
  /** Active receipts. */
  consent: number;
  withdrawn: number;
  minors: number;
  /** People in memory with evidence but no basis: held back by the Consent_Gate. */
  gate: number;
  /** People with memory, evidence and a valid basis: ready for a drafted follow-up. */
  core: number;
  /** True on public pages: the numbers are labelled "Sample data". */
  sample: boolean;
}

/** The raw side and the stitched side of the X-ray curtain, for one sample person. */
export interface CurtainSample {
  rawChat: { at: string; author: string; text: string }[];
  rawCard: string[];
  skippedNoise: { sender: string; reason: string }[];
  skippedCount: number;
  person: { name: string; organisation: string; stalledDays: number | null; score: number | null };
  quotedPrice: { text: string; quote: string } | null;
  promise: { text: string; quote: string } | null;
  basis: string;
  stitchHref: string;
  reviveHref: string;
  simulated: boolean;
}

/** A playground preset (Addendum S-02). */
export interface PlaygroundPreset {
  id: "hinglish" | "email" | "minor";
  label: string;
  text: string;
}

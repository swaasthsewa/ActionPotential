// The shape of Sample_Data (CR-01 task 36.1; CR1-R25.2, CR1-P5): what scripts/build-sample.ts writes to
// generated/sample-data.json and what the public Showcase_Pages read. Type-only module: no code runs here, so the showcase, the
// browser islands and the build script can all import it.
import type { CurtainSample, PlaygroundPreset, VennCounts } from "../../components/showcase/types.ts";

/**
 * The consent state of a sample person, as the owner's demo copy holds it after the two sample imports:
 * - active: at least one active receipt (a booth form, a card given for a follow-up, or an earlier conversation);
 * - withdrawn: they withdrew everything, so nothing may be drafted;
 * - minor: declared under 18, so nothing is recorded until a guardian agrees (guardian pending);
 * - none: no basis yet (a card says nothing about consent), so the Consent_Gate holds them back.
 */
export type SampleConsent = "active" | "withdrawn" | "minor" | "none";

/** Where a sample source came from. `record` is a conversation the demo copy holds as history (the stalled deal, the cases). */
export type SampleSourceKind = "chat_window" | "mail_thread" | "card" | "record";

export interface SampleSource {
  id: string;
  kind: SampleSourceKind;
  /** Plain words for the source, for example "WhatsApp chat with Meera Kapoor, part 2 of 5". */
  label: string;
  /** ISO time of the first message, the card's capture or the record's first line; null when unknown. */
  occurredAt: string | null;
}

export interface SampleFact {
  id: string;
  /** The sample person the fact belongs to, or null for a fact about someone only mentioned in passing. */
  personId: string | null;
  kind: string;
  value: string;
  /** The exact line the value was read from (Evidence). For a card it is the card region's own text. */
  quote: string;
  sourceId: string;
  /** For a card fact, the region the value was read from; null for a quote. */
  region: string | null;
  confidence: "high" | "medium";
}

export interface SamplePerson {
  id: string;
  name: string;
  organisation: string | null;
  consent: SampleConsent;
  /** The basis in one plain sentence, or why there is none. */
  basis: string;
  /** Active receipts this person holds. */
  activeReceipts: number;
  sourceIds: string[];
  /** The kinds of their sources, in a fixed order. */
  sourceKinds: SampleSourceKind[];
  factCount: number;
}

export interface SampleStalledDeal {
  personId: string;
  person: string;
  organisation: string;
  stage: string;
  stallReason: string;
  /** Rupees. */
  valueQuoted: number;
  /** The quoted value as written in Indian English, for example "Rs 2,00,000". */
  valueText: string;
  lastInteractionAt: string;
  daysQuiet: number;
  score: number;
  factors: { name: string; points: number; max: number }[];
  summary: string;
}

export interface SampleFunnelStage {
  stage: "all" | "captured" | "talked" | "quoted" | "quiet" | "won";
  label: string;
  count: number;
}

export interface SampleData {
  /** Bumped when the shape changes. */
  version: 1;
  /** The fixed Clock reading the sample was built for (never the build machine's time, so the file is deterministic). */
  builtAt: string;
  workspaceName: string;
  people: SamplePerson[];
  facts: SampleFact[];
  sources: SampleSource[];
  stalledDeal: SampleStalledDeal;
  venn: VennCounts;
  funnel: SampleFunnelStage[];
  mailbox: { mails: number; kept: number; skipped: number; threads: number; skippedSenders: { sender: string; reason: string; count: number }[] };
  curtain: CurtainSample;
  presets: PlaygroundPreset[];
}

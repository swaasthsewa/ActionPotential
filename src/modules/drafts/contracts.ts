// Contract: the one way to create a draft (CR2-R2.1, CR2-R9.4, CR2-P2). Implemented by zone ZB; used by ZC, ZE, ZF, ZH, ZK.
// composeDraft runs the Consent_Gate for the draft's own purpose and channel, the injection check and the number check
// (sources plus the workspace's Own_Identifiers), stores a waiting draft with its origin, and never sends anything.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { boundComposer } from "./compose.ts";
import type { SourceItem } from "../../platform/ai-gateway/index.ts";
import type { Channel, ConsentPurpose } from "../consent/types.ts";
import type { Draft } from "./index.ts";

/** Where a draft came from (`drafts.origin`, migration 0038). */
export const DRAFT_ORIGINS = ["manual", "expo", "visitor_qr", "guardian", "revival", "campaign", "demo"] as const;
export type DraftOrigin = (typeof DRAFT_ORIGINS)[number];

/** Why composeDraft made no draft. `message` is plain words for the page; it never holds personal data. */
export const BLOCK_REASONS = ["no_basis", "withdrawn", "minor", "no_channel", "clear_no", "injection", "number_check", "budget"] as const;
export type BlockReason = (typeof BLOCK_REASONS)[number];
export interface Blocked {
  reason: BlockReason;
  message: string;
}

export interface ComposeDraftInput {
  personId: string;
  purpose: ConsentPurpose;
  channel: Channel;
  /** Email subject; ignored for WhatsApp. */
  subject?: string;
  /** The editable text. Without it the AI Gateway writes the purpose's draft from `sources`. */
  body?: string;
  origin: DraftOrigin;
  campaignId?: string;
  /** The evidence the text may rely on; numbers in the text must occur in these or in the Own_Identifiers. */
  sources?: SourceItem[];
  /** The source ids the text cites (an AI-written body's evidence_refs). */
  evidenceRefs?: string[];
  /** True when a Simulator port wrote `body` (CR1-R14.1), so the desk shows the Simulated tag. */
  simulated?: boolean;
  /** The signed-in member the create's audit row names; "system" when absent (a Worker job). */
  actor?: string;
}

export type ComposeResult = { ok: true; draft: Draft } | { ok: false; blocked: Blocked };

/**
 * Built by ZB in W1-B3 (src/modules/drafts/compose.ts): the composer this process bound with bindComposeDraft, or the Postgres
 * default (compose-pg.ts), loaded only when nothing is bound.
 */
export async function composeDraft(input: ComposeDraftInput, ctx: WorkspaceContext): Promise<ComposeResult> {
  const compose = boundComposer() ?? (await import("./compose-pg.ts")).defaultPgComposer();
  return (await compose)(input, ctx);
}

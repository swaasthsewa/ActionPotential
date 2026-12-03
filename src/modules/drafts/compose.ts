// composeDraft's core (CR2-R9.4, CR2-R9.5, CR2-P1, CR2-P2). The contract in contracts.ts calls the composer bound for the
// process (bindComposeDraft), or the Postgres default in compose-pg.ts. Every draft of every origin goes through `compose`:
//   1. the person: not found throws; erased is no_basis; withdrawn is withdrawn;
//   2. a clear no from them (their newest inbound message) is clear_no;
//   3. the channel: no WhatsApp number or email on file is no_channel (a guardian draft is addressed to the guardian, W2-F3);
//   4. the Consent_Gate for the draft's own purpose and channel (use "revival" for a revival), before any AI call;
//   5. the text: the caller's body, or the AI writer's from `sources` (a budget refusal is budget);
//   6. the injection check on the body and subject;
//   7. the number check: every number must occur as a whole number in the sources or in the Own_Identifiers;
//   8. createIfAllowed, which asks the gate again and stores a waiting draft only when it still allows.
// A refusal stores nothing (CR2-P2), so a blocked draft never exists. Nothing is ever sent: a draft waits for a person.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import type { ConsentCheck, ConsentGate } from "../consent/gate/index.ts";
import { MINOR_GATE_REASONS } from "../consent/gate/index.ts";
import type { Channel } from "../consent/types.ts";
import { injectionCheck } from "../../platform/injection-check/index.ts";
import type { OwnNumbers } from "../../platform/ai-gateway/draft-guard.ts";
import { GatewayError, type SourceItem } from "../../platform/ai-gateway/index.ts";
import { CHANNELS, PURPOSES, UNGROUNDED_REASON, checkNumbers, type DraftWriter, type PersonContact, type PersonDirectory } from "./index.ts";
import { DRAFT_ORIGINS, type BlockReason, type Blocked, type ComposeDraftInput, type ComposeResult, type DraftOrigin } from "./contracts.ts";

/**
 * What composeDraft takes. The contract's input plus three optional fields the existing callers need to keep their behaviour
 * (requested from Z0 for ComposeDraftInput): the evidence refs the AI cited, whether a Simulator wrote the text, and the
 * signed-in member the create's audit row names.
 */
export interface ComposeRequest extends ComposeDraftInput {
  evidenceRefs?: string[];
  simulated?: boolean;
  actor?: string;
}

export type ComposeFn = (input: ComposeRequest, ctx: WorkspaceContext) => Promise<ComposeResult>;

/** The text an AI writer returns for a draft without a body. */
export interface WrittenText {
  body: string;
  evidenceRefs?: string[];
  simulated?: boolean;
}

/** Writes a draft's text from its sources (the AI Gateway in a process that has one). Throws GatewayError on a refusal. */
export type DraftTextWriter = (
  req: { personId: string; purpose: ComposeDraftInput["purpose"]; channel: Channel; origin: DraftOrigin; sources: SourceItem[] },
  ctx: WorkspaceContext,
) => Promise<WrittenText>;

export interface ComposeDeps {
  drafts: Pick<DraftWriter, "createIfAllowed">;
  gate: ConsentGate;
  people: Pick<PersonDirectory, "get">;
  /** The business's own identifiers (src/ops/contracts.ts ownIdentifiers). A failed read counts as none. */
  ownIdentifiers(workspaceId: string): Promise<OwnNumbers>;
  /** True when the person's newest inbound message is a clear no (interactions.clear_no). */
  saidNo(workspaceId: string, personId: string): Promise<boolean>;
  /** The AI writer for a draft without a body. Without one, a draft needs a body. */
  write?: DraftTextWriter;
}

/** CR2-R9.4: the fixed words of each refusal. Plain, no personal data, so a page can show them as they are. */
export const BLOCK_MESSAGES: Record<Exclude<BlockReason, "no_channel">, string> = {
  no_basis: "No draft was made: they have not agreed to this kind of message on this channel.",
  withdrawn: "No draft was made: they withdrew their consent for this kind of message.",
  minor: "No draft was made: they are marked as under 18, and only a follow-up their guardian agreed to is allowed.",
  clear_no: "No draft was made: they said a clear no.",
  injection: "No draft was made: the text reads like instructions to the AI, so it was held back.",
  // The number check's existing fail-closed words (CR1-R38.2), so every refusal of an ungrounded number reads the same.
  number_check: UNGROUNDED_REASON,
  budget: "No draft was made: the AI budget ran out. Write the message yourself, or try again after the budget resets.",
};

export function noChannelMessage(channel: Channel): string {
  return channel === "whatsapp" ? "No draft was made: there is no WhatsApp number on file for them." : "No draft was made: there is no email address on file for them.";
}

export const blocked = (reason: BlockReason, channel: Channel = "whatsapp"): { ok: false; blocked: Blocked } => ({
  ok: false,
  blocked: { reason, message: reason === "no_channel" ? noChannelMessage(channel) : BLOCK_MESSAGES[reason] },
});

const MINOR_REASONS: ReadonlySet<string> = new Set(Object.values(MINOR_GATE_REASONS));

/** The Blocked reason of a Consent_Gate refusal. Anything the gate did not name (an error, an erasure) is no_basis. */
export function reasonOfGate(gateReason: string): BlockReason {
  if (MINOR_REASONS.has(gateReason)) return "minor";
  if (/withdrawn/i.test(gateReason)) return "withdrawn";
  return "no_basis";
}

// ---- The checks before any text exists (steps 1 to 4) ----
// composeDraft runs them on every draft; the composer's purpose list (compose-options.ts, CR2-R19.1) runs the same functions
// for each purpose and channel, so a purpose it offers is one composeDraft accepts up to the text checks.

/** Step 1: an erased person is no_basis, a withdrawn one withdrawn; null for an active person. */
export function personBlock(person: Pick<PersonContact, "status">): BlockReason | null {
  if (person.status === "erased") return "no_basis";
  if (person.status === "withdrawn") return "withdrawn";
  return null;
}

/** Step 3: true when there is no WhatsApp number or email on file for the channel (a guardian draft goes to the guardian). */
export function channelMissing(person: Pick<PersonContact, "phoneE164" | "email">, channel: Channel, origin: DraftOrigin): boolean {
  return origin !== "guardian" && (channel === "whatsapp" ? !person.phoneE164 : !person.email);
}

/** Step 4: the Consent_Gate's answer; an error is a refusal, like any doubt. */
export async function gateAnswer(gate: ConsentGate, check: ConsentCheck, ctx: WorkspaceContext): Promise<{ allowed: boolean; reason?: string }> {
  try {
    return await gate.allow(check, ctx);
  } catch {
    return { allowed: false, reason: "consent could not be checked" };
  }
}

export function createComposer(deps: ComposeDeps): ComposeFn {
  return async (input, ctx) => {
    if (!input?.personId) throw new Error("a draft is addressed to one person");
    if (!PURPOSES.includes(input.purpose)) throw new Error("unknown consent purpose");
    if (!CHANNELS.includes(input.channel)) throw new Error("drafts use WhatsApp or email only");
    if (!(DRAFT_ORIGINS as readonly string[]).includes(input.origin)) throw new Error("unknown draft origin");
    const { personId, purpose, channel, origin } = input;
    const ws = ctx.workspaceId;
    const use = origin === "revival" ? ("revival" as const) : undefined;

    const person = await deps.people.get(ws, personId);
    if (!person) throw new Error("person not found");
    const gone = personBlock(person);
    if (gone) return blocked(gone);
    if (await deps.saidNo(ws, personId)) return blocked("clear_no");
    if (channelMissing(person, channel, origin)) return blocked("no_channel", channel);

    // The gate first, so a refusal costs no AI call. createIfAllowed asks it again at the moment of the insert.
    const gate = await gateAnswer(deps.gate, { personId, purpose, channel, ...(use ? { use } : {}) }, ctx);
    if (!gate.allowed) return blocked(reasonOfGate(gate.reason ?? ""));

    const sources = input.sources ?? [];
    let body = input.body?.trim() ?? "";
    let evidenceRefs = input.evidenceRefs ?? [];
    let simulated = input.simulated === true;
    if (!body) {
      if (!deps.write) throw new Error("composeDraft needs a body here: no AI writer is bound in this process");
      try {
        const w = await deps.write({ personId, purpose, channel, origin, sources }, ctx);
        body = w.body.trim();
        evidenceRefs = w.evidenceRefs ?? [];
        simulated = w.simulated === true;
      } catch (e) {
        if (e instanceof GatewayError && e.code === "budget") return blocked("budget");
        if (e instanceof GatewayError && e.code === "injection_withheld") return blocked("injection");
        throw e;
      }
      if (!body) throw new Error("the AI writer returned no text");
    }
    const subject = channel === "email" ? input.subject?.trim() || undefined : undefined;

    // Outside text is data: a body or subject that reads like instructions is held back (AC-R31.1).
    if (injectionCheck(subject ? `${subject}\n${body}` : body) === "withhold") return blocked("injection");

    let own: OwnNumbers | undefined;
    try {
      own = await deps.ownIdentifiers(ws);
    } catch {
      own = undefined;
    }
    if (!checkNumbers(subject ? `${subject}\n${body}` : body, sources, own).ok) return blocked("number_check");

    const r = await deps.drafts.createIfAllowed(
      {
        personId,
        purpose,
        channel,
        body,
        ...(subject ? { subject } : {}),
        evidenceRefs,
        simulated,
        ...(input.sources ? { sources: input.sources } : {}),
        origin,
        ...(input.campaignId ? { campaignId: input.campaignId } : {}),
        ...(use ? { use } : {}),
        ...(input.actor ? { actor: input.actor } : {}),
      },
      ctx,
    );
    return r.ok ? { ok: true, draft: r.draft } : blocked(reasonOfGate(r.reason));
  };
}

// ---- The process binding ----

/** A composer, or `{ lazy }`: a factory called once, on the first draft (for a process whose pool is built on first use). */
export type ComposerSource = ComposeFn | { lazy: () => Promise<ComposeFn> };
let bound: ComposerSource | null = null;
let resolved: Promise<ComposeFn> | null = null;

/**
 * Binds the composer composeDraft uses in this process. The Web process and the Worker bind one built on their own
 * transaction client (createPgComposer), so a composeDraft call inside a workspace transaction joins it. Tests bind a
 * composer on fakes and unbind it with null after.
 */
export function bindComposeDraft(source: ComposerSource | null): void {
  bound = source;
  resolved = null;
}

/** The bound composer, or null when none is bound. A failed factory is tried again on the next draft. */
export function boundComposer(): Promise<ComposeFn> | null {
  const b = bound;
  if (!b) return null;
  if (typeof b === "function") return Promise.resolve(b);
  resolved ??= b.lazy().catch((e: unknown) => {
    resolved = null;
    throw e;
  });
  return resolved;
}

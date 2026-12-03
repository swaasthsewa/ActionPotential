// eligibleAudience's core (CR-02 W2-H1 input; CR2-R2.3, CR2-R27.1, CR2-P4). For an owner's filter (purpose and channel, and
// optionally an event, a capture tag and a deal stage), every matching person is either eligible or excluded with one reason,
// never both. The reasons follow composeDraft's own checks (src/modules/drafts/compose.ts), in this order:
//   1. an erased person is no_basis, a withdrawn one withdrawn (personBlock);
//   2. a person marked as under 18 is minor: a campaign is never for a minor (the guardian flow is its own draft);
//   3. a clear no as their newest inbound message is clear_no;
//   4. no WhatsApp number or email on file for the channel is no_channel (channelMissing);
//   5. the Consent_Gate for the purpose and channel: allowed is eligible, a refusal maps through reasonOfGate (minor, withdrawn,
//      otherwise no_basis; an error is a refusal).
// So every eligible person passes the gate at that moment, and an excluded person would be refused by composeDraft too.
// It records nothing: no receipt, no audit row, no draft (CR2-R2.3). A process wires its source once with configureAudience
// (the Web on its workspace client in src/web-data.ts), like configureReminders and configureOwnWorkspace.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { TAGS } from "../capture/index.ts";
import { DEAL_STAGES } from "../pipeline/board.ts";
import { CHANNELS, PURPOSES } from "../drafts/index.ts";
import { channelMissing, gateAnswer, personBlock, reasonOfGate } from "../drafts/compose.ts";
import type { ConsentGate } from "./gate/index.ts";
import type { Audience, AudienceFilter, ExclusionReason } from "./contracts.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One person the filter matched, with what the checks before the gate need. */
export interface AudienceCandidate {
  id: string;
  name: string;
  status: "active" | "withdrawn" | "erased";
  minor: boolean;
  phoneE164: string | null;
  email: string | null;
  /** Their newest inbound message is a clear no (interactions.clear_no). */
  saidNo: boolean;
}

/** Reads the people a filter matches, inside the workspace's scope. Reads only. */
export interface AudienceSource {
  candidates(workspaceId: string, filter: AudienceFilter): Promise<AudienceCandidate[]>;
}

export type AudienceReader = (filter: AudienceFilter, ctx: WorkspaceContext) => Promise<Audience>;

/** Refused filters throw this, with plain words; no person is read. */
export class AudienceFilterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AudienceFilterError";
  }
}

/** Checks the filter at the boundary. Throws AudienceFilterError for anything outside the fixed values. */
export function checkFilter(f: AudienceFilter): AudienceFilter {
  if (!f || !PURPOSES.includes(f.purpose)) throw new AudienceFilterError("Choose a purpose from the list.");
  if (!CHANNELS.includes(f.channel)) throw new AudienceFilterError("Choose WhatsApp or email.");
  if (f.eventId !== undefined && !UUID.test(f.eventId)) throw new AudienceFilterError("That event is not in this workspace.");
  if (f.tag !== undefined && !(TAGS as readonly string[]).includes(f.tag)) throw new AudienceFilterError("Choose hot, warm or cold.");
  if (f.stage !== undefined && !DEAL_STAGES.includes(f.stage)) throw new AudienceFilterError("Choose a stage from the list.");
  return {
    purpose: f.purpose,
    channel: f.channel,
    ...(f.eventId !== undefined ? { eventId: f.eventId.toLowerCase() } : {}),
    ...(f.tag !== undefined ? { tag: f.tag } : {}),
    ...(f.stage !== undefined ? { stage: f.stage } : {}),
  };
}

const asExclusion = (r: string): ExclusionReason => (r === "minor" || r === "withdrawn" || r === "clear_no" || r === "no_channel" ? r : "no_basis");

/** The one reason a candidate is excluded before the gate, or null when only the gate is left to ask. */
export function preGateReason(c: AudienceCandidate, channel: AudienceFilter["channel"]): ExclusionReason | null {
  const gone = personBlock(c);
  if (gone) return asExclusion(gone);
  if (c.minor) return "minor";
  if (c.saidNo) return "clear_no";
  if (channelMissing(c, channel, "campaign")) return "no_channel";
  return null;
}

export function createAudienceReader(deps: { source: AudienceSource; gate: ConsentGate }): AudienceReader {
  return async (raw, ctx) => {
    const filter = checkFilter(raw);
    const ws = ctx.workspaceId;
    const out: Audience = { eligible: [], excluded: [] };
    const seen = new Set<string>();
    for (const c of await deps.source.candidates(ws, filter)) {
      // A person is in the result once, so eligible and excluded stay disjoint whatever the source returns.
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      const before = preGateReason(c, filter.channel);
      if (before) {
        out.excluded.push({ personId: c.id, reason: before });
        continue;
      }
      // One at a time: inside a caller's workspace transaction the reads share one connection.
      const gate = await gateAnswer(deps.gate, { personId: c.id, purpose: filter.purpose, channel: filter.channel }, ctx);
      if (gate.allowed) out.eligible.push({ id: c.id, name: c.name });
      else out.excluded.push({ personId: c.id, reason: asExclusion(reasonOfGate(gate.reason ?? "")) });
    }
    return out;
  };
}

// ---- The process wiring ----

export class AudienceNotConfigured extends Error {
  constructor() {
    super("the audience reader is not configured in this process: call configureAudience first");
    this.name = "AudienceNotConfigured";
  }
}

type Factory = () => Promise<AudienceReader>;
let factory: Factory | null = null;
let built: Promise<AudienceReader> | null = null;

/** Wires the reader for this process, built once on first use; null unwires it (tests). */
export function configureAudience(f: Factory | null): void {
  factory = f;
  built = null;
}

/** The wired reader. Unwired, AudienceNotConfigured; a failed factory is tried again on the next call. */
export function audienceReader(): Promise<AudienceReader> {
  if (!factory) return Promise.reject(new AudienceNotConfigured());
  const f = factory;
  built ??= f().catch((e: unknown) => {
    built = null;
    throw e;
  });
  return built;
}

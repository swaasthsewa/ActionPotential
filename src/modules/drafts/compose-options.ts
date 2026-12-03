// The manual composer's server-side read (CR-02 W2-B4; CR2-R19.1). For one person it answers, for every Purpose and both
// channels, whether composeDraft would accept a draft up to its text checks, and if not, why. It runs the same steps in the same
// order as composeDraft (compose.ts: personBlock, the clear no, channelMissing, gateAnswer), so a purpose the composer enables
// is one composeDraft accepts, and a disabled one carries composeDraft's own BlockReason. It also reads the person's own
// sources (their accepted facts with a quote), which the live number check and the saved draft ground numbers against.
// Reads only: it writes nothing, records nothing in the ledger and sends nothing.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import type { SourceItem } from "../../platform/ai-gateway/index.ts";
import { createConsentGate, type ConsentGate } from "../consent/gate/index.ts";
import { createPgConsentStore } from "../consent/ledger/pg-store.ts";
import type { Channel, ConsentPurpose } from "../consent/types.ts";
import { createPgPersonDirectory } from "../identity/pg-store.ts";
import { CHANNELS, PURPOSES, type PersonDirectory } from "./index.ts";
import { channelMissing, gateAnswer, personBlock, reasonOfGate } from "./compose.ts";
import { lastInboundClearNo } from "./compose-pg.ts";
import type { BlockReason } from "./contracts.ts";

/** The most facts one person's sources hold (newest first). */
export const MAX_PERSON_SOURCES = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ComposeChannelOption {
  channel: Channel;
  allowed: boolean;
  /** composeDraft's reason for refusing this purpose on this channel; null when allowed. */
  reason: BlockReason | null;
}

export interface ComposePurposeOption {
  purpose: ConsentPurpose;
  channels: ComposeChannelOption[];
}

export interface ComposeOptions {
  personId: string;
  /** The person's display name, or null for a person who withdrew or was erased (the composer then names nobody). */
  name: string | null;
  purposes: ComposePurposeOption[];
  /** The person's own sources: what a number in a manual draft may be grounded in, besides the Own_Identifiers. */
  sources: SourceItem[];
}

export interface ComposeProfile {
  name: string;
  sources: SourceItem[];
}

export interface ComposeOptionsDeps {
  gate: ConsentGate;
  people: Pick<PersonDirectory, "get">;
  /** True when the person's newest inbound message is a clear no (composeDraft's step 2). */
  saidNo(workspaceId: string, personId: string): Promise<boolean>;
  /** The person's name and own sources, or null when the person is not in the workspace. */
  profile(workspaceId: string, personId: string): Promise<ComposeProfile | null>;
}

/** The purposes x channels answer for one person, or null when the person is not in the workspace. */
export async function composeOptions(deps: ComposeOptionsDeps, personId: string, ctx: WorkspaceContext): Promise<ComposeOptions | null> {
  if (typeof personId !== "string" || !UUID.test(personId)) return null;
  const ws = ctx.workspaceId;
  const person = await deps.people.get(ws, personId);
  if (!person) return null;
  const profile = await deps.profile(ws, personId);
  if (!profile) return null;
  const gone = personBlock(person);
  // The same order as composeDraft: who they are, a clear no, the channel on file, then the gate per purpose and channel.
  const saidNo = gone === null && (await deps.saidNo(ws, personId));
  const purposes: ComposePurposeOption[] = [];
  for (const purpose of PURPOSES) {
    const channels: ComposeChannelOption[] = [];
    for (const channel of CHANNELS) {
      let reason: BlockReason | null = gone ?? (saidNo ? "clear_no" : channelMissing(person, channel, "manual") ? "no_channel" : null);
      if (reason === null) {
        const g = await gateAnswer(deps.gate, { personId, purpose, channel }, ctx);
        if (!g.allowed) reason = reasonOfGate(g.reason ?? "");
      }
      channels.push({ channel, allowed: reason === null, reason });
    }
    purposes.push({ purpose, channels });
  }
  return { personId, name: gone ? null : profile.name, purposes, sources: gone ? [] : profile.sources };
}

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/**
 * The person's name and own sources on Postgres: their accepted facts with a quote (not rejected; confirmed, or of high or
 * medium confidence, or a promise_due), newest first, at most MAX_PERSON_SOURCES, each as `fact:<id>` with the quote as text.
 */
export async function loadComposeProfile(client: TxClient, ws: string, personId: string): Promise<ComposeProfile | null> {
  if (!UUID.test(personId)) return null;
  return withWorkspace(client, ws, async (tx) => {
    const p = rowsOf(await tx.query("SELECT display_name FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, personId]))[0];
    if (!p) return null;
    const facts = rowsOf(
      await tx.query(
        "SELECT id, quote FROM facts WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND quote IS NOT NULL AND btrim(quote) <> '' " +
          "AND status <> 'rejected' AND (status = 'confirmed' OR confidence_label IN ('high', 'medium') OR kind = 'promise_due') " +
          "ORDER BY created_at DESC, id DESC LIMIT $3::int",
        [ws, personId, MAX_PERSON_SOURCES],
      ),
    );
    return { name: String(p.display_name ?? ""), sources: facts.map((f) => ({ id: `fact:${String(f.id)}`, text: String(f.quote) })) };
  });
}

/** composeOptions on Postgres, on the caller's workspace client (src/web-data.ts workspaceClient). */
export function loadComposeOptions(client: TxClient, ctx: WorkspaceContext, personId: string): Promise<ComposeOptions | null> {
  return composeOptions(
    {
      gate: createConsentGate({ store: createPgConsentStore(client) }),
      people: createPgPersonDirectory(client),
      saidNo: (ws, id) => lastInboundClearNo(client, ws, id),
      profile: (ws, id) => loadComposeProfile(client, ws, id),
    },
    personId,
    ctx,
  );
}

// Launching a wave (CR-02 W2-H2; CR2-R27.2, CR2-P4; design "Campaigns"). One workspace transaction:
//   1. take the campaign's wave lock, so a second submit of the same wave waits for the first;
//   2. a wave number already launched answers "already" with that wave (a double submit makes no second wave); a number past
//      the next one is refused as stale;
//   3. check the template again (the number check with today's Own_Identifiers, and the injection check);
//   4. recompute the audience through eligibleAudience, so a person who withdrew after the preview is excluded;
//   5. for each eligible person not yet drafted by this campaign (at most WAVE_LIMIT), composeDraft with origin campaign, the
//      campaign id and the personalised template; composeDraft adds the footer with the receipt's withdraw link and asks the
//      Consent_Gate again at the insert. A refusal is recorded as excluded with composeDraft's reason, and no draft exists;
//      With no one new to draft, or when composeDraft refused everyone, nothing is recorded and the answer is "nobody";
//   6. store the wave with its counts and one member row per person looked at (eligible with the draft, or excluded with the
//      reason), and one audit row with the counts only.
// A throw anywhere rolls the whole wave back: no draft, no wave, no member row. composeDraft is always given the body, so no
// AI call runs inside the transaction (CR2-P9).
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import type { Audience, AudienceFilter } from "../consent/contracts.ts";
import type { ComposeDraftInput, ComposeResult } from "../drafts/contracts.ts";
import type { OwnNumbers } from "../../platform/ai-gateway/draft-guard.ts";
import {
  audienceFilter,
  MAX_WAVES,
  nextWave,
  personalise,
  planWave,
  templateProblem,
  type Campaign,
  type CampaignMember,
  type CampaignWave,
  type MemberReason,
  type TemplateProblem,
} from "./index.ts";

export interface WaveRecord {
  campaignId: string;
  wave: number;
  launchedBy: string;
  drafted: number;
  excluded: number;
  queued: number;
}

/** What a launch needs from the database. Every call runs inside `inTransaction`'s workspace transaction. */
export interface LaunchStore {
  /** Takes the campaign's transaction-scoped wave lock. */
  lockWaves(workspaceId: string, campaignId: string): Promise<void>;
  campaign(workspaceId: string, campaignId: string): Promise<Campaign | null>;
  waves(workspaceId: string, campaignId: string): Promise<CampaignWave[]>;
  /** People this campaign already drafted (eligible member rows of any wave). */
  draftedPeople(workspaceId: string, campaignId: string): Promise<Set<string>>;
  /** Inserts the wave, its member rows and the audit row, in that order. */
  recordWave(wave: WaveRecord, members: CampaignMember[], ctx: WorkspaceContext): Promise<void>;
}

export interface LaunchDeps {
  /** One workspace transaction around the whole launch. */
  inTransaction<T>(workspaceId: string, fn: () => Promise<T>): Promise<T>;
  store: LaunchStore;
  audience(filter: AudienceFilter, ctx: WorkspaceContext): Promise<Audience>;
  compose(input: ComposeDraftInput, ctx: WorkspaceContext): Promise<ComposeResult>;
  ownIdentifiers(workspaceId: string): Promise<OwnNumbers>;
}

export type LaunchResult =
  | { ok: true; already: boolean; wave: number; drafted: number; excluded: number; queued: number }
  | { ok: false; code: "not_found" | "stale" | "too_many_waves" | "nobody" }
  | { ok: false; code: "template"; problem: TemplateProblem };

export async function launchWave(deps: LaunchDeps, req: { campaignId: string; wave: number; actor: string }, ctx: WorkspaceContext): Promise<LaunchResult> {
  const ws = ctx.workspaceId;
  if (!Number.isSafeInteger(req.wave) || req.wave < 1) return { ok: false, code: "stale" };
  return deps.inTransaction(ws, async () => {
    await deps.store.lockWaves(ws, req.campaignId);
    const campaign = await deps.store.campaign(ws, req.campaignId);
    if (!campaign) return { ok: false, code: "not_found" } as const;
    const waves = await deps.store.waves(ws, req.campaignId);
    const done = waves.find((w) => w.wave === req.wave);
    if (done) return { ok: true, already: true, wave: done.wave, drafted: done.drafted, excluded: done.excluded, queued: done.queued } as const;
    if (req.wave !== nextWave(waves)) return { ok: false, code: "stale" } as const;
    if (req.wave > MAX_WAVES) return { ok: false, code: "too_many_waves" } as const;

    let own: OwnNumbers | undefined;
    try {
      own = await deps.ownIdentifiers(ws);
    } catch {
      // A failed read counts as no identifiers, so the check stays closed (as composeDraft does).
      own = undefined;
    }
    const template = { subject: campaign.subject, body: campaign.body };
    const problem = templateProblem(null, template, campaign.channel, own);
    if (problem) return { ok: false, code: "template", problem } as const;

    const audience = await deps.audience(audienceFilter(campaign), ctx);
    const plan = planWave(audience, await deps.store.draftedPeople(ws, campaign.id));
    // No one new to draft: no wave is recorded, so the numbers stay those of real waves.
    if (plan.toDraft.length === 0) return { ok: false, code: "nobody" } as const;
    const members: CampaignMember[] = plan.excluded.map((x) => ({ personId: x.personId, eligibility: "excluded", reason: x.reason, draftId: null }));
    let drafted = 0;
    // One at a time: inside the transaction every composeDraft shares the one connection.
    for (const person of plan.toDraft) {
      const text = personalise(template, person);
      const r = await deps.compose(
        {
          personId: person.id,
          purpose: campaign.purpose,
          channel: campaign.channel,
          ...(text.subject ? { subject: text.subject } : {}),
          body: text.body,
          origin: "campaign",
          campaignId: campaign.id,
          actor: req.actor,
        },
        ctx,
      );
      if (r.ok) {
        drafted++;
        members.push({ personId: person.id, eligibility: "eligible", reason: null, draftId: r.draft.id });
      } else {
        members.push({ personId: person.id, eligibility: "excluded", reason: r.blocked.reason as MemberReason, draftId: null });
      }
    }
    // composeDraft refused everyone it was offered (it stored nothing): no wave is recorded either.
    if (drafted === 0) return { ok: false, code: "nobody" } as const;
    const excluded = members.length - drafted;
    await deps.store.recordWave({ campaignId: campaign.id, wave: req.wave, launchedBy: req.actor, drafted, excluded, queued: plan.queued }, members, ctx);
    return { ok: true, already: false, wave: req.wave, drafted, excluded, queued: plan.queued } as const;
  });
}

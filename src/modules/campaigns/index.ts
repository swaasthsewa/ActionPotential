// Campaigns (CR-02 W2-H1, W2-H2; CR2-R27.1, CR2-R27.2, CR2-R27.3, CR2-P4; design "Campaigns"). Pure: no I/O.
// A campaign is an owner's audience filter (event, capture tag, deal stage; each optional), the purpose and channel the
// Consent_Gate is asked for, and one template (an email subject and a body). The audience always comes from eligibleAudience
// (src/modules/consent/contracts.ts), which reads the gate and records nothing. A wave turns the template into one waiting
// draft per eligible person through composeDraft (origin campaign), at most WAVE_LIMIT people per wave; the rest wait for the
// next wave. Nothing is ever sent: each draft waits on the Approval desk for a person.
// This file holds the fixed values, the form and filter parsing, the template rules (the existing number check with the
// workspace's Own_Identifiers, and the injection check), the plain words of each exclusion reason, the wave plan and the
// progress tally. Other modules are read only through their contracts; the shared types come from those contracts.
import type { Channel, ConsentPurpose } from "../consent/types.ts";
import type { Audience, AudienceFilter, ExclusionReason, PersonRef } from "../consent/contracts.ts";
import type { BlockReason } from "../drafts/contracts.ts";
import { numbersNotInSources, type OwnNumbers } from "../../platform/ai-gateway/draft-guard.ts";
import { injectionCheck } from "../../platform/injection-check/index.ts";

type Tag = NonNullable<AudienceFilter["tag"]>;
type DealStage = NonNullable<AudienceFilter["stage"]>;

/** The purposes a campaign may ask the gate for (the Consent_Gate's purposes; a unit test keeps the lists equal). */
export const CAMPAIGN_PURPOSES = ["follow_up", "marketing_email", "marketing_whatsapp", "event_updates", "admissions_updates"] as const satisfies readonly ConsentPurpose[];
export const CAMPAIGN_CHANNELS = ["whatsapp", "email"] as const satisfies readonly Channel[];
/** Capture tags and deal stages a filter may name (src/modules/capture TAGS and src/modules/pipeline DEAL_STAGES). */
export const CAMPAIGN_TAGS = ["hot", "warm", "cold"] as const satisfies readonly Tag[];
export const CAMPAIGN_STAGES = ["new", "contacted", "quoted", "negotiating", "won", "lost"] as const satisfies readonly DealStage[];

/** A wave drafts at most this many people: the Approval desk lists 100 open drafts at a time. */
export const WAVE_LIMIT = 100;
/** Waves per campaign (campaign_waves.wave CHECK). */
export const MAX_WAVES = 1000;
export const MAX_NAME_CHARS = 120;
export const MAX_SUBJECT_CHARS = 200;
export const MAX_BODY_CHARS = 2000;
/** The one placeholder a template may use: the person's name as it is stored. */
export const NAME_PLACEHOLDER = "{name}";

/** Every reason a member of a wave can be excluded: eligibleAudience's, then composeDraft's own refusals. */
export const MEMBER_REASONS = ["no_basis", "withdrawn", "minor", "no_channel", "clear_no", "injection", "number_check", "budget"] as const satisfies readonly BlockReason[];
export type MemberReason = (typeof MEMBER_REASONS)[number];

export interface CampaignFilter {
  eventId?: string;
  tag?: Tag;
  stage?: DealStage;
}

export interface CampaignAudienceSpec {
  purpose: ConsentPurpose;
  channel: Channel;
  filter: CampaignFilter;
}

export interface Campaign extends CampaignAudienceSpec {
  id: string;
  workspaceId: string;
  name: string;
  subject: string | null;
  body: string;
  createdBy: string;
  createdAt: string;
}

export interface CampaignWave {
  wave: number;
  launchedAt: string;
  launchedBy: string;
  drafted: number;
  excluded: number;
  queued: number;
}

export interface CampaignMember {
  personId: string;
  eligibility: "eligible" | "excluded";
  reason: MemberReason | null;
  draftId: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

/** The eligibleAudience filter of a campaign. */
export function audienceFilter(c: CampaignAudienceSpec): AudienceFilter {
  return {
    purpose: c.purpose,
    channel: c.channel,
    ...(c.filter.eventId ? { eventId: c.filter.eventId } : {}),
    ...(c.filter.tag ? { tag: c.filter.tag } : {}),
    ...(c.filter.stage ? { stage: c.filter.stage } : {}),
  };
}

/** The stored filter (campaigns.filter jsonb) read back; anything unexpected is dropped, never trusted. */
export function filterFromJson(v: unknown): CampaignFilter {
  const o = (typeof v === "string" ? safeJson(v) : v) as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || Array.isArray(o)) return {};
  return {
    ...(isUuid(o.eventId) ? { eventId: o.eventId.toLowerCase() } : {}),
    ...(isOneOf(CAMPAIGN_TAGS, o.tag) ? { tag: o.tag } : {}),
    ...(isOneOf(CAMPAIGN_STAGES, o.stage) ? { stage: o.stage } : {}),
  };
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

export type SpecError = "purpose" | "channel" | "event" | "tag" | "stage";

/**
 * The audience part of the new-campaign form or query: purpose and channel are required, event, tag and stage optional ("" or
 * "any" means no filter). Unknown values are refused with a fixed code, never echoed.
 */
export function parseAudienceSpec(get: (k: string) => string | undefined): { ok: true; spec: CampaignAudienceSpec } | { ok: false; error: SpecError } {
  const purpose = get("purpose");
  const channel = get("channel");
  const opt = (k: string): string | undefined => {
    const v = get(k)?.trim();
    return v === undefined || v === "" || v === "any" ? undefined : v;
  };
  if (!isOneOf(CAMPAIGN_PURPOSES, purpose)) return { ok: false, error: "purpose" };
  if (!isOneOf(CAMPAIGN_CHANNELS, channel)) return { ok: false, error: "channel" };
  const event = opt("event");
  const tag = opt("tag");
  const stage = opt("stage");
  if (event !== undefined && !isUuid(event)) return { ok: false, error: "event" };
  if (tag !== undefined && !isOneOf(CAMPAIGN_TAGS, tag)) return { ok: false, error: "tag" };
  if (stage !== undefined && !isOneOf(CAMPAIGN_STAGES, stage)) return { ok: false, error: "stage" };
  return {
    ok: true,
    spec: {
      purpose,
      channel,
      filter: { ...(event ? { eventId: event.toLowerCase() } : {}), ...(tag ? { tag } : {}), ...(stage ? { stage } : {}) },
    },
  };
}

/** The query string of an audience spec, for links that keep the filter ("?purpose=…&channel=…&event=…"). */
export function specQuery(s: CampaignAudienceSpec): string {
  const p = new URLSearchParams({ purpose: s.purpose, channel: s.channel });
  if (s.filter.eventId) p.set("event", s.filter.eventId);
  if (s.filter.tag) p.set("tag", s.filter.tag);
  if (s.filter.stage) p.set("stage", s.filter.stage);
  return `?${p.toString()}`;
}

// ─── The template ───

export interface Template {
  subject: string | null;
  body: string;
}

export type TemplateProblem =
  | { code: "name_missing" | "name_long" | "body_missing" | "body_long" | "subject_missing" | "subject_long" | "injection" }
  | { code: "numbers"; numbers: string[] };

/** The name and template from the form, trimmed; a subject only for email. */
export function parseTemplate(get: (k: string) => string | undefined, channel: Channel): { name: string; template: Template } {
  const name = (get("name") ?? "").trim();
  const body = (get("body") ?? "").replace(/\r\n?/g, "\n").trim();
  const subject = channel === "email" ? (get("subject") ?? "").trim() : "";
  return { name, template: { subject: channel === "email" ? subject : null, body } };
}

/** The text the number and injection checks read: the subject line, then the body. */
const checkedText = (t: Template): string => (t.subject ? `${t.subject}\n${t.body}` : t.body);

/**
 * CR2-R9.3 on a template: a campaign template has no sources, so every number in it must be one of the workspace's own
 * identifiers (its phones, emails, GSTIN and SKU codes). The numbers that fail, in order, each once. `{name}` holds no number.
 */
export function templateNumbersMissing(t: Template, own: OwnNumbers | undefined): string[] {
  return [...new Set(numbersNotInSources(checkedText(t).split(NAME_PLACEHOLDER).join(" "), [], own))];
}

/** Every rule a template must pass before it is saved and again before each wave: lengths, injection, the number check. */
export function templateProblem(name: string | null, t: Template, channel: Channel, own: OwnNumbers | undefined): TemplateProblem | null {
  if (name !== null) {
    if (name === "") return { code: "name_missing" };
    if (name.length > MAX_NAME_CHARS) return { code: "name_long" };
  }
  if (channel === "email") {
    if (!t.subject) return { code: "subject_missing" };
    if (t.subject.length > MAX_SUBJECT_CHARS) return { code: "subject_long" };
  }
  if (t.body === "") return { code: "body_missing" };
  if (t.body.length > MAX_BODY_CHARS) return { code: "body_long" };
  if (injectionCheck(checkedText(t)) === "withhold") return { code: "injection" };
  const numbers = templateNumbersMissing(t, own);
  if (numbers.length > 0) return { code: "numbers", numbers };
  return null;
}

/** One person's text: the template with `{name}` replaced by their stored name. composeDraft adds the footer. */
export function personalise(t: Template, person: Pick<PersonRef, "name">): Template {
  const name = person.name.trim() || "there";
  return { subject: t.subject === null ? null : t.subject.split(NAME_PLACEHOLDER).join(name), body: t.body.split(NAME_PLACEHOLDER).join(name) };
}

// ─── The plain words of each exclusion reason (CR2-R27.1) ───

const OPT_IN: Record<ConsentPurpose, string> = {
  follow_up: "no agreement to a follow-up",
  marketing_email: "no marketing opt-in",
  marketing_whatsapp: "no marketing opt-in",
  event_updates: "no event updates opt-in",
  admissions_updates: "no admissions updates opt-in",
};

/** Short words for the count line: "4 no marketing opt-in". */
export function reasonWords(reason: MemberReason, purpose: ConsentPurpose, channel: Channel): string {
  switch (reason) {
    case "no_basis":
      return OPT_IN[purpose];
    case "withdrawn":
      return "withdrawn";
    case "minor":
      return "under 18";
    case "no_channel":
      return channel === "whatsapp" ? "no WhatsApp number" : "no email address";
    case "clear_no":
      return "said no";
    case "injection":
      return "held back by the text check";
    case "number_check":
      return "a number failed the check";
    case "budget":
      return "AI budget ran out";
  }
}

/** The longer sentence of each reason, for the legend under the counts. */
export function reasonExplained(reason: MemberReason, purpose: ConsentPurpose, channel: Channel): string {
  const ch = channel === "whatsapp" ? "WhatsApp" : "email";
  switch (reason) {
    case "no_basis":
      return `They have not agreed to this kind of message by ${ch}, so no draft is made for them.`;
    case "withdrawn":
      return "They withdrew their consent. They get nothing from this campaign.";
    case "minor":
      return "They are marked as under 18. A campaign is never for someone under 18; only a follow-up their guardian agreed to is allowed.";
    case "no_channel":
      return channel === "whatsapp" ? "There is no WhatsApp number on file for them." : "There is no email address on file for them.";
    case "clear_no":
      return "Their newest message to you was a clear no.";
    case "injection":
      return "The message read like instructions to the AI, so it was held back.";
    case "number_check":
      return "A number in their message is not one of your own numbers, so it was held back.";
    case "budget":
      return "The AI budget ran out before their draft was made.";
  }
}

export interface AudienceCounts {
  eligible: number;
  excluded: { reason: MemberReason; count: number }[];
}

/** Counts by reason, largest first; equal counts keep the reasons' fixed order. */
export function countAudience(a: Pick<Audience, "eligible"> & { excluded: readonly { reason: MemberReason }[] }): AudienceCounts {
  const by = new Map<MemberReason, number>();
  for (const x of a.excluded) by.set(x.reason, (by.get(x.reason) ?? 0) + 1);
  const excluded = MEMBER_REASONS.filter((r) => by.has(r))
    .map((reason) => ({ reason, count: by.get(reason) ?? 0 }))
    .sort((x, y) => y.count - x.count || MEMBER_REASONS.indexOf(x.reason) - MEMBER_REASONS.indexOf(y.reason));
  return { eligible: a.eligible.length, excluded };
}

/** "28 eligible · 4 no marketing opt-in · 2 withdrawn" (CR2-R27.1). */
export function countLine(c: AudienceCounts, purpose: ConsentPurpose, channel: Channel): string {
  return [`${c.eligible} eligible`, ...c.excluded.map((x) => `${x.count} ${reasonWords(x.reason, purpose, channel)}`)].join(" · ");
}

// ─── Waves ───

export interface WavePlan {
  /** The eligible people this wave drafts, in the audience's order, at most WAVE_LIMIT. */
  toDraft: PersonRef[];
  /** Everyone the audience excluded, with their reason. Recorded on the wave. */
  excluded: { personId: string; reason: ExclusionReason }[];
  /** Eligible people with no draft from this campaign yet, left for the next wave. */
  queued: number;
  /** Eligible people who already have this campaign's draft from an earlier wave: not drafted again, not recorded again. */
  alreadyDrafted: number;
}

/** The wave from the audience recomputed at launch and the people an earlier wave already drafted (CR2-P4). */
export function planWave(audience: Audience, alreadyDrafted: ReadonlySet<string>, limit = WAVE_LIMIT): WavePlan {
  const excludedIds = new Set(audience.excluded.map((x) => x.personId));
  const fresh: PersonRef[] = [];
  const seen = new Set<string>();
  let already = 0;
  for (const p of audience.eligible) {
    // Defensive: a person the audience also excluded is never drafted.
    if (excludedIds.has(p.id) || seen.has(p.id)) continue;
    seen.add(p.id);
    if (alreadyDrafted.has(p.id)) already++;
    else fresh.push(p);
  }
  const excluded: WavePlan["excluded"] = [];
  const once = new Set<string>();
  for (const x of audience.excluded) {
    if (once.has(x.personId)) continue;
    once.add(x.personId);
    excluded.push(x);
  }
  return { toDraft: fresh.slice(0, limit), excluded, queued: Math.max(0, fresh.length - limit), alreadyDrafted: already };
}

/** The next wave's number: one more than the highest launched. */
export const nextWave = (waves: readonly Pick<CampaignWave, "wave">[]): number => waves.reduce((n, w) => Math.max(n, w.wave), 0) + 1;

// ─── Progress per wave (CR2-R27.3) ───

/** One campaign draft as the progress tally reads it; null status when the draft is gone (the person was erased). */
export interface WaveDraftState {
  wave: number;
  status: "waiting" | "approved" | "handed_over" | "blocked" | "skipped" | null;
  sentConfirmedAt: string | null;
}

export interface WaveProgress {
  wave: number;
  waiting: number;
  approved: number;
  /** Opened in the user's own WhatsApp or mail app (handed_over), not yet confirmed as sent. */
  opened: number;
  /** "I sent it" (sent_confirmed_at): the only state that counts as sent (CR2-P7). */
  sent: number;
  skipped: number;
  blocked: number;
  removed: number;
}

export function waveProgress(waves: readonly Pick<CampaignWave, "wave">[], drafts: readonly WaveDraftState[]): WaveProgress[] {
  const out = new Map<number, WaveProgress>();
  for (const w of waves) out.set(w.wave, { wave: w.wave, waiting: 0, approved: 0, opened: 0, sent: 0, skipped: 0, blocked: 0, removed: 0 });
  for (const d of drafts) {
    const p = out.get(d.wave);
    if (!p) continue;
    if (d.status === null) p.removed++;
    else if (d.status === "handed_over") {
      if (d.sentConfirmedAt) p.sent++;
      else p.opened++;
    } else p[d.status]++;
  }
  return [...out.values()].sort((a, b) => a.wave - b.wave);
}

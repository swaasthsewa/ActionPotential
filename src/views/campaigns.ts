// View-models for /campaigns, /campaigns/new and /campaigns/[id] (CR-02 W2-H1, W2-H2; CR2-R27.1 to CR2-R27.3). Pure: no
// I/O, no React. Owner only: a staff member sees the shared owner-only refusal. Every message comes from a fixed table keyed by
// a code from the URL; an unknown code shows nothing. The only text from the URL that is shown again is the owner's own form
// input (the name and the template), put back into the form fields after a refused save, and the numbers that failed the check,
// which the page computes again from that template.
import { STAGE_LABELS } from "../modules/pipeline/board.ts";
import type { Audience } from "../modules/consent/contracts.ts";
import type { Channel, ConsentPurpose } from "../modules/consent/types.ts";
import { OWNER_ONLY_TEXT, TODAY_LINK, type OwnerOnlyView } from "./error-pages.ts";
import {
  CAMPAIGN_CHANNELS,
  CAMPAIGN_PURPOSES,
  CAMPAIGN_STAGES,
  CAMPAIGN_TAGS,
  countAudience,
  countLine,
  MAX_BODY_CHARS,
  MAX_NAME_CHARS,
  MAX_SUBJECT_CHARS,
  MEMBER_REASONS,
  NAME_PLACEHOLDER,
  nextWave,
  reasonExplained,
  reasonWords,
  specQuery,
  WAVE_LIMIT,
  waveProgress,
  type Campaign,
  type CampaignAudienceSpec,
  type CampaignWave,
  type MemberReason,
  type TemplateProblem,
  type WaveDraftState,
} from "../modules/campaigns/index.ts";
import { deskHref } from "../modules/campaigns/desk-filter.ts";
import type { CampaignListRow } from "../modules/campaigns/pg-store.ts";

/** Staff see the owner-only refusal on every campaign and export page (CR2-R27.1, CR2-R28.1). */
export function campaignOwnerOnly(role: string): OwnerOnlyView | null {
  return role === "owner" ? null : { message: OWNER_ONLY_TEXT, link: TODAY_LINK };
}

export const PURPOSE_LABELS: Record<ConsentPurpose, string> = {
  follow_up: "Follow-up about their conversation with you",
  marketing_email: "News and offers by email",
  marketing_whatsapp: "News and offers on WhatsApp",
  event_updates: "Updates about an event",
  admissions_updates: "Admissions updates",
};
export const CHANNEL_LABELS: Record<Channel, string> = { whatsapp: "WhatsApp", email: "Email" };
export const TAG_LABELS: Record<(typeof CAMPAIGN_TAGS)[number], string> = { hot: "Hot", warm: "Warm", cold: "Cold" };

export interface Option {
  value: string;
  label: string;
}

export interface EventOption {
  id: string;
  name: string;
}

export function filterOptions(events: readonly EventOption[]): { purposes: Option[]; channels: Option[]; events: Option[]; tags: Option[]; stages: Option[] } {
  return {
    purposes: CAMPAIGN_PURPOSES.map((p) => ({ value: p, label: PURPOSE_LABELS[p] })),
    channels: CAMPAIGN_CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABELS[c] })),
    events: [{ value: "", label: "Any event" }, ...events.map((e) => ({ value: e.id, label: e.name }))],
    tags: [{ value: "", label: "Any tag" }, ...CAMPAIGN_TAGS.map((t) => ({ value: t, label: TAG_LABELS[t] }))],
    stages: [{ value: "", label: "Any stage" }, ...CAMPAIGN_STAGES.map((s) => ({ value: s, label: STAGE_LABELS[s] }))],
  };
}

/** "Event: Pune expo · Tag: Hot · Stage: Quoted", or "Everyone in your workspace". */
export function filterWords(spec: CampaignAudienceSpec, events: readonly EventOption[]): string {
  const parts: string[] = [];
  if (spec.filter.eventId) parts.push(`Event: ${events.find((e) => e.id === spec.filter.eventId)?.name ?? "an event that was removed"}`);
  if (spec.filter.tag) parts.push(`Tag: ${TAG_LABELS[spec.filter.tag]}`);
  if (spec.filter.stage) parts.push(`Stage: ${STAGE_LABELS[spec.filter.stage]}`);
  return parts.length === 0 ? "Everyone in your workspace" : parts.join(" · ");
}

// ─── Fixed messages ───

const ERRORS: Record<string, string> = {
  purpose: "Choose a purpose from the list. Nothing was saved.",
  channel: "Choose WhatsApp or email. Nothing was saved.",
  event: "That event is not in this workspace. Nothing was saved.",
  tag: "Choose hot, warm or cold. Nothing was saved.",
  stage: "Choose a stage from the list. Nothing was saved.",
  name_missing: "Give the campaign a name. Nothing was saved.",
  name_long: `Keep the name to ${MAX_NAME_CHARS} characters. Nothing was saved.`,
  subject_missing: "An email needs a subject line. Nothing was saved.",
  subject_long: `Keep the subject to ${MAX_SUBJECT_CHARS} characters. Nothing was saved.`,
  body_missing: "Write the message. Nothing was saved.",
  body_long: `Keep the message to ${MAX_BODY_CHARS} characters. Nothing was saved.`,
  injection: "The message reads like instructions to an AI, so it was held back. Change the wording. Nothing was saved.",
  numbers: "A number in the message is not one of your own numbers, so it was held back. Nothing was saved.",
  unavailable: "Something went wrong on our side, and nothing was saved. Try again.",
};

const DETAIL_ERRORS: Record<string, string> = {
  stale: "This page was out of date, so no wave was launched. Check the numbers below and try again.",
  nobody: "No one new could get a draft, so no wave was launched. Nothing was drafted. Check the counts below.",
  too_many_waves: "This campaign has as many waves as it can hold. Start a new campaign.",
  template: "The message did not pass its check today, so no wave was launched. Nothing was drafted.",
  unavailable: "Something went wrong on our side. No wave was launched and nothing was drafted. Try again.",
};

export const campaignErrorText = (code: string | undefined): string | null => (code && Object.hasOwn(ERRORS, code) ? ERRORS[code] : null);
export const campaignDetailErrorText = (code: string | undefined): string | null => (code && Object.hasOwn(DETAIL_ERRORS, code) ? DETAIL_ERRORS[code] : null);

/** The fixed words of a template problem, with the numbers that failed (the owner's own text, digits only). */
export function templateProblemText(p: TemplateProblem): string {
  if (p.code === "numbers") {
    const list = p.numbers.join(", ");
    return `${p.numbers.length === 1 ? "This number is" : "These numbers are"} not one of your own numbers: ${list}. A campaign message has no sources, so only your own phone numbers, GSTIN and product codes may appear. Remove ${p.numbers.length === 1 ? "it" : "them"}, or add ${p.numbers.length === 1 ? "it" : "them"} under Admin, Business details if ${p.numbers.length === 1 ? "it is" : "they are"} yours.`;
  }
  return campaignErrorText(p.code)?.replace(" Nothing was saved.", "") ?? "The message did not pass its check.";
}

/** The success line on the detail page after a create or a launch. */
export function campaignDoneText(code: string | undefined, wave: number | null, drafted: number | null): string | null {
  if (code === "created") return "Campaign saved. Nothing was drafted yet: check the counts, then launch the first wave.";
  if (code === "launched" && wave !== null && drafted !== null)
    return `Wave ${wave} launched: ${drafted} ${drafted === 1 ? "draft is" : "drafts are"} waiting on the Approval desk. Nothing was sent.`;
  if (code === "already" && wave !== null) return `Wave ${wave} was already launched, so nothing new was drafted.`;
  return null;
}

// ─── Counts ───

export interface CountsView {
  /** "28 eligible · 4 no marketing opt-in · 2 withdrawn". */
  line: string;
  eligible: number;
  excludedTotal: number;
  /** Each reason seen, with its count and sentence. */
  legend: { reason: MemberReason; count: number; words: string; explained: string }[];
}

export function countsView(a: Audience, purpose: ConsentPurpose, channel: Channel): CountsView {
  const c = countAudience(a);
  return {
    line: countLine(c, purpose, channel),
    eligible: c.eligible,
    excludedTotal: c.excluded.reduce((n, x) => n + x.count, 0),
    legend: c.excluded.map((x) => ({ reason: x.reason, count: x.count, words: reasonWords(x.reason, purpose, channel), explained: reasonExplained(x.reason, purpose, channel) })),
  };
}

export const COUNTS_NOTE = "Counting reads each person's consent and records nothing. The audience is counted again when a wave launches, so anyone who withdraws before then is left out.";
export const NOTHING_SENT = "A wave makes one waiting draft per eligible person on the Approval desk. Nothing is sent by ActionPotential: a person approves each draft and opens it in their own WhatsApp or mail app.";
export const WITHDRAW_LINK_NOTE = "Each draft ends with the sender and a link to the person's receipt, where they can withdraw at any time.";
export const TEMPLATE_HINT = `Write the message once. ${NAME_PLACEHOLDER} becomes each person's name. Numbers must be your own (phone, GSTIN, product codes); prices and dates are held back, because a campaign message has no sources to check them against.`;

// ─── The list page ───

export interface CampaignListView {
  sentence: string;
  empty: { message: string; action: { label: string; href: string } } | null;
  rows: { id: string; href: string; name: string; audience: string; waves: string; drafts: string; sent: string }[];
}

export function campaignListView(rows: readonly CampaignListRow[]): CampaignListView {
  return {
    sentence: rows.length === 0 ? "No campaigns yet" : `${rows.length} ${rows.length === 1 ? "campaign" : "campaigns"}`,
    empty:
      rows.length === 0
        ? { message: "A campaign picks the people who agreed to a kind of message and prepares one draft for each of them to approve.", action: { label: "New campaign", href: "/campaigns/new" } }
        : null,
    rows: rows.map((r) => ({
      id: r.campaign.id,
      href: `/campaigns/${r.campaign.id}`,
      name: r.campaign.name,
      audience: `${PURPOSE_LABELS[r.campaign.purpose]} · ${CHANNEL_LABELS[r.campaign.channel]}`,
      waves: r.waves === 0 ? "No wave yet" : `${r.waves} ${r.waves === 1 ? "wave" : "waves"}`,
      drafts: String(r.drafts),
      sent: String(r.sent),
    })),
  };
}

// ─── The detail page ───

export interface WaveRowView {
  wave: number;
  label: string;
  launched: string;
  drafted: string;
  excluded: string;
  queued: string;
  /** "3 waiting · 2 approved · 4 opened · 1 sent". */
  progress: string;
  cells: { waiting: number; approved: number; opened: number; sent: number; skipped: number; blocked: number; removed: number };
}

export interface CampaignDetailView {
  title: string;
  audience: string;
  purpose: string;
  channel: string;
  filter: string;
  subject: string | null;
  body: string;
  nextWave: number;
  launch: { label: string; note: string } | null;
  waves: WaveRowView[];
  deskHref: string;
  sentence: string;
}

/** "12 Mar 2026, 14:05" in India time. */
export function dateTimeWords(isoText: string): string {
  const d = new Date(isoText);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
}

const progressWords = (p: WaveRowView["cells"]): string => {
  const parts = [`${p.waiting} waiting`, `${p.approved} approved`, `${p.opened} opened`, `${p.sent} sent`];
  if (p.skipped > 0) parts.push(`${p.skipped} skipped`);
  if (p.blocked > 0) parts.push(`${p.blocked} blocked`);
  if (p.removed > 0) parts.push(`${p.removed} removed by an erasure`);
  return parts.join(" · ");
};

export function campaignDetailView(
  c: Campaign,
  events: readonly EventOption[],
  waves: readonly CampaignWave[],
  drafts: readonly WaveDraftState[],
  counts: CountsView | null,
  template: TemplateProblem | null,
): CampaignDetailView {
  const next = nextWave(waves);
  const progress = waveProgress(waves, drafts);
  const rows: WaveRowView[] = waves.map((w) => {
    const p = progress.find((x) => x.wave === w.wave) ?? { waiting: 0, approved: 0, opened: 0, sent: 0, skipped: 0, blocked: 0, removed: 0 };
    const cells = { waiting: p.waiting, approved: p.approved, opened: p.opened, sent: p.sent, skipped: p.skipped, blocked: p.blocked, removed: p.removed };
    return {
      wave: w.wave,
      label: `Wave ${w.wave}`,
      launched: dateTimeWords(w.launchedAt),
      drafted: String(w.drafted),
      excluded: String(w.excluded),
      queued: String(w.queued),
      progress: progressWords(cells),
      cells,
    };
  });
  const canLaunch = counts !== null && counts.eligible > 0 && template === null;
  const totalSent = rows.reduce((n, r) => n + r.cells.sent, 0);
  const totalDrafted = waves.reduce((n, w) => n + w.drafted, 0);
  return {
    title: c.name,
    audience: `${PURPOSE_LABELS[c.purpose]} · ${CHANNEL_LABELS[c.channel]}`,
    purpose: PURPOSE_LABELS[c.purpose],
    channel: CHANNEL_LABELS[c.channel],
    filter: filterWords(c, events),
    subject: c.subject,
    body: c.body,
    nextWave: next,
    launch: canLaunch
      ? {
          label: `Launch wave ${next}`,
          note: `Wave ${next} drafts up to ${WAVE_LIMIT} eligible people who have no draft from this campaign yet. The rest wait for the next wave.`,
        }
      : null,
    waves: rows,
    deskHref: deskHref(c.id),
    sentence:
      waves.length === 0
        ? "No wave launched yet"
        : `${waves.length} ${waves.length === 1 ? "wave" : "waves"}: ${totalDrafted} ${totalDrafted === 1 ? "draft" : "drafts"}, ${totalSent} sent`,
  };
}

/** Every reason the pages can name, for the full legend (the unit test checks each has words). */
export const ALL_REASONS: readonly MemberReason[] = MEMBER_REASONS;

/** The query that keeps the audience filter and the template on /campaigns/new after a refused save. */
export function newCampaignQuery(spec: CampaignAudienceSpec | null, fields: { name?: string; subject?: string | null; body?: string }, error?: string): string {
  const p = new URLSearchParams(spec ? specQuery(spec).slice(1) : "");
  if (fields.name) p.set("name", fields.name.slice(0, MAX_NAME_CHARS));
  if (fields.subject) p.set("subject", fields.subject.slice(0, MAX_SUBJECT_CHARS));
  if (fields.body) p.set("body", fields.body.slice(0, MAX_BODY_CHARS));
  if (error) p.set("error", error);
  const q = p.toString();
  return q ? `?${q}` : "";
}

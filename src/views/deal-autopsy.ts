// View-model of /revival as the Deal_Autopsy (CR-01 tasks 28.1 to 28.4; CR1-R35 Revival lens, CR1-R36.1 to CR1-R36.5,
// CR1-R37.1 to CR1-R37.3; page spec D4). Pure: no I/O, no React. The reads are in src/views/revival-store.ts
// (loadAutopsyData); the candidates, scores and the Revive action stay in src/views/revival.ts, so the h1 sentence, the
// summary line and the gate are the ones the e2e tests and reviveAction already use.
//   - Each stalled deal of an active, adult person is an autopsy card: pills, the finding, the stitch link, the seismograph,
//     the why-now form and the preflight strip from reviveChecks (the function that gates reviveAction, CR1-R2.4).
//   - Withdrawn, erased and minor people with a stalled deal are listed as protected, named only in a Demo_Copy or for the
//     owner on the Audit lens (OD-P = A, using the board's protectedDisplay).
import { now } from "../platform/clock/index.ts";
import type { Role } from "../platform/auth/roles.ts";
import type { Channel } from "../modules/consent/types.ts";
import type { SourceItem } from "../platform/ai-gateway/index.ts";
import { detectStalled, STALL_REASONS, type Opportunity, type StallReason } from "../modules/revival/index.ts";
import { firstRefusal, REVIVE_CHECK_PENDING, reviveChecks, type ReviveCheck, type ReviveCheckId } from "../modules/revival/checks.ts";
import { lastQuote, whyNowChips, type WhyNowChip, type WhyNowRecords } from "../modules/revival/why-now.ts";
import { DEFAULT_UTC_OFFSET_MINUTES } from "../modules/next-action/step.ts";
import { PROTECTED_REASONS, PROTECTED_TITLE, protectedDisplay } from "./pipeline-board.ts";
import { formatInr } from "./money.ts";
import { dayLabel, localDay } from "./day-label.ts";
import { quietText, seismograph, type SeismoInteraction, type SeismographModel } from "./seismograph.ts";
import { MAX_REASON_CHARS, revivalRows, revivalSentence, type RevivalData, type RevivalRowView, type ReviveThread } from "./revival.ts";
import type { PageState } from "./imports.ts";

const DAY_MS = 86_400_000;

// ---- Lens (CR1-R35.1: kept in the URL) ----

export type Lens = "sales" | "audit";
export const LENS_LABELS: Record<Lens, string> = { sales: "Sales action lens", audit: "DPDP audit lens" };
export const parseLens = (v: string | string[] | undefined): Lens => ((Array.isArray(v) ? v[0] : v) === "audit" ? "audit" : "sales");
export const lensHref = (lens: Lens): string => (lens === "audit" ? "/revival?lens=audit" : "/revival");

export interface AutopsyViewer {
  role: Role;
  /** The workspace is a live Demo_Copy (sample data). */
  demo: boolean;
  lens: Lens;
}

// ---- Data the store reads ----

export interface AutopsyPerson {
  id: string;
  name: string;
  organisation: string | null;
  status: "active" | "withdrawn" | "erased";
  minor: boolean;
  /** For a minor: their newest Guardian_Request was confirmed (0032). Absent reads as false. */
  guardianConfirmed?: boolean;
  /**
   * For a minor: the request was confirmed and its receipt is still live (the Consent_Gate allows an admissions follow-up).
   * Set by the store from the gate's answers. Absent reads as false.
   */
  guardianAgreed?: boolean;
  /** ISO time of their newest `withdrawn` consent event, or null. */
  withdrawnAt: string | null;
  /** That withdrawal was made by the person on their receipt link (actor `person:<id>`). */
  withdrawnByReceipt: boolean;
}

export interface AutopsyInteraction extends SeismoInteraction {
  summary: string | null;
}

export interface AutopsyDraft {
  createdAt: string;
  /** The editable part of the body. */
  text: string;
  /** The evidence sources stored with it; undefined when none were stored. */
  sources: SourceItem[] | undefined;
}

export interface PersonAutopsyRecords {
  /** Oldest first, mentions left out. */
  interactions: AutopsyInteraction[];
  whyNow: Omit<WhyNowRecords, "dealValueMinor">;
  thread: ReviveThread | null;
  /** The Consent_Gate's follow_up answer per channel. */
  basis: Record<Channel, boolean>;
  /** The methods of the follow_up receipts per channel, for the Audit lens. */
  basisMethods: Record<Channel, string[]>;
  /** interactions.clear_no of the newest inbound message: null when none or not assessed (reads as a clear no). */
  lastInboundClearNo: boolean | null;
  /** The newest Draft that counts as an attempt (not skipped or blocked), or null. */
  latestDraft: AutopsyDraft | null;
}

export interface AutopsyData extends RevivalData {
  people: Record<string, AutopsyPerson>;
  records: Record<string, PersonAutopsyRecords>;
}

// ---- Preflight strip (CR1-R36.5) ----

export type CheckState = "pass" | "fail" | "pending";

export interface PreflightItemView {
  id: ReviveCheckId;
  state: CheckState;
  /** The short pill text. */
  label: string;
  /** The check's own reason, word for word (the same sentence the gate refuses with). */
  reason: string;
  /** The acceptance criteria the check enforces, for the Audit lens. */
  acIds: readonly string[];
}

export interface PreflightView {
  channel: Channel;
  items: PreflightItemView[];
  /** A check failed: "Update draft on the Approval Desk" is disabled and the first failing reason is shown. */
  blocked: boolean;
  firstFailure: string | null;
}

export const PREFLIGHT_LABELS: Record<ReviveCheckId, Record<CheckState, string>> = {
  basis: { pass: "Valid basis", fail: "No valid basis", pending: "Valid basis" },
  minor: { pass: "Minor flag off", fail: "Marked as under 18", pending: "Minor flag" },
  clear_no: { pass: "Clear no: false", fail: "Clear no on record", pending: "Clear no" },
  cooldown: { pass: "90-day cooldown clear", fail: "Revived in the last 90 days", pending: "90-day cooldown" },
  injection: { pass: "Prompt-injection scan clean", fail: "Prompt-injection found", pending: "Prompt-injection scan" },
  digits: { pass: "Digits found in sources", fail: "A number is not in any source", pending: "Digits found in sources" },
};

/** The acceptance criteria behind each check (Audit lens, CR1-R35.3 "the technical references"). */
export const PREFLIGHT_AC_IDS: Record<ReviveCheckId, readonly string[]> = {
  basis: ["AC-R10.5", "AC-R11.2a"],
  minor: ["AC-R10.5", "AC-P11"],
  clear_no: ["AC-R10.1", "AC-R10.5"],
  cooldown: ["AC-R10.5"],
  injection: ["AC-R31.1"],
  digits: ["AC-R10.6b", "AC-P10"],
};

const stateOf = (c: ReviveCheck): CheckState => (!c.ok ? "fail" : c.reason === REVIVE_CHECK_PENDING ? "pending" : "pass");

export function preflightView(checks: readonly ReviveCheck[], channel: Channel): PreflightView {
  const items = checks.map((c) => {
    const state = stateOf(c);
    return { id: c.id, state, label: PREFLIGHT_LABELS[c.id][state], reason: c.reason, acIds: PREFLIGHT_AC_IDS[c.id] };
  });
  const first = firstRefusal(items.map((i) => ({ ...i, ok: i.state !== "fail" })));
  return { channel, items, blocked: first !== undefined, firstFailure: first?.reason ?? null };
}

// ---- Autopsy card ----

export interface ChipView {
  id: string;
  label: string;
  reason: string;
  preselected: boolean;
  fact: boolean;
  /** The record's own words behind a fact chip. */
  quote: string | null;
  simulated: boolean;
}

export interface ChannelOption {
  value: Channel;
  label: string;
}

export interface AutopsyFormView {
  opportunityId: string;
  chips: ChipView[];
  /** The reason box's first text: the preselected chip's reason, or "". */
  reasonDefault: string;
  channels: ChannelOption[];
  defaultChannel: Channel;
  /** The strip for each channel; the page shows the selected channel's. */
  preflight: Record<Channel, PreflightView>;
  submitLabel: string;
  /** The longest reason the server takes (MAX_REASON_CHARS). */
  maxReasonChars: number;
}

export interface AuditDealView {
  checks: PreflightItemView[];
  basisMethods: { channel: string; methods: string }[];
  stallReading: string;
  interactionDates: { key: string; text: string }[];
}

export interface AutopsyCardView {
  opportunityId: string;
  personId: string;
  heading: string;
  /** "Score 82 · 120 days quiet". */
  scorePill: string;
  basisPill: { text: string; tint: "leaf" | "coral" };
  quotedPill: string | null;
  /** The candidate sentence (AC-R46.7): "Went quiet after the price, 4 months ago, score 82." */
  summary: string;
  finding: string;
  findingSimulated: boolean;
  stitch: { label: string; href: string };
  seismograph: SeismographModel;
  form: AutopsyFormView;
  /** Only on the Audit lens. */
  audit: AuditDealView | null;
}

export const SUBMIT_LABEL = "Update draft on the Approval Desk";
export const FINDING_LABEL = "Autopsy finding:";

const CHANNEL_NAMES: Record<string, string> = { email: "Email", whatsapp: "WhatsApp", meeting: "Meeting", capture: "Business card", event: "Booth form" };
const METHOD_WORDS: Record<string, string> = {
  import_existing_conversation: "imported earlier conversation",
  card: "card given at the booth",
  staff_verbal: "said yes to staff in person",
  self_qr: "booth form",
  visitor_form: "booth form",
};

/** "Inspect the 3-source stitch": one source per kind of record the person was stitched from (email, WhatsApp, meeting, card). */
export function stitchLink(personId: string, interactions: readonly Pick<SeismoInteraction, "channel">[]): { label: string; href: string } {
  const n = new Set(interactions.map((i) => i.channel)).size;
  return { label: n > 0 ? `Inspect the ${n}-source stitch` : "Inspect the stitch", href: `/people/${encodeURIComponent(personId)}` };
}

const emptyRecords: PersonAutopsyRecords = {
  interactions: [],
  whyNow: { promises: [], quotes: [], specs: [], visits: [] },
  thread: null,
  basis: { whatsapp: false, email: false },
  basisMethods: { whatsapp: [], email: [] },
  lastInboundClearNo: null,
  latestDraft: null,
};

/**
 * The why-now chips of a deal at `at` (CR1-R36.3). The page and reviveAction (createPgReviveReads.whyNow) both call this, so the
 * chip a form names is the chip the server finds.
 */
export function chipsFor(records: Omit<WhyNowRecords, "dealValueMinor">, opp: Pick<Opportunity, "valueQuoted">, at: Date): WhyNowChip[] {
  const today = localDay(at.toISOString(), DEFAULT_UTC_OFFSET_MINUTES) ?? at.toISOString().slice(0, 10);
  return whyNowChips({ ...records, dealValueMinor: toMinor(opp.valueQuoted) }, today);
}

const toMinor = (rupees: number | null): number | null => (rupees !== null && rupees > 0 && Number.isFinite(rupees) ? Math.round(rupees * 100) : null);

function stallReading(stored: string | null | undefined, simulated: boolean): string {
  if (!stored) return "Not read yet, so it shows as not clear (AC-R10.2).";
  return simulated ? `${stored}, read by the Simulator's fixed rules (purpose stall_reason, AC-R10.2).` : `${stored}, read by the AI model (purpose stall_reason, AC-R10.2).`;
}

export function autopsyCard(row: RevivalRowView, opp: Opportunity, person: AutopsyPerson | undefined, records: PersonAutopsyRecords, data: Pick<AutopsyData, "stallReasons" | "stallSimulated">, at: Date, lens: Lens): AutopsyCardView {
  const valueMinor = toMinor(opp.valueQuoted);
  const quote = lastQuote({ quotes: records.whyNow.quotes, dealValueMinor: valueMinor });
  const quoteAmount = quote?.amountMinor ?? valueMinor;
  const chart = seismograph({
    interactions: records.interactions,
    quote: quote ? { interactionId: quote.interactionId, at: quote.at, label: quoteAmount ? `Quoted ${formatInr(quoteAmount)}` : "Quote" } : null,
    now: at,
    quietSince: opp.lastInteractionAt,
  });
  const chips = chipsFor(records.whyNow, opp, at);

  // The draft counts only when it was made after the deal went quiet: that is the revival the cooldown is about.
  const draft = records.latestDraft && Date.parse(records.latestDraft.createdAt) > Date.parse(opp.lastInteractionAt) ? records.latestDraft : null;
  const deal = { lastMessageClearNo: records.lastInboundClearNo, stallReason: reasonOf(data.stallReasons[opp.id]) };
  const strip = (channel: Channel): PreflightView =>
    preflightView(
      reviveChecks({ hasFollowUpBasis: records.basis[channel], minor: person?.minor !== false, guardianAgreed: person?.guardianAgreed === true, lastRevivedAt: draft?.createdAt ?? null }, deal, {
        at,
        draft: draft ? { body: draft.text, sources: draft.sources ?? [] } : null,
      }),
      channel,
    );
  const preflight: Record<Channel, PreflightView> = { whatsapp: strip("whatsapp"), email: strip("email") };
  const defaultChannel: Channel = !preflight.whatsapp.blocked || preflight.email.blocked ? "whatsapp" : "email";
  const basisOk = preflight[defaultChannel].items[0]?.state === "pass";
  const thread = records.thread;

  return {
    opportunityId: row.opportunityId,
    personId: row.personId,
    heading: person?.organisation ? `${row.name} · ${person.organisation}` : row.name,
    scorePill: `Score ${row.score} · ${quietText(row.daysQuiet)}`,
    basisPill: basisOk ? { text: "Basis: valid", tint: "leaf" } : { text: "No valid basis", tint: "coral" },
    quotedPill: valueMinor ? `Quoted ${formatInr(valueMinor)}` : null,
    summary: row.summary,
    finding: row.stallReason,
    findingSimulated: row.simulated,
    stitch: stitchLink(row.personId, records.interactions),
    seismograph: chart,
    form: {
      opportunityId: row.opportunityId,
      chips: chips.map((c) => ({ id: c.id, label: c.label, reason: c.reason, preselected: c.preselected, fact: c.fact, quote: c.evidence?.quote ?? null, simulated: c.evidence?.simulated === true })),
      reasonDefault: chips.find((c) => c.preselected)?.reason ?? "",
      channels: [
        { value: "whatsapp", label: "WhatsApp" },
        { value: "email", label: thread ? `Email (re: ${thread.subject ?? "the existing thread"})` : "Email" },
      ],
      defaultChannel,
      preflight,
      submitLabel: SUBMIT_LABEL,
      maxReasonChars: MAX_REASON_CHARS,
    },
    audit:
      lens === "audit"
        ? {
            checks: preflight[defaultChannel].items,
            basisMethods: (["whatsapp", "email"] as const).map((c) => ({
              channel: CHANNEL_NAMES[c],
              methods: records.basisMethods[c].length > 0 ? records.basisMethods[c].map((m) => METHOD_WORDS[m] ?? m).join(", ") : "none",
            })),
            stallReading: stallReading(data.stallReasons[opp.id], data.stallSimulated?.has(opp.id) === true),
            interactionDates: records.interactions.map((i) => ({
              key: i.id,
              text: `${dayLabel(localDay(i.at, DEFAULT_UTC_OFFSET_MINUTES) ?? i.at)} · ${i.direction} · ${CHANNEL_NAMES[i.channel] ?? i.channel}`,
            })),
          }
        : null,
  };
}

const reasonOf = (v: string | null | undefined): StallReason => ((STALL_REASONS as readonly string[]).includes(v ?? "") ? (v as StallReason) : "unclear");

// ---- Protected people (CR1-R37) ----

export interface ProtectedPersonView {
  key: string;
  /** The name (and organisation), or "Protected contact" (OD-P = A). */
  title: string;
  named: boolean;
  reason: string;
}

export interface ProtectedView {
  count: number;
  summary: string;
  people: ProtectedPersonView[];
}

export const MINOR_REASON = "Marked as under 18. A guardian's consent is needed first.";
/** Once a guardian's receipt exists (AC-R38.4): it covers admissions follow-ups only, so the deal stays protected (AC-R38.5). */
export const MINOR_GUARDIAN_REASON = "Marked as under 18. Their guardian agreed to admissions follow-ups only, so no revival is drafted.";

const daysAgo = (n: number): string => (n <= 0 ? "today" : n === 1 ? "1 day ago" : `${n} days ago`);

export function protectedReason(p: AutopsyPerson, at: Date): string {
  if (p.status === "erased") return PROTECTED_REASONS.erased;
  if (p.status === "withdrawn") {
    const t = p.withdrawnAt ? Date.parse(p.withdrawnAt) : Number.NaN;
    const when = Number.isNaN(t) ? "" : ` ${daysAgo(Math.floor((at.getTime() - t) / DAY_MS))}`;
    return p.withdrawnByReceipt ? `Withdrew their consent on the receipt link${when}.` : `Withdrew their consent${when}.`;
  }
  return p.guardianAgreed === true ? MINOR_GUARDIAN_REASON : MINOR_REASON;
}

export const protectedSummary = (n: number): string => `${n} stalled ${n === 1 ? "contact" : "contacts"} stopped by the Consent Gate`;

/**
 * Stalled deals of people the Consent_Gate stops: withdrawn, erased, or marked as a minor (CR1-R37.1). One entry per person.
 * Names follow OD-P = A: in a Demo_Copy, or for the owner on the Audit lens; otherwise "Protected contact" and the reason.
 */
export function protectedView(data: AutopsyData, viewer: AutopsyViewer, system?: () => Date): ProtectedView {
  const at = now(data.ctx, system);
  const seen = new Set<string>();
  const people: ProtectedPersonView[] = [];
  for (const o of detectStalled(data.opportunities, data.ctx, data.ctx.stallWindowDays, system)) {
    const p = data.people[o.personId];
    if (!p || seen.has(p.id) || (p.status === "active" && !p.minor)) continue;
    seen.add(p.id);
    const shown = protectedDisplay(p, viewer);
    const named = shown.showName && (viewer.demo || viewer.lens === "audit");
    people.push({ key: p.id, title: named ? (p.organisation ? `${p.name} · ${p.organisation}` : p.name) : PROTECTED_TITLE, named, reason: protectedReason(p, at) });
  }
  people.sort((a, b) => Number(b.named) - Number(a.named) || a.title.localeCompare(b.title) || a.key.localeCompare(b.key));
  return { count: people.length, summary: protectedSummary(people.length), people };
}

// ---- The page ----

export interface DealAutopsyPageView {
  state: PageState;
  /** "Revival › Deal autopsy": the page's place under Revival, read at the start of the h1 in every theme (CR2-R10.2). */
  kicker: string;
  /** "Resurrection": a decorative kicker that only the Kiroween theme shows (styles/pages/revival.css); never in the h1. */
  themeKicker: string;
  /** The h1 sentence, from revivalSentence (unchanged logic). */
  sentence: string;
  cards: AutopsyCardView[];
  protected: ProtectedView;
  lens: { id: Lens; label: string; href: string; current: boolean }[];
  action: { label: string; href: string } | null;
}

/** CR2-R10.2: the nav and the headings say Revival; "Resurrection" is only the Kiroween theme's kicker. */
export const AUTOPSY_KICKER = "Revival › Deal autopsy";
export const AUTOPSY_THEME_KICKER = "Resurrection";

export function dealAutopsyPageView(load: { ok: true; data: AutopsyData } | { ok: false }, viewer: AutopsyViewer, system?: () => Date): DealAutopsyPageView {
  const lens = (["sales", "audit"] as const).map((id) => ({ id, label: LENS_LABELS[id], href: lensHref(id), current: viewer.lens === id }));
  if (!load.ok) {
    return { state: "error", kicker: AUTOPSY_KICKER, themeKicker: AUTOPSY_THEME_KICKER, sentence: "The revival list could not be loaded", cards: [], protected: { count: 0, summary: protectedSummary(0), people: [] }, lens, action: { label: "Try again", href: "/revival" } };
  }
  const d = load.data;
  const at = now(d.ctx, system);
  const byId = new Map(d.opportunities.map((o) => [o.id, o]));
  const cards: AutopsyCardView[] = [];
  for (const row of revivalRows(d, system)) {
    const opp = byId.get(row.opportunityId);
    if (!opp) continue;
    cards.push(autopsyCard(row, opp, d.people[row.personId], d.records[row.personId] ?? emptyRecords, d, at, viewer.lens));
  }
  const prot = protectedView(d, viewer, system);
  const empty = cards.length === 0;
  return {
    state: empty ? "empty" : "ready",
    kicker: AUTOPSY_KICKER,
    themeKicker: AUTOPSY_THEME_KICKER,
    sentence: revivalSentence(cards.length),
    cards,
    protected: prot,
    lens,
    action: empty ? { label: "See your pipeline", href: "/pipeline" } : null,
  };
}

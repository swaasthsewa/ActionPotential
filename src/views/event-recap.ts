// The post-event recap on /events/[id] (CR-01 task 40.2; CR1-R43.3 to CR1-R43.5, OD-Q = A, OD-S = A). Pure: no I/O, no React.
// The loader is src/views/event-recap-store.ts. Three measured numbers, each null (shown "Not measured yet") without data:
//   * median capture seconds: over this event's captures with a valid started_at and saved_at pair (capture-timing.ts);
//   * cards captured: this event's captures;
//   * visitor QR self-consent share: the people who filled in this booth's visitor form themselves (receipts with
//     method 'self_qr' whose evidence names this event), divided by every person reached at this event: those people plus
//     the people read from cards captured here. A person in both groups counts once in each.
// "Copy visitor link" copies the booth's public form link /c/e/{token} (OD-Q = A); no receipt token is issued or copied.
// CR-02 W2-E6: "cards captured" counts Expo Mode captures only; a card batch's cards are not booth captures.
// CR-02 W2-E8 (CR2-R24.1): the owner also sees the staff attribution and the event's quoted pipeline (staffRecap, below).
import { median } from "./capture-timing.ts";
import { formatInr } from "./money.ts";

export const NOT_MEASURED = "Not measured yet";

export interface EventRecapInput {
  /** Seconds from start to save of this event's timed captures. */
  captureSeconds: readonly number[];
  /** Every capture of this event, timed or not. */
  cardsCaptured: number;
  /** Person ids read from this event's captures (null ids already dropped; repeats allowed). */
  capturedPersonIds: readonly string[];
  /** Person ids holding a self_qr receipt from this event's visitor form (repeats allowed: one per purpose ticked). */
  selfQrPersonIds: readonly string[];
}

export interface EventRecap {
  medianCaptureSeconds: number | null;
  cardsCaptured: number | null;
  /** 0 to 1. */
  selfConsentShare: number | null;
  /** The two counts behind the share, for the sentence under it. */
  selfConsentPeople: number;
  reachedPeople: number;
}

export function eventRecap(i: EventRecapInput): EventRecap {
  const self = new Set(i.selfQrPersonIds.map((x) => x.toLowerCase()));
  const reached = new Set([...self, ...i.capturedPersonIds.map((x) => x.toLowerCase())]);
  const cards = Number.isInteger(i.cardsCaptured) && i.cardsCaptured > 0 ? i.cardsCaptured : null;
  return {
    medianCaptureSeconds: median(i.captureSeconds),
    cardsCaptured: cards,
    selfConsentShare: reached.size === 0 ? null : self.size / reached.size,
    selfConsentPeople: self.size,
    reachedPeople: reached.size,
  };
}

export interface RecapMetricView {
  id: "capture_time" | "cards" | "self_consent";
  value: string;
  measured: boolean;
  label: string;
  /** The design's colour for the number: leaf for time, coral for the share, plain ink for the count. */
  tone: "leaf" | "ink" | "coral";
  detail: string | null;
}

/** "8.4 s" with one decimal; "12 s" from 10 seconds up. */
export function secondsText(s: number): string {
  return s < 10 ? `${(Math.round(s * 10) / 10).toFixed(1)} s` : `${Math.round(s)} s`;
}

/** A whole percent, but never zero percent for a share above zero or a full hundred for one below one. */
export function percentText(share: number): string {
  const p = Math.round(share * 100);
  const clamped = share > 0 && p === 0 ? 1 : share < 1 && p === 100 ? 99 : p;
  return `${clamped}%`;
}

export function recapMetrics(r: EventRecap): RecapMetricView[] {
  return [
    {
      id: "capture_time",
      value: r.medianCaptureSeconds === null ? NOT_MEASURED : secondsText(r.medianCaptureSeconds),
      measured: r.medianCaptureSeconds !== null,
      label: "Average capture time (median), from opening Expo Mode to saved",
      tone: "leaf",
      detail: null,
    },
    {
      id: "cards",
      value: r.cardsCaptured === null ? NOT_MEASURED : String(r.cardsCaptured),
      measured: r.cardsCaptured !== null,
      label: r.cardsCaptured === 1 ? "Card captured in Expo Mode" : "Cards captured in Expo Mode",
      tone: "ink",
      detail: null,
    },
    {
      id: "self_consent",
      value: r.selfConsentShare === null ? NOT_MEASURED : percentText(r.selfConsentShare),
      measured: r.selfConsentShare !== null,
      label: "Visitor QR self-consent share",
      tone: "coral",
      detail: r.selfConsentShare === null ? null : `${r.selfConsentPeople} of ${r.reachedPeople} ${r.reachedPeople === 1 ? "person" : "people"} reached here filled in the booth form themselves`,
    },
  ];
}

// ─── Staff attribution (CR-02 W2-E8; CR2-R24.1; original task 54, AC-R3.11). Owner only. ───
// Per member who captured at this event in Expo Mode (card batches are not counted: they say nothing about the booth):
//   * captures: their Expo Mode captures of this event;
//   * consent rate: their adult captures with an agreement other than not_asked, of all their adult captures. An under-18
//     visitor is never asked for an agreement (the guardian is asked instead), so minors are counted on their own, with how
//     many of them have a guardian request (a Guardian_Request for that person, or the guardian's contact still waiting on the
//     capture's review);
//   * drafts approved: drafts for the people this member captured here, made at or after that capture, that were approved
//     (approved_by set, status approved or handed over since), whoever approved them. A draft is counted once per member; two
//     members who captured the same person both count it, and the total counts each draft once.
// The event's quoted pipeline: the open rupee deals (stage new to negotiating, value above 0) of the active people captured at
// this event (Expo Mode or a card batch), counted when a price Fact quotes the amount (quoteBacksValue, the Today rule), so
// every rupee shown has its evidence. "Quoted value", never "Recoverable" (OD-U).

export interface StaffMemberInput {
  id: string;
  /** The member's sign-in email (member_emails(), as the admin Members tab shows it); null for a removed member. */
  email: string | null;
}

export interface StaffCaptureInput {
  /** captures.captured_by; null when no member was recorded. */
  memberId: string | null;
  agreement: string;
  /** captures.adult = false (a college fair visitor under 18). */
  minor: boolean;
  /** A guardian request exists or waits for this minor. */
  guardianRequest: boolean;
}

export interface StaffRecapInput {
  members: readonly StaffMemberInput[];
  captures: readonly StaffCaptureInput[];
  /** (member, draft) pairs of approved drafts linked to that member's captures here; repeats are counted once. */
  approvedDrafts: readonly { memberId: string; draftId: string }[];
  /** The quoted pipeline: the sum in paise and the number of deals. */
  quoted: { minor: number; deals: number };
}

export interface StaffRecapRow {
  memberId: string | null;
  name: string;
  captures: number;
  adults: number;
  agreed: number;
  /** 0 to 1, or null when the member captured no adult. */
  consentRate: number | null;
  minors: number;
  minorsWithGuardian: number;
  draftsApproved: number;
}

export interface StaffRecap {
  rows: StaffRecapRow[];
  totals: StaffRecapRow;
  quoted: { minor: number; deals: number };
}

export const NO_MEMBER = "No member recorded";
export const FORMER_MEMBER = "A former member";

/** The name the recap shows for a member: their email, as the admin Members tab does (members are not workspace people). */
export function memberName(id: string | null, members: readonly StaffMemberInput[]): string {
  if (id === null) return NO_MEMBER;
  const m = members.find((x) => x.id === id);
  return m?.email ?? FORMER_MEMBER;
}

export function staffRecap(i: StaffRecapInput): StaffRecap {
  const byMember = new Map<string, StaffRecapRow>();
  const keyOf = (id: string | null): string => id ?? "";
  const rowFor = (id: string | null): StaffRecapRow => {
    const k = keyOf(id);
    let r = byMember.get(k);
    if (!r) {
      r = { memberId: id, name: memberName(id, i.members), captures: 0, adults: 0, agreed: 0, consentRate: null, minors: 0, minorsWithGuardian: 0, draftsApproved: 0 };
      byMember.set(k, r);
    }
    return r;
  };
  for (const c of i.captures) {
    const r = rowFor(c.memberId);
    r.captures++;
    if (c.minor) {
      r.minors++;
      if (c.guardianRequest) r.minorsWithGuardian++;
    } else {
      r.adults++;
      if (c.agreement !== "not_asked") r.agreed++;
    }
  }
  const pairs = new Set<string>();
  const drafts = new Set<string>();
  for (const d of i.approvedDrafts) {
    const k = `${d.memberId}\u0000${d.draftId}`;
    if (pairs.has(k)) continue;
    pairs.add(k);
    drafts.add(d.draftId);
    // A draft only counts for a member who captured here (the store joins on captures, so this always holds).
    const r = byMember.get(keyOf(d.memberId));
    if (r) r.draftsApproved++;
  }
  const rows = [...byMember.values()]
    .map((r) => ({ ...r, consentRate: r.adults === 0 ? null : r.agreed / r.adults }))
    .sort((a, b) => b.captures - a.captures || a.name.localeCompare(b.name));
  const sum = (k: "captures" | "adults" | "agreed" | "minors" | "minorsWithGuardian"): number => rows.reduce((n, r) => n + r[k], 0);
  const adults = sum("adults");
  const totals: StaffRecapRow = {
    memberId: null,
    name: "All staff",
    captures: sum("captures"),
    adults,
    agreed: sum("agreed"),
    consentRate: adults === 0 ? null : sum("agreed") / adults,
    minors: sum("minors"),
    minorsWithGuardian: sum("minorsWithGuardian"),
    draftsApproved: drafts.size,
  };
  return { rows, totals, quoted: { minor: Math.max(0, i.quoted.minor), deals: Math.max(0, i.quoted.deals) } };
}

export interface StaffRecapRowView {
  key: string;
  name: string;
  captures: string;
  consent: string;
  minors: string;
  drafts: string;
}

export interface StaffRecapView {
  /** One plain sentence on top of the table. */
  sentence: string;
  rows: StaffRecapRowView[];
  totals: StaffRecapRowView | null;
  quoted: { value: string; detail: string };
  definitions: string[];
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function rowView(r: StaffRecapRow, key: string): StaffRecapRowView {
  return {
    key,
    name: r.name,
    captures: String(r.captures),
    consent: r.consentRate === null ? NOT_MEASURED : `${percentText(r.consentRate)} (${r.agreed} of ${r.adults})`,
    minors: r.minors === 0 ? "None" : `${r.minors} (${r.minorsWithGuardian} with a guardian request)`,
    drafts: String(r.draftsApproved),
  };
}

export function staffRecapView(s: StaffRecap): StaffRecapView {
  const people = s.rows.length;
  return {
    sentence:
      people === 0
        ? "No one has captured a card in Expo Mode at this event yet."
        : `${plural(people, "member", "members")} captured ${plural(s.totals.captures, "card", "cards")} in Expo Mode here; ${plural(s.totals.draftsApproved, "draft", "drafts")} for those people ${s.totals.draftsApproved === 1 ? "was" : "were"} approved.`,
    rows: s.rows.map((r, i) => rowView(r, r.memberId ?? `none-${i}`)),
    totals: people > 1 ? rowView(s.totals, "totals") : null,
    quoted: {
      value: `Quoted value ${formatInr(s.quoted.minor)}`,
      detail:
        s.quoted.deals === 0
          ? "No open deal of the people captured here has a quote in their messages yet."
          : `Across ${plural(s.quoted.deals, "open deal", "open deals")} of the people captured here, each with the quote that states its amount.`,
    },
    definitions: [
      "Captures: cards a member captured in Expo Mode at this event. Card batches are not counted.",
      "Consent rate: captures where the visitor gave their card for a follow-up or agreed to updates, of all that member's captures of adults.",
      "Under 18: visitors under 18 are never asked themselves; a guardian is asked instead, so they are counted on their own.",
      "Drafts approved: drafts for the people that member captured here, made after the capture and approved by anyone.",
    ],
  };
}

/** The standee words (CR1-R43.4). */
export function standeeTitle(workspaceName: string): string {
  return `Booth self-consent standee QR (${workspaceName})`;
}
export const STANDEE_NOTE = "Show on a tablet or print A5 when the venue Wi-Fi drops";

/** The booth's public form path, from its full address: what "Copy visitor link" copies is the full address. */
export function boothPath(url: string): string {
  const m = /\/c\/e\/[A-Za-z0-9_-]+$/.exec(url);
  return m ? m[0] : url;
}

/** OD-Q = A: the copied link must be a booth form link, never a receipt link. */
export const isVisitorFormLink = (url: string): boolean => /^https?:\/\/[^\s/]+(\/[^\s]*)?\/c\/e\/[A-Za-z0-9_-]+$/.test(url) && !url.includes("/c/r/");

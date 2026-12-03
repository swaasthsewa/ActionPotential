// View-model for the Approval Desk after hand-over (CR-01 task 20.3; CR1-R32.2, CR1-R32.4; Addendum 15.14 D4, "Outcome
// strip"). Pure: no I/O, no React. The open drafts stay in src/views/approvals.ts; this file adds the drafts that left the
// desk (handed over or skipped), each with its status pill, the outcome strip while an Outcome may still be recorded, and the
// outcome log card that says in plain words what the recorded Outcome changed. Every strip button is a form posting to
// POST /api/drafts/[id]/outcome, which answers 303 to /approvals?outcome=<kind>&draft=<id> or /approvals?error=<code>.
// CR2-R9.1, CR2-R9.2, CR2-P7 (W1-B1, D6 = A): a hand-over only opened the user's own app, so its pill says it is not marked as
// sent yet; the strip's first button is "I sent it", which posts to POST /api/drafts/[id]/sent and sets sent_confirmed_at. The
// pill and the log say "sent" only from sent_confirmed_at.
// CR2-R19.2 (W2-B5): "I sent it · remind me on …": the form offers 1, 3 or 7 days (3 chosen to start with) or a date, as a radio
// group and a date input that need no script; the pill and the log name the day of the Reminder it created.
import {
  DEFAULT_REMIND_DAYS,
  I_SENT_IT_LABEL,
  MAX_LOST_REASON_CHARS,
  MAX_NOTE_CHARS,
  REMIND_DAY_CHOICES,
  REMIND_LEGEND,
  countsAsSent,
  dueOnAfter,
  outcomeRefusal,
  remindDaysLabel,
  rupeesField,
  type Outcome,
} from "../modules/outcomes/index.ts";
import { addDays, MAX_DAYS_AHEAD } from "../modules/next-action/reminders.ts";
import type { DraftOutcomeState } from "../modules/outcomes/pg-store.ts";
import type { DraftStatus } from "../modules/drafts/index.ts";
import { DEFAULT_UTC_OFFSET_MINUTES } from "../modules/next-action/step.ts";
import { STAGE_LABELS, type DealStage } from "../modules/pipeline/board.ts";
import type { BadgeKind } from "../../components/shell-model.ts";
import { approvalRow, type ApprovalRecord } from "./approvals.ts";
import { outcomeNoticeMessage } from "./outcome.ts";
import { formatInr } from "./money.ts";
import { dayLabel, localDay } from "./day-label.ts";

/** A Draft that left the desk, as approvals-store.ts loadClosedDrafts reads it. */
export interface ClosedDraftRecord extends ApprovalRecord {
  outcome: Outcome | null;
  /** ISO time the Outcome was recorded, or null. */
  outcomeAt: string | null;
  /** Won: the value the user confirmed (opportunities.closed_value_minor of the deal it closed), in paise, or null. */
  wonValueMinor: number | null;
}

// ---- The status pill (D4: "The status pill moves through ...") ----

export interface DeskStatus {
  badge: BadgeKind;
  /** Shown after the badge's word in the same pill, or null. */
  detail: string | null;
}

const amount = (minor: number | null): string | null => (minor !== null && Number.isSafeInteger(minor) && minor > 0 ? formatInr(minor) : null);

/** CR2-R9.1: the pill's detail while a hand-over waits for "I sent it". */
export const NOT_SENT_YET = "not marked as sent";

/** The pill's detail after "I sent it": the Reminder's day when it is known (CR2-R19.2). */
export const sentDetail = (reminderDueOn: string | null): string => (reminderDueOn ? `reminder on ${dayLabel(reminderDueOn)}` : "reminder set");

/**
 * The pill of a Draft at each step: waiting, approved and blocked keep the open desk's badges (src/views/approvals.ts); then
 * Handed over · not marked as sent, Skipped · recorded, and the Outcome: Sent · reminder on 15 Dec 2026 (only with
 * `sentConfirmedAt`, CR2-P7), Reply recorded, Clear no · revival blocked, Won · ₹…, Lost.
 */
export function deskStatus(
  status: DraftStatus,
  outcome: Outcome | null,
  wonValueMinor: number | null = null,
  sentConfirmedAt: string | null = null,
  reminderDueOn: string | null = null,
): DeskStatus {
  switch (status) {
    case "waiting":
      return { badge: "approval_waiting", detail: null };
    case "approved":
      return { badge: "approved", detail: null };
    case "blocked":
      return { badge: "blocked", detail: null };
    case "skipped":
      return { badge: "draft_skipped", detail: "recorded" };
    case "handed_over":
      break;
  }
  switch (outcome) {
    case null:
      return { badge: "handed_over", detail: NOT_SENT_YET };
    case "sent":
      return countsAsSent({ sentConfirmedAt }) ? { badge: "outcome_sent", detail: sentDetail(reminderDueOn) } : { badge: "handed_over", detail: NOT_SENT_YET };
    case "replied":
      return { badge: "outcome_replied", detail: null };
    case "clear_no":
      return { badge: "outcome_clear_no", detail: "revival blocked" };
    case "won":
      return { badge: "outcome_won", detail: amount(wonValueMinor) };
    case "lost":
      return { badge: "outcome_lost", detail: null };
  }
}

// ---- The outcome strip (CR1-R32.2) ----

export const STRIP_TITLE = "Close the loop: what happened after you handed it over?";
export const STRIP_EXPLAINER =
  "Opening it in your app does not count as sent. Choose I sent it once you have sent it. Recording what happened adds to their timeline, moves the deal and sets the next reminder. Nothing is sent by ActionPotential.";
export const NO_DEAL_NOTE = "There is no open deal for this person.";

export interface OutcomeDialogView {
  /** The button that opens the Modal (with script) or the disclosure (without). */
  label: string;
  /** The Modal's title. */
  title: string;
  /** The submit button inside it. */
  submit: string;
}

export interface OutcomeStripView {
  /** Where every button's form posts. */
  action: string;
  title: string;
  explainer: string;
  /** "I sent it" with "remind me on …" (CR2-R19.2): a form posting to `action` (POST /api/drafts/[id]/sent, CR2-R9.1). */
  sent: SentFormView | null;
  /** "They replied · add a note": the pasted reply, required, at most MAX_NOTE_CHARS. */
  replied: (OutcomeDialogView & { field: string; max: number; hint: string }) | null;
  /** "Won deal (₹…)": the value to confirm, prefilled from the quoted value. */
  won: (OutcomeDialogView & { field: string; value: string; hint: string }) | null;
  /** "Said a clear no": a plain form button. */
  clearNo: { label: string } | null;
  /** "Lost": the reason, required, at most MAX_LOST_REASON_CHARS. */
  lost: (OutcomeDialogView & { field: string; max: number }) | null;
  /** Why Won and Lost are missing, when the person has no open deal. */
  noDealNote: string | null;
}

export interface RemindChoiceView {
  /** The radio's value: "1", "3", "7" or "date". */
  value: string;
  label: string;
  checked: boolean;
}

/** The "I sent it" form: a radio group of 1, 3 or 7 days or "On a date", a date input and the button. No script needed. */
export interface SentFormView {
  label: string;
  action: string;
  legend: string;
  choices: RemindChoiceView[];
  date: {
    label: string;
    hint: string;
    /** Today and today + MAX_DAYS_AHEAD (YYYY-MM-DD) when the workspace's today is known; the server checks either way. */
    min: string | null;
    max: string | null;
  };
}

/** The "I sent it" form for a draft. `today` is the workspace's day (workspaceToday), for the date input's bounds. */
export function sentForm(draftId: string, today: string | null = null): SentFormView {
  return {
    label: I_SENT_IT_LABEL,
    action: `/api/drafts/${encodeURIComponent(draftId)}/sent`,
    legend: REMIND_LEGEND,
    choices: [
      ...REMIND_DAY_CHOICES.map((d) => ({ value: String(d), label: remindDaysLabel(d), checked: d === DEFAULT_REMIND_DAYS })),
      { value: "date", label: "On a date", checked: false },
    ],
    date: {
      label: "Reminder date",
      hint: "Pick a day from today up to two years ahead. A date you fill in is used even if another choice is ticked.",
      min: today,
      max: today ? addDays(today, MAX_DAYS_AHEAD) : null,
    },
  };
}

export interface StripInput {
  draftId: string;
  status: DraftStatus;
  outcome: Outcome | null;
  /** The person's open deal an Outcome would touch (loadOutcomeStates), or null. */
  deal: DraftOutcomeState["deal"];
  /** Only an active person's Draft takes an Outcome on the desk: after a withdrawal nothing more is recorded for them. */
  personActive: boolean;
  /** The workspace's today, for the reminder date's bounds; null when not known. */
  today?: string | null;
}

/**
 * The strip of a handed-over Draft, offering exactly the Outcomes the server accepts next (outcomeRefusal): all five before
 * any Outcome; replied, won and lost after "sent", which they replace. Won and Lost need an open deal. Null when nothing may
 * be recorded.
 */
export function outcomeStrip(s: StripInput): OutcomeStripView | null {
  if (s.status !== "handed_over" || !s.personActive) return null;
  const may = (o: Outcome): boolean => outcomeRefusal(s.status, s.outcome, o) === null;
  if (!(["sent", "replied", "clear_no", "won", "lost"] as const).some(may)) return null;
  const quoted = amount(s.deal?.valueMinor ?? null);
  const prefill = rupeesField(s.deal?.valueMinor ?? null);
  return {
    action: `/api/drafts/${encodeURIComponent(s.draftId)}/outcome`,
    title: STRIP_TITLE,
    explainer: STRIP_EXPLAINER,
    sent: may("sent") ? sentForm(s.draftId, s.today ?? null) : null,
    replied: may("replied")
      ? {
          label: "They replied · add a note",
          title: "Add their reply",
          submit: "Save their reply",
          field: "Their reply",
          max: MAX_NOTE_CHARS,
          hint: "Paste what they wrote. It is added to their timeline as a message from them.",
        }
      : null,
    won:
      may("won") && s.deal
        ? {
            label: quoted ? `Won deal (${quoted})` : "Won deal",
            title: "Mark the deal as won",
            submit: "Mark as won",
            field: "Deal value in rupees",
            value: prefill,
            hint: prefill ? "This is the quoted value. Change it if the final amount was different." : "Enter the final amount, for example 45000.",
          }
        : null,
    clearNo: may("clear_no") ? { label: "Said a clear no" } : null,
    lost: may("lost") && s.deal ? { label: "Lost", title: "Mark the deal as lost", submit: "Mark as lost", field: "Why was it lost?", max: MAX_LOST_REASON_CHARS } : null,
    noDealNote: (may("won") || may("lost")) && !s.deal ? NO_DEAL_NOTE : null,
  };
}

// ---- The outcome log card (CR1-R32.4) ----

export interface LogInput {
  outcome: Outcome;
  outcomeAt: string | null;
  /** The person's open deal now (loadOutcomeStates), or null. A won or lost deal is closed, so it is not here. */
  deal: { stage: DealStage } | null;
  wonValueMinor: number | null;
  offsetMinutes?: number;
  /** CR2-P7: when the user chose "I sent it"; the "sent" reminder counts from it. Falls back to outcomeAt. */
  sentConfirmedAt?: string | null;
  /** CR2-R19.2: the day of the Reminder "I sent it" created, when known. */
  reminderDueOn?: string | null;
}

/** What the recorded Outcome changed, in one or two plain sentences. */
export function outcomeLogSentence(l: LogInput): string {
  switch (l.outcome) {
    case "sent": {
      // The Reminder's own day; for a "sent" recorded before W2-B5 (no Reminder), the 3 days it was then given.
      const from = l.sentConfirmedAt ?? l.outcomeAt;
      const at = from == null ? Number.NaN : new Date(from).getTime();
      const due = l.reminderDueOn ?? (Number.isNaN(at) ? null : dueOnAfter(new Date(at), DEFAULT_REMIND_DAYS, l.offsetMinutes ?? DEFAULT_UTC_OFFSET_MINUTES));
      return due
        ? `You marked it as sent. Today will remind you on ${dayLabel(due)} to check whether they replied.`
        : "You marked it as sent. Today will remind you to check whether they replied.";
    }
    case "replied":
      return l.deal ? `Added their reply to their timeline. The deal stays at ${STAGE_LABELS[l.deal.stage]}.` : "Added their reply to their timeline.";
    case "clear_no":
      return "Added their clear no to their timeline. They left the revival queue and will not be offered for revival.";
    case "won": {
      const v = amount(l.wonValueMinor);
      return v ? `Moved to Won (${v}). It left the revival queue.` : "Moved to Won. It left the revival queue.";
    }
    case "lost":
      return "Moved to Lost, with your reason kept on the deal. It left the revival queue.";
  }
}

export interface OutcomeLogView {
  title: string;
  sentence: string;
  /** "Recorded on 9 Dec 2026", or null when the time cannot be read. */
  recordedOn: string | null;
}

// ---- The section ----

export interface ClosedDraftView {
  id: string;
  /** "Kabir Mehta: Follow-up by WhatsApp", with the withdrawn and erased wording of the open desk. */
  heading: string;
  status: DeskStatus;
  /** "Handed over on 9 Dec 2026", or null. */
  when: string | null;
  /** The message that was handed over, or null (skipped, or a person who withdrew or was erased). */
  text: string | null;
  /** The person's page with their Timeline, for an active person. */
  personHref: string | null;
  /** The confirmation of the Outcome just recorded (`?outcome=&draft=` naming this Draft), shown as a status message. */
  notice: string | null;
  strip: OutcomeStripView | null;
  log: OutcomeLogView | null;
}

export interface ClosedDeskView {
  heading: string;
  sentence: string;
  rows: ClosedDraftView[];
  /** The confirmation when the Draft it names is not listed here. */
  pageNotice: string | null;
}

export interface DeskQuery {
  outcome?: string;
  draft?: string;
}

/** The section's opening sentence: how many hand-overs still wait for an Outcome. */
export function closedDeskSentence(awaiting: number): string {
  if (awaiting === 0) return "Every hand-over here has its outcome recorded.";
  return awaiting === 1
    ? "1 handed-over draft is waiting for you to record what happened."
    : `${awaiting} handed-over drafts are waiting for you to record what happened.`;
}

export function closedDraftRow(
  r: ClosedDraftRecord,
  state: DraftOutcomeState | undefined,
  query: DeskQuery = {},
  offsetMinutes = DEFAULT_UTC_OFFSET_MINUTES,
  today: string | null = null,
): ClosedDraftView {
  const d = r.draft;
  const base = approvalRow(r);
  const active = r.personStatus === "active";
  const handedOver = d.status === "handed_over";
  const outcome = handedOver ? r.outcome : null;
  const deal = state?.deal ?? null;
  const handedDay = handedOver ? localDay(d.handedOverAt, offsetMinutes) : null;
  // CR2-P7: the desk store's state (loadOutcomeStates) carries sent_confirmed_at; a draft read with it carries it too.
  const sentConfirmedAt = handedOver ? (state?.sentConfirmedAt ?? d.sentConfirmedAt ?? null) : null;
  const recordedDay = localDay(r.outcomeAt, offsetMinutes);
  const reminderDueOn = state?.reminderDueOn ?? null;
  return {
    id: d.id,
    heading: `${base.person}: ${base.purposeLabel} by ${base.channelLabel}`,
    status: deskStatus(d.status, outcome, r.wonValueMinor, sentConfirmedAt, reminderDueOn),
    when: handedDay ? `Handed over on ${dayLabel(handedDay)}` : null,
    text: handedOver ? base.text : null,
    personHref: active ? `/people/${encodeURIComponent(d.personId)}` : null,
    notice: query.draft === d.id ? outcomeNoticeMessage(query.outcome) : null,
    strip: outcomeStrip({ draftId: d.id, status: d.status, outcome, deal, personActive: active, today }),
    log:
      outcome === null
        ? null
        : {
            title: "What changed",
            sentence: outcomeLogSentence({ outcome, outcomeAt: r.outcomeAt, deal, wonValueMinor: r.wonValueMinor, offsetMinutes, sentConfirmedAt, reminderDueOn }),
            recordedOn: recordedDay ? `Recorded on ${dayLabel(recordedDay)}` : null,
          },
  };
}

/**
 * The drafts that left the desk, newest first as loaded; the strip uses the open deal of each from loadOutcomeStates. `today` is
 * the workspace's day (workspaceToday in src/modules/outcomes/pg-store.ts), for the "I sent it" date's bounds.
 */
export function closedDeskView(
  records: readonly ClosedDraftRecord[],
  states: ReadonlyMap<string, DraftOutcomeState>,
  query: DeskQuery = {},
  offsetMinutes?: number,
  today: string | null = null,
): ClosedDeskView {
  const rows = records
    .filter((r) => r.draft.status === "handed_over" || r.draft.status === "skipped")
    .map((r) => closedDraftRow(r, states.get(r.draft.id), query, offsetMinutes, today));
  const awaiting = rows.filter((r) => r.strip !== null && r.log === null).length;
  const notice = outcomeNoticeMessage(query.outcome);
  return {
    heading: "After hand-over",
    sentence: closedDeskSentence(awaiting),
    rows,
    pageNotice: notice !== null && !rows.some((r) => r.notice !== null) ? notice : null,
  };
}

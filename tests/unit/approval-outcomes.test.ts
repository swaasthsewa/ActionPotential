// CR-01 task 20.3 and the Today part of CR1-R32.5: the Approval Desk after hand-over (src/views/approval-outcomes.ts) and the
// reminders on Today (src/views/today.ts). CR1-R32.2 (the outcome strip and which buttons show when), CR1-R32.4 (the outcome
// log card in plain words), CR1-R32.5 (Today reads the reminders "sent" sets), CR1-R12.1 and AC-R34.12 (the status pills),
// Addendum 15.14 D4. CR-02 W1-B1 (CR2-R9.1, CR2-R9.2, CR2-P7): a hand-over is "not marked as sent" until "I sent it", which
// has its own route; the pill and the log say sent only from sent_confirmed_at. CR-02 W2-B5 (CR2-R19.2): "I sent it · remind me
// on …" offers 1, 3 or 7 days or a date; the pill and the log name the day of the Reminder it created.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  closedDeskSentence,
  closedDeskView,
  closedDraftRow,
  deskStatus,
  NO_DEAL_NOTE,
  outcomeLogSentence,
  outcomeStrip,
  STRIP_EXPLAINER,
  STRIP_TITLE,
  type ClosedDraftRecord,
  type StripInput,
} from "../../src/views/approval-outcomes.ts";
import { toClosedDraft } from "../../src/views/approvals-store.ts";
import { MAX_LOST_REASON_CHARS, MAX_NOTE_CHARS, OUTCOME_NOTICES, OUTCOMES, type Outcome } from "../../src/modules/outcomes/index.ts";
import type { DraftOutcomeState } from "../../src/modules/outcomes/pg-store.ts";
import type { Draft } from "../../src/modules/drafts/index.ts";
import { statusBadge, statusBadgeText, TONE_TINTS } from "../../components/shell-model.ts";
import { dayLabel, daysBetween, localDay } from "../../src/views/day-label.ts";
import { reminderDue, remindersView, sentenceWithReminders, todayDashboardView, type TodayDashboard } from "../../src/views/today.ts";
import { todaySentence } from "../../src/modules/today/index.ts";

const DRAFT_ID = "0190a0b0-0000-7000-8000-000000000001";
const PERSON_ID = "0190a0b0-0000-7000-8000-0000000000aa";
const deal = (valueMinor: number | null = 14_500_000, stage: "quoted" | "negotiating" = "negotiating"): NonNullable<DraftOutcomeState["deal"]> => ({
  opportunityId: "0190a0b0-0000-7000-8000-0000000000dd",
  stage,
  valueMinor,
});
const strip = (over: Partial<StripInput> = {}) => outcomeStrip({ draftId: DRAFT_ID, status: "handed_over", outcome: null, deal: deal(), personActive: true, ...over });
const labels = (s: ReturnType<typeof outcomeStrip>): string[] =>
  s ? [s.sent?.label, s.replied?.label, s.won?.label, s.clearNo?.label, s.lost?.label].filter((x): x is string => typeof x === "string") : [];

// ---- The status pill ----

test("the pill moves through the D4 states: open desk badges, then handed over, skipped and each Outcome", () => {
  const text = (s: ReturnType<typeof deskStatus>) => statusBadgeText(s.badge, s.detail);
  // The open desk keeps its badges and words (the Approvals e2e specs read them).
  assert.equal(text(deskStatus("waiting", null)), "Waiting for you");
  assert.equal(text(deskStatus("approved", null)), "Approved");
  assert.equal(text(deskStatus("blocked", null)), "Blocked");
  assert.equal(text(deskStatus("handed_over", null)), "Handed over · not marked as sent");
  assert.equal(text(deskStatus("skipped", null)), "Skipped · recorded");
  assert.equal(text(deskStatus("handed_over", "sent", null, "2026-12-09T06:00:00.000Z", "2026-12-16")), "Sent · reminder on 16 Dec 2026");
  assert.equal(text(deskStatus("handed_over", "sent", null, "2026-12-09T06:00:00.000Z")), "Sent · reminder set", "a sent draft whose reminder is not found");
  // CR2-P7: a "sent" Outcome without sent_confirmed_at (a row the 0038 backfill could not reach) is not shown as sent.
  assert.equal(text(deskStatus("handed_over", "sent")), "Handed over · not marked as sent");
  assert.equal(text(deskStatus("handed_over", "replied")), "Reply recorded");
  assert.equal(text(deskStatus("handed_over", "clear_no")), "Clear no · revival blocked");
  assert.equal(text(deskStatus("handed_over", "won", 14_500_000)), "Won · ₹1,45,000");
  assert.equal(text(deskStatus("handed_over", "won", null)), "Won", "no value, no detail");
  assert.equal(text(deskStatus("handed_over", "lost")), "Lost");
  // An Outcome is read only on a handed-over Draft.
  assert.equal(deskStatus("skipped", "won", 100).badge, "draft_skipped");
});

test("the pill colours follow D4: waiting stays sun (the open desk), handed over leaf, skipped plum, blocked and clear no coral", () => {
  const tint = (s: ReturnType<typeof deskStatus>) => statusBadge(s.badge).tint;
  assert.equal(tint(deskStatus("handed_over", null)), "leaf");
  assert.equal(tint(deskStatus("skipped", null)), "plum");
  assert.equal(tint(deskStatus("blocked", null)), "coral");
  assert.equal(tint(deskStatus("handed_over", "clear_no")), "coral");
  assert.equal(tint(deskStatus("handed_over", "won", 1)), "leaf");
  assert.equal(tint(deskStatus("handed_over", "replied")), "leaf");
  for (const o of OUTCOMES) {
    const b = statusBadge(deskStatus("handed_over", o, 100).badge);
    assert.equal(b.tint, TONE_TINTS[b.tone], o);
    assert.match(b.word, /^[A-Z][a-z -]+$/, `${o}: the badge word stays a plain phrase; amounts go in the detail`);
  }
});

test("statusBadgeText puts a detail after the word and ignores a blank one", () => {
  assert.equal(statusBadgeText("outcome_sent", "  reminder\n in 3 days "), "Sent · reminder in 3 days");
  assert.equal(statusBadgeText("outcome_sent", ""), "Sent");
  assert.equal(statusBadgeText("outcome_sent", null), "Sent");
  assert.equal(statusBadgeText("outcome_sent"), "Sent");
});

// ---- The strip: which buttons show when ----

test("a handed-over Draft with no Outcome shows all five buttons in the D4 order, with the title and explainer", () => {
  const s = strip();
  assert.ok(s);
  assert.equal(s.title, STRIP_TITLE);
  assert.equal(s.title, "Close the loop: what happened after you handed it over?");
  assert.equal(s.explainer, STRIP_EXPLAINER);
  assert.equal(
    s.explainer,
    "Opening it in your app does not count as sent. Choose I sent it once you have sent it. Recording what happened adds to their timeline, moves the deal and sets the next reminder. Nothing is sent by ActionPotential.",
  );
  assert.deepEqual(labels(s), ["I sent it", "They replied · add a note", "Won deal (₹1,45,000)", "Said a clear no", "Lost"]);
  assert.equal(s.action, `/api/drafts/${DRAFT_ID}/outcome`);
  assert.equal(s.sent?.action, `/api/drafts/${DRAFT_ID}/sent`, "I sent it posts to its own route (CR2-R9.1)");
  assert.equal(s.noDealNote, null);
});

test("the dialogs: the reply is required up to 2000 characters, the value is prefilled from the quote, the reason up to 500", () => {
  const s = strip();
  assert.equal(s?.replied?.max, MAX_NOTE_CHARS);
  assert.equal(s?.replied?.max, 2000);
  assert.equal(s?.won?.value, "145000", "rupeesField of the deal's value");
  assert.match(s?.won?.hint ?? "", /quoted value/);
  assert.equal(s?.lost?.max, MAX_LOST_REASON_CHARS);
  assert.equal(s?.lost?.max, 500);
  for (const d of [s?.replied, s?.won, s?.lost]) {
    assert.ok(d?.title && d.submit && d.field, "each dialog has a title, a field label and a submit button");
  }
  // Paise survive the prefill; a deal with no quoted value gives an empty box, the label without an amount and a hint.
  assert.equal(strip({ deal: deal(14_500_050) })?.won?.value, "145000.50");
  const unquoted = strip({ deal: deal(null) });
  assert.equal(unquoted?.won?.label, "Won deal");
  assert.equal(unquoted?.won?.value, "");
  assert.match(unquoted?.won?.hint ?? "", /for example 45000/);
});

test("without an open deal, Won and Lost are hidden and the strip says why", () => {
  const s = strip({ deal: null });
  assert.deepEqual(labels(s), ["I sent it", "They replied · add a note", "Said a clear no"]);
  assert.equal(s?.noDealNote, NO_DEAL_NOTE);
  assert.equal(NO_DEAL_NOTE, "There is no open deal for this person.");
});

test("after Sent, the strip offers only what may replace it: replied, won and lost", () => {
  assert.deepEqual(labels(strip({ outcome: "sent" })), ["They replied · add a note", "Won deal (₹1,45,000)", "Lost"]);
  const noDeal = strip({ outcome: "sent", deal: null });
  assert.deepEqual(labels(noDeal), ["They replied · add a note"]);
  assert.equal(noDeal?.noDealNote, NO_DEAL_NOTE);
});

test("no strip after a final Outcome, before hand-over, after a skip, or for a person who withdrew or was erased", () => {
  for (const o of ["replied", "clear_no", "won", "lost"] as Outcome[]) assert.equal(strip({ outcome: o }), null, o);
  for (const status of ["waiting", "approved", "blocked", "skipped"] as const) assert.equal(strip({ status }), null, status);
  assert.equal(strip({ personActive: false }), null);
});

// ---- The outcome log card ----

test("the log sentence says what changed, in plain words", () => {
  // Recorded at 20:00 UTC on 9 Dec, which is 01:30 on 10 Dec in India: the reminder is 3 local days later.
  assert.equal(
    outcomeLogSentence({ outcome: "sent", outcomeAt: "2026-12-09T20:00:00.000Z", deal: deal(), wonValueMinor: null }),
    "You marked it as sent. Today will remind you on 13 Dec 2026 to check whether they replied.",
  );
  assert.equal(
    outcomeLogSentence({ outcome: "sent", outcomeAt: "2026-12-01T20:00:00.000Z", sentConfirmedAt: "2026-12-09T20:00:00.000Z", deal: null, wonValueMinor: null }),
    "You marked it as sent. Today will remind you on 13 Dec 2026 to check whether they replied.",
    "the reminder counts from sent_confirmed_at",
  );
  assert.equal(outcomeLogSentence({ outcome: "sent", outcomeAt: "not a time", deal: null, wonValueMinor: null }), "You marked it as sent. Today will remind you to check whether they replied.");
  // CR2-R19.2: the Reminder's own day wins over the 3 days a "sent" recorded before W2-B5 was given.
  assert.equal(
    outcomeLogSentence({ outcome: "sent", outcomeAt: "2026-12-09T20:00:00.000Z", sentConfirmedAt: "2026-12-09T20:00:00.000Z", reminderDueOn: "2027-01-05", deal: null, wonValueMinor: null }),
    "You marked it as sent. Today will remind you on 5 Jan 2027 to check whether they replied.",
  );
  assert.equal(outcomeLogSentence({ outcome: "replied", outcomeAt: null, deal: deal(), wonValueMinor: null }), "Added their reply to their timeline. The deal stays at Negotiating.");
  assert.equal(outcomeLogSentence({ outcome: "replied", outcomeAt: null, deal: null, wonValueMinor: null }), "Added their reply to their timeline.");
  assert.equal(
    outcomeLogSentence({ outcome: "clear_no", outcomeAt: null, deal: null, wonValueMinor: null }),
    "Added their clear no to their timeline. They left the revival queue and will not be offered for revival.",
  );
  assert.equal(outcomeLogSentence({ outcome: "won", outcomeAt: null, deal: null, wonValueMinor: 14_500_000 }), "Moved to Won (₹1,45,000). It left the revival queue.");
  assert.equal(outcomeLogSentence({ outcome: "won", outcomeAt: null, deal: null, wonValueMinor: null }), "Moved to Won. It left the revival queue.");
  assert.equal(outcomeLogSentence({ outcome: "lost", outcomeAt: null, deal: null, wonValueMinor: null }), "Moved to Lost, with your reason kept on the deal. It left the revival queue.");
});

test("the log sentence never repeats the confirmation notice, so each text appears once on the page", () => {
  for (const o of OUTCOMES) {
    const s = outcomeLogSentence({ outcome: o, outcomeAt: "2026-12-09T10:00:00.000Z", deal: deal(), wonValueMinor: 100_00 });
    assert.ok(!s.toLowerCase().includes(OUTCOME_NOTICES[o].toLowerCase()), o);
    assert.doesNotMatch(s, /!/);
  }
});

// ---- The section and its rows ----

const draft = (over: Partial<Draft> = {}): Draft => ({
  id: DRAFT_ID,
  workspaceId: "w",
  personId: PERSON_ID,
  channel: "whatsapp",
  purpose: "follow_up",
  body: "Namaste Kabir, our new term prices start next month.\n\n---\nTo stop further messages, open your receipt: https://x/r",
  subject: null,
  evidenceRefs: [],
  status: "handed_over",
  blockedReason: null,
  approvedBy: "m1",
  handedOverAt: "2026-12-09T05:00:00.000Z",
  createdAt: "2026-12-09T04:00:00.000Z",
  simulated: false,
  ...over,
});
const closed = (over: Partial<Draft> = {}, r: Partial<ClosedDraftRecord> = {}): ClosedDraftRecord => ({
  draft: draft(over),
  personName: "Kabir Mehta",
  personStatus: "active",
  outcome: null,
  outcomeAt: null,
  wonValueMinor: null,
  ...r,
});
const states = (d = deal()) => new Map<string, DraftOutcomeState>([[DRAFT_ID, { draftId: DRAFT_ID, outcome: null, outcomeAt: null, deal: d }]]);

test("a handed-over row: heading, Handed over pill and date, the message, the strip and a link to the person's timeline", () => {
  const r = closedDraftRow(closed(), states().get(DRAFT_ID));
  assert.equal(r.heading, "Kabir Mehta: Follow-up by WhatsApp");
  assert.deepEqual(r.status, { badge: "handed_over", detail: "not marked as sent" });
  assert.equal(r.when, "Handed over on 9 Dec 2026");
  assert.equal(r.text, "Namaste Kabir, our new term prices start next month.", "the footer is not repeated");
  assert.equal(r.personHref, `/people/${PERSON_ID}`);
  assert.ok(r.strip);
  assert.equal(r.log, null);
  assert.equal(r.notice, null);
});

test("after an Outcome: the log card, the pill, and the notice only on the Draft the query names", () => {
  const rec = closed({}, { outcome: "won", outcomeAt: "2026-12-10T06:00:00.000Z", wonValueMinor: 14_500_000 });
  const r = closedDraftRow(rec, { draftId: DRAFT_ID, outcome: "won", outcomeAt: rec.outcomeAt, deal: null }, { outcome: "won", draft: DRAFT_ID });
  assert.equal(r.strip, null);
  assert.equal(statusBadgeText(r.status.badge, r.status.detail), "Won · ₹1,45,000");
  assert.deepEqual(r.log, { title: "What changed", sentence: "Moved to Won (₹1,45,000). It left the revival queue.", recordedOn: "Recorded on 10 Dec 2026" });
  assert.equal(r.notice, OUTCOME_NOTICES.won);
  assert.equal(closedDraftRow(rec, undefined, { outcome: "won", draft: "another" }).notice, null);
  assert.equal(closedDraftRow(rec, undefined, { outcome: "<b>hi</b>", draft: DRAFT_ID }).notice, null, "only a known kind has a text");
});

test("CR2-P7: the row says sent only from sent_confirmed_at, read from the outcome state or the draft", () => {
  const rec = closed({}, { outcome: "sent", outcomeAt: "2026-12-09T06:00:00.000Z" });
  const confirmed = { draftId: DRAFT_ID, outcome: "sent" as const, outcomeAt: rec.outcomeAt, sentConfirmedAt: "2026-12-09T06:00:00.000Z", deal: deal() };
  assert.equal(statusBadgeText(closedDraftRow(rec, confirmed).status.badge, closedDraftRow(rec, confirmed).status.detail), "Sent · reminder set");
  const withReminder = closedDraftRow(rec, { ...confirmed, reminderDueOn: "2026-12-10" });
  assert.equal(statusBadgeText(withReminder.status.badge, withReminder.status.detail), "Sent · reminder on 10 Dec 2026");
  assert.equal(withReminder.log?.sentence, "You marked it as sent. Today will remind you on 10 Dec 2026 to check whether they replied.");
  const fromDraft = closedDraftRow(closed({ sentConfirmedAt: "2026-12-09T06:00:00.000Z" }, { outcome: "sent", outcomeAt: rec.outcomeAt }), undefined);
  assert.equal(fromDraft.status.badge, "outcome_sent");
  const unconfirmed = closedDraftRow(rec, { ...confirmed, sentConfirmedAt: null });
  assert.deepEqual(unconfirmed.status, { badge: "handed_over", detail: "not marked as sent" });
  // A hand-over alone never reads as sent, whatever else is recorded.
  assert.equal(closedDraftRow(closed(), states().get(DRAFT_ID)).status.badge, "handed_over");
});

test("a skipped row and a withdrawn person's row show no message, link or strip", () => {
  const skipped = closedDraftRow(closed({ status: "skipped", handedOverAt: null }), undefined);
  assert.equal(statusBadgeText(skipped.status.badge, skipped.status.detail), "Skipped · recorded");
  assert.deepEqual([skipped.when, skipped.text, skipped.strip, skipped.log], [null, null, null, null]);
  const gone = closedDraftRow(closed({}, { personStatus: "withdrawn" }), states().get(DRAFT_ID));
  assert.equal(gone.heading, "A person who withdrew: Follow-up by WhatsApp");
  assert.deepEqual([gone.text, gone.personHref, gone.strip], [null, null, null]);
});

test("the section counts the hand-overs waiting for an Outcome; a notice for an unlisted Draft shows at the top of the page", () => {
  const second = "0190a0b0-0000-7000-8000-000000000002";
  const records = [closed(), closed({ id: second }, { outcome: "sent", outcomeAt: "2026-12-09T06:00:00.000Z" }), closed({ id: "s", status: "skipped" }), closed({ id: "w", status: "waiting" })];
  const v = closedDeskView(records, states());
  assert.equal(v.heading, "After hand-over");
  assert.deepEqual(v.rows.map((r) => r.id), [DRAFT_ID, second, "s"], "open drafts belong to the desk above");
  assert.equal(v.sentence, "1 handed-over draft is waiting for you to record what happened.", "a sent Draft has its Outcome");
  assert.equal(v.pageNotice, null);
  assert.equal(closedDeskView(records, states(), { outcome: "sent", draft: second }).pageNotice, null, "shown in the row instead");
  assert.equal(closedDeskView(records, states(), { outcome: "sent", draft: "gone" }).pageNotice, OUTCOME_NOTICES.sent);
  assert.equal(closedDeskView(records, states(), { outcome: "nope", draft: "gone" }).pageNotice, null);
  assert.equal(closedDeskSentence(0), "Every hand-over here has its outcome recorded.");
  assert.equal(closedDeskSentence(2), "2 handed-over drafts are waiting for you to record what happened.");
});

test("the store maps a closed row: the Outcome, its time and the won value", () => {
  const r = toClosedDraft({
    id: DRAFT_ID, workspace_id: "w", person_id: PERSON_ID, channel: "whatsapp", purpose: "follow_up", body: "b", evidence_refs: [], status: "handed_over",
    blocked_reason: null, approved_by: null, handed_over_at: new Date("2026-12-09T05:00:00Z"), created_at: new Date("2026-12-09T04:00:00Z"),
    outcome: "won", outcome_at: new Date("2026-12-10T06:00:00Z"), won_value_minor: "14500000", display_name: "Kabir Mehta", person_status: "active",
  });
  assert.equal(r.outcome, "won");
  assert.equal(r.outcomeAt, "2026-12-10T06:00:00.000Z");
  assert.equal(r.wonValueMinor, 14_500_000);
  assert.equal(r.draft.handedOverAt, "2026-12-09T05:00:00.000Z");
  const none = toClosedDraft({ id: "d", workspace_id: "w", person_id: "p", channel: "email", purpose: "follow_up", body: "b", evidence_refs: [], status: "skipped", created_at: "x", outcome: "maybe", display_name: "A", person_status: "active" });
  assert.deepEqual([none.outcome, none.outcomeAt, none.wonValueMinor], [null, null, null], "an unknown outcome reads as none");
});

// ---- Days in plain words ----

test("day labels: local dates at an offset, written out, with unreadable input left alone", () => {
  assert.equal(localDay("2026-12-09T20:00:00.000Z", 330), "2026-12-10");
  assert.equal(localDay("2026-12-09T18:00:00.000Z", 330), "2026-12-09");
  assert.equal(localDay("nope", 330), null);
  assert.equal(localDay(null, 330), null);
  assert.equal(dayLabel("2026-12-09"), "9 Dec 2026");
  assert.equal(dayLabel("2027-01-31"), "31 Jan 2027");
  assert.equal(dayLabel("2026-02-30"), "2026-02-30", "not a real day");
  assert.equal(dayLabel("soon"), "soon");
  assert.equal(daysBetween("2026-12-30", "2027-01-02"), 3);
  assert.equal(daysBetween("2026-12-09", "2026-12-08"), -1);
  assert.ok(Number.isNaN(daysBetween("x", "2026-12-08")));
});

// ---- Today reads Outcomes (CR1-R32.5) ----

test("Today: each reminder reads against the local date and links to the person", () => {
  assert.deepEqual(reminderDue("2026-12-12", "2026-12-12"), { due: "Due today", overdue: false });
  assert.deepEqual(reminderDue("2026-12-13", "2026-12-12"), { due: "Due tomorrow", overdue: false });
  assert.deepEqual(reminderDue("2026-12-15", "2026-12-12"), { due: "Due on 15 Dec 2026", overdue: false });
  assert.deepEqual(reminderDue("2026-12-10", "2026-12-12"), { due: "Overdue since 10 Dec 2026", overdue: true });
  assert.equal(remindersView(undefined), null);
  assert.equal(remindersView({ today: "2026-12-12", items: [] }), null);
  const v = remindersView({ today: "2026-12-12", items: [{ personId: PERSON_ID, name: " Kabir\n Mehta ", dueOn: "2026-12-12" }, { personId: "p2", name: "", dueOn: "2026-12-14" }] });
  assert.equal(v?.label, "Reminders due");
  assert.match(v?.note ?? "", /these messages .* Check whether they replied\.$/);
  assert.deepEqual(v?.items.map((i) => [i.name, i.href, i.due]), [
    ["Kabir Mehta", `/people/${PERSON_ID}`, "Due today"],
    ["Someone in your people list", "/people/p2", "Due on 14 Dec 2026"],
  ]);
});

test("Today: the summary sentence counts the reminders, and a reminder alone means something needs the user", () => {
  assert.equal(sentenceWithReminders("Nothing needs you today", 1), "1 reminder is due this week");
  assert.equal(sentenceWithReminders("2 people need a follow-up this week", 3), "3 reminders are due this week; 2 people need a follow-up this week");
  assert.equal(sentenceWithReminders("2 people need a follow-up this week", 0), "2 people need a follow-up this week");

  const counts = { reviewsWaiting: 0, followUpsDue: 0, revivalCandidates: 0, draftsWaiting: 0 };
  const dash = (reminders?: TodayDashboard["reminders"], over: Partial<typeof counts> = {}): TodayDashboard => {
    const c = { ...counts, ...over };
    return {
      summary: { ...c, sentence: todaySentence(c) },
      kpis: { workspaceName: "Sharma Educational Supplies", quotedValueMinor: 0, quotedDeals: 0, hotCaptures72h: 0, blockedCount: 0 },
      ...(reminders ? { reminders } : {}),
    };
  };
  const one = { today: "2026-12-12", items: [{ personId: PERSON_ID, name: "Kabir Mehta", dueOn: "2026-12-12" }] };
  const v = todayDashboardView({ ok: true, dashboard: dash(one), demo: true });
  assert.equal(v.sentence, "1 reminder is due this week");
  assert.equal(v.state, "ready");
  assert.equal(v.action, null, "no 'Add an import' when a reminder is due");
  assert.equal(v.reminders?.items.length, 1);
  assert.equal(v.kpis.length, 4, "the KPI cards stay");
  const busy = todayDashboardView({ ok: true, dashboard: dash(one, { reviewsWaiting: 2 }), demo: false });
  assert.equal(busy.sentence, "1 reminder is due this week; 2 items are waiting for your review");
  // Without reminders Today is unchanged, and the error state has none.
  const plain = todayDashboardView({ ok: true, dashboard: dash(), demo: false });
  assert.deepEqual([plain.state, plain.sentence, plain.reminders], ["empty", "Nothing needs you today", null]);
  assert.equal(todayDashboardView({ ok: false }).reminders, null);
});

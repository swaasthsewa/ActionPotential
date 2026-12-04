// The user's reminders on Today and the reminder form (CR-02 W2-D2; CR2-R21.1, CR2-R11.1): the view-model (due ones overdue
// first with Done, Snooze 1 day, 3 days and a date; the rest of the week; the person's name linked to /people/<id>), the
// Today sentence and state, the fixed ?done=/?error= codes and their words, and the route actions of POST /api/reminders,
// /api/reminders/[id]/done and /api/reminders/[id]/snooze run over the in-memory reminder service (the same rules as
// Postgres), with the actor from actingAs written to every audit row. Also: no open redirect through `back`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { actingAs, addDays, createInMemoryReminderStore, createReminderService, type PersonState } from "../../src/modules/next-action/reminders.ts";
import type { Reminder } from "../../src/modules/next-action/contracts.ts";
import {
  addReminderAction,
  backPath,
  doneReminderAction,
  REMINDER_DONE_WORDS,
  REMINDER_ERROR_WORDS,
  reminderFormView,
  reminderLocation,
  reminderNotice,
  snoozeReminderAction,
  userRemindersView,
  type ReminderActionDeps,
  type TodayUserReminders,
} from "../../src/views/today-reminders.ts";
import { todayDashboardView, type TodayDashboard } from "../../src/views/today.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const P1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const P2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const MEMBER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const TODAY = "2026-12-04";
// 04:00 UTC on 4 Dec is 09:30 in Asia/Kolkata.
const system = () => new Date(Date.UTC(2026, 11, 4, 4, 0));

const rem = (id: string, dueOn: string, over: Partial<Reminder> = {}): Reminder => ({
  id,
  personId: P1,
  dueOn,
  note: null,
  kind: "follow_up",
  assigneeId: null,
  snoozedUntil: null,
  doneAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  ...over,
});

const data = (items: TodayUserReminders["items"]): TodayUserReminders => ({ today: TODAY, items });

test("Today lists due reminders overdue first, each with Done, Snooze 1 day, 3 days and a date, and the week to come (CR2-R21.1)", () => {
  const v = userRemindersView(
    data([
      { reminder: rem("00000000-0000-4000-8000-000000000001", "2026-12-01", { kind: "call", note: "Ask about the quote" }), name: " Asha  Verma ", withdrawn: false },
      { reminder: rem("00000000-0000-4000-8000-000000000002", TODAY, { personId: P2 }), name: "Ravi Kumar", withdrawn: false },
      { reminder: rem("00000000-0000-4000-8000-000000000003", "2026-12-06", { kind: "meeting" }), name: "Meena Iyer", withdrawn: false },
      { reminder: rem("00000000-0000-4000-8000-000000000004", "2026-12-11"), name: "Too Late", withdrawn: false },
    ]),
  );
  assert.ok(v);
  assert.deepEqual(v.due.map((d) => [d.name, d.due, d.overdue, d.kindLabel]), [
    ["Asha Verma", "Overdue since 1 Dec 2026", true, "Call"],
    ["Ravi Kumar", "Due today", false, "Follow up"],
  ]);
  assert.deepEqual(v.upcoming.map((d) => [d.name, d.due]), [["Meena Iyer", "Due on 6 Dec 2026"]]);
  assert.equal(v.total, 3);
  const first = v.due[0];
  assert.ok(first);
  assert.equal(first.href, `/people/${P1}`);
  assert.equal(first.title, "Call Asha Verma");
  assert.equal(first.note, "Ask about the quote");
  assert.equal(first.doneAction, "/api/reminders/00000000-0000-4000-8000-000000000001/done");
  assert.equal(first.snoozeAction, "/api/reminders/00000000-0000-4000-8000-000000000001/snooze");
  assert.equal(first.icsHref, "/api/reminders/00000000-0000-4000-8000-000000000001/ics");
  assert.equal(first.snoozeMin, "2026-12-05");
  assert.equal(first.snoozeMax, addDays(TODAY, 731));
  assert.equal(v.weekIcsHref, "/api/reminders/week.ics");
  assert.equal(v.note, "2 reminders are due, 1 of them overdue. Done clears one; Snooze hides it until the day you pick.");
  assert.equal(userRemindersView(data([])), null);
  assert.equal(userRemindersView(undefined), null);
  const later = userRemindersView(data([{ reminder: rem("00000000-0000-4000-8000-000000000005", "2026-12-05"), name: "", withdrawn: true }]));
  assert.equal(later?.note, "Nothing is due today. 1 reminder is coming up this week.");
  assert.equal(later?.upcoming[0]?.name, "Someone in your people list");
  assert.equal(later?.upcoming[0]?.withdrawn, true);
});

test("the note counts the overdue reminders as part of the due ones, never as extra ones (W6-05, CR2-R21.1)", () => {
  const TAIL = " Done clears one; Snooze hides it until the day you pick.";
  const due = (...days: string[]) =>
    userRemindersView(data(days.map((d, i) => ({ reminder: rem(`00000000-0000-4000-8000-00000000001${i}`, d), name: `Person ${i}`, withdrawn: false }))))?.note;
  // The fresh owner copy: one 2 days overdue and one due tomorrow; only the overdue one is due.
  assert.equal(due("2026-12-02", "2026-12-05"), `1 reminder is overdue.${TAIL}`);
  assert.equal(due("2026-12-02"), `1 reminder is overdue.${TAIL}`);
  assert.equal(due("2026-12-01", "2026-12-03"), `2 reminders are overdue.${TAIL}`);
  assert.equal(due("2026-12-01", TODAY, TODAY), `3 reminders are due, 1 of them overdue.${TAIL}`);
  assert.equal(due(TODAY, TODAY, "2026-12-06"), `2 reminders are due today.${TAIL}`);
  assert.equal(due(TODAY), `1 reminder is due today.${TAIL}`);
});

const dashboard = (userReminders?: TodayUserReminders, legacy = 0): TodayDashboard => ({
  summary: { sentence: "Nothing needs you today", followUpsDue: 0, reviewsWaiting: 0, draftsWaiting: 0, revivalCandidates: 0 } as TodayDashboard["summary"],
  kpis: { workspaceName: "Sharma Educational Supplies", quotedValueMinor: 0, quotedDeals: 0, hotCaptures72h: 0, blockedCount: 0 },
  reminders: { today: TODAY, items: Array.from({ length: legacy }, (_, i) => ({ personId: `p${i}`, name: "Kabir Mehta", dueOn: "2026-12-06" })) },
  ...(userReminders ? { userReminders } : {}),
});

test("Today's sentence counts user and sent reminders together, and a reminder makes Today not empty", () => {
  const empty = todayDashboardView({ ok: true, dashboard: dashboard(), demo: false });
  assert.equal(empty.state, "empty");
  assert.equal(empty.userReminders, null);
  const one = todayDashboardView({ ok: true, dashboard: dashboard(data([{ reminder: rem("00000000-0000-4000-8000-000000000001", TODAY), name: "Asha", withdrawn: false }])), demo: false });
  assert.equal(one.state, "ready");
  assert.equal(one.action, null);
  assert.equal(one.sentence, "1 reminder is due this week");
  assert.equal(one.userReminders?.due.length, 1);
  const both = todayDashboardView({ ok: true, dashboard: dashboard(data([{ reminder: rem("00000000-0000-4000-8000-000000000001", TODAY), name: "Asha", withdrawn: false }]), 1), demo: false });
  assert.equal(both.sentence, "2 reminders are due this week");
  assert.equal(both.reminders?.label, "Reminders due");
  assert.equal(todayDashboardView({ ok: false }).userReminders, null);
});

test("fixed codes: ?done= and ?error= map to fixed words; other features' codes are left alone", () => {
  assert.deepEqual(reminderNotice({ done: "reminder_done" }), { kind: "status", text: REMINDER_DONE_WORDS.reminder_done });
  assert.deepEqual(reminderNotice({ error: "reminder_snooze_not_future" }), { kind: "alert", text: "Snooze to a later day than today." });
  assert.deepEqual(reminderNotice({ error: "reminder_failed" }), { kind: "alert", text: REMINDER_ERROR_WORDS.reminder_failed });
  assert.equal(reminderNotice({ error: "erasure_failed" }), null);
  assert.equal(reminderNotice({ error: "limit_api_day" }), null);
  assert.equal(reminderNotice({ done: "<b>" }), null);
  assert.equal(reminderNotice({ error: ["reminder_bad_date", "x"] })?.text, "Choose a date.");
  for (const w of [...Object.values(REMINDER_DONE_WORDS), ...Object.values(REMINDER_ERROR_WORDS)]) assert.ok(!w.includes("!"), w);
});

test("back: only Today or one person's page, so a form cannot redirect anywhere else", () => {
  assert.equal(backPath(`/people/${P1}`), `/people/${P1}`);
  assert.equal(backPath(`/people/${P1.toUpperCase()}`), `/people/${P1}`);
  for (const bad of ["https://evil.example.com", "//evil.example.com", "/people/x", `/people/${P1}/../../admin`, "/admin", null, 3]) assert.equal(backPath(bad), "/");
  assert.equal(reminderLocation("/", { done: "reminder_done" }), "/?done=reminder_done#today-reminders");
  assert.equal(reminderLocation(`/people/${P1}`, { error: "reminder_bad_date" }), `/people/${P1}?error=reminder_bad_date#add-reminder`);
});

function harness() {
  const people = new Map<string, Map<string, PersonState>>([[WS, new Map([[P1, { status: "active" }], [P2, { status: "withdrawn" }]])]]);
  const store = createInMemoryReminderStore({ people });
  const service = createReminderService({ store, system });
  const ctx = actingAs({ workspaceId: WS, clockOffsetDays: 0 }, MEMBER);
  const failures: unknown[] = [];
  const deps: ReminderActionDeps = {
    schedule: (i) => service.schedule(i, ctx),
    done: (id) => service.done(id, ctx),
    snooze: (id, until) => service.snooze(id, until, ctx),
    today: async () => TODAY,
    onFailure: (e) => failures.push(e),
  };
  return { store, service, ctx, deps, failures };
}

const form = (f: Record<string, string>) => ({ get: (k: string) => (Object.hasOwn(f, k) ? f[k] : null) });

test("POST /api/reminders: schedules for the person as the member and returns to their page; refusals keep their code", async () => {
  const h = harness();
  const back = `/people/${P1}`;
  assert.equal(
    await addReminderAction(form({ personId: P1, dueOn: "2026-12-05", kind: "call", note: "  Ask about the quote  ", back }), h.deps),
    `/people/${P1}?done=reminder_added#add-reminder`,
  );
  const rows = h.store.rows(WS);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0]?.dueOn, rows[0]?.kind, rows[0]?.note], ["2026-12-05", "call", "Ask about the quote"]);
  assert.equal(h.store.audit[0]?.entry.actor, MEMBER);
  assert.equal(await addReminderAction(form({ personId: P1, dueOn: "2026-12-05", kind: "call", note: "", back }), h.deps), `/people/${P1}?done=reminder_added#add-reminder`);
  assert.equal(h.store.rows(WS)[1]?.note, null);
  const cases: [Record<string, string>, string][] = [
    [{ personId: P1, dueOn: "2026-12-01", kind: "call", back }, "reminder_date_past"],
    [{ personId: P1, dueOn: "", kind: "call", back }, "reminder_bad_date"],
    [{ personId: P1, dueOn: "2026-12-05", kind: "lunch", back }, "reminder_bad_kind"],
    [{ personId: P1, dueOn: "2026-12-05", kind: "call", note: "x".repeat(501), back }, "reminder_note_too_long"],
    [{ personId: P2, dueOn: "2026-12-05", kind: "call", back }, "reminder_person_inactive"],
    [{ personId: "not-a-uuid", dueOn: "2026-12-05", kind: "call", back }, "reminder_bad_person"],
  ];
  for (const [f, code] of cases) assert.equal(await addReminderAction(form(f), h.deps), `/people/${P1}?error=${code}#add-reminder`, code);
  assert.equal(h.store.rows(WS).length, 2);
  // An unexpected failure is logged, changes nothing and names no detail.
  const broken: ReminderActionDeps = { ...h.deps, schedule: async () => { throw new Error("db down"); } };
  assert.equal(await addReminderAction(form({ personId: P1, dueOn: "2026-12-05", kind: "call" }), broken), "/?error=reminder_failed#today-reminders");
  assert.equal(h.failures.length, 1);
});

test("Done and Snooze: 1 day, 3 days or a date from the workspace's today; refusals and unknown ids keep fixed codes", async () => {
  const h = harness();
  const r = await h.service.schedule({ personId: P1, dueOn: TODAY, kind: "follow_up" }, h.ctx);
  assert.equal(await snoozeReminderAction(r.id, form({ days: "1" }), h.deps), "/?done=reminder_snoozed#today-reminders");
  assert.equal(h.store.rows(WS)[0]?.snoozedUntil, "2026-12-05");
  assert.equal(await snoozeReminderAction(r.id, form({ days: "3" }), h.deps), "/?done=reminder_snoozed#today-reminders");
  assert.equal(h.store.rows(WS)[0]?.snoozedUntil, "2026-12-07");
  assert.equal(await snoozeReminderAction(r.id, form({ until: "2026-12-20" }), h.deps), "/?done=reminder_snoozed#today-reminders");
  assert.equal(h.store.rows(WS)[0]?.snoozedUntil, "2026-12-20");
  assert.equal(await snoozeReminderAction(r.id, form({ days: "7" }), h.deps), "/?error=reminder_bad_date#today-reminders");
  assert.equal(await snoozeReminderAction(r.id, form({ until: "tomorrow" }), h.deps), "/?error=reminder_bad_date#today-reminders");
  assert.equal(await snoozeReminderAction(r.id, form({ until: TODAY }), h.deps), "/?error=reminder_snooze_not_future#today-reminders");
  assert.equal(await snoozeReminderAction(r.id, form({}), h.deps), "/?error=reminder_bad_date#today-reminders");
  assert.equal(await doneReminderAction(r.id, form({}), h.deps), "/?done=reminder_done#today-reminders");
  assert.notEqual(h.store.rows(WS)[0]?.doneAt, null);
  // Done again changes nothing; a snooze of a done reminder is refused; an unknown id is not found.
  assert.equal(await doneReminderAction(r.id, form({}), h.deps), "/?done=reminder_done#today-reminders");
  assert.equal(await snoozeReminderAction(r.id, form({ days: "1" }), h.deps), "/?error=reminder_already_done#today-reminders");
  assert.equal(await doneReminderAction("00000000-0000-4000-8000-00000000ffff", form({}), h.deps), "/?error=reminder_not_found#today-reminders");
  assert.equal(await doneReminderAction("../admin", form({}), h.deps), "/?error=reminder_not_found#today-reminders");
  assert.deepEqual(h.store.audit.map((a) => [a.entry.action, a.entry.actor]), [
    ["reminder.schedule", MEMBER],
    ["reminder.snooze", MEMBER],
    ["reminder.snooze", MEMBER],
    ["reminder.snooze", MEMBER],
    ["reminder.done", MEMBER],
  ]);
});

test("the reminder form for the person page: tomorrow by default, today to two years ahead, the four kinds, a 500 character note", () => {
  const v = reminderFormView({ personId: P1, personName: " Asha  Verma ", today: TODAY });
  assert.equal(v.action, "/api/reminders");
  assert.equal(v.back, `/people/${P1}`);
  assert.equal(v.heading, "Add a reminder for Asha Verma");
  assert.deepEqual([v.dueDefault, v.dueMin, v.dueMax], ["2026-12-05", TODAY, addDays(TODAY, 731)]);
  assert.deepEqual(v.kinds.map((k) => k.label), ["Follow up", "Call", "Meeting", "Other"]);
  assert.equal(v.noteMax, 500);
  const blind = reminderFormView({ personId: P1, today: null });
  assert.deepEqual([blind.dueDefault, blind.dueMin, blind.dueMax, blind.heading], [null, null, null, "Add a reminder"]);
});

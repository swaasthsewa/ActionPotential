// Reminders, the pure rules and the service over the in-memory store (CR-02 W1-D1; CR2-R11.1, CR2-R11.2, CR2-P13, CR2-R2.2).
// A person holds any number of open reminders; the list shows open ones, overdue first, hides a snoozed one until its day and
// reads "today" through the Clock with clock_offset_days in the workspace's time zone; every change writes one audit row, and
// the note never reaches it. The Postgres side is tests/unit/reminders-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { maskPersonal } from "../../src/platform/audit/index.ts";
import { done, listReminders, scheduleReminder, snooze, type Reminder } from "../../src/modules/next-action/contracts.ts";
import {
  actingAs,
  actorOf,
  addDays,
  auditView,
  checkNewReminder,
  configureReminders,
  createInMemoryReminderStore,
  createReminderService,
  decideDone,
  decideSnooze,
  isCalendarDay,
  isDue,
  isOverdue,
  localDay,
  MAX_DAYS_AHEAD,
  NOTE_MAX,
  REMINDER_REFUSAL_WORDS,
  REMINDER_REFUSALS,
  reminderToday,
  ReminderRefused,
  RemindersNotConfigured,
  SYSTEM_ACTOR,
  visibleReminders,
  type PersonState,
} from "../../src/modules/next-action/reminders.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const OTHER_WS = "22222222-2222-4222-8222-222222222222";
const P1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const P2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const GONE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const MEMBER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const ctx = { workspaceId: WS, clockOffsetDays: 0 };

const refused = (code: string) => (e: unknown): boolean => e instanceof ReminderRefused && e.code === code;

function rem(over: Partial<Reminder>): Reminder {
  return { id: "r", personId: P1, dueOn: "2026-12-10", note: null, kind: "follow_up", assigneeId: null, snoozedUntil: null, doneAt: null, createdAt: "2026-12-01T00:00:00.000Z", ...over };
}

test("calendar days: real dates only, day arithmetic across months and years", () => {
  assert.equal(isCalendarDay("2026-12-31"), true);
  assert.equal(isCalendarDay("2028-02-29"), true);
  for (const bad of ["2026-02-30", "2026-13-01", "2026-1-01", "26-12-01", "", "2026-12-01T00:00:00Z", 20261201, null]) assert.equal(isCalendarDay(bad), false, String(bad));
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2027-03-01", -1), "2027-02-28");
});

test("today is the Clock's time, with clock_offset_days, read in the workspace's time zone", () => {
  // 20:00 UTC on 3 December is 01:30 on 4 December in India.
  const system = () => new Date("2026-12-03T20:00:00.000Z");
  assert.equal(localDay(system(), "Asia/Kolkata"), "2026-12-04");
  assert.equal(localDay(system(), "Europe/London"), "2026-12-03");
  assert.equal(localDay(system(), "Not/AZone"), "2026-12-04", "an unknown zone reads as Asia/Kolkata");
  assert.equal(reminderToday({ clockOffsetDays: 0 }, "Asia/Kolkata", system), "2026-12-04");
  assert.equal(reminderToday({ clockOffsetDays: 3 }, "Asia/Kolkata", system), "2026-12-07", "a demo copy's time travel moves today");
});

test("a new reminder is checked and normalised; each refusal has a fixed code and plain words", () => {
  const today = "2026-12-03";
  assert.deepEqual(checkNewReminder({ personId: P1.toUpperCase(), dueOn: "2026-12-03", kind: "call", note: "  Ask about the quote  " }, today), {
    personId: P1, dueOn: "2026-12-03", note: "Ask about the quote", kind: "call", assigneeId: null,
  });
  assert.equal(checkNewReminder({ personId: P1, dueOn: today, kind: "other", note: "   " }, today).note, null, "an empty note is no note");
  assert.equal(checkNewReminder({ personId: P1, dueOn: today, kind: "meeting", note: "x".repeat(NOTE_MAX) }, today).note?.length, NOTE_MAX);
  assert.equal(checkNewReminder({ personId: P1, dueOn: addDays(today, MAX_DAYS_AHEAD), kind: "follow_up" }, today).dueOn, addDays(today, MAX_DAYS_AHEAD));
  assert.equal(checkNewReminder({ personId: P1, dueOn: today, kind: "follow_up", assigneeId: MEMBER }, today).assigneeId, MEMBER);

  const cases: [Parameters<typeof checkNewReminder>[0], string][] = [
    [{ personId: "p1", dueOn: today, kind: "call" }, "bad_person"],
    [{ personId: P1, dueOn: today, kind: "email" as never }, "bad_kind"],
    [{ personId: P1, dueOn: "2026-02-30", kind: "call" }, "bad_date"],
    [{ personId: P1, dueOn: "2026-12-02", kind: "call" }, "date_past"],
    [{ personId: P1, dueOn: addDays(today, MAX_DAYS_AHEAD + 1), kind: "call" }, "date_too_far"],
    [{ personId: P1, dueOn: today, kind: "call", note: "x".repeat(NOTE_MAX + 1) }, "note_too_long"],
    [{ personId: P1, dueOn: today, kind: "call", assigneeId: "someone" }, "bad_assignee"],
  ];
  for (const [input, code] of cases) assert.throws(() => checkNewReminder(input, today), refused(code), code);
  for (const code of REMINDER_REFUSALS) {
    const words = REMINDER_REFUSAL_WORDS[code];
    assert.ok(words.length > 0 && !words.includes("!"), code);
  }
});

test("the list: open only, overdue first then by day, a snoozed one hidden until its day, dueBefore inclusive, by person", () => {
  const today = "2026-12-10";
  const rows = [
    rem({ id: "future", dueOn: "2026-12-20" }),
    rem({ id: "today", dueOn: "2026-12-10" }),
    rem({ id: "overdue-late", dueOn: "2026-12-08" }),
    rem({ id: "overdue-early", dueOn: "2026-12-01", createdAt: "2026-11-30T00:00:00.000Z" }),
    rem({ id: "overdue-early-2", dueOn: "2026-12-01", createdAt: "2026-11-30T05:00:00.000Z" }),
    rem({ id: "snoozed", dueOn: "2026-12-05", snoozedUntil: "2026-12-11" }),
    rem({ id: "snooze-ends-today", dueOn: "2026-12-04", snoozedUntil: "2026-12-10" }),
    rem({ id: "done", dueOn: "2026-12-02", doneAt: "2026-12-03T00:00:00.000Z" }),
    rem({ id: "other-person", personId: P2, dueOn: "2026-12-09" }),
  ];
  assert.deepEqual(visibleReminders(rows, today).map((r) => r.id), ["overdue-early", "overdue-early-2", "snooze-ends-today", "overdue-late", "other-person", "today", "future"]);
  assert.deepEqual(visibleReminders(rows, today, { dueBefore: "2026-12-10" }).map((r) => r.id), ["overdue-early", "overdue-early-2", "snooze-ends-today", "overdue-late", "other-person", "today"]);
  assert.deepEqual(visibleReminders(rows, today, { personId: P2 }).map((r) => r.id), ["other-person"]);
  // The next day the snooze is over.
  assert.ok(visibleReminders(rows, "2026-12-11").some((r) => r.id === "snoozed"));
  assert.throws(() => visibleReminders(rows, today, { dueBefore: "soon" }), refused("bad_date"));
  assert.throws(() => visibleReminders(rows, today, { personId: "p2" }), refused("bad_person"));

  assert.equal(isDue(rem({ dueOn: today }), today), true);
  assert.equal(isDue(rem({ dueOn: "2026-12-11" }), today), false);
  assert.equal(isDue(rem({ dueOn: "2026-12-01", snoozedUntil: "2026-12-12" }), today), false);
  assert.equal(isDue(rem({ dueOn: "2026-12-01", doneAt: "2026-12-02T00:00:00.000Z" }), today), false);
  assert.equal(isOverdue(rem({ dueOn: "2026-12-09" }), today), true);
  assert.equal(isOverdue(rem({ dueOn: today }), today), false);
});

test("snooze and done rules", () => {
  const today = "2026-12-10";
  assert.deepEqual(decideSnooze(rem({}), "2026-12-11", today), { patch: { snoozedUntil: "2026-12-11" }, action: "reminder.snooze" });
  assert.deepEqual(decideSnooze(rem({ snoozedUntil: "2026-12-11" }), "2026-12-11", today), { unchanged: true });
  assert.deepEqual(decideSnooze(rem({}), today, today), { refuse: "snooze_not_future" });
  assert.deepEqual(decideSnooze(rem({}), "2026-12-32", today), { refuse: "bad_date" });
  assert.deepEqual(decideSnooze(rem({}), addDays(today, MAX_DAYS_AHEAD + 1), today), { refuse: "date_too_far" });
  assert.deepEqual(decideSnooze(rem({ doneAt: "2026-12-09T00:00:00.000Z" }), "2026-12-11", today), { refuse: "already_done" });
  const at = new Date("2026-12-10T04:00:00.000Z");
  assert.deepEqual(decideDone(rem({}), at), { patch: { doneAt: at.toISOString() }, action: "reminder.done" });
  assert.deepEqual(decideDone(rem({ doneAt: "2026-12-09T00:00:00.000Z" }), at), { unchanged: true });
});

test("the audit view keeps the note out: only whether there is one and its length", () => {
  const v = auditView(rem({ note: "Call Asha Test about ₹1,20,000" }));
  assert.equal(v.has_note, true);
  assert.equal(v.characters, 30);
  assert.ok(!JSON.stringify(v).includes("Asha"));
  assert.ok(!JSON.stringify(maskPersonal(v)).includes("Asha"));
  assert.deepEqual(maskPersonal(v), v, "nothing in the view needs masking");
});

function world(system: () => Date) {
  const people = new Map<string, Map<string, PersonState>>([
    [WS, new Map<string, PersonState>([[P1, { status: "active" }], [P2, { status: "active" }], [GONE, { status: "withdrawn" }]])],
    [OTHER_WS, new Map<string, PersonState>([[P1, { status: "active" }]])],
  ]);
  const store = createInMemoryReminderStore({ people, members: new Map([[WS, new Set([MEMBER])]]) });
  return { store, service: createReminderService({ store, system }) };
}

test("CR2-P13 (in memory): one person holds several open reminders; snooze, done and every change writes one audit row", async () => {
  let t = new Date("2026-12-03T06:00:00.000Z"); // 11:30 in India
  const { store, service } = world(() => t);
  const as = actingAs(ctx, MEMBER);
  assert.equal(actorOf(as), MEMBER);
  assert.equal(actorOf(ctx), SYSTEM_ACTOR);

  const a = await service.schedule({ personId: P1, dueOn: "2026-12-03", kind: "call", note: "Ask about delivery" }, as);
  const b = await service.schedule({ personId: P1, dueOn: "2026-12-05", kind: "follow_up", assigneeId: MEMBER }, as);
  const c = await service.schedule({ personId: P1, dueOn: "2026-12-04", kind: "meeting" }, as);
  assert.equal(a.createdAt, t.toISOString(), "created at the Clock's time");
  assert.deepEqual((await service.list({ personId: P1 }, ctx)).map((r) => r.id), [a.id, c.id, b.id]);
  assert.deepEqual((await service.list({ dueBefore: "2026-12-04" }, ctx)).map((r) => r.id), [a.id, c.id]);

  // Snooze the call to Saturday: hidden until then, back on that day.
  const s = await service.snooze(a.id, "2026-12-05", as);
  assert.equal(s.snoozedUntil, "2026-12-05");
  assert.deepEqual((await service.list({}, ctx)).map((r) => r.id), [c.id, b.id]);
  t = new Date("2026-12-05T06:00:00.000Z");
  assert.deepEqual((await service.list({}, ctx)).map((r) => r.id), [a.id, c.id, b.id], "the snoozed call is back, overdue first");

  const d = await service.done(c.id, as);
  assert.equal(d.doneAt, t.toISOString());
  assert.deepEqual((await service.list({}, ctx)).map((r) => r.id), [a.id, b.id]);
  assert.deepEqual(await service.done(c.id, as), d, "done twice changes nothing");
  await assert.rejects(service.snooze(c.id, "2026-12-09", as), refused("already_done"));

  // Three schedules, one snooze, one done: five rows, none for the reads, the repeated done or the refusal.
  assert.deepEqual(store.audit.map((x) => x.entry.action), ["reminder.schedule", "reminder.schedule", "reminder.schedule", "reminder.snooze", "reminder.done"]);
  for (const x of store.audit) {
    assert.equal(x.workspaceId, WS);
    assert.equal(x.entry.actor, MEMBER);
    assert.equal(x.entry.entity, "reminder");
    assert.ok(!JSON.stringify(x.entry).includes("delivery"), "the note text is never in the audit row");
  }
  assert.deepEqual(store.audit[3]?.entry.before, auditView(a));
  assert.equal((store.audit[0]?.entry.after as { has_note: boolean }).has_note, true);
});

test("the service refuses an unknown or inactive person, a non-member assignee, an unknown reminder, and keeps workspaces apart", async () => {
  const { store, service } = world(() => new Date("2026-12-03T06:00:00.000Z"));
  await assert.rejects(service.schedule({ personId: P2.replace("a2", "a9"), dueOn: "2026-12-03", kind: "call" }, ctx), refused("bad_person"));
  await assert.rejects(service.schedule({ personId: GONE, dueOn: "2026-12-03", kind: "call" }, ctx), refused("person_inactive"));
  await assert.rejects(service.schedule({ personId: P1, dueOn: "2026-12-03", kind: "call", assigneeId: P2 }, ctx), refused("bad_assignee"));
  await assert.rejects(service.done("not-an-id", ctx), refused("not_found"));
  await assert.rejects(service.snooze(P1, "2026-12-09", ctx), refused("not_found"));
  const mine = await service.schedule({ personId: P1, dueOn: "2026-12-03", kind: "call" }, ctx);
  const other = { workspaceId: OTHER_WS, clockOffsetDays: 0 };
  assert.deepEqual(await service.list({}, other), []);
  await assert.rejects(service.done(mine.id, other), refused("not_found"));
  assert.equal(store.audit.length, 1);
  assert.equal(store.audit[0]?.entry.actor, SYSTEM_ACTOR, "no actingAs: the system actor");
});

test("the contract functions need configureReminders, then run the service (CR2-R2.2)", async () => {
  configureReminders(null);
  await assert.rejects(listReminders({}, ctx), RemindersNotConfigured);
  const { store, service } = world(() => new Date("2026-12-03T06:00:00.000Z"));
  configureReminders(() => service);
  try {
    const as = actingAs(ctx, MEMBER);
    const r = await scheduleReminder({ personId: P1, dueOn: "2026-12-04", kind: "follow_up" }, as);
    assert.deepEqual((await listReminders({ personId: P1 }, ctx)).map((x) => x.id), [r.id]);
    assert.equal((await snooze(r.id, "2026-12-06", as)).snoozedUntil, "2026-12-06");
    assert.notEqual((await done(r.id, as)).doneAt, null);
    assert.deepEqual(await listReminders({}, ctx), []);
    assert.equal(store.audit.length, 3);
  } finally {
    configureReminders(null);
  }
});

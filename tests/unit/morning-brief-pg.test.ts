// The morning brief, the calendar reads and Today's reminder read against a real Postgres (CR-02 W2-D2, W2-D3, W2-D4;
// CR2-R21.1, CR2-R21.2, CR2-R21.3; migration 0047). SKIPPED unless AP_TEST_DATABASE_URL is set (migrations 0001 to 0047
// applied, a role that may SET ROLE ap_app, such as a superuser).
// Covers: 0047's columns and checks (on needs a webhook, a format and a time; host and box together; only v1 boxes); forced RLS
// on the workspace row (workspace B cannot read or change A's brief); the settings store's save with one masked audit row that
// never holds the URL or its box; the job store's counts (due, overdue, drafts waiting, active people only) and the once-a-day
// send job; the check and send handlers on a job transaction with a fake delivery; the calendar reads (open reminders of active
// people only) and loadUserReminders for Today. Synthetic data only. DATA LEFT BEHIND: workspaces stay (append-only audit).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { createPgReminderStore } from "../../src/modules/next-action/reminders-pg-store.ts";
import { actingAs, addDays, createReminderService, reminderToday } from "../../src/modules/next-action/reminders.ts";
import { calendarReminder, calendarReminders } from "../../src/modules/next-action/calendar-pg-store.ts";
import { createPgBriefJobStore, createPgBriefSettingsStore } from "../../src/modules/scheduler-jobs/brief-pg-store.ts";
import { morningBriefHandlers, MORNING_BRIEF_CHECK_QUEUE, MORNING_BRIEF_SEND_QUEUE, openWebhookUrl, sealWebhookUrl } from "../../src/modules/scheduler-jobs/brief.ts";
import { loadUserReminders } from "../../src/views/today-store.ts";
import type { ClaimedJob } from "../../src/platform/jobs/index.ts";
import { asRole, hasCode, openPool, skip, type Pool } from "./pg-helpers.ts";
import { MASTER, newTrustWorkspace, openAppPool, trustServices, type Workspace } from "./trust-pg-fixtures.ts";

const URL_TEXT = "https://hooks.example.com/services/T0/B0/" + ["pg", "secret"].join("-");

async function withPools(fn: (s: ReturnType<typeof trustServices>, admin: Pool) => Promise<void>): Promise<void> {
  const app = await openAppPool();
  const admin = await openPool();
  try {
    await fn(trustServices(app), admin);
  } finally {
    await app.end();
    await admin.end();
  }
}

async function addPerson(s: ReturnType<typeof trustServices>, w: Workspace, name: string, status = "active"): Promise<string> {
  const id = randomUUID();
  await withWorkspace(s.client, w.ws, (tx) => tx.query("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, $3)", [id, w.ws, name]));
  if (status !== "active") await withWorkspace(s.client, w.ws, (tx) => tx.query("UPDATE people SET status = $2 WHERE id = $1::uuid", [id, status]));
  return id;
}

const today = () => reminderToday({ clockOffsetDays: 0 }, "Asia/Kolkata");

test("0047: the brief columns and their checks; RLS keeps one workspace's brief from another", { skip }, async () => {
  await withPools(async (s, admin) => {
    const a = await newTrustWorkspace(s.client);
    const b = await newTrustWorkspace(s.client);
    const row = (await admin.query("SELECT brief_enabled, brief_webhook_enc, brief_webhook_host, brief_format, brief_local_time FROM workspaces WHERE id = $1::uuid", [a.ws])).rows[0];
    assert.deepEqual(row, { brief_enabled: false, brief_webhook_enc: null, brief_webhook_host: null, brief_format: null, brief_local_time: null });
    const upd = (ws: string, sql: string, params: unknown[] = []) => asRole(admin, "ap_app", ws, (q) => q(sql, [a.ws, ...params]));
    await assert.rejects(upd(a.ws, "UPDATE workspaces SET brief_enabled = true WHERE id = $1::uuid"), hasCode("23514"));
    await assert.rejects(upd(a.ws, "UPDATE workspaces SET brief_format = 'teams' WHERE id = $1::uuid"), hasCode("23514"));
    await assert.rejects(upd(a.ws, "UPDATE workspaces SET brief_local_time = '24:00' WHERE id = $1::uuid"), hasCode("23514"));
    await assert.rejects(upd(a.ws, "UPDATE workspaces SET brief_webhook_enc = 'v1.aaaa.bbbb.cccc' WHERE id = $1::uuid"), hasCode("23514"));
    await assert.rejects(upd(a.ws, "UPDATE workspaces SET brief_webhook_enc = 'plain https url', brief_webhook_host = 'x' WHERE id = $1::uuid"), hasCode("23514"));
    const box = sealWebhookUrl(MASTER, a.ws, URL_TEXT);
    await upd(a.ws, "UPDATE workspaces SET brief_enabled = true, brief_webhook_enc = $2, brief_webhook_host = 'hooks.example.com', brief_format = 'slack', brief_local_time = '08:30' WHERE id = $1::uuid", [box]);
    // B sees no row of A and changes nothing.
    const seen = await asRole(admin, "ap_app", b.ws, async (q) => (await q("SELECT brief_webhook_enc FROM workspaces WHERE id = $1::uuid", [a.ws])).rows);
    assert.deepEqual(seen, []);
    const changed = await asRole(admin, "ap_app", b.ws, async (q) => (await q("UPDATE workspaces SET brief_enabled = false WHERE id = $1::uuid RETURNING id", [a.ws])).rows);
    assert.deepEqual(changed, []);
    assert.equal((await createPgBriefSettingsStore(s.client).get(b.ws))?.enabled, false);
    assert.equal((await createPgBriefSettingsStore(s.client).get(a.ws))?.enabled, true);
  });
});

test("the settings store saves the brief and writes one audit row with the host, never the URL or its box", { skip }, async () => {
  await withPools(async (s, admin) => {
    const w = await newTrustWorkspace(s.client);
    const store = createPgBriefSettingsStore(s.client);
    const box = sealWebhookUrl(MASTER, w.ws, URL_TEXT);
    await store.save(w.ws, w.owner, { enabled: true, format: "discord", localTime: "07:15", urlBox: box, host: "hooks.example.com" });
    const got = await store.get(w.ws);
    assert.deepEqual({ ...got, urlBox: got?.urlBox === box }, { enabled: true, format: "discord", localTime: "07:15", urlBox: true, host: "hooks.example.com", timeZone: "Asia/Kolkata" });
    assert.equal(openWebhookUrl(MASTER, w.ws, got?.urlBox ?? ""), URL_TEXT);
    const audit = (await admin.query("SELECT actor, action, entity, before, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'settings.update'", [w.ws])).rows;
    assert.equal(audit.length, 1);
    assert.equal(audit[0]?.actor, w.owner);
    assert.deepEqual(audit[0]?.after, { morning_brief: { enabled: true, format: "discord", local_time: "07:15", host: "hooks.example.com", webhook_set: true } });
    assert.deepEqual(audit[0]?.before, { morning_brief: { enabled: false, format: null, local_time: null, host: null, webhook_set: false } });
    const text = JSON.stringify(audit);
    assert.ok(!text.includes("services") && !text.includes(box));
  });
});

test("the job store counts due, overdue and waiting drafts for active people, and the check and send jobs post once a day", { skip }, async () => {
  await withPools(async (s, admin) => {
    const w = await newTrustWorkspace(s.client);
    const svc = createReminderService({ store: createPgReminderStore(s.client) });
    const as = actingAs(w.ctx, w.owner);
    const asha = await addPerson(s, w, "Asha Verma");
    const ravi = await addPerson(s, w, "Ravi Kumar");
    const gone = await addPerson(s, w, "Withdrawn Person");
    const day = today();
    await svc.schedule({ personId: asha, dueOn: day, kind: "call" }, as);
    await svc.schedule({ personId: ravi, dueOn: day, kind: "follow_up" }, as);
    await svc.schedule({ personId: ravi, dueOn: addDays(day, 2), kind: "meeting" }, as);
    await svc.schedule({ personId: gone, dueOn: day, kind: "call" }, as);
    await withWorkspace(s.client, w.ws, (tx) => tx.query("UPDATE people SET status = 'withdrawn' WHERE id = $1::uuid", [gone]));
    // An overdue one: due in the past (written directly, as the rules refuse a past day).
    await withWorkspace(s.client, w.ws, (tx) =>
      tx.query("INSERT INTO reminders (workspace_id, person_id, due_on, kind, created_by, created_at) VALUES ($1::uuid, $2::uuid, $3::date, 'call', 'test', now())", [w.ws, asha, addDays(day, -3)]),
    );
    const counts = await withWorkspace(s.client, w.ws, (tx) => createPgBriefJobStore(tx).counts(w.ws, day));
    assert.deepEqual(counts, { remindersDue: 3, overdue: 1, draftsWaiting: 0, names: ["Asha Verma", "Ravi Kumar"] });

    // The brief on at the current local quarter hour, so the check enqueues today's send.
    const nowLocal = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
    await createPgBriefSettingsStore(s.client).save(w.ws, w.owner, { enabled: true, format: "zapier", localTime: nowLocal, urlBox: sealWebhookUrl(MASTER, w.ws, URL_TEXT), host: "hooks.example.com" });
    const posted: { url: string; body: string }[] = [];
    const handlers = morningBriefHandlers({
      masterKey: MASTER,
      storeFor: (tx) => createPgBriefJobStore(tx),
      deliver: async (url, body) => {
        posted.push({ url, body });
        return { ok: true, attempts: 1 };
      },
    });
    const job = (queue: string, payload: Record<string, unknown> = {}): ClaimedJob => ({ id: randomUUID(), workspaceId: w.ws, queue, payload, idempotencyKey: "k", attempts: 1, leaseToken: randomUUID() });
    await withWorkspace(s.client, w.ws, (tx) => (handlers[MORNING_BRIEF_CHECK_QUEUE] as NonNullable<(typeof handlers)[string]>)(job(MORNING_BRIEF_CHECK_QUEUE), tx));
    await withWorkspace(s.client, w.ws, (tx) => (handlers[MORNING_BRIEF_CHECK_QUEUE] as NonNullable<(typeof handlers)[string]>)(job(MORNING_BRIEF_CHECK_QUEUE), tx));
    const sends = (await admin.query("SELECT idempotency_key, payload FROM jobs WHERE workspace_id = $1::uuid AND queue = $2", [w.ws, MORNING_BRIEF_SEND_QUEUE])).rows;
    assert.equal(sends.length, 1, "one send job per local day");
    assert.equal(sends[0]?.idempotency_key, `brief:${(sends[0]?.payload as { day?: string } | undefined)?.day}`);
    await withWorkspace(s.client, w.ws, (tx) => (handlers[MORNING_BRIEF_SEND_QUEUE] as NonNullable<(typeof handlers)[string]>)(job(MORNING_BRIEF_SEND_QUEUE, sends[0]?.payload as Record<string, unknown>), tx));
    assert.equal(posted.length, 1);
    assert.equal(posted[0]?.url, URL_TEXT);
    const body = JSON.parse(posted[0]?.body ?? "{}");
    assert.deepEqual([body.reminders_due, body.overdue, body.drafts_waiting, body.first_names], [3, 1, 0, ["Asha", "Ravi"]]);
    assert.ok(!/Verma|Kumar|Withdrawn/.test(posted[0]?.body ?? ""));
  });
});

test("calendar reads and Today's list: open reminders of active people only, names from people, nothing of another workspace", { skip }, async () => {
  await withPools(async (s) => {
    const w = await newTrustWorkspace(s.client);
    const other = await newTrustWorkspace(s.client);
    const svc = createReminderService({ store: createPgReminderStore(s.client) });
    const as = actingAs(w.ctx, w.staff);
    const asha = await addPerson(s, w, "Asha Verma");
    const gone = await addPerson(s, w, "Withdrawn Person");
    const day = today();
    const r1 = await svc.schedule({ personId: asha, dueOn: day, kind: "call", note: "Ring +91 99999 01234" }, as);
    const r2 = await svc.schedule({ personId: asha, dueOn: addDays(day, 3), kind: "meeting" }, as);
    const far = await svc.schedule({ personId: asha, dueOn: addDays(day, 30), kind: "other" }, as);
    const done = await svc.schedule({ personId: asha, dueOn: day, kind: "other" }, as);
    await svc.done(done.id, as);
    const wd = await svc.schedule({ personId: gone, dueOn: day, kind: "call" }, as);
    await withWorkspace(s.client, w.ws, (tx) => tx.query("UPDATE people SET status = 'withdrawn' WHERE id = $1::uuid", [gone]));

    const week = await calendarReminders(s.client, w.ws, addDays(day, 6));
    assert.deepEqual(week.map((c) => c.reminder.id), [r1.id, r2.id]);
    assert.equal(week[0]?.displayName, "Asha Verma");
    assert.equal((await calendarReminder(s.client, w.ws, r1.id))?.reminder.note, "Ring +91 99999 01234");
    assert.equal(await calendarReminder(s.client, w.ws, done.id), null);
    assert.equal(await calendarReminder(s.client, w.ws, wd.id), null);
    assert.equal(await calendarReminder(s.client, other.ws, r1.id), null);
    assert.equal(await calendarReminder(s.client, w.ws, "not-a-uuid"), null);
    assert.ok(!week.some((c) => c.reminder.id === far.id));

    const list = await loadUserReminders(s.client, w.ctx);
    assert.equal(list.today, day);
    assert.deepEqual(list.items.map((i) => [i.reminder.id, i.name, i.withdrawn]), [
      [r1.id, "Asha Verma", false],
      [wd.id, "Withdrawn Person", true],
      [r2.id, "Asha Verma", false],
    ]);
    assert.deepEqual((await loadUserReminders(s.client, other.ctx)).items, []);
  });
});

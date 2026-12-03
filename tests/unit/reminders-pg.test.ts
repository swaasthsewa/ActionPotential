// Reminders against a real Postgres (CR-02 W1-D1; CR2-R11.1, CR2-R11.2, CR2-P13; migration 0037). SKIPPED unless
// AP_TEST_DATABASE_URL is set (migrations 0001 to 0037 applied, a role that may SET ROLE ap_app, such as a superuser).
// Covers: forced RLS (workspace B cannot read or change A's reminders, nor point one at A's person); ap_app has no DELETE and
// cannot change the person of a reminder; several open reminders for one person while next_actions keeps at most one open
// (CR2-P13); one masked audit row per change; erase_person deletes the person's reminders; the demo purge deletes a copy's.
// Synthetic data only. DATA LEFT BEHIND: the ledger and audit log are append-only, so workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { createPgNextActionStore } from "../../src/modules/next-action/pg-store.ts";
import { createPgReminderStore } from "../../src/modules/next-action/reminders-pg-store.ts";
import { actingAs, addDays, createReminderService, reminderToday, ReminderRefused } from "../../src/modules/next-action/reminders.ts";
import { asRole, hasCode, openPool, skip, type Pool } from "./pg-helpers.ts";
import { newTrustWorkspace, openAppPool, seedPerson, trustServices, type Workspace } from "./trust-pg-fixtures.ts";

const refused = (code: string) => (e: unknown): boolean => e instanceof ReminderRefused && e.code === code;
const count = async (admin: Pool, sql: string, params: unknown[]): Promise<number> => Number((await admin.query(sql, params)).rows[0]?.n ?? 0);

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

async function addPerson(s: ReturnType<typeof trustServices>, w: Workspace, name = "Asha Test"): Promise<string> {
  const id = randomUUID();
  await withWorkspace(s.client, w.ws, (tx) => tx.query("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, $3)", [id, w.ws, name]));
  return id;
}

const reminders = (s: ReturnType<typeof trustServices>) => createReminderService({ store: createPgReminderStore(s.client) });
const today = () => reminderToday({ clockOffsetDays: 0 }, "Asia/Kolkata");

test("RLS: workspace B cannot read, change or point at workspace A's reminders; ap_app cannot delete or re-target one (CR2-R11.1)", { skip }, async () => {
  await withPools(async (s, admin) => {
    const svc = reminders(s);
    const a = await newTrustWorkspace(s.client);
    const b = await newTrustWorkspace(s.client);
    const pa = await addPerson(s, a);
    const r = await svc.schedule({ personId: pa, dueOn: today(), kind: "call", note: "Ask about the quote" }, actingAs(a.ctx, a.staff));

    assert.deepEqual((await svc.list({}, b.ctx)).map((x) => x.id), []);
    assert.deepEqual((await svc.list({}, a.ctx)).map((x) => x.id), [r.id]);
    const seenByB = await asRole(admin, "ap_app", b.ws, async (q) => (await q("SELECT id FROM reminders WHERE id = $1::uuid", [r.id])).rows);
    assert.deepEqual(seenByB, []);
    await assert.rejects(svc.done(r.id, b.ctx), refused("not_found"));
    await assert.rejects(svc.snooze(r.id, addDays(today(), 2), b.ctx), refused("not_found"));
    // B cannot hang a reminder on A's person: the store refuses, and the 0037 guard refuses a direct insert.
    await assert.rejects(svc.schedule({ personId: pa, dueOn: today(), kind: "call" }, b.ctx), refused("bad_person"));
    await assert.rejects(
      asRole(admin, "ap_app", b.ws, (q) => q("INSERT INTO reminders (workspace_id, person_id, due_on, kind, created_by, created_at) VALUES ($1::uuid, $2::uuid, current_date, 'call', 'x', now())", [b.ws, pa])),
      hasCode("23503"),
    );
    // Nor give A's reminder to one of B's members, or insert a row for A while scoped to B (the guard trigger runs before the
    // policy's WITH CHECK, so either refuses it).
    await assert.rejects(svc.schedule({ personId: pa, dueOn: today(), kind: "call", assigneeId: b.staff }, a.ctx), refused("bad_assignee"));
    await assert.rejects(
      asRole(admin, "ap_app", b.ws, (q) => q("INSERT INTO reminders (workspace_id, person_id, due_on, kind, created_by, created_at) VALUES ($1::uuid, $2::uuid, current_date, 'call', 'x', now())", [a.ws, pa])),
      (e: unknown) => hasCode("42501")(e) || hasCode("23503")(e),
    );
    // The guard also stops a direct insert in A that names B's member as the assignee.
    await assert.rejects(
      asRole(admin, "ap_app", a.ws, (q) => q("INSERT INTO reminders (workspace_id, person_id, due_on, kind, assignee_id, created_by, created_at) VALUES ($1::uuid, $2::uuid, current_date, 'call', $3::uuid, 'x', now())", [a.ws, pa, b.staff])),
      hasCode("23503"),
    );
    // No DELETE, and the person, workspace and author of a reminder are fixed.
    await assert.rejects(asRole(admin, "ap_app", a.ws, (q) => q("DELETE FROM reminders WHERE id = $1::uuid", [r.id])), hasCode("42501"));
    await assert.rejects(asRole(admin, "ap_app", a.ws, (q) => q("UPDATE reminders SET person_id = person_id WHERE id = $1::uuid", [r.id])), hasCode("42501"));
    await assert.rejects(asRole(admin, "ap_app", a.ws, (q) => q("UPDATE reminders SET created_by = 'x' WHERE id = $1::uuid", [r.id])), hasCode("42501"));
    // The table is forced RLS with a policy.
    const meta = (await admin.query("SELECT relrowsecurity AS on, relforcerowsecurity AS forced FROM pg_class WHERE relname = 'reminders'")).rows[0];
    assert.deepEqual(meta, { on: true, forced: true });
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM reminders WHERE id = $1::uuid", [r.id]), 1);
  });
});

test("CR2-P13: one person holds several open reminders, and still at most one open next action", { skip }, async () => {
  await withPools(async (s, admin) => {
    const svc = reminders(s);
    const w = await newTrustWorkspace(s.client);
    const p = await addPerson(s, w);
    const as = actingAs(w.ctx, w.staff);
    const made = [];
    for (const [i, kind] of (["follow_up", "call", "meeting", "other"] as const).entries()) {
      made.push(await svc.schedule({ personId: p, dueOn: addDays(today(), i), kind, ...(i === 1 ? { assigneeId: w.owner } : {}) }, as));
    }
    const next = createPgNextActionStore(s.client);
    await next.saveOpen(w.ws, { personId: p, kind: "follow_up", reason: "You owe them a reply", dueOn: today() });
    await next.saveOpen(w.ws, { personId: p, kind: "nurture", reason: "Nothing is due", dueOn: null });

    assert.deepEqual((await svc.list({ personId: p }, w.ctx)).map((r) => r.id), made.map((r) => r.id), "every open reminder, by day");
    assert.deepEqual((await svc.list({ personId: p, dueBefore: addDays(today(), 1) }, w.ctx)).map((r) => r.id), made.slice(0, 2).map((r) => r.id));
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM reminders WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND done_at IS NULL", [w.ws, p]), 4);
    const open = (await admin.query("SELECT kind FROM next_actions WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND status = 'open'", [w.ws, p])).rows;
    assert.deepEqual(open, [{ kind: "nurture" }], "the engine's upsert kept one open next action");
    await assert.rejects(
      asRole(admin, "ap_app", w.ws, (q) => q("INSERT INTO next_actions (workspace_id, person_id, kind, status) VALUES ($1::uuid, $2::uuid, 'review', 'open')", [w.ws, p])),
      hasCode("23505"),
    );

    // Snooze hides one until its day; done takes another off the list; a done reminder cannot change in the database either.
    await svc.snooze(made[0]!.id, addDays(today(), 3), as);
    const d = await svc.done(made[1]!.id, as);
    assert.deepEqual((await svc.list({ personId: p }, w.ctx)).map((r) => r.id), [made[2]!.id, made[3]!.id]);
    assert.ok(d.doneAt);
    await assert.rejects(asRole(admin, "ap_app", w.ws, (q) => q("UPDATE reminders SET snoozed_until = NULL WHERE id = $1::uuid", [d.id])), hasCode("23000"));
    // A demo copy's clock offset moves today: with ten days of time travel, a date five real days ahead is in the past.
    await assert.rejects(svc.schedule({ personId: p, dueOn: addDays(today(), 5), kind: "call" }, { ...w.ctx, clockOffsetDays: 10 }), refused("date_past"));
  });
});

test("every change writes one masked audit row in its own transaction; reads write none (CR2-R11.2)", { skip }, async () => {
  await withPools(async (s, admin) => {
    const svc = reminders(s);
    const w = await newTrustWorkspace(s.client);
    const p = await addPerson(s, w);
    const as = actingAs(w.ctx, w.staff);
    const secret = `Ring Asha Test on +91 99999 0${String(Math.floor(Math.random() * 9000) + 1000)}`;
    const r = await svc.schedule({ personId: p, dueOn: today(), kind: "call", note: secret }, as);
    assert.equal(r.note, secret, "the reminder itself keeps the note");
    await svc.list({}, w.ctx);
    await svc.list({ personId: p }, w.ctx);
    await svc.snooze(r.id, addDays(today(), 1), as);
    await svc.done(r.id, as);
    await svc.done(r.id, as);
    const rows = (await admin.query("SELECT actor, action, entity, before, after FROM audit_log WHERE workspace_id = $1::uuid AND entity = 'reminder' AND entity_id = $2 ORDER BY created_at, id", [w.ws, r.id])).rows;
    assert.deepEqual(rows.map((x) => x.action), ["reminder.schedule", "reminder.snooze", "reminder.done"]);
    for (const x of rows) {
      assert.equal(x.actor, w.staff);
      assert.ok(!JSON.stringify(x).includes("Asha"), "the note text never reaches the audit log");
      assert.equal((x.after as { has_note: boolean }).has_note, true);
      assert.equal((x.after as { characters: number }).characters, secret.length);
    }
    assert.equal(rows[0]?.before, null);
    assert.equal((rows[1]?.after as { snoozed_until: string }).snoozed_until, addDays(today(), 1));
    assert.equal((rows[2]?.after as { done: boolean }).done, true);
    // A refused change writes nothing.
    await assert.rejects(svc.snooze(r.id, addDays(today(), 2), as), refused("already_done"));
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM audit_log WHERE workspace_id = $1::uuid AND entity = 'reminder'", [w.ws]), 3);
  });
});

test("erasure deletes the person's reminders, open and done, and keeps everyone else's; no new reminder for an erased person", { skip }, async () => {
  await withPools(async (s, admin) => {
    const svc = reminders(s);
    const w = await newTrustWorkspace(s.client);
    const tag = `Rem${randomUUID().slice(0, 8)}`;
    const gone = await seedPerson(s, w, tag, 21);
    const kept = await addPerson(s, w, "Kept Test");
    const as = actingAs(w.ctx, w.owner);
    const first = await svc.schedule({ personId: gone.id, dueOn: today(), kind: "call", note: `Call ${gone.name}` }, as);
    await svc.schedule({ personId: gone.id, dueOn: addDays(today(), 2), kind: "meeting" }, as);
    await svc.done(first.id, as);
    const other = await svc.schedule({ personId: kept, dueOn: today(), kind: "follow_up" }, as);

    const r = await s.erasure.eraseAsOwner({ ...w.ctx, role: "owner" }, gone.id, w.owner);
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM reminders WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [w.ws, gone.id]), 0);
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM reminders WHERE workspace_id = $1::uuid AND strpos(reminders::text, $2) > 0", [w.ws, gone.name]), 0);
    assert.deepEqual((await svc.list({}, w.ctx)).map((x) => x.id), [other.id]);
    const erase = (await admin.query("SELECT after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'person.erase' AND entity_id = $2", [w.ws, gone.id])).rows[0];
    assert.equal((erase?.after as { deleted: Record<string, number> }).deleted.reminders, 2);
    await assert.rejects(svc.schedule({ personId: gone.id, dueOn: today(), kind: "call" }, as), refused("person_inactive"));
  });
});

test("the demo purge deletes an expired demo copy's reminders with the copy", { skip }, async () => {
  await withPools(async (s, admin) => {
    const svc = reminders(s);
    const w = await newTrustWorkspace(s.client, { demo: "expired" });
    const p = await addPerson(s, w);
    await svc.schedule({ personId: p, dueOn: today(), kind: "follow_up", assigneeId: w.staff }, actingAs(w.ctx, w.staff));
    await svc.schedule({ personId: p, dueOn: today(), kind: "call" }, w.ctx);
    const counts = await asRole(admin, "ap_app", w.ws, async (q) => (await q("SELECT purge_demo_workspace($1::uuid) AS c", [w.ws])).rows[0]?.c);
    assert.equal((counts as Record<string, number>).reminders, 2);
    assert.equal((counts as Record<string, number>).workspaces, 1);
    assert.equal(await count(admin, "SELECT count(*)::int AS n FROM reminders WHERE workspace_id = $1::uuid", [w.ws]), 0);
  });
});

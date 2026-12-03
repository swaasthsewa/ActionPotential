// Time travel on Postgres (CR-02 W2-K4): CR2-R31.1, CR2-R31.2, CR2-P11. SKIPPED unless AP_TEST_DATABASE_URL is set (every
// migration applied, a role that may SET ROLE ap_app). setDemoClockOffset is the one writer of clock_offset_days: it moves a
// live demo copy's Clock by +14, +30 or back to 0 within MAX_DEMO_OFFSET_DAYS, writes one audit row per change, and never
// changes a real workspace or an expired copy (CR2-P11). In an owner copy made as the demo route makes it, a reminder due in 10
// days is overdue on Today after +14 days, and the seed's quoted deal becomes a revival candidate after +30 days (CR2-R31.2).
// Synthetic data only. DATA LEFT BEHIND: workspaces and audit rows (append-only). Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { now } from "../../src/platform/clock/index.ts";
import { signInAsPersona } from "../../src/modules/demo/index.ts";
import { createPgDemoStore } from "../../src/modules/demo/pg-store.ts";
import { demoClockOffset, setDemoClockOffset } from "../../src/modules/demo/clock-pg.ts";
import { DEMO_CLOCK_MOVES, MAX_DEMO_OFFSET_DAYS } from "../../src/modules/demo/clock.ts";
import { loadWorkspaceContext } from "../../src/modules/scheduler-jobs/pg-store.ts";
import { createPgReminderStore } from "../../src/modules/next-action/reminders-pg-store.ts";
import { actingAs, addDays, createReminderService, reminderToday } from "../../src/modules/next-action/reminders.ts";
import { loadUserReminders } from "../../src/views/today-store.ts";
import { reminderDue } from "../../src/views/today-reminders.ts";
import { loadRevivalData } from "../../src/views/revival-store.ts";
import { revivalRows } from "../../src/views/revival.ts";
import { asRole, openPool, skip, type Pool } from "./pg-helpers.ts";
import { newTrustWorkspace } from "./trust-pg-fixtures.ts";

const MASTER = "test-master-key-not-a-secret-0123456789";
const DAY_MS = 86_400_000;
const as = (pool: Pool, role: string): Pick<TxClient, "query"> => ({ query: (sql, params) => asRole(pool, role, null, (q) => q(sql, params as unknown[])) as never });
const clientOf = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;

async function offsetOf(admin: Pool, ws: string): Promise<number> {
  return Number((await admin.query("SELECT clock_offset_days FROM workspaces WHERE id = $1::uuid", [ws])).rows[0]?.clock_offset_days);
}
async function clockAudits(admin: Pool, ws: string): Promise<{ actor: string; before: unknown; after: unknown }[]> {
  const rows = (await admin.query("SELECT actor, before, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'demo.clock' ORDER BY created_at, id", [ws])).rows;
  return rows.map((r) => ({ actor: String(r.actor), before: r.before, after: r.after }));
}

test("CR2-P11: a real workspace's and an expired copy's offset never changes, whatever move is asked", { skip }, async () => {
  const app = await openPool("ap_app");
  const admin = await openPool();
  try {
    const client = clientOf(app);
    const real = await newTrustWorkspace(client);
    const expired = await newTrustWorkspace(client, { demo: "expired" });
    for (const w of [real, expired]) {
      for (const move of [...DEMO_CLOCK_MOVES, "plus_14", "plus_30", "plus_999", "", null]) {
        assert.deepEqual(await setDemoClockOffset(client, w.ws, move, w.owner), { ok: false, code: "not_demo" }, String(move));
      }
      assert.equal(await offsetOf(admin, w.ws), 0);
      assert.deepEqual(await clockAudits(admin, w.ws), []);
    }
    // A demo copy's member cannot reach another workspace's row: RLS scopes the read to the session's own workspace.
    const copy = await newTrustWorkspace(client, { demo: true });
    await asRole(app, "ap_app", copy.ws, async (q) => {
      const r = await q("UPDATE workspaces SET clock_offset_days = 14 WHERE id = $1::uuid", [real.ws]);
      assert.equal((r as unknown as { rowCount: number }).rowCount, 0);
    });
    assert.equal(await offsetOf(admin, real.ws), 0);
  } finally {
    await app.end();
    await admin.end();
  }
});

test("a live demo copy: +14, +30 and Reset move the offset within the bound, one audit row per change (CR2-R31.1)", { skip }, async () => {
  const app = await openPool("ap_app");
  const admin = await openPool();
  try {
    const client = clientOf(app);
    const w = await newTrustWorkspace(client, { demo: true });
    const steps: [string, number | "too_far"][] = [
      ["plus_14", 14],
      ["plus_30", 44],
      ["plus_30", 74],
      ["plus_30", 104],
      ["plus_30", "too_far"],
      ["plus_14", 118],
      ["plus_14", "too_far"],
      ["reset", 0],
    ];
    let expected = 0;
    for (const [move, want] of steps) {
      const r = await setDemoClockOffset(client, w.ws, move, w.owner);
      if (want === "too_far") {
        assert.deepEqual(r, { ok: false, code: "too_far" }, move);
      } else {
        assert.deepEqual(r, { ok: true, before: expected, offset: want, changed: true }, move);
        expected = want;
      }
      assert.equal(await offsetOf(admin, w.ws), expected);
      assert.equal(await demoClockOffset(client, w.ws), expected);
      assert.ok(expected <= MAX_DEMO_OFFSET_DAYS);
    }
    assert.deepEqual(await setDemoClockOffset(client, w.ws, "reset", w.owner), { ok: true, before: 0, offset: 0, changed: false }, "Reset at today changes nothing");
    assert.deepEqual(await setDemoClockOffset(client, w.ws, "plus_7", w.owner), { ok: false, code: "unknown" });
    const audits = await clockAudits(admin, w.ws);
    assert.deepEqual(
      audits.map((a) => [a.actor, (a.before as { clockOffsetDays: number }).clockOffsetDays, (a.after as { clockOffsetDays: number }).clockOffsetDays]),
      [
        [w.owner, 0, 14],
        [w.owner, 14, 44],
        [w.owner, 44, 74],
        [w.owner, 74, 104],
        [w.owner, 104, 118],
        [w.owner, 118, 0],
      ],
    );
    // The Clock every reader uses moves with it.
    await setDemoClockOffset(client, w.ws, "plus_14", w.owner);
    const ctx = await loadWorkspaceContext(client, w.ws);
    const system = () => new Date("2026-12-03T06:00:00.000Z");
    assert.equal(now(ctx, system).toISOString(), "2026-12-17T06:00:00.000Z");
  } finally {
    await app.end();
    await admin.end();
  }
});

test("in an owner copy, a reminder due in 10 days is overdue after +14 days, and a deal becomes a revival candidate after +30 (CR2-R31.2)", { skip }, async () => {
  const app = await openPool("ap_app");
  const admin = await openPool();
  try {
    const client = clientOf(app);
    const s = await signInAsPersona(createPgDemoStore(client, as(app, "ap_web_login"), { masterKey: MASTER }), "owner", { masterKey: MASTER });
    const ws = s.plan.workspace.id;
    const member = String((await admin.query("SELECT id FROM members WHERE workspace_id = $1::uuid", [ws])).rows[0]?.id);
    const person = async (name: string) => String((await admin.query("SELECT id FROM people WHERE workspace_id = $1::uuid AND display_name = $2 ORDER BY created_at, id LIMIT 1", [ws, name])).rows[0]?.id);
    const ctx0 = await loadWorkspaceContext(client, ws);
    assert.equal(ctx0.clockOffsetDays, 0);
    assert.equal(ctx0.stallWindowDays, 30, "a demo copy's stall window (DEMO_STALL_WINDOW_DAYS)");

    // Reminders: due in 10 days, so not on Today's week list yet; after +14 days it is there, overdue.
    const svc = createReminderService({ store: createPgReminderStore(client) });
    const today0 = reminderToday(ctx0, "Asia/Kolkata");
    const due = addDays(today0, 10);
    const r = await svc.schedule({ personId: await person("Priya Nair"), dueOn: due, kind: "call", note: "Ask about chart paper" }, actingAs(ctx0, member));
    const before = await loadUserReminders(client, ctx0);
    assert.equal(before.items.some((i) => i.reminder.id === r.id), false, "due in 10 days is past this week's list");
    assert.equal(reminderDue(due, before.today).overdue, false);

    assert.equal((await setDemoClockOffset(client, ws, "plus_14", member)).ok, true);
    const ctx14 = await loadWorkspaceContext(client, ws);
    const after = await loadUserReminders(client, ctx14);
    assert.equal(after.today, addDays(today0, 14));
    const item = after.items.find((i) => i.reminder.id === r.id);
    assert.ok(item, "the reminder is on Today after +14 days");
    assert.deepEqual(reminderDue(item.reminder.dueOn, after.today).overdue, true);
    assert.equal(item.name, "Priya Nair");

    // Revival: at the copy's start the stalled deal is Kabir Mehta's alone; after +30 days (44 in all) Suresh Kulkarni's
    // quoted deal has been quiet longer than the window and is a candidate too.
    const names = (rows: ReturnType<typeof revivalRows>) => rows.map((x) => x.name).sort();
    await setDemoClockOffset(client, ws, "reset", member);
    assert.deepEqual(names(revivalRows(await loadRevivalData(client, ws))), ["Kabir Mehta"]);
    await setDemoClockOffset(client, ws, "plus_30", member);
    const moved = revivalRows(await loadRevivalData(client, ws));
    assert.deepEqual(names(moved), ["Kabir Mehta", "Suresh Kulkarni"]);
    const suresh = moved.find((x) => x.name === "Suresh Kulkarni");
    assert.ok(suresh && suresh.daysQuiet >= 30 && suresh.score > 0, JSON.stringify(suresh));
    // The window is the copy's own: a real workspace keeps the standard 45 days.
    assert.equal(Number((await admin.query("SELECT stall_window_days FROM workspaces WHERE id = $1::uuid", [(await newTrustWorkspace(client)).ws])).rows[0]?.stall_window_days), 45);
    assert.ok(now(await loadWorkspaceContext(client, ws)).getTime() - Date.parse(s.plan.createdAt) >= 30 * DAY_MS - 60_000);
  } finally {
    await app.end();
    await admin.end();
  }
});

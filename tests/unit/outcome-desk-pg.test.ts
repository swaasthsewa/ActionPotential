// CR1-R32.5 (Today reads Outcomes) and CR1-R32.2, CR1-R32.4 (the Approval Desk after hand-over) against a real Postgres.
// Today lists the open reminders that a "sent" Outcome wrote to next_actions, due by the end of the follow-up week, for listed
// active people of the Workspace only, and counts them in its sentence; a later reply closes the reminder. The desk reads
// the drafts that left it, waiting hand-overs first, with the value a won Outcome confirmed.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied). DATA LEFT BEHIND: workspaces and people (append-only tables
// block deletes). Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { configureReminders, createReminderService } from "../../src/modules/next-action/reminders.ts";
import { createPgReminderStore } from "../../src/modules/next-action/reminders-pg-store.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgTodayStore, loadTodayDashboard, REMINDERS_LIMIT } from "../../src/views/today-store.ts";
import { todayDashboardView } from "../../src/views/today.ts";
import { loadOutcomeStates, recordOutcome } from "../../src/modules/outcomes/pg-store.ts";
import { dueOnAfter, SENT_REMINDER_REASON } from "../../src/modules/outcomes/index.ts";
import { loadClosedDrafts } from "../../src/views/approvals-store.ts";
import { closedDeskView } from "../../src/views/approval-outcomes.ts";
import { statusBadgeText } from "../../components/shell-model.ts";
import { asRole, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

type Q = (sql: string, p?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
/** A createPgTx client; the reminder contract a "sent" Outcome calls (CR2-R19.2) runs on it too, so it joins the same transaction. */
const poolClient = (pool: Pool): TxClient => {
  const client = createPgTx(pool as unknown as PgPool).client;
  configureReminders(() => createReminderService({ store: createPgReminderStore(client) }));
  return client;
};
const IST = 330;
const ctxOf = (ws: string) => ({ workspaceId: ws, clockOffsetDays: 0 });

async function memberOf(pool: Pool, ws: string): Promise<string> {
  return String((await asRole(pool, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'owner') RETURNING id", [ws]))).rows[0]?.id);
}

async function person(q: Q, ws: string, name: string, status = "active"): Promise<string> {
  const id = randomUUID();
  await q("INSERT INTO people (id, workspace_id, display_name, status) VALUES ($1::uuid, $2::uuid, $3, $4)", [id, ws, name, status]);
  return id;
}

async function handedOver(q: Q, ws: string, personId: string, status = "handed_over"): Promise<string> {
  return String(
    (
      await q(
        "INSERT INTO drafts (workspace_id, person_id, channel, purpose, body, status, handed_over_at) VALUES ($1::uuid, $2::uuid, 'whatsapp', 'follow_up', 'Namaste, our new prices start next month.', $3, CASE WHEN $3 = 'handed_over' THEN now() END) RETURNING id",
        [ws, personId, status],
      )
    ).rows[0]?.id,
  );
}

const openDeal = (q: Q, ws: string, personId: string, rupees: number) =>
  q("INSERT INTO opportunities (workspace_id, person_id, stage, value_minor, last_activity_at) VALUES ($1::uuid, $2::uuid, 'negotiating', $3, now() - interval '100 days')", [ws, personId, rupees * 100]);

const reminder = (q: Q, ws: string, personId: string, dueOn: string, opts: { reason?: string; status?: string } = {}) =>
  q("INSERT INTO next_actions (workspace_id, person_id, kind, due_on, reason, status) VALUES ($1::uuid, $2::uuid, 'follow_up', $3::date, $4, $5)", [
    ws,
    personId,
    dueOn,
    opts.reason ?? SENT_REMINDER_REASON,
    opts.status ?? "open",
  ]);

test("Today lists the open reminders a sent Outcome set, due this week, for active people of this workspace (CR1-R32.5)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool, "Reminder Test Supplies");
    const other = await newWorkspace(pool, "Other Test Supplies");
    const member = await memberOf(pool, ws);
    const client = poolClient(pool);
    const today = dueOnAfter(new Date(), 0, IST);
    const inDays = (n: number) => dueOnAfter(new Date(), n, IST);

    const ids = await asRole(pool, "ap_app", ws, async (q) => {
      const kabir = await person(q, ws, "Kabir Remindertest");
      const kabirDraft = await handedOver(q, ws, kabir);
      // Listed, each from a direct row: overdue and due today.
      const overdue = await person(q, ws, "Asha Remindertest");
      await reminder(q, ws, overdue, inDays(-2));
      const dueToday = await person(q, ws, "Bela Remindertest");
      await reminder(q, ws, dueToday, today);
      // Not listed, each for one reason.
      const withdrawn = await person(q, ws, "Withdrawn Remindertest", "withdrawn");
      await reminder(q, ws, withdrawn, today);
      const otherReason = await person(q, ws, "Engine Remindertest");
      await reminder(q, ws, otherReason, today, { reason: "Reply to their question about delivery" });
      const later = await person(q, ws, "Later Remindertest");
      await reminder(q, ws, later, inDays(30));
      const done = await person(q, ws, "Done Remindertest");
      await reminder(q, ws, done, today, { status: "done" });
      return { kabir, kabirDraft, overdue, dueToday };
    });
    await asRole(pool, "ap_app", other, async (q) => reminder(q, other, await person(q, other, "Elsewhere Remindertest"), today));

    // The sent Outcome writes the reminder Today reads: due 3 local days from now.
    const sent = await recordOutcome(client, ctxOf(ws), ids.kabirDraft, "sent", {}, member);
    assert.equal(sent.ok, true);
    assert.equal(sent.ok && sent.nextActionDueOn, inDays(3));

    const store = createPgTodayStore(client);
    const due = await store.remindersDue(ws, inDays(7));
    assert.deepEqual(
      due.map((r) => [r.name, r.dueOn]),
      [
        ["Asha Remindertest", inDays(-2)],
        ["Bela Remindertest", today],
      ],
      "earliest first; withdrawn, another reason, next month, done and another workspace are left out; Kabir's sent reminder is a reminders-table row since W2-B5, listed with the user's reminders",
    );
    assert.ok(REMINDERS_LIMIT >= 3);

    // The dashboard carries them, and the view lists and counts them.
    const dashboard = await loadTodayDashboard(client, ws);
    assert.equal(dashboard.reminders?.today, today);
    assert.equal(dashboard.reminders?.items.length, 2, "the legacy list; Kabir's sent reminder is a reminders-table row (W2-B5)");
    const view = todayDashboardView({ ok: true, dashboard, demo: false });
    assert.match(view.sentence, /^\d+ reminders? (is|are) due this week/);
    assert.deepEqual(
      view.reminders?.items.map((i) => [i.name, i.href, i.overdue]),
      [
        ["Asha Remindertest", `/people/${ids.overdue}`, true],
        ["Bela Remindertest", `/people/${ids.dueToday}`, false],
      ],
    );
    const kabirReminder = await asRole(pool, "ap_app", ws, async (q) => (await q("SELECT to_char(due_on, 'YYYY-MM-DD') AS due_on FROM reminders WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND done_at IS NULL", [ws, ids.kabir])).rows);
    assert.deepEqual(kabirReminder, [{ due_on: inDays(3) }], "the sent Outcome's reminder, due in 3 local days");
    assert.equal(view.reminders?.items[1]?.due, "Due today");
    assert.equal(view.kpis.length, 4, "the KPI cards stay");

    // Their reply answers the reminder, so it leaves Today.
    const replied = await recordOutcome(client, ctxOf(ws), ids.kabirDraft, "replied", { note: "Thanks, please send the new price list." }, member);
    assert.equal(replied.ok, true);
    assert.deepEqual((await store.remindersDue(ws, inDays(7))).map((r) => r.name), ["Asha Remindertest", "Bela Remindertest"]);
    const openAfterReply = await asRole(pool, "ap_app", ws, async (q) => (await q("SELECT count(*)::int AS n FROM reminders WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND done_at IS NULL", [ws, ids.kabir])).rows);
    assert.deepEqual(openAfterReply, [{ n: 0 }], "the reply closes the sent reminder");
  } finally {
    await pool.end();
  }
});

test("the desk reads the drafts that left it: waiting hand-overs first, the won value, and each pill and strip (CR1-R32.2, CR1-R32.4)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool, "Desk Test Supplies");
    const member = await memberOf(pool, ws);
    const client = poolClient(pool);
    const d = await asRole(pool, "ap_app", ws, async (q) => {
      const won = await person(q, ws, "Won Desktest");
      await openDeal(q, ws, won, 145_000);
      const wonDraft = await handedOver(q, ws, won);
      const skipped = await handedOver(q, ws, await person(q, ws, "Skipped Desktest"), "skipped");
      const waiting = await handedOver(q, ws, await person(q, ws, "Waiting Desktest"), "waiting");
      const open = await person(q, ws, "Open Desktest");
      await openDeal(q, ws, open, 40_000);
      const openDraft = await handedOver(q, ws, open);
      const noDeal = await handedOver(q, ws, await person(q, ws, "Nodeal Desktest"));
      return { wonDraft, skipped, waiting, openDraft, noDeal };
    });
    const won = await recordOutcome(client, ctxOf(ws), d.wonDraft, "won", { value: "1,50,000" }, member);
    assert.equal(won.ok, true);

    const records = await loadClosedDrafts(client, ws);
    const ids = records.map((r) => r.draft.id);
    assert.ok(!ids.includes(d.waiting), "an open draft stays on the desk above");
    assert.deepEqual(new Set(ids.slice(0, 2)), new Set([d.openDraft, d.noDeal]), "hand-overs waiting for an Outcome come first");
    assert.deepEqual(new Set(ids.slice(2)), new Set([d.wonDraft, d.skipped]));
    const wonRecord = records.find((r) => r.draft.id === d.wonDraft);
    assert.equal(wonRecord?.outcome, "won");
    assert.equal(wonRecord?.wonValueMinor, 150_000_00, "the value the user confirmed, not the quote");

    const states = await loadOutcomeStates(client, ws, ids);
    const view = closedDeskView(records, states, { outcome: "won", draft: d.wonDraft });
    const row = (id: string) => view.rows.find((r) => r.id === id);
    assert.equal(view.sentence, "2 handed-over drafts are waiting for you to record what happened.");
    const w = row(d.wonDraft);
    assert.equal(w && statusBadgeText(w.status.badge, w.status.detail), "Won · ₹1,50,000");
    assert.equal(w?.log?.sentence, "Moved to Won (₹1,50,000). It left the revival queue.");
    assert.equal(w?.notice, "Marked the deal as won. It left the revival queue.");
    assert.equal(w?.strip, null);
    assert.equal(row(d.openDraft)?.strip?.won?.label, "Won deal (₹40,000)");
    assert.equal(row(d.openDraft)?.strip?.won?.value, "40000");
    assert.equal(row(d.noDeal)?.strip?.won, null);
    assert.equal(row(d.noDeal)?.strip?.noDealNote, "There is no open deal for this person.");
    const s = row(d.skipped);
    assert.equal(s && statusBadgeText(s.status.badge, s.status.detail), "Skipped · recorded");
  } finally {
    await pool.end();
  }
});

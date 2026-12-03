// Postgres tests for tasks 19.1, 19.2, 20.1 and 20.2: stage moves and Outcomes against a real database.
// CR1-R31.1, CR1-R31.4, CR1-R32.1, CR1-R32.3, CR1-R32.5, CR1-P2, CR1-P3, AC-R10.1, AC-R10.5, AC-R13.2b.
// moveStage writes the stage, one history row and one masked audit row in one transaction, refuses with its reason (and
// writes nothing) without a basis or against the stage rule, and rolls back with the caller. recordOutcome writes each Outcome
// with exactly one audit row; after a clear no, revival refuses. Closed deals leave the revival lists, and a demo copy with
// stage history still purges.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied, a role that may SET ROLE ap_app).
// DATA LEFT BEHIND: append-only tables block deletes, so workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool, type PgTx } from "../../src/platform/tenancy/pg-tx.ts";
import { configureReminders, createReminderService } from "../../src/modules/next-action/reminders.ts";
import { createPgReminderStore } from "../../src/modules/next-action/reminders-pg-store.ts";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { columnOf, stalledIds } from "../../src/modules/pipeline/board.ts";
import { listDeals, moveStage, stageHistory } from "../../src/modules/pipeline/pg-store.ts";
import { loadOutcomeStates, recordOutcome } from "../../src/modules/outcomes/pg-store.ts";
import { SENT_REMINDER_REASON } from "../../src/modules/outcomes/index.ts";
import { createPgRevivalStore } from "../../src/job-deps.ts";
import { createPgOpportunityStore } from "../../src/modules/revival/pg-store.ts";
import { reviveChecks } from "../../src/modules/revival/checks.ts";
import { createPgReviveReads, reviveFacts } from "../../src/views/revival-store.ts";
import { createConsentGate } from "../../src/modules/consent/gate/index.ts";
import { createPgConsentStore } from "../../src/modules/consent/ledger/pg-store.ts";
import { loadWorkspaceContext } from "../../src/modules/scheduler-jobs/pg-store.ts";
import { reviveAction, type ReviveDeps } from "../../src/views/revival.ts";
import { asRole, newWorkspace, openPool, skip, type Pool, type Row } from "./pg-helpers.ts";

interface Fx {
  pool: Pool;
  ws: string;
  tx: PgTx;
  ctx: { workspaceId: string; clockOffsetDays: number };
  member: string;
}

async function fixture(pool: Pool, ws?: string): Promise<Fx> {
  const id = ws ?? (await newWorkspace(pool, "stages-outcomes"));
  const member = String((await asRole(pool, "ap_app", id, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'owner') RETURNING id", [id]))).rows[0]?.id);
  const tx = createPgTx(pool as unknown as PgPool);
  // CR2-R19.2: a "sent" Outcome creates its Reminder through the contract, on this transaction client.
  configureReminders(() => createReminderService({ store: createPgReminderStore(tx.client) }));
  return { pool, ws: id, tx, ctx: { workspaceId: id, clockOffsetDays: 0 }, member };
}

let seq = 0;
interface DealSeed {
  /** Records a follow_up basis on WhatsApp (default true). */
  basis?: boolean;
  stage?: string;
  valueMinor?: number | null;
  /** No deal at all. */
  noDeal?: boolean;
  draftStatus?: string;
}

/** A person (synthetic), an inbound reply 100 days ago assessed as not a no, an open deal and a Draft. */
async function seed(f: Fx, s: DealSeed = {}): Promise<{ personId: string; opportunityId: string; draftId: string; name: string }> {
  const personId = randomUUID();
  const opportunityId = randomUUID();
  const name = `Meera Stagetest ${personId.slice(0, 6)}`;
  let draftId = "";
  await asRole(f.pool, "ap_app", f.ws, async (q) => {
    await q("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, $3)", [personId, f.ws, name]);
    if (s.basis !== false) {
      const receipt = randomUUID();
      await q(
        "INSERT INTO consent_receipts (id, workspace_id, person_id, purpose, channel, basis, method, notice_version, captured_at, field_hashes, payload_digest, key_id, signature) " +
          "VALUES ($1::uuid, $2::uuid, $3::uuid, 'follow_up', 'whatsapp', 'consent', 'card', 'v1', now(), '{}'::jsonb, '\\x00'::bytea, 'k1', '\\x00'::bytea)",
        [receipt, f.ws, personId],
      );
      await q(
        "INSERT INTO consent_events (workspace_id, receipt_id, seq, kind, at, actor, payload_digest, hash) VALUES ($1::uuid, $2::uuid, $3, 'granted', now(), 'staff', '\\x00'::bytea, '\\x01'::bytea)",
        [f.ws, receipt, ++seq],
      );
    }
    await q(
      "INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, summary, clear_no) VALUES ($1::uuid, $2::uuid, 'whatsapp', 'inbound', now() - interval '100 days', 'Asked for the price of 40 desks', false)",
      [f.ws, personId],
    );
    if (!s.noDeal) {
      await q(
        "INSERT INTO opportunities (id, workspace_id, person_id, stage, value_minor, last_activity_at, stall_reason) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, now() - interval '100 days', 'waiting_for_budget')",
        [opportunityId, f.ws, personId, s.stage ?? "quoted", s.valueMinor === undefined ? 4_500_000 : s.valueMinor],
      );
    }
    const status = s.draftStatus ?? "handed_over";
    draftId = String(
      (
        await q(
          "INSERT INTO drafts (workspace_id, person_id, channel, purpose, body, status, handed_over_at) VALUES ($1::uuid, $2::uuid, 'whatsapp', 'follow_up', 'Hello', $3, CASE WHEN $3 = 'handed_over' THEN now() END) RETURNING id",
          [f.ws, personId, status],
        )
      ).rows[0]?.id,
    );
  });
  return { personId, opportunityId, draftId, name };
}

const rows = (f: Fx, sql: string, params: unknown[]): Promise<Row[]> => asRole(f.pool, "ap_app", f.ws, async (q) => (await q(sql, params)).rows);
const one = async (f: Fx, sql: string, params: unknown[]): Promise<Row> => (await rows(f, sql, params))[0] ?? {};
const deal = (f: Fx, id: string) => one(f, "SELECT stage, closed_at, closed_value_minor, lost_reason FROM opportunities WHERE id = $1::uuid", [id]);
const audits = (f: Fx, entityId: string) => rows(f, "SELECT actor, action, entity, before, after FROM audit_log WHERE workspace_id = $1::uuid AND entity_id = $2 ORDER BY created_at, id", [f.ws, entityId]);
const historyCount = async (f: Fx, id: string) => Number((await one(f, "SELECT count(*) AS n FROM opportunity_stage_history WHERE opportunity_id = $1::uuid", [id])).n);
const move = (f: Fx, id: string, to: Parameters<typeof moveStage>[3]) => moveStage(f.tx.client, f.ctx, id, to, f.member);
const outcome = (f: Fx, draftId: string, kind: Parameters<typeof recordOutcome>[3], input: Parameters<typeof recordOutcome>[4] = {}) =>
  recordOutcome(f.tx.client, f.ctx, draftId, kind, input, f.member);

test("allowed moves write the stage, one history row and one masked audit row each (CR1-R31.4, CR1-P3)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool);
    const d = await seed(f);
    const steps = [
      ["contacted", "quoted"],
      ["negotiating", "contacted"],
      ["won", "negotiating"],
      ["quoted", "won"],
    ] as const;
    for (const [to, from] of steps) {
      const r = await move(f, d.opportunityId, to);
      assert.deepEqual(r, { ok: true, opportunityId: d.opportunityId, personId: d.personId, personName: d.name, from, to });
    }
    const history = await stageHistory(f.tx.client, f.ws, d.opportunityId);
    assert.deepEqual(history.map((h) => [h.fromStage, h.toStage, h.byActor]), steps.map(([to, from]) => [from, to, f.member]));
    const a = await audits(f, d.opportunityId);
    assert.equal(a.length, steps.length, "exactly one audit row per move");
    for (const [i, row] of a.entries()) {
      assert.equal(row.action, "opportunity.move");
      assert.equal(row.entity, "opportunity");
      assert.equal(row.actor, f.member);
      assert.deepEqual(row.before, { stage: steps[i]?.[1] });
      assert.equal((row.after as Row).stage, steps[i]?.[0]);
      assert.doesNotMatch(JSON.stringify(row), /Meera|Stagetest/, "no personal field in clear (CR1-R3.3)");
    }
    // Won kept the quoted value; reopening cleared closed_at and the value.
    assert.equal((a[2]?.after as Row).closedValueMinor, 4_500_000);
    const now = await deal(f, d.opportunityId);
    assert.equal(now.stage, "quoted");
    assert.equal(now.closed_at, null);
    assert.equal(now.closed_value_minor, null);
  } finally {
    await pool.end();
  }
});

test("refused moves give their reason and write nothing: no basis, same stage, closed to closed, another workspace (CR1-R31.4)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool);
    const noBasis = await seed(f, { basis: false });
    assert.deepEqual(await move(f, noBasis.opportunityId, "contacted"), { ok: false, code: "no_basis" });
    const ok = await seed(f);
    assert.deepEqual(await move(f, ok.opportunityId, "quoted"), { ok: false, code: "same_stage" });
    assert.equal((await move(f, ok.opportunityId, "lost")).ok, true);
    assert.deepEqual(await move(f, ok.opportunityId, "won"), { ok: false, code: "reopen_first" });
    const other = await fixture(pool);
    assert.deepEqual(await moveStage(other.tx.client, other.ctx, ok.opportunityId, "quoted", other.member), { ok: false, code: "not_found" });
    assert.deepEqual(await move(f, "not-a-uuid", "quoted"), { ok: false, code: "not_found" });
    assert.deepEqual(await move(f, randomUUID(), "quoted"), { ok: false, code: "not_found" });

    assert.equal((await deal(f, noBasis.opportunityId)).stage, "quoted");
    assert.equal(await historyCount(f, noBasis.opportunityId), 0);
    assert.equal((await audits(f, noBasis.opportunityId)).length, 0);
    assert.equal(await historyCount(f, ok.opportunityId), 1, "only the allowed move to lost");
    assert.equal((await audits(f, ok.opportunityId)).length, 1);
    assert.equal((await deal(f, ok.opportunityId)).stage, "lost");
  } finally {
    await pool.end();
  }
});

test("a move rolled back by its caller leaves no stage change, history row or audit row", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool);
    const d = await seed(f);
    await assert.rejects(
      f.tx.runner.run(f.ws, async () => {
        const r = await move(f, d.opportunityId, "won");
        assert.equal(r.ok, true);
        throw new Error("the request failed after the move");
      }),
      /failed after the move/,
    );
    assert.equal((await deal(f, d.opportunityId)).stage, "quoted");
    assert.equal(await historyCount(f, d.opportunityId), 0);
    assert.equal((await audits(f, d.opportunityId)).length, 0);
  } finally {
    await pool.end();
  }
});

test("the stage history is append-only for the app role, and the stage CHECK refuses an unknown stage", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool);
    const d = await seed(f);
    assert.equal((await move(f, d.opportunityId, "contacted")).ok, true);
    await assert.rejects(rows(f, "UPDATE opportunity_stage_history SET to_stage = 'won' WHERE opportunity_id = $1::uuid", [d.opportunityId]));
    await assert.rejects(rows(f, "DELETE FROM opportunity_stage_history WHERE opportunity_id = $1::uuid", [d.opportunityId]));
    await assert.rejects(rows(f, "UPDATE opportunities SET stage = 'quiet' WHERE id = $1::uuid", [d.opportunityId]), /opportunities_stage_check/);
    await assert.rejects(rows(f, "UPDATE opportunities SET stage = 'won' WHERE id = $1::uuid", [d.opportunityId]), /opportunities_closed_check/, "won needs closed_at");
    // RLS: another workspace sees none of the rows.
    const other = await fixture(pool);
    assert.equal((await rows(other, "SELECT id FROM opportunity_stage_history WHERE opportunity_id = $1::uuid", [d.opportunityId])).length, 0);
  } finally {
    await pool.end();
  }
});

test("closed deals leave the revival lists; a stalled open deal shows under Quiet (CR1-R31.2, CR1-R32.5)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool);
    const stalled = await seed(f);
    const won = await seed(f);
    const lost = await seed(f);
    assert.equal((await move(f, won.opportunityId, "won")).ok, true);
    assert.equal((await move(f, lost.opportunityId, "lost")).ok, true);
    const open = await createPgRevivalStore(f.tx.client).listOpen(f.ws);
    const ids = open.map((o) => o.id);
    assert.ok(ids.includes(stalled.opportunityId));
    assert.ok(!ids.includes(won.opportunityId) && !ids.includes(lost.opportunityId));
    const stored = (await createPgOpportunityStore(f.tx.client).listOpen(f.ws)).map((o) => o.id);
    assert.ok(!stored.includes(won.opportunityId) && !stored.includes(lost.opportunityId));
    const reads = createPgReviveReads(f.tx.client);
    assert.equal(await reads.loadOpportunity(f.ws, won.opportunityId), null, "a won deal cannot be revived");

    const ctx = await loadWorkspaceContext(f.tx.client, f.ws);
    const quiet = stalledIds(open, ctx);
    const deals = await listDeals(f.tx.client, f.ws);
    const column = (id: string) => {
      const x = deals.find((dd) => dd.id === id);
      assert.ok(x);
      return columnOf(x.stage, quiet.has(id));
    };
    assert.equal(column(stalled.opportunityId), "quiet", "stalled takes priority over the stored stage");
    assert.equal(column(won.opportunityId), "won");
    assert.equal(column(lost.opportunityId), "lost");
  } finally {
    await pool.end();
  }
});

test("an Outcome needs a handed-over draft; validation refusals write nothing", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool);
    const waiting = await seed(f, { draftStatus: "waiting" });
    assert.deepEqual(await outcome(f, waiting.draftId, "sent"), { ok: false, code: "not_handed_over" });
    const d = await seed(f);
    assert.deepEqual(await outcome(f, d.draftId, "replied", { note: "   " }), { ok: false, code: "reply_needed" });
    assert.deepEqual(await outcome(f, d.draftId, "won", { value: "a lot" }), { ok: false, code: "value_needed" });
    assert.deepEqual(await outcome(f, d.draftId, "lost", {}), { ok: false, code: "reason_needed" });
    assert.deepEqual(await outcome(f, d.draftId, "sent", { note: "x".repeat(2001) }), { ok: false, code: "note_too_long" });
    assert.deepEqual(await outcome(f, randomUUID(), "sent"), { ok: false, code: "not_found" });
    const other = await fixture(pool);
    assert.deepEqual(await recordOutcome(other.tx.client, other.ctx, d.draftId, "sent", {}, other.member), { ok: false, code: "not_found" });
    const noDeal = await seed(f, { noDeal: true });
    assert.deepEqual(await outcome(f, noDeal.draftId, "won", { value: "100" }), { ok: false, code: "no_open_deal" });
    for (const x of [waiting, d, noDeal]) {
      assert.equal((await one(f, "SELECT outcome FROM drafts WHERE id = $1::uuid", [x.draftId])).outcome, null);
      assert.equal((await audits(f, x.draftId)).length, 0);
    }
  } finally {
    await pool.end();
  }
});

test("sent creates a next action due in 3 days; replied then replaces it with an inbound interaction and its quote (CR1-R32.3, CR1-P3)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool);
    const d = await seed(f);
    const sent = await outcome(f, d.draftId, "sent");
    assert.equal(sent.ok, true);
    assert.ok(sent.ok && sent.nextActionDueOn);
    const due = await one(f, "SELECT kind, reason, status, to_char(due_on, 'YYYY-MM-DD') AS due FROM next_actions WHERE person_id = $1::uuid AND status = 'open'", [d.personId]);
    assert.deepEqual(due, { kind: "follow_up", reason: SENT_REMINDER_REASON, status: "open", due: sent.nextActionDueOn });
    const today = new Date(Date.now() + 330 * 60_000);
    const expected = new Date(today.getTime() + 3 * 86_400_000).toISOString().slice(0, 10);
    assert.equal(sent.nextActionDueOn, expected);
    assert.equal((await audits(f, d.draftId)).length, 1);

    const reply = "Yes, please send the revised quote for 40 desks.";
    const replied = await outcome(f, d.draftId, "replied", { note: reply });
    assert.ok(replied.ok);
    assert.equal(replied.replaced, "sent");
    const i = await one(f, "SELECT i.direction, i.channel, i.summary, i.clear_no, s.kind, s.text FROM interactions i JOIN source_items s ON s.id = i.source_item_id WHERE i.id = $1::uuid", [replied.interactionId]);
    assert.deepEqual(i, { direction: "inbound", channel: "whatsapp", summary: reply, clear_no: false, kind: "outcome_reply", text: reply });
    assert.equal((await one(f, "SELECT status FROM next_actions WHERE person_id = $1::uuid AND reason = $2", [d.personId, SENT_REMINDER_REASON])).status, "done");
    const draft = await one(f, "SELECT outcome, outcome_note, outcome_at IS NOT NULL AS at FROM drafts WHERE id = $1::uuid", [d.draftId]);
    assert.deepEqual(draft, { outcome: "replied", outcome_note: reply, at: true });
    const a = await audits(f, d.draftId);
    assert.equal(a.length, 2, "exactly one audit row per Outcome");
    assert.deepEqual(a.map((x) => x.action), ["draft.outcome", "draft.outcome"]);
    assert.deepEqual(a[1]?.before, { outcome: "sent" });
    assert.doesNotMatch(JSON.stringify(a), /revised quote|Meera/, "the reply and the name are not in the audit rows");

    // Only sent may be followed: a third Outcome is refused.
    assert.deepEqual(await outcome(f, d.draftId, "won", { value: "45000" }), { ok: false, code: "already_recorded" });
    assert.equal((await audits(f, d.draftId)).length, 2);
  } finally {
    await pool.end();
  }
});

test("a pasted reply that is a clear no is assessed by the importers' rule", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool);
    const d = await seed(f);
    const r = await outcome(f, d.draftId, "replied", { note: "Thanks, but we are not interested any more." });
    assert.ok(r.ok);
    assert.equal((await one(f, "SELECT clear_no FROM interactions WHERE id = $1::uuid", [r.interactionId])).clear_no, true);
  } finally {
    await pool.end();
  }
});

test("clear no writes an inbound clear_no interaction and revival then refuses the deal (CR1-P2, CR1-R32.5)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool);
    const d = await seed(f);
    const at = new Date();
    const person = { hasFollowUpBasis: true, minor: false, lastRevivedAt: null };
    const checkClearNo = async () => {
      const facts = await reviveFacts(f.tx.client, f.ws, d.personId);
      assert.ok(facts);
      return reviveChecks(person, { lastMessageClearNo: facts.lastInboundClearNo, stallReason: "waiting_for_budget" }, { at }).find((c) => c.id === "clear_no");
    };
    assert.equal((await checkClearNo())?.ok, true, "before: the last reply was not a no");

    const r = await outcome(f, d.draftId, "clear_no");
    assert.ok(r.ok);
    const i = await one(f, "SELECT direction, summary, clear_no, source_item_id FROM interactions WHERE id = $1::uuid", [r.interactionId]);
    assert.deepEqual(i, { direction: "inbound", summary: "They said a clear no", clear_no: true, source_item_id: null });
    const check = await checkClearNo();
    assert.equal(check?.ok, false);
    assert.equal(check?.reason, "Their last message was a clear no.");

    // The Revive action itself refuses with the clear_no code.
    const deps: ReviveDeps = {
      engine: { draftRevival: async () => assert.fail("a refused deal never reaches the engine") },
      gate: createConsentGate({ store: createPgConsentStore(f.tx.client) }),
      ctx: await loadWorkspaceContext(f.tx.client, f.ws),
      ...createPgReviveReads(f.tx.client),
    };
    assert.equal((await reviveAction(deps, { opportunityId: d.opportunityId, channel: "whatsapp", reasonNow: "New prices from April" })).location, "/revival?error=clear_no");
    assert.equal((await audits(f, d.draftId)).length, 1);
    assert.equal((await audits(f, d.opportunityId)).length, 0, "no stage change");
  } finally {
    await pool.end();
  }
});

test("won stores the confirmed value and lost the reason, each with a history row and one audit row (CR1-R32.3, CR1-P3)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool);
    const w = await seed(f);
    const states = await loadOutcomeStates(f.tx.client, f.ws, [w.draftId]);
    assert.deepEqual(states.get(w.draftId), { draftId: w.draftId, outcome: null, outcomeAt: null, sentConfirmedAt: null, deal: { opportunityId: w.opportunityId, stage: "quoted", valueMinor: 4_500_000 }, reminderDueOn: null });
    // sent, then won replaces it.
    assert.equal((await outcome(f, w.draftId, "sent")).ok, true);
    const won = await outcome(f, w.draftId, "won", { value: "₹42,500.50" });
    assert.ok(won.ok);
    assert.equal(won.stage, "won");
    const wd = await deal(f, w.opportunityId);
    assert.equal(wd.stage, "won");
    assert.equal(Number(wd.closed_value_minor), 4_250_050);
    assert.ok(wd.closed_at);
    assert.deepEqual((await stageHistory(f.tx.client, f.ws, w.opportunityId)).map((h) => [h.fromStage, h.toStage]), [["quoted", "won"]]);
    const wa = await audits(f, w.draftId);
    assert.equal(wa.length, 2);
    assert.equal((wa[1]?.after as Row).closedValueMinor, 4_250_050);
    assert.equal((await audits(f, w.opportunityId)).length, 0, "the Outcome's one row is on the draft");

    const l = await seed(f, { stage: "negotiating" });
    const lost = await outcome(f, l.draftId, "lost", { reason: "They bought from a shop near their office", note: "Asked them on the phone" });
    assert.ok(lost.ok);
    const ld = await deal(f, l.opportunityId);
    assert.deepEqual({ stage: ld.stage, reason: ld.lost_reason, value: ld.closed_value_minor }, { stage: "lost", reason: "They bought from a shop near their office", value: null });
    assert.deepEqual((await stageHistory(f.tx.client, f.ws, l.opportunityId)).map((h) => [h.fromStage, h.toStage]), [["negotiating", "lost"]]);
    const la = await audits(f, l.draftId);
    assert.equal(la.length, 1);
    assert.doesNotMatch(JSON.stringify(la), /shop near|on the phone/, "the reason and the note are not in the audit row");
    assert.equal((await one(f, "SELECT outcome_note FROM drafts WHERE id = $1::uuid", [l.draftId])).outcome_note, "Asked them on the phone");

    // Both left the revival list.
    const open = (await createPgRevivalStore(f.tx.client).listOpen(f.ws)).map((o) => o.id);
    assert.ok(!open.includes(w.opportunityId) && !open.includes(l.opportunityId));
  } finally {
    await pool.end();
  }
});

test("an Outcome rolled back by its caller leaves nothing behind", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool);
    const d = await seed(f);
    await assert.rejects(
      f.tx.runner.run(f.ws, async () => {
        assert.equal((await outcome(f, d.draftId, "won", { value: "45000" })).ok, true);
        throw new Error("the request failed after the outcome");
      }),
      /failed after the outcome/,
    );
    assert.equal((await deal(f, d.opportunityId)).stage, "quoted");
    assert.equal(await historyCount(f, d.opportunityId), 0);
    assert.equal((await one(f, "SELECT outcome FROM drafts WHERE id = $1::uuid", [d.draftId])).outcome, null);
    assert.equal((await audits(f, d.draftId)).length, 0);
  } finally {
    await pool.end();
  }
});

test("an expired demo copy with stage history and outcomes still purges (AC-R13.2b)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = randomUUID();
    await asRole(pool, "ap_app", ws, (q) => q("INSERT INTO workspaces (id, name, signing_key_id, demo_expires_at) VALUES ($1::uuid, 'stages-purge', 'k1', now() - interval '1 day')", [ws]));
    const f = await fixture(pool, ws);
    const d = await seed(f);
    assert.equal((await move(f, d.opportunityId, "won")).ok, true);
    const other = await seed(f);
    assert.equal((await outcome(f, other.draftId, "lost", { reason: "Budget went elsewhere" })).ok, true);
    const counts = (await asRole(pool, "ap_app", ws, (q) => q("SELECT purge_demo_workspace($1::uuid) AS counts", [ws]))).rows[0]?.counts as Record<string, number>;
    assert.equal(counts.opportunity_stage_history, 2);
    assert.equal(counts.opportunities, 2);
    assert.equal(counts.workspaces, 1);
    const left = await withWorkspace(f.tx.client, ws, async (q) => ((await q.query("SELECT count(*) AS n FROM opportunity_stage_history WHERE workspace_id = $1::uuid", [ws])) as { rows: Row[] }).rows[0]?.n);
    assert.equal(Number(left), 0);
  } finally {
    await pool.end();
  }
});

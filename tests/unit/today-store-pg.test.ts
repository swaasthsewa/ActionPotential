// CR1-R5.1, CR1-R5.2, AC-R9.4c, AC-R9.2.5, AC-R10.5 against a real Postgres: the Today review count uses the /review predicate
// (open items plus open duplicate proposals, falling to 0 once all are decided), a hot capture within 3 days makes a follow-up,
// and a person revived after the deal went quiet is not a revive candidate.
// SKIPPED unless AP_TEST_DATABASE_URL is set. DATA LEFT BEHIND: workspaces and people (append-only tables block deletes).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgTodayStore, hotCaptureTimes, loadPersonFacts } from "../../src/views/today-store.ts";
import { loadDuplicateRecords, loadReviewRecords } from "../../src/views/review-store.ts";
import { createPgReviewActionStore } from "../../src/views/review-actions-store.ts";
import { countRevivalCandidates, lastDraftTimes } from "../../src/views/revival-store.ts";
import { createIdentityResolver } from "../../src/modules/identity/index.ts";
import { createPgIdentityStore } from "../../src/modules/identity/pg-store.ts";
import { todaySummary } from "../../src/modules/today/index.ts";
import { nextAction } from "../../src/modules/next-action/index.ts";
import { asRole, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

const poolClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;
const ctxOf = (workspaceId: string) => ({ workspaceId, clockOffsetDays: 0 });

async function memberOf(pool: Pool, ws: string): Promise<string> {
  return (await asRole(pool, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'staff') RETURNING id", [ws]))).rows[0].id as string;
}

test("the Today review count matches /review and falls to 0 once every item and proposal is decided (CR1-R5.1)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const member = await memberOf(pool, ws);
    const client = poolClient(pool);
    const today = createPgTodayStore(client);
    const items = await asRole(pool, "ap_app", ws, async (q) => {
      const ids: string[] = [];
      for (const [kind, value] of [["email", "ravi@example.com"], ["name", "Ravi"]]) {
        const fact = (await q(
          "INSERT INTO facts (workspace_id, import_ref, kind, value, quote, source_ref, confidence_label) VALUES ($1::uuid, 'imp-a', $2, $3::jsonb, $4, 's9', 'low') RETURNING id",
          [ws, kind, JSON.stringify(value), value],
        )).rows[0].id as string;
        ids.push((await q("INSERT INTO review_items (workspace_id, import_ref, reason, detail, source_ref, fact_id) VALUES ($1::uuid, 'imp-a', 'low_confidence', 'Check it', 's9', $2::uuid) RETURNING id", [ws, fact])).rows[0].id as string);
      }
      return ids;
    });
    await createIdentityResolver({ store: createPgIdentityStore(client) }).resolve(
      [
        { id: "s1", name: "Asha Rao", organisation: "Lakshmi Schools", email: "asha@example.com" },
        { id: "s2", name: "Asha Rao", organisation: "Lakshmi Schools", phone: "+91 99999 01234" },
      ],
      ctxOf(ws),
    );
    const dupes = await loadDuplicateRecords(client, ws);
    assert.equal(dupes.length, 1, "one open duplicate proposal");
    assert.equal((await loadReviewRecords(client, ws)).length, 2);

    assert.equal(await today.reviewsWaiting(ws), 3, "two open items plus the open duplicate proposal");
    const actions = createPgReviewActionStore(client);
    assert.equal(await actions.confirm(items[0]!, member, ctxOf(ws)), "done");
    assert.equal(await today.reviewsWaiting(ws), 2, "a resolved item no longer counts");
    assert.equal(await actions.reject(items[1]!, member, ctxOf(ws)), "done");
    assert.equal(await actions.merge(dupes[0]!.proposalId, member, ctxOf(ws)), "done");
    assert.equal(await today.reviewsWaiting(ws), 0, "everything decided: nothing waits");
    assert.equal((await loadReviewRecords(client, ws)).length + (await loadDuplicateRecords(client, ws)).length, 0, "and /review lists nothing");
    const s = await todaySummary(today, { workspaceId: ws, clockOffsetDays: 0 });
    assert.equal(s.reviewsWaiting, 0);
    assert.doesNotMatch(s.sentence, /review/);
  } finally {
    await pool.end();
  }
});

/** A person with a follow_up email basis. */
async function personWithBasis(q: (sql: string, p?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>, ws: string, n: number): Promise<string> {
  const id = randomUUID();
  const receipt = randomUUID();
  await q("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, $3)", [id, ws, `Person ${n}`]);
  await q(
    "INSERT INTO consent_receipts (id, workspace_id, person_id, purpose, channel, basis, method, notice_version, captured_at, field_hashes, payload_digest, key_id, signature) " +
      "VALUES ($1::uuid, $2::uuid, $3::uuid, 'follow_up', 'email', 'consent', 'card', 'v1', now(), '{}'::jsonb, '\\x00'::bytea, 'k1', '\\x00'::bytea)",
    [receipt, ws, id],
  );
  await q(
    "INSERT INTO consent_events (workspace_id, receipt_id, seq, kind, at, actor, payload_digest, hash) VALUES ($1::uuid, $2::uuid, $3, 'granted', now(), 'staff', '\\x00'::bytea, '\\x01'::bytea)",
    [ws, receipt, n],
  );
  return id;
}

test("a hot capture within 3 days makes a follow-up, and a person revived after the deal went quiet is not a candidate (CR1-R5.2)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const member = await memberOf(pool, ws);
    const client = poolClient(pool);
    const ids = await asRole(pool, "ap_app", ws, async (q) => {
      const hot = await personWithBasis(q, ws, 1);
      const oldHot = await personWithBasis(q, ws, 2);
      const stalled = await personWithBasis(q, ws, 3);
      const revived = await personWithBasis(q, ws, 4);
      const event = (await q("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Expo', 'expo') RETURNING id", [ws])).rows[0].id as string;
      const capture = (person: string, ago: string, tag: string) =>
        q(
          "INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, person_id, status) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, now() - $5::interval, $6, 'card_given', $7::uuid, 'done')",
          [ws, event, randomUUID().replace(/-/g, ""), member, ago, tag, person],
        );
      await capture(hot, "1 day", "hot");
      await capture(hot, "2 days", "warm");
      await capture(oldHot, "5 days", "hot");
      // Two stalled, well-scored deals: the same facts, but one person had a Draft after the deal went quiet.
      for (const p of [stalled, revived]) {
        await q("INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, summary, clear_no) VALUES ($1::uuid, $2::uuid, 'email', 'inbound', now() - interval '100 days', 'Asked for the price', false)", [ws, p]);
        // We answered last, so no reply is owed and only the revival rule can pick the deal.
        await q("INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, summary) VALUES ($1::uuid, $2::uuid, 'email', 'outbound', now() - interval '99 days', 'Sent the quote')", [ws, p]);
        await q("INSERT INTO opportunities (workspace_id, person_id, stage, value_minor, last_activity_at, stall_reason) VALUES ($1::uuid, $2::uuid, 'negotiating', 5000000, now() - interval '100 days', 'waiting_for_budget')", [ws, p]);
      }
      await q("INSERT INTO drafts (workspace_id, person_id, channel, purpose, body, status, created_at) VALUES ($1::uuid, $2::uuid, 'email', 'follow_up', 'Earlier', 'approved', now() - interval '120 days')", [ws, stalled]);
      await q("INSERT INTO drafts (workspace_id, person_id, channel, purpose, body, status, created_at) VALUES ($1::uuid, $2::uuid, 'email', 'follow_up', 'Skipped', 'skipped', now() - interval '1 day')", [ws, stalled]);
      await q("INSERT INTO drafts (workspace_id, person_id, channel, purpose, body, status, created_at) VALUES ($1::uuid, $2::uuid, 'email', 'follow_up', 'Revival', 'waiting', now() - interval '20 days')", [ws, revived]);
      return { hot, oldHot, stalled, revived };
    });

    // The batched readers.
    const hotTimes = await hotCaptureTimes(client, ws, [ids.hot, ids.oldHot, ids.stalled], new Date());
    assert.equal(hotTimes.get(ids.hot)?.length, 1, "only the hot tag, not the warm one");
    assert.equal(hotTimes.has(ids.oldHot), false, "outside the 3-day window");
    const drafts = await lastDraftTimes(client, ws, [ids.stalled, ids.revived, ids.hot]);
    assert.ok(drafts.has(ids.stalled) && drafts.has(ids.revived) && !drafts.has(ids.hot));
    assert.ok(new Date(drafts.get(ids.stalled)!).getTime() < new Date(drafts.get(ids.revived)!).getTime(), "the skipped Draft does not count");

    const { facts } = await loadPersonFacts(client, ws);
    const f = new Map(facts.map((x) => [x.personId, x.facts]));
    assert.equal(f.get(ids.hot)?.hotEventTimes.length, 1);
    assert.deepEqual(f.get(ids.oldHot)?.hotEventTimes, []);
    assert.equal(f.get(ids.stalled)?.lastRevivedAt, null, "a Draft before the deal went quiet is not a revival");
    assert.equal(f.get(ids.revived)?.lastRevivedAt, drafts.get(ids.revived));
    assert.equal(f.get(ids.revived)?.opportunity?.stalled, true);

    const s = await todaySummary(createPgTodayStore(client), { workspaceId: ws, clockOffsetDays: 0 });
    assert.equal(s.followUpsDue, 1, "the hot capture of yesterday");
    // AC-R10.5 still holds for the person's next action: the person revived 20 days ago is not a revive candidate there.
    assert.equal(nextAction(f.get(ids.stalled)!, new Date()).kind, "revive");
    assert.notEqual(nextAction(f.get(ids.revived)!, new Date()).kind, "revive", "the person revived 20 days ago is left out");
    // CR2-R31.3 (W5-02): Today's revival count is the deals /revival lists. Both stalled deals are listed there (the Revive
    // preflight refuses the recently revived one), so Today counts 2; it counted next actions of kind revive (1) before.
    assert.equal(s.revivalCandidates, await countRevivalCandidates(client, ws));
    assert.equal(s.revivalCandidates, 2);
  } finally {
    await pool.end();
  }
});

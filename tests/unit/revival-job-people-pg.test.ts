// Postgres test of the daily revival job's open-deal read (parked item D 28.3; CR1-R37.3, AC-R12.4a, AC-R38.1, AC-R32.6): the
// job reads, scores and saves only the stalled deals of active adults. A withdrawn, erased or under-18 person's deal is never
// read by the job, so no stall reason is asked for and no score is saved, while the Revival page's read (createPgRevivalStore
// without the option) still lists every open deal so it can show the protected ones by status.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied, a role that may SET ROLE ap_app).
// DATA LEFT BEHIND: append-only tables block deletes, so workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { buildJobDeps, createPgRevivalStore } from "../../src/job-deps.ts";
import { REVIVAL_QUEUE, revivalDailyHandler } from "../../src/modules/scheduler-jobs/index.ts";
import { callHandler, type ClaimedJob } from "../../src/platform/jobs/index.ts";
import type { Gateway, PurposeInput } from "../../src/platform/ai-gateway/index.ts";
import { asRole, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

type Kind = "active" | "withdrawn" | "erased" | "minor";

/** A person of the given kind with a stalled quoted deal: an inbound reply 100 days ago, assessed as not a no. */
async function stalledDeal(pool: Pool, ws: string, kind: Kind): Promise<{ personId: string; opportunityId: string }> {
  const personId = randomUUID();
  const opportunityId = randomUUID();
  await asRole(pool, "ap_app", ws, async (q) => {
    await q("INSERT INTO people (id, workspace_id, display_name, status, minor_flag) VALUES ($1::uuid, $2::uuid, $3, $4, $5)", [
      personId,
      ws,
      `Revival Jobtest ${kind}`,
      kind === "minor" ? "active" : kind,
      kind === "minor",
    ]);
    await q("INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, summary, clear_no) VALUES ($1::uuid, $2::uuid, 'email', 'outbound', now() - interval '104 days', 'Quoted Rs 40,000 for the order', NULL)", [ws, personId]);
    await q("INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, summary, clear_no) VALUES ($1::uuid, $2::uuid, 'email', 'inbound', now() - interval '100 days', $3, false)", [ws, personId, `Said they will think about it (${kind})`]);
    await q(
      "INSERT INTO opportunities (id, workspace_id, person_id, stage, value_minor, currency, last_activity_at) VALUES ($1::uuid, $2::uuid, $3::uuid, 'quoted', 4000000, 'INR', now() - interval '100 days')",
      [opportunityId, ws, personId],
    );
  });
  return { personId, opportunityId };
}

const job = (ws: string): ClaimedJob => ({ id: randomUUID(), workspaceId: ws, queue: REVIVAL_QUEUE, payload: {}, idempotencyKey: randomUUID(), attempts: 1, leaseToken: "t" });

test("the daily revival job reads, scores and saves only the stalled deals of active adults", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool, "revival-job-people");
    const deals = {
      active: await stalledDeal(pool, ws, "active"),
      withdrawn: await stalledDeal(pool, ws, "withdrawn"),
      erased: await stalledDeal(pool, ws, "erased"),
      minor: await stalledDeal(pool, ws, "minor"),
    };
    const client = createPgTx(pool as unknown as PgPool).client;

    // The page's read lists every open deal; the job's read only the active adult's.
    const all = (await createPgRevivalStore(client).listOpen(ws)).map((o) => o.id).sort();
    assert.deepEqual(all, Object.values(deals).map((d) => d.opportunityId).sort());
    const revivable = await createPgRevivalStore(client, { revivableOnly: true }).listOpen(ws);
    assert.deepEqual(revivable.map((o) => o.id), [deals.active.opportunityId]);

    // The job as the Worker builds it (buildJobDeps): the gateway is asked for one stall reason, and one score is saved.
    const asked: string[] = [];
    const gateway: Gateway = {
      run: async <O,>(purpose: string, input: PurposeInput): Promise<O> => {
        asked.push(`${purpose}: ${input.sources.map((x) => x.text).join(" | ")}`);
        return { reason: "unclear" } as O;
      },
      estimateBatchCost: () => null,
    };
    const { revival } = buildJobDeps({ client, storage: () => undefined, gateway });
    await callHandler(revivalDailyHandler(revival), job(ws), client);
    assert.equal(asked.length, 1, asked.join(", "));
    assert.match(asked[0] ?? "", /^stall_reason: .*\(active\)/);
    for (const kind of ["withdrawn", "erased", "minor"]) assert.ok(!asked.some((a) => a.includes(`(${kind})`)), `${kind} is never read`);

    const saved = await asRole(pool, "ap_app", ws, async (q) => (await q("SELECT id, revival_score FROM opportunities WHERE workspace_id = $1::uuid ORDER BY id", [ws])).rows);
    const scored = saved.filter((r) => r.revival_score !== null).map((r) => String(r.id));
    assert.deepEqual(scored, [deals.active.opportunityId], "only the active adult's deal is scored");
  } finally {
    await pool.end();
  }
});

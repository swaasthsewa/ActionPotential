// CR2-R10.3 (W1-C3) against a real Postgres: loadReviveNoticeClock reads the workspace's clock offset and time zone, inside
// the workspace (RLS), so /revival writes a budget refusal's reset date for the reader with the workspace's own Clock.
// SKIPPED unless AP_TEST_DATABASE_URL is set. DATA LEFT BEHIND: workspaces.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { loadReviveNoticeClock } from "../../src/views/revival-store.ts";
import { reviveErrorMessage } from "../../src/views/revival.ts";
import { asRole, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

const poolClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;
const SYSTEM = new Date("2026-03-10T20:00:00Z");
const system = () => SYSTEM;

test("the budget refusal's clock is the workspace's: its offset, its time zone, and no other workspace's", { skip }, async () => {
  const app = await openPool("ap_app");
  const admin = await openPool();
  try {
    const ws = await newWorkspace(app);
    const client = poolClient(app);
    const clock = await loadReviveNoticeClock(client, ws, system);
    assert.equal(clock.at.toISOString(), SYSTEM.toISOString());
    assert.equal(clock.timeZone, "Asia/Kolkata", "the workspaces.timezone default");
    assert.equal(reviveErrorMessage("budget_daily", clock), "No revival draft was made. Today's AI budget for this site is used up. It resets on 11 March at 05:30 IST.");

    // A demo copy's time travel moves the Clock, so the reset moves with it; a UTC workspace reads in UTC.
    await asRole(admin, "postgres", null, (q) => q("UPDATE workspaces SET clock_offset_days = 2, timezone = 'UTC' WHERE id = $1::uuid", [ws]));
    const moved = await loadReviveNoticeClock(client, ws, system);
    assert.equal(moved.at.toISOString(), "2026-03-12T20:00:00.000Z");
    assert.equal(reviveErrorMessage("budget_plan_day", moved), "No revival draft was made. Your plan's AI tokens for today are used up. They reset on 13 March at 00:00 UTC.");

    // Another workspace's session cannot read this workspace's row (forced RLS): the read fails, and the page falls back.
    const other = await newWorkspace(app);
    await asRole(app, "ap_app", other, async (q) => {
      const rows = (await q("SELECT id FROM workspaces WHERE id = $1::uuid", [ws])) as unknown as { rows: unknown[] };
      assert.equal(rows.rows.length, 0);
    });
  } finally {
    await app.end();
    await admin.end();
  }
});

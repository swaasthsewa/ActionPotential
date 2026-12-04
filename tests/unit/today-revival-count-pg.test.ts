// W5-02 (CR2-R31.3, with AC-R9.4c, AC-R34.9, AC-R10.3c, CR1-R37.3, CR2-R31.2) against a real Postgres: in a fresh owner
// demo copy, Today's revival count (the "Review revival queue (n)" button and the "stalled deals are worth reviving" sentence)
// is the number of deals /revival lists, before and after the copy's clock moves +30 days (setDemoClockOffset). Protected
// people (withdrawn, erased, minors) are on /revival's protected list, not its cards, and Today does not count them.
// SKIPPED unless AP_TEST_DATABASE_URL is set. DATA LEFT BEHIND: the demo copy (append-only tables block deletes).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { signInAsPersona } from "../../src/modules/demo/index.ts";
import { createPgDemoStore } from "../../src/modules/demo/pg-store.ts";
import { setDemoClockOffset } from "../../src/modules/demo/clock-pg.ts";
import { loadTodayDashboard } from "../../src/views/today-store.ts";
import { todayDashboardView, todayPageView } from "../../src/views/today.ts";
import { loadAutopsyData } from "../../src/views/revival-store.ts";
import { dealAutopsyPageView } from "../../src/views/deal-autopsy.ts";
import { asRole, openPool, skip, type Pool } from "./pg-helpers.ts";

const MASTER = "test-master-key-not-a-secret-0123456789";
const as = (pool: Pool, role: string): Pick<TxClient, "query"> => ({ query: (sql, params) => asRole(pool, role, null, (q) => q(sql, params as unknown[])) as never });

/** What each page shows: Today's button and sentence, and /revival's cards and protected list. */
async function bothPages(client: TxClient, ws: string) {
  const dashboard = await loadTodayDashboard(client, ws);
  const today = todayDashboardView({ ok: true, dashboard, demo: true });
  const list = todayPageView({ ok: true, summary: dashboard.summary }).lists.find((l) => l.key === "revivals");
  const revival = dealAutopsyPageView({ ok: true, data: await loadAutopsyData(client, ws) }, { role: "owner", demo: true, lens: "sales" });
  return { n: dashboard.summary.revivalCandidates, today, sentence: dashboard.summary.sentence, list, revival };
}

function assertSame(p: Awaited<ReturnType<typeof bothPages>>, when: string): void {
  const n = p.revival.cards.length;
  assert.ok(n > 0, `${when}: /revival lists at least one deal`);
  assert.equal(p.n, n, `${when}: Today counts the deals /revival lists`);
  assert.deepEqual(p.today.revival, { label: `Review revival queue (${n})`, href: "/revival" }, when);
  assert.ok(p.sentence.includes(`${n} stalled ${n === 1 ? "deal is" : "deals are"} worth reviving`), `${when}: ${p.sentence}`);
  assert.equal(p.list?.count, n, when);
  // /revival's own h1 sentence reads the same number.
  assert.equal(p.revival.sentence, `${n} stalled ${n === 1 ? "deal is" : "deals are"} worth reviving`, when);
  assert.ok(p.revival.protected.count > 0, `${when}: the copy has a protected stalled contact, so the check bites`);
}

test("W5-02: Today's revival count equals the deals /revival lists in a fresh demo copy, and after +30 days", { skip }, async (t) => {
  const app = await openPool("ap_app");
  try {
    const client = createPgTx(app as unknown as PgPool).client;
    const s = await signInAsPersona(createPgDemoStore(client, as(app, "ap_web_login"), { masterKey: MASTER }), "owner", { masterKey: MASTER });
    const ws = s.plan.workspace.id;
    const member = String((await asRole(app, "ap_app", ws, (q) => q("SELECT id FROM members WHERE workspace_id = $1::uuid ORDER BY id LIMIT 1", [ws]))).rows[0]?.id);

    const before = await bothPages(client, ws);
    t.diagnostic(`fresh copy: Today ${before.n}, /revival ${before.revival.cards.length} (protected ${before.revival.protected.count})`);
    assertSame(before, "fresh copy");

    assert.equal((await setDemoClockOffset(client, ws, "plus_30", member)).ok, true);
    const after = await bothPages(client, ws);
    t.diagnostic(`+30 days: Today ${after.n}, /revival ${after.revival.cards.length} (protected ${after.revival.protected.count})`);
    assertSame(after, "+30 days");
    assert.ok(after.revival.cards.length > before.revival.cards.length, "+30 days: another deal has gone quiet (Suresh Kulkarni)");
  } finally {
    await app.end();
  }
});

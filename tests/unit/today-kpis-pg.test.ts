// CR1-R29.2, CR1-R29.3 against a real Postgres: the Today KPI reads of src/views/today-store.ts. The quoted value sums only
// open rupee deals of active people with a valid basis whose amount a confirmed price Fact with a quote states; hot captures
// count the 72 hours up to the Workspace clock; blocked counts withdrawn people and people whose newest Draft is blocked,
// once each. loadTodayDashboard ties them together with the summary.
// SKIPPED unless AP_TEST_DATABASE_URL is set. DATA LEFT BEHIND: workspaces and people (append-only tables block deletes).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgTodayStore, loadTodayDashboard } from "../../src/views/today-store.ts";
import { weeklyBrief } from "../../src/views/today.ts";
import { asRole, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

type Q = (sql: string, p?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
const poolClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;
const hex = (uuid: string): string => uuid.replace(/-/g, "");
const HOUR = 3_600_000;
// consent_events.seq is unique per workspace, so each test person's granted event takes the next number.
const seqs = new Map<string, number>();
const nextSeq = (ws: string): number => {
  const n = (seqs.get(ws) ?? 0) + 1;
  seqs.set(ws, n);
  return n;
};

async function memberOf(pool: Pool, ws: string): Promise<string> {
  return (await asRole(pool, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'staff') RETURNING id", [ws]))).rows[0].id as string;
}

/** A person; with `basis`, also a follow_up email receipt and its granted event, so the Consent_Gate allows a follow-up. */
async function person(q: Q, ws: string, name: string, opts: { basis?: boolean; status?: string } = {}): Promise<string> {
  const id = randomUUID();
  await q("INSERT INTO people (id, workspace_id, display_name, status) VALUES ($1::uuid, $2::uuid, $3, $4)", [id, ws, name, opts.status ?? "active"]);
  if (opts.basis) {
    const receipt = randomUUID();
    await q(
      "INSERT INTO consent_receipts (id, workspace_id, person_id, purpose, channel, basis, method, notice_version, captured_at, field_hashes, payload_digest, key_id, signature) " +
        "VALUES ($1::uuid, $2::uuid, $3::uuid, 'follow_up', 'email', 'consent', 'card', 'v1', now(), '{}'::jsonb, '\\x00'::bytea, 'k1', '\\x00'::bytea)",
      [receipt, ws, id],
    );
    await q(
      "INSERT INTO consent_events (workspace_id, receipt_id, seq, kind, at, actor, payload_digest, hash) VALUES ($1::uuid, $2::uuid, $3, 'granted', now(), 'staff', '\\x00'::bytea, '\\x01'::bytea)",
      [ws, receipt, nextSeq(ws)],
    );
  }
  return id;
}

/** An open deal of `rupees`, last active 5 days ago (fresh, so it is not a revival candidate). */
const deal = (q: Q, ws: string, personId: string, rupees: number, opts: { stage?: string; currency?: string | null } = {}) =>
  q("INSERT INTO opportunities (workspace_id, person_id, stage, value_minor, currency, last_activity_at) VALUES ($1::uuid, $2::uuid, $3, $4, $5, now() - interval '5 days')", [
    ws,
    personId,
    opts.stage ?? "quoted",
    rupees * 100,
    opts.currency === undefined ? "INR" : opts.currency,
  ]);

/** A pipeline price Fact (no person) on a source item that one of the person's interactions came from. */
async function pipelinePrice(q: Q, ws: string, personId: string, value: string, quote: string, opts: { label?: string; status?: string; dashedRef?: boolean } = {}): Promise<void> {
  const item = (await q("INSERT INTO source_items (workspace_id, kind, occurred_at, author_label, text) VALUES ($1::uuid, 'chat_window', now(), 'them', $2) RETURNING id", [ws, quote])).rows[0].id as string;
  await q("INSERT INTO interactions (workspace_id, person_id, source_item_id, channel, direction, occurred_at, summary) VALUES ($1::uuid, $2::uuid, $3::uuid, 'whatsapp', 'outbound', now() - interval '5 days', 'Sent the price')", [ws, personId, item]);
  await q("INSERT INTO facts (workspace_id, import_ref, kind, value, quote, source_ref, confidence_label, status) VALUES ($1::uuid, 'imp-1', 'price', to_jsonb($2::text), $3, $4, $5, $6)", [
    ws,
    value,
    quote,
    opts.dashedRef ? item : hex(item),
    opts.label ?? "medium",
    opts.status ?? "proposed",
  ]);
}

test("quoted value: only open rupee deals of people with a valid basis whose amount a confirmed quoted price states (CR1-R29.2)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool, "Sharma Test Supplies");
    const client = poolClient(pool);
    const ids = await asRole(pool, "ap_app", ws, async (q) => {
      // Counted: a pipeline Fact at medium confidence, linked through the person's interaction.
      const viaSource = await person(q, ws, "Kabir Test", { basis: true });
      await deal(q, ws, viaSource, 200_000);
      await pipelinePrice(q, ws, viaSource, "Rs 2,00,000 for the full order", "Final: Rs 2,00,000 for the full order");
      // Counted: a Fact on the person, confirmed in Review, in lakh; the stage is negotiating and the currency unset.
      const direct = await person(q, ws, "Priya Test", { basis: true });
      await deal(q, ws, direct, 145_000, { stage: "negotiating", currency: null });
      await q("INSERT INTO facts (workspace_id, person_id, kind, value, quote, status) VALUES ($1::uuid, $2::uuid, 'price', to_jsonb('₹1.45 lakh'::text), '1.45 lakh for 200 kits', 'confirmed')", [ws, direct]);
      // Counted: the source_ref in the dashed uuid form, at high confidence.
      const dashed = await person(q, ws, "Dashed Test", { basis: true });
      await deal(q, ws, dashed, 40_000, { stage: "new" });
      await pipelinePrice(q, ws, dashed, "₹40,000", "₹40,000 per lot", { label: "high", dashedRef: true });

      // Not counted, each for one reason.
      const low = await person(q, ws, "Low Test", { basis: true });
      await deal(q, ws, low, 50_000);
      await pipelinePrice(q, ws, low, "Rs 50,000", "Rs 50,000 maybe", { label: "low" });
      const rejected = await person(q, ws, "Rejected Test", { basis: true });
      await deal(q, ws, rejected, 60_000);
      await pipelinePrice(q, ws, rejected, "Rs 60,000", "Rs 60,000 ok", { status: "rejected" });
      const otherAmount = await person(q, ws, "Other Amount Test", { basis: true });
      await deal(q, ws, otherAmount, 75_000);
      await pipelinePrice(q, ws, otherAmount, "Rs 80,000", "Rs 80,000 is our price");
      const noQuote = await person(q, ws, "No Quote Test", { basis: true });
      await deal(q, ws, noQuote, 90_000);
      await pipelinePrice(q, ws, noQuote, "Rs 90,000", " ");
      const noFact = await person(q, ws, "No Fact Test", { basis: true });
      await deal(q, ws, noFact, 120_000);
      const dollars = await person(q, ws, "Dollar Test", { basis: true });
      await deal(q, ws, dollars, 500, { currency: "USD" });
      await pipelinePrice(q, ws, dollars, "Rs 500", "Rs 500");
      const noBasis = await person(q, ws, "No Basis Test");
      await deal(q, ws, noBasis, 300_000);
      await pipelinePrice(q, ws, noBasis, "Rs 3,00,000", "Rs 3,00,000 final");
      const withdrawn = await person(q, ws, "Withdrawn Test", { basis: true, status: "withdrawn" });
      await deal(q, ws, withdrawn, 310_000);
      await pipelinePrice(q, ws, withdrawn, "Rs 3,10,000", "Rs 3,10,000 final");
      // Another person's Fact with the same amount does not back this deal.
      const borrower = await person(q, ws, "Borrower Test", { basis: true });
      await deal(q, ws, borrower, 200_000);
      return { viaSource, direct, dashed, low, noBasis, borrower };
    });

    // The other workspace's matching deal never counts (forced RLS and the workspace filter).
    const other = await newWorkspace(pool);
    await asRole(pool, "ap_app", other, async (q) => {
      const p = await person(q, other, "Elsewhere Test", { basis: true });
      await deal(q, other, p, 999_000);
      await pipelinePrice(q, other, p, "Rs 9,99,000", "Rs 9,99,000");
    });

    const store = createPgTodayStore(client);
    assert.deepEqual(await store.quotedValue(ws, []), { minor: 0, deals: 0 }, "no basis, no query, nothing quoted");
    assert.deepEqual(await store.quotedValue(ws, [ids.viaSource, ids.low]), { minor: 200_000_00, deals: 1 }, "only the people passed in");

    const d = await loadTodayDashboard(client, ws);
    assert.equal(d.kpis.workspaceName, "Sharma Test Supplies");
    assert.equal(d.kpis.quotedDeals, 3, "the source-linked, the confirmed direct and the dashed-ref deals");
    assert.equal(d.kpis.quotedValueMinor, (200_000 + 145_000 + 40_000) * 100);
    const text = weeklyBrief({ ...d.kpis, draftsWaiting: d.summary.draftsWaiting, revivalCandidates: d.summary.revivalCandidates, demo: false });
    assert.match(text, /^Weekly brief for Sharma Test Supplies: ₹3,85,000 quoted across 3 deals with a valid basis\./);
  } finally {
    await pool.end();
  }
});

test("hot captures: tag hot only, in the 72 hours up to the Workspace clock (CR1-R29.2)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const member = await memberOf(pool, ws);
    const client = poolClient(pool);
    const at = new Date();
    await asRole(pool, "ap_app", ws, async (q) => {
      const event = (await q("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Test Expo', 'expo') RETURNING id", [ws])).rows[0].id as string;
      const capture = (hoursAgo: number, tag: string) =>
        q("INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5::timestamptz, $6, 'card_given')", [
          ws,
          event,
          hex(randomUUID()),
          member,
          new Date(at.getTime() - hoursAgo * HOUR).toISOString(),
          tag,
        ]);
      await capture(1, "hot");
      await capture(71.5, "hot");
      await capture(73, "hot"); // older than 72 h
      await capture(2, "warm");
      await capture(2, "cold");
      await capture(-1, "hot"); // after the clock: not yet
      // 5 days back: inside the window only for a Workspace whose clock runs 5 days behind.
      await capture(5 * 24 + 1, "hot");
    });
    const store = createPgTodayStore(client);
    assert.equal(await store.hotCaptures72h(ws, at), 2);
    assert.equal(await store.hotCaptures72h(ws, new Date(at.getTime() - 5 * 24 * HOUR)), 1, "the window follows the clock it is given");
    assert.equal((await loadTodayDashboard(client, ws)).kpis.hotCaptures72h, 2, "the dashboard reads at the Workspace clock (offset 0)");
  } finally {
    await pool.end();
  }
});

test("blocked: withdrawn people and people whose newest Draft is blocked, each once; a newer Draft clears it (CR1-R29.2)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const client = poolClient(pool);
    await asRole(pool, "ap_app", ws, async (q) => {
      const draft = (p: string, status: string, daysAgo: number) =>
        q("INSERT INTO drafts (workspace_id, person_id, channel, purpose, body, status, created_at) VALUES ($1::uuid, $2::uuid, 'email', 'follow_up', 'Hello', $3, now() - $4::interval)", [
          ws,
          p,
          status,
          `${daysAgo} days`,
        ]);
      // Counted.
      await person(q, ws, "Withdrawn Only", { status: "withdrawn" });
      const withdrawnAndBlocked = await person(q, ws, "Withdrawn And Blocked", { status: "withdrawn" });
      await draft(withdrawnAndBlocked, "blocked", 1);
      await draft(withdrawnAndBlocked, "blocked", 2);
      const blockedNewest = await person(q, ws, "Blocked Newest", { basis: true });
      await draft(blockedNewest, "approved", 5);
      await draft(blockedNewest, "blocked", 1);
      // Not counted.
      const cleared = await person(q, ws, "Cleared", { basis: true });
      await draft(cleared, "blocked", 5);
      await draft(cleared, "waiting", 1);
      const fine = await person(q, ws, "Fine", { basis: true });
      await draft(fine, "handed_over", 1);
      await person(q, ws, "No Drafts");
      const erased = await person(q, ws, "Erased", { status: "erased" });
      await draft(erased, "blocked", 1);
      // A person merged into another is not listed, so not counted.
      const survivor = await person(q, ws, "Survivor");
      const merged = await person(q, ws, "Merged Away", { status: "withdrawn" });
      await q("INSERT INTO merges (workspace_id, survivor_person_id, merged_person_id, rule, status, snapshot) VALUES ($1::uuid, $2::uuid, $3::uuid, 'email', 'applied', '{}'::jsonb)", [ws, survivor, merged]);
    });
    const other = await newWorkspace(pool);
    await asRole(pool, "ap_app", other, (q) => person(q, other, "Elsewhere Withdrawn", { status: "withdrawn" }));

    assert.equal(await createPgTodayStore(client).blockedCount(ws), 3);
    assert.equal((await loadTodayDashboard(client, ws)).kpis.blockedCount, 3);
  } finally {
    await pool.end();
  }
});

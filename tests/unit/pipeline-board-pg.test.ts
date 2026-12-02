// The /pipeline board load against a real Postgres (CR-01 tasks 22.1 and 22.2): CR1-R31.2 (column placement, the stalled
// reading winning over the stored stage, Lost only with Show lost), CR1-R30.4 (quoted-value sums: valid basis plus Evidence),
// CR1-R30.2 and CR1-R30.3 (chips and search), CR1-R31.3 (card contents read from the database) and CR1-R37.2 (protected people in
// a real workspace). loadBoard (src/views/pipeline-board-store.ts) feeds pipelineBoardView (src/views/pipeline-board.ts).
// SKIPPED unless AP_TEST_DATABASE_URL is set. DATA LEFT BEHIND: workspaces and people (append-only tables block deletes).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { loadBoard } from "../../src/views/pipeline-board-store.ts";
import { DEFAULT_FILTERS, pipelineBoardView, PROTECTED_TITLE, type BoardFilters, type BoardViewer } from "../../src/views/pipeline-board.ts";
import { signInAsPersona } from "../../src/modules/demo/index.ts";
import { createPgDemoStore } from "../../src/modules/demo/pg-store.ts";
import { asRole, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

type Q = (sql: string, p?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
const poolClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;
const hex = (uuid: string): string => uuid.replace(/-/g, "");
const seqs = new Map<string, number>();
const nextSeq = (ws: string): number => {
  const n = (seqs.get(ws) ?? 0) + 1;
  seqs.set(ws, n);
  return n;
};

interface PersonOpts {
  basis?: boolean;
  status?: string;
  minor?: boolean;
  organisation?: string;
}

/** A person; with `basis`, a follow_up email receipt and its granted event, so the Consent_Gate allows a follow-up. */
async function person(q: Q, ws: string, name: string, opts: PersonOpts = {}): Promise<string> {
  const id = randomUUID();
  let org: string | null = null;
  if (opts.organisation) org = (await q("INSERT INTO organisations (workspace_id, name) VALUES ($1::uuid, $2) RETURNING id", [ws, opts.organisation])).rows[0].id as string;
  await q("INSERT INTO people (id, workspace_id, display_name, status, minor_flag, organisation_id) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid)", [
    id,
    ws,
    name,
    opts.status ?? "active",
    opts.minor === true,
    org,
  ]);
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

/** A message with the person `daysAgo` days back; `clearNo` marks an inbound reply as a clear no. */
const said = (q: Q, ws: string, personId: string, daysAgo: number, direction: "inbound" | "outbound", clearNo: boolean | null = null) =>
  q("INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, summary, clear_no) VALUES ($1::uuid, $2::uuid, 'email', $3, now() - $4::interval, 'A message', $5)", [
    ws,
    personId,
    direction,
    `${daysAgo} days`,
    direction === "inbound" ? clearNo : null,
  ]);

/** A deal; closed stages get closed_at (migration 0022). Returns its id. */
async function deal(q: Q, ws: string, personId: string, stage: string, rupees: number | null, daysAgo = 5): Promise<string> {
  const closed = stage === "won" || stage === "lost";
  return (
    await q(
      "INSERT INTO opportunities (workspace_id, person_id, stage, value_minor, currency, last_activity_at, closed_at, closed_value_minor, lost_reason) " +
        "VALUES ($1::uuid, $2::uuid, $3, $4, 'INR', now() - $5::interval, $6::timestamptz, $7, $8) RETURNING id",
      [ws, personId, stage, rupees === null ? null : rupees * 100, `${daysAgo} days`, closed ? new Date().toISOString() : null, stage === "won" && rupees !== null ? rupees * 100 : null, stage === "lost" ? "Went with another supplier" : null],
    )
  ).rows[0].id as string;
}

/** A price Fact confirmed in Review on the person, with its quote. */
const price = (q: Q, ws: string, personId: string, value: string, quote: string, simulated = false) =>
  q("INSERT INTO facts (workspace_id, person_id, kind, value, quote, status, simulated) VALUES ($1::uuid, $2::uuid, 'price', to_jsonb($3::text), $4, 'confirmed', $5)", [ws, personId, value, quote, simulated]);

async function capture(q: Q, ws: string, member: string, event: string, personId: string, tag: string, hoursAgo: number): Promise<void> {
  await q(
    "INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, person_id) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, now() - $5::interval, $6, 'card_given', $7::uuid)",
    [ws, event, hex(randomUUID()), member, `${hoursAgo} hours`, tag, personId],
  );
}

const OWNER_REAL: BoardViewer = { role: "owner", demo: false };
const STAFF_REAL: BoardViewer = { role: "staff", demo: false };

test("the board load: columns, stalled first, sums with a valid basis and Evidence, chips, search and protected people", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool, "Board Test Supplies");
    const client = poolClient(pool);
    const ids = await asRole(pool, "ap_app", ws, async (q) => {
      const member = (await q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'owner') RETURNING id", [ws])).rows[0].id as string;
      const expo = (await q("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Board Test Expo', 'trade_show') RETURNING id", [ws])).rows[0].id as string;
      const fair = (await q("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Older Book Fair', 'trade_show') RETURNING id", [ws])).rows[0].id as string;

      // Captured: a new deal, tagged hot at the expo (its latest capture; an older warm one at another fair is ignored).
      const fresh = await person(q, ws, "Rohan Test", { basis: true, organisation: "Apex Test Engineering" });
      const freshDeal = await deal(q, ws, fresh, "new", null);
      await capture(q, ws, member, fair, fresh, "warm", 24 * 30);
      await capture(q, ws, member, expo, fresh, "hot", 2);
      // Talked.
      const talked = await person(q, ws, "Talked Test", { basis: true });
      await deal(q, ws, talked, "contacted", null);
      await said(q, ws, talked, 3, "outbound");
      // Quoted, with a confirmed quote: summed.
      const quoted = await person(q, ws, "Suresh Test", { basis: true, organisation: "Deccan Test Mandir" });
      const quotedDeal = await deal(q, ws, quoted, "quoted", 88_000);
      await said(q, ws, quoted, 10, "outbound");
      await price(q, ws, quoted, "Rs 88,000", "Quoted Rs 88,000 for 400 lab manuals");
      // Negotiating shows in Quoted; they wrote last, so "You owe a reply". A Simulator's quote: summed, marked Simulated.
      const owes = await person(q, ws, "Owes Test", { basis: true });
      await deal(q, ws, owes, "negotiating", 40_000);
      await said(q, ws, owes, 4, "outbound");
      await said(q, ws, owes, 2, "inbound", false);
      await price(q, ws, owes, "₹40,000", "₹40,000 per lot", true);
      // A quoted deal quiet for 100 days: stalled, so Quiet wins over its stored stage. Its quote is summed in Quiet.
      const stalled = await person(q, ws, "Kabir Test", { basis: true, organisation: "Mehta Test Stationers" });
      const stalledDeal = await deal(q, ws, stalled, "quoted", 200_000, 100);
      await said(q, ws, stalled, 100, "inbound", false);
      await price(q, ws, stalled, "Rs 2,00,000", "Final: Rs 2,00,000 for the full order");
      // Just as quiet, but the last reply was a clear no: not stalled, so it stays in Quoted.
      const saidNo = await person(q, ws, "Clear No Test", { basis: true });
      const saidNoDeal = await deal(q, ws, saidNo, "quoted", 30_000, 100);
      await said(q, ws, saidNo, 100, "inbound", true);
      // A won deal quiet for a long time is still Won (closed deals are never stalled).
      const won = await person(q, ws, "Vikram Test", { basis: true });
      await deal(q, ws, won, "won", 185_000, 120);
      await said(q, ws, won, 120, "inbound", false);
      await price(q, ws, won, "Rs 1,85,000", "Quoted Rs 1,85,000 for 5,000 booklets");
      // Lost: only with Show lost.
      const lost = await person(q, ws, "Lost Test", { basis: true });
      await deal(q, ws, lost, "lost", 12_000);
      // Not summed: a withdrawn person's stalled quote; no basis; a quote that states another amount.
      const withdrawn = await person(q, ws, "Ananya Test", { basis: true, status: "withdrawn", organisation: "Lotus Test Trust" });
      await deal(q, ws, withdrawn, "quoted", 65_000, 90);
      await said(q, ws, withdrawn, 90, "inbound", false);
      await price(q, ws, withdrawn, "Rs 65,000", "Quoted Rs 65,000 for three library sets");
      const noBasis = await person(q, ws, "No Basis Test");
      await deal(q, ws, noBasis, "quoted", 50_000);
      await price(q, ws, noBasis, "Rs 50,000", "Rs 50,000 final");
      const otherAmount = await person(q, ws, "Other Amount Test", { basis: true });
      await deal(q, ws, otherAmount, "quoted", 75_000);
      await price(q, ws, otherAmount, "Rs 80,000", "Rs 80,000 is our price");
      // A minor, tagged at the expo.
      const minor = await person(q, ws, "Aarav Test", { minor: true });
      await deal(q, ws, minor, "new", null);
      await capture(q, ws, member, expo, minor, "cold", 3);
      // A person merged into another is not listed, nor their deal.
      const survivor = await person(q, ws, "Survivor Test", { basis: true });
      const merged = await person(q, ws, "Merged Away Test", { basis: true });
      await deal(q, ws, merged, "quoted", 99_000);
      await q("INSERT INTO merges (workspace_id, survivor_person_id, merged_person_id, rule, status, snapshot) VALUES ($1::uuid, $2::uuid, $3::uuid, 'email', 'applied', '{}'::jsonb)", [ws, survivor, merged]);
      return { freshDeal, quotedDeal, stalledDeal, saidNoDeal, fresh, quoted };
    });
    // Another workspace's deal never shows.
    const other = await newWorkspace(pool);
    await asRole(pool, "ap_app", other, async (q) => {
      const p = await person(q, other, "Elsewhere Test", { basis: true });
      await deal(q, other, p, "quoted", 999_000);
      await price(q, other, p, "Rs 9,99,000", "Rs 9,99,000");
    });

    const load = await loadBoard(client, ws);
    assert.ok(load.stalled.has(ids.stalledDeal), "the Revival_Engine's rule marks the quiet quoted deal stalled");
    assert.ok(!load.stalled.has(ids.saidNoDeal), "a clear no is not stalled");
    assert.ok(!load.deals.some((d) => d.name === "Merged Away Test" || d.name === "Elsewhere Test"));

    const at = (f: Partial<BoardFilters> = {}, viewer: BoardViewer = OWNER_REAL) => pipelineBoardView(load, { ...DEFAULT_FILTERS, ...f }, viewer);
    // Deals created in one transaction share created_at, so their order is not fixed: compare sorted names.
    const titles = (v: ReturnType<typeof at>, col: string) => v.columns.find((c) => c.id === col)?.cards.map((c) => c.title).sort() ?? null;
    const board = at();
    assert.deepEqual(board.columns.map((c) => c.id), ["captured", "talked", "quoted", "quiet", "won"]);
    assert.deepEqual(titles(board, "captured"), ["Aarav Test", "Rohan Test"]);
    assert.deepEqual(titles(board, "talked"), ["Talked Test"]);
    assert.deepEqual(titles(board, "quoted"), ["Clear No Test", "No Basis Test", "Other Amount Test", "Owes Test", "Suresh Test"]);
    assert.deepEqual(titles(board, "quiet"), ["Ananya Test", "Kabir Test"]);
    assert.deepEqual(titles(board, "won"), ["Vikram Test"]);

    // CR1-R30.4: valid basis plus Evidence that states the amount.
    const sum = (col: string) => board.columns.find((c) => c.id === col)?.sumLabel;
    assert.equal(sum("captured"), "Quoted value ₹0");
    assert.equal(sum("quoted"), "Quoted value ₹1,28,000", "88,000 and the negotiating 40,000");
    assert.equal(sum("quiet"), "Quoted value ₹2,00,000", "the withdrawn person's 65,000 is left out");
    assert.equal(sum("won"), "Quoted value ₹1,85,000");
    assert.equal(board.total.label, "Quoted value ₹5,13,000");
    assert.deepEqual(board.funnel.items.map((i) => i.count), [11, 2, 1, 5, 2, 1]);

    // CR1-R31.3: what the cards read from the database.
    const card = (title: string) => board.columns.flatMap((c) => c.cards).find((c) => c.title === title);
    const rohan = card("Rohan Test");
    assert.deepEqual(rohan?.tag, { label: "HOT", tint: "coral" }, "the latest capture's tag");
    assert.equal(rohan?.context, "Apex Test Engineering · Board Test Expo");
    assert.equal(rohan?.badge, "consent_valid");
    assert.equal(rohan?.href, `/people/${ids.fresh}`);
    assert.ok(rohan?.move?.targets.some((t) => t.stage === "contacted"));
    const suresh = card("Suresh Test");
    assert.equal(suresh?.amount, "₹88,000");
    assert.deepEqual(suresh?.evidence, { quote: "Quoted Rs 88,000 for 400 lab manuals", simulated: false });
    assert.deepEqual(card("Owes Test")?.evidence, { quote: "₹40,000 per lot", simulated: true });
    assert.equal(card("Owes Test")?.next?.reason, "You owe them a reply");
    assert.equal(card("Ananya Test")?.badge, "blocked_withdrawn");
    assert.equal(card("Ananya Test")?.move, null);
    assert.deepEqual(card("Ananya Test")?.inspect, { href: "/consent", label: "Inspect rule" });
    assert.equal(card("Aarav Test")?.badge, "minor_guardian");
    assert.equal(card("No Basis Test")?.badge, "no_basis");
    assert.equal(card("No Basis Test")?.move, null);
    assert.equal(card("Other Amount Test")?.evidence, null);

    // CR1-R30.2, CR1-R30.3: the chips and the search, alone and combined with a stage.
    const names = (v: ReturnType<typeof at>) => v.columns.flatMap((c) => c.cards.map((x) => x.title)).sort();
    assert.deepEqual(names(at({ chip: "consent_valid" })), ["Clear No Test", "Kabir Test", "Other Amount Test", "Owes Test", "Rohan Test", "Suresh Test", "Talked Test", "Vikram Test"]);
    assert.deepEqual(names(at({ chip: "hot_expo" })), ["Rohan Test"]);
    // Everyone whose newest message is theirs; Ananya also wrote last, but a withdrawn person is never owed a reply.
    assert.deepEqual(names(at({ chip: "owes_reply" })), ["Clear No Test", "Kabir Test", "Owes Test", "Vikram Test"]);
    assert.deepEqual(names(at({ chip: "minor" })), ["Aarav Test"]);
    const lost = at({ chip: "show_lost" });
    assert.deepEqual(lost.columns.map((c) => c.id), ["captured", "talked", "quoted", "quiet", "won", "lost"]);
    assert.deepEqual(titles(lost, "lost"), ["Lost Test"]);
    assert.deepEqual(names(at({ q: "board test expo" })), ["Aarav Test", "Rohan Test"], "search by event");
    assert.deepEqual(names(at({ q: "Lotus" })), ["Ananya Test"], "search by organisation");
    assert.deepEqual(names(at({ q: "88,000" })), ["Suresh Test"], "search by price");
    assert.deepEqual(names(at({ q: "cold" })), ["Aarav Test"], "search by tag");
    assert.deepEqual(names(at({ stage: "quoted", chip: "consent_valid", q: "test" })), ["Clear No Test", "Other Amount Test", "Owes Test", "Suresh Test"]);

    // CR1-R37.2: a staff member of a real workspace sees protected people as "Protected contact", and cannot find them.
    const staff = at({}, STAFF_REAL);
    assert.deepEqual(titles(staff, "quiet"), ["Kabir Test", PROTECTED_TITLE]);
    assert.deepEqual(titles(staff, "captured"), [PROTECTED_TITLE, "Rohan Test"]);
    assert.deepEqual(names(at({ q: "Ananya" }, STAFF_REAL)), []);
    assert.deepEqual(names(at({ q: "Lotus" }, STAFF_REAL)), []);

    // The move notice names the deal from the same load.
    assert.equal(at({}, OWNER_REAL).notice, null);
    assert.equal(pipelineBoardView(load, DEFAULT_FILTERS, OWNER_REAL, { moved: "won", deal: ids.quotedDeal }).notice, "Moved Suresh Test to Handed over or Won");
  } finally {
    await pool.end();
  }
});

// The values tests/e2e/pipeline-board.spec.ts asserts, read from a real owner Demo_Copy (made as the demo route makes it).
const MASTER = "test-master-key-not-a-secret-0123456789";
test("the owner demo copy's board holds what the pipeline e2e asserts", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client = poolClient(pool);
    const login = { query: (sql: string, params?: unknown[]) => asRole(pool, "ap_web_login", null, (q) => q(sql, params)) as never };
    const s = await signInAsPersona(createPgDemoStore(client, login, { masterKey: MASTER }), "owner", { masterKey: MASTER });
    const load = await loadBoard(client, s.plan.workspace.id);
    const demo: BoardViewer = { role: "owner", demo: true };
    const v = pipelineBoardView(load, DEFAULT_FILTERS, demo);
    const col = (id: string) => v.columns.find((c) => c.id === id);
    assert.deepEqual(v.funnel.items.map((i) => [i.label, i.count]), [
      ["All people", 5],
      ["Captured", 1],
      ["Talked", 0],
      ["Quoted", 1],
      ["Quiet or Revival", 2],
      ["Handed over or Won", 1],
    ]);
    assert.deepEqual(col("captured")?.cards.map((c) => c.title), ["Rohan Mehta"]);
    assert.deepEqual(col("quoted")?.cards.map((c) => c.title), ["Suresh Kulkarni"]);
    assert.deepEqual(col("quiet")?.cards.map((c) => c.title).sort(), ["Ananya Rao", "Kabir Mehta"]);
    assert.deepEqual(col("won")?.cards.map((c) => c.title), ["Vikram Desai"]);
    assert.equal(col("quoted")?.sumLabel, "Quoted value ₹88,000");
    // Kabir's ₹2,00,000 is backed by the seeded price Fact (parked item C 21.1); Ananya's withdrawn ₹65,000 is left out.
    assert.equal(col("quiet")?.sumLabel, "Quoted value ₹2,00,000");
    assert.equal(col("won")?.sumLabel, "Quoted value ₹1,85,000");
    assert.equal(col("captured")?.sumLabel, "Quoted value ₹0");
    assert.equal(v.total.label, "Quoted value ₹4,73,000");
    const kabir = col("quiet")?.cards.find((c) => c.title === "Kabir Mehta");
    assert.equal(kabir?.amount, "₹2,00,000");
    assert.equal(kabir?.evidence?.quote, "Quoted Rs 2,00,000 for the full order");
    assert.match(v.sentence, /^4 open deals are on your board, and 2 have gone quiet$/);
    const suresh = col("quoted")?.cards[0];
    assert.deepEqual(suresh?.tag, { label: "WARM", tint: "sun" });
    assert.match(suresh?.context ?? "", /^Deccan Vidya Mandir · /);
    assert.equal(suresh?.badge, "consent_valid");
    assert.equal(suresh?.amount, "₹88,000");
    assert.match(suresh?.evidence?.quote ?? "", /88,000/);
    assert.ok(suresh?.move?.targets.some((t) => t.stage === "won"));
    const rohan = col("captured")?.cards[0];
    assert.deepEqual(rohan?.tag, { label: "HOT", tint: "coral" });
    assert.equal(rohan?.context, "Apex Engineering · Mumbai Stationery Expo");
    assert.ok(rohan?.move?.targets.some((t) => t.stage === "contacted"), "Rohan can be dragged to Talked");
    const ananya = col("quiet")?.cards.find((c) => c.title === "Ananya Rao");
    assert.equal(ananya?.badge, "blocked_withdrawn");
    assert.equal(ananya?.move, null);
    assert.equal(ananya?.amount, "₹65,000");
    assert.deepEqual(ananya?.inspect, { href: "/consent", label: "Inspect rule" });
    const names = (f: Partial<BoardFilters>) => pipelineBoardView(load, { ...DEFAULT_FILTERS, ...f }, demo).columns.flatMap((c) => c.cards.map((x) => x.title));
    assert.deepEqual(names({ q: "Lotus" }), ["Ananya Rao"]);
    assert.deepEqual(names({ q: "88,000" }), ["Suresh Kulkarni"]);
    assert.deepEqual(names({ stage: "quoted", chip: "consent_valid", q: "Suresh" }), ["Suresh Kulkarni"]);
    for (const c of v.columns.flatMap((x) => x.cards)) assert.match(`Next: ${c.next?.label}. ${c.next?.reason}`, /Next: [^.]+\. \S+/, c.title);
  } finally {
    await pool.end();
  }
});

test("an empty workspace loads an empty board", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const load = await loadBoard(poolClient(pool), ws);
    assert.deepEqual(load.deals, []);
    assert.equal(pipelineBoardView(load, DEFAULT_FILTERS, OWNER_REAL).state, "empty");
  } finally {
    await pool.end();
  }
});

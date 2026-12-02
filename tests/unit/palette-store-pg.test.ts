// CR1-R47.1 (CR-01 task 46.1) and CR1-R1 against a real Postgres: the command palette's people query
// (src/views/palette-store.ts) finds people by name and organisation in the session's workspace only (forced RLS, role ap_app,
// one transaction on the createPgTx client the Web process uses), returns the id, name and organisation and no contact
// detail, leaves out a person who withdrew (AC-R12.4a), ranks a name that starts with the query first, keeps LIKE wildcards
// literal, stops at the limit, and names the workspace's newest event.
// SKIPPED unless AP_TEST_DATABASE_URL is set. DATA LEFT BEHIND: workspaces and people (append-only tables block deletes).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgPaletteStore, likeEscape } from "../../src/views/palette-store.ts";
import { paletteSearchAction } from "../../src/views/palette.ts";
import { asRole, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

const poolClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;
type Q = (sql: string, p?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

async function person(q: Q, ws: string, name: string, org: string | null, opts: { status?: string; email?: string } = {}): Promise<string> {
  let orgId: string | null = null;
  if (org) orgId = (await q("INSERT INTO organisations (workspace_id, name) VALUES ($1::uuid, $2) RETURNING id", [ws, org])).rows[0]?.id as string;
  const id = randomUUID();
  await q("INSERT INTO people (id, workspace_id, display_name, title, organisation_id, status) VALUES ($1::uuid, $2::uuid, $3, 'Head buyer', $4::uuid, $5)", [
    id,
    ws,
    name,
    orgId,
    opts.status ?? "active",
  ]);
  if (opts.email) {
    await q(
      "INSERT INTO facts (workspace_id, person_id, import_ref, kind, value, quote, source_ref, confidence_label) VALUES ($1::uuid, $2::uuid, 'imp-p', 'email', $3::jsonb, $4, 's1', 'high')",
      [ws, id, JSON.stringify(opts.email), opts.email],
    );
  }
  return id;
}

test("people are found by name and organisation in this workspace only, without contact details (CR1-R47.1, CR1-R1)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const a = await newWorkspace(pool, "palette-a");
    const b = await newWorkspace(pool, "palette-b");
    const ids = await asRole(pool, "ap_app", a, async (q) => ({
      kabir: await person(q, a, "Kabir Mehta", "Mehta Traders", { email: "kabir@example.com" }),
      priya: await person(q, a, "Priya Nair", "Kabir Schools"),
      akabir: await person(q, a, "Asha Kabirova", null),
      gone: await person(q, a, "Kabir Withdrawn", null, { status: "withdrawn" }),
    }));
    const other = await asRole(pool, "ap_app", b, (q) => person(q, b, "Kabir Other", "Other Co", { email: "other@example.com" }));
    const firstEvent = await asRole(pool, "ap_app", a, async (q) => (await q("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Older expo', 'trade_show') RETURNING id", [a])).rows[0]?.id as string);
    await new Promise((r) => setTimeout(r, 5));
    const newest = await asRole(pool, "ap_app", a, async (q) => (await q("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Newer expo', 'trade_show') RETURNING id", [a])).rows[0]?.id as string);
    assert.notEqual(firstEvent, newest);

    const store = createPgPaletteStore(poolClient(pool));
    const r = await store.search(a, "kabir", 8);
    // The name that starts with the query, then the one with a word that does... then the organisation match.
    assert.deepEqual(
      r.people.map((p) => p.id),
      [ids.kabir, ids.akabir, ids.priya],
      "Kabir Mehta (name start), Asha Kabirova (inside the name), Priya Nair (organisation)",
    );
    assert.ok(!r.people.some((p) => p.id === ids.gone), "a person who withdrew is not listed");
    assert.ok(!r.people.some((p) => p.id === other), "a person of another workspace is never listed");
    assert.equal(r.latestEventId, newest);
    assert.deepEqual(r.people[0], { id: ids.kabir, name: "Kabir Mehta", organisation: "Mehta Traders" });
    for (const p of r.people) assert.deepEqual(Object.keys(p).sort(), ["id", "name", "organisation"]);
    assert.doesNotMatch(JSON.stringify(r), /example\.com|Head buyer/, "no email, phone or title");

    // The route view over the real store: the same people, and the answer has the three fields only.
    const answer = await paletteSearchAction({ workspaceId: a, search: store.search }, "Mehta");
    assert.deepEqual(answer.people.map((p) => p.name), ["Kabir Mehta"]);

    const fromB = await store.search(b, "kabir", 8);
    assert.deepEqual(fromB.people.map((p) => p.id), [other]);
    assert.equal(fromB.latestEventId, null, "workspace b has no event");
  } finally {
    await pool.end();
  }
});

test("the limit holds, an empty query reads no people, and % and _ match only themselves", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool, "palette-limit");
    await asRole(pool, "ap_app", ws, async (q) => {
      for (let i = 0; i < 10; i++) await person(q, ws, `Rohan ${i}`, null);
      await person(q, ws, "100% Rohan_x", null);
    });
    const store = createPgPaletteStore(poolClient(pool));
    assert.equal((await store.search(ws, "rohan", 8)).people.length, 8);
    assert.deepEqual((await store.search(ws, "", 8)).people, []);
    assert.deepEqual((await store.search(ws, "rohan", 0)).people, []);
    assert.deepEqual((await store.search(ws, "%", 8)).people.map((p) => p.name), ["100% Rohan_x"]);
    assert.deepEqual((await store.search(ws, "n_", 8)).people.map((p) => p.name), ["100% Rohan_x"]);
    assert.equal(likeEscape("a%b_c\\d"), "a\\%b\\_c\\\\d");
  } finally {
    await pool.end();
  }
});

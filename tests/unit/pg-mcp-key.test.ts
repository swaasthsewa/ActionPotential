// Postgres tests for task 26.1: the MCP_Key hash in public_tokens (migration 0016), replacement, the one-key-per-workspace index,
// the resolve_public_token lookup and workspace isolation.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations 0001 to 0016 applied, a role that may SET ROLE ap_app).
// UNVERIFIED: not yet seen passing against Postgres; the CI `postgres` job is its first run. Ticks in tasks.md wait for that run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createMcpKey, verifyMcpKey } from "../../src/modules/mcp-key/index.ts";
import { createPgMcpKeyStore } from "../../src/modules/mcp-key/pg-store.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { asRole, hasCode, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

/** The production shape: resolve() runs on the autocommitting pool, replace() in one workspace transaction. */
const poolClient = (pool: Pool): TxClient => ({ query: (sql, params) => pool.query(sql, params), scoped: createPgTx(pool as unknown as PgPool).client.scoped });

const count = (pool: Pool, ws: string, sql: string): Promise<number> =>
  asRole(pool, "ap_app", ws, async (q) => Number((await q(sql, [ws])).rows[0].n));

test("creating a key stores only its hash, writes an audit row and resolves to the workspace", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const store = createPgMcpKeyStore(poolClient(pool));
    const ws = await newWorkspace(pool);
    const r = await createMcpKey(store, { workspaceId: ws, role: "owner", userId: "owner-1" });
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.replaced, false);
    const row = await asRole(pool, "ap_app", ws, async (q) => (await q("SELECT token_hash, target_id FROM public_tokens WHERE workspace_id = $1::uuid AND kind = 'mcp_key'", [ws])).rows);
    assert.equal(row.length, 1);
    assert.deepEqual(row[0].token_hash, hashToken(r.key));
    assert.equal(String(row[0].target_id), ws);
    assert.equal(await count(pool, ws, "SELECT count(*) AS n FROM audit_log WHERE workspace_id = $1::uuid AND action = 'mcp_key.create'"), 1);
    assert.deepEqual(await verifyMcpKey(store, r.key), { workspaceId: ws });
  } finally {
    await pool.end();
  }
});

test("a second key replaces the first and the first stops resolving", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const store = createPgMcpKeyStore(poolClient(pool));
    const ws = await newWorkspace(pool);
    const first = await createMcpKey(store, { workspaceId: ws, role: "owner", userId: "owner-1" });
    const second = await createMcpKey(store, { workspaceId: ws, role: "owner", userId: "owner-1" });
    assert.ok(first.ok && second.ok);
    if (!first.ok || !second.ok) return;
    assert.equal(second.replaced, true);
    assert.equal(await count(pool, ws, "SELECT count(*) AS n FROM public_tokens WHERE workspace_id = $1::uuid AND kind = 'mcp_key'"), 1);
    assert.equal(await verifyMcpKey(store, first.key), null);
    assert.deepEqual(await verifyMcpKey(store, second.key), { workspaceId: ws });
  } finally {
    await pool.end();
  }
});

test("the database allows one mcp_key per workspace and keeps other workspaces apart", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const store = createPgMcpKeyStore(poolClient(pool));
    const a = await newWorkspace(pool);
    const b = await newWorkspace(pool);
    const insert = (ws: string, seed: string) =>
      // The token value includes the workspace id so a re-run against the same database does not collide on token_hash.
      asRole(pool, "ap_app", ws, (q) => q("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'mcp_key', $1::uuid)", [ws, hashToken(`${seed}-${ws}`)]));
    await insert(a, "a-1");
    await assert.rejects(() => insert(a, "a-2"), hasCode("23505"));
    await insert(b, "b-1");
    assert.deepEqual(await verifyMcpKey(store, "apmcp_unknown"), null);
    assert.equal(await count(pool, a, "SELECT count(*) AS n FROM public_tokens WHERE kind = 'mcp_key' AND $1::uuid IS NOT NULL"), 1, "RLS shows workspace a only its own key");
  } finally {
    await pool.end();
  }
});

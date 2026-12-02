// Revoke the MCP_Key (original task 34, CR-01 task 52.3): AC-R14.4b, AC-R19.3, CR1-R51.2, CR1-R51.3. No database: in-memory
// stores and a recording fake client. The owner revokes one active key with one audit row; the MCP_Server then refuses the key
// with the plain reason; staff are refused; migration 0027 keeps revoked rows, skips them in resolve_public_token and adds a
// boolean-only lookup. The Postgres half is tests/unit/pg-admin-tabs.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  KEY_NOT_FOUND_MESSAGE,
  MCP_KEY_PREFIX,
  checkMcpKey,
  createMcpKey,
  revokeMcpKey,
  verifyMcpKey,
  type McpKeyAdminStore,
  type McpKeyRecord,
  type McpKeyStore,
} from "../../src/modules/mcp-key/index.ts";
import { createPgMcpKeyStore } from "../../src/modules/mcp-key/pg-store.ts";
import { createMcpServer, BAD_KEY_MESSAGE, REVOKED_KEY_MESSAGE, type McpScope } from "../../mcp/server.ts";
import { lookupOnlyKeys, READ_ONLY_MESSAGE } from "../../mcp/pg-adapters.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { PAGE_REFUSAL } from "../../src/platform/auth/roles.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const owner = { workspaceId: WS, role: "owner" as const, userId: "u1" };

/** In memory, like public_tokens after 0027: one active key per workspace, revoked rows kept with revokedAt. */
function memoryStore() {
  let n = 0;
  const rows: { id: string; ws: string; hash: Buffer; revokedAt: string | null }[] = [];
  const audits: { action: string; actor: string; entityId: string }[] = [];
  const store: McpKeyStore & McpKeyAdminStore = {
    async replace(ws, actor, hash) {
      const old = rows.findIndex((r) => r.ws === ws && r.revokedAt === null);
      if (old >= 0) rows.splice(old, 1);
      const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
      rows.push({ id, ws, hash, revokedAt: null });
      audits.push({ action: "mcp_key.create", actor, entityId: ws });
      return { replaced: old >= 0 };
    },
    async resolve(hash) {
      const r = rows.find((x) => x.hash.equals(hash) && x.revokedAt === null);
      return r ? { workspaceId: r.ws } : null;
    },
    async revoked(hash) {
      return rows.some((x) => x.hash.equals(hash) && x.revokedAt !== null);
    },
    async list(ws): Promise<McpKeyRecord[]> {
      return rows.filter((r) => r.ws === ws).map((r) => ({ id: r.id, createdAt: "2026-12-01T00:00:00.000Z", revokedAt: r.revokedAt }));
    },
    async revoke(ws, actor, keyId) {
      const r = rows.find((x) => x.ws === ws && x.id === keyId && x.revokedAt === null);
      if (!r) return { revoked: false };
      r.revokedAt = "2026-12-02T00:00:00.000Z";
      audits.push({ action: "mcp_key.revoke", actor, entityId: keyId });
      return { revoked: true };
    },
  };
  return { store, rows, audits };
}

const scopeFake = {} as McpScope;

test("the owner revokes the active key with one audit row, and the key stops resolving", async () => {
  const { store, rows, audits } = memoryStore();
  const made = await createMcpKey(store, owner);
  assert.ok(made.ok);
  if (!made.ok) return;
  const [key] = await store.list(WS);
  assert.deepEqual(await revokeMcpKey(store, owner, key.id), { ok: true });
  assert.equal(rows[0].revokedAt !== null, true, "the row is kept, marked revoked");
  assert.deepEqual(audits.map((a) => a.action), ["mcp_key.create", "mcp_key.revoke"]);
  assert.deepEqual(audits[1], { action: "mcp_key.revoke", actor: "u1", entityId: key.id });
  assert.equal(await verifyMcpKey(store, made.key), null);
  assert.deepEqual(await checkMcpKey(store, made.key), { ok: false, reason: "revoked" });
});

test("a second revoke, an unknown id or a malformed id changes nothing and says why", async () => {
  const { store, audits } = memoryStore();
  await createMcpKey(store, owner);
  const [key] = await store.list(WS);
  await revokeMcpKey(store, owner, key.id);
  for (const id of [key.id, "22222222-2222-4222-8222-222222222222", "not-a-uuid", ""]) {
    assert.deepEqual(await revokeMcpKey(store, owner, id), { ok: false, reason: "not_found", message: KEY_NOT_FOUND_MESSAGE });
  }
  assert.equal(audits.filter((a) => a.action === "mcp_key.revoke").length, 1);
});

test("staff cannot revoke a key and the store is not asked", async () => {
  let asked = 0;
  const store: McpKeyAdminStore = { list: async () => [], revoke: async () => (asked++, { revoked: true }) };
  assert.deepEqual(await revokeMcpKey(store, { ...owner, role: "staff" }, "22222222-2222-4222-8222-222222222222"), { ok: false, reason: "owner_only", message: PAGE_REFUSAL });
  assert.equal(asked, 0);
});

test("after a revoke the owner can create a new key; the revoked key stays revoked and the new one works", async () => {
  const { store } = memoryStore();
  const first = await createMcpKey(store, owner);
  assert.ok(first.ok);
  if (!first.ok) return;
  await revokeMcpKey(store, owner, (await store.list(WS))[0].id);
  const second = await createMcpKey(store, owner);
  assert.ok(second.ok);
  if (!second.ok) return;
  assert.equal(second.replaced, false, "a revoked key is not replaced, it is kept");
  assert.deepEqual(await checkMcpKey(store, first.key), { ok: false, reason: "revoked" });
  assert.deepEqual(await checkMcpKey(store, second.key), { ok: true, workspaceId: WS });
});

test("checkMcpKey: malformed keys are not looked up, and a store without `revoked` reports unknown", async () => {
  let lookups = 0;
  const store: McpKeyStore = { replace: async () => ({ replaced: false }), resolve: async () => (lookups++, null) };
  assert.deepEqual(await checkMcpKey(store, "nonsense"), { ok: false, reason: "unknown" });
  assert.deepEqual(await checkMcpKey(store, MCP_KEY_PREFIX + "x".repeat(500)), { ok: false, reason: "unknown" });
  assert.equal(lookups, 0);
  assert.deepEqual(await checkMcpKey(store, `${MCP_KEY_PREFIX}abc`), { ok: false, reason: "unknown" });
  assert.equal(lookups, 1);
});

test("the MCP_Server refuses a revoked key with the plain reason and opens no workspace scope (AC-R19.3)", async () => {
  const { store } = memoryStore();
  const made = await createMcpKey(store, owner);
  assert.ok(made.ok);
  if (!made.ok) return;
  const scopes: string[] = [];
  const server = createMcpServer({ keys: lookupOnlyKeys(store), scope: async (ws, fn) => (scopes.push(ws), fn(scopeFake)) });
  await revokeMcpKey(store, owner, (await store.list(WS))[0].id);
  assert.equal(REVOKED_KEY_MESSAGE, "This MCP key was revoked by the workspace owner. Ask them for a new key.");
  assert.deepEqual(await server.call(made.key, "today"), { ok: false, kind: "auth", message: REVOKED_KEY_MESSAGE });
  assert.deepEqual(await server.call(`${MCP_KEY_PREFIX}neverissued`, "today"), { ok: false, kind: "auth", message: BAD_KEY_MESSAGE });
  assert.deepEqual(scopes, []);
});

test("lookupOnlyKeys forwards the revoked check and still refuses replace", async () => {
  const hash = hashToken(`${MCP_KEY_PREFIX}abc`);
  const keys = lookupOnlyKeys({ resolve: async () => null, revoked: async (h) => h.equals(hash), replace: async () => ({ replaced: false }) });
  assert.equal(await keys.revoked?.(hash), true);
  await assert.rejects(keys.replace(WS, "x", hash), new RegExp(READ_ONLY_MESSAGE));
  assert.equal(lookupOnlyKeys({ resolve: async () => null, replace: async () => ({ replaced: false }) }).revoked, undefined);
});

type Call = { sql: string; params?: unknown[] };
function recordingClient(reply: (sql: string) => Record<string, unknown>[]) {
  const calls: Call[] = [];
  return { calls, client: { query: async (sql: string, params?: unknown[]) => (calls.push({ sql, params }), { rows: reply(sql) }) } };
}

test("the Postgres store revokes in one transaction: the UPDATE of the active row, then one masked audit row", async () => {
  const KEY_ID = "33333333-3333-4333-8333-333333333333";
  const { calls, client } = recordingClient((sql) =>
    sql.startsWith("UPDATE public_tokens") ? [{ id: KEY_ID }] : sql.startsWith("SELECT clock_offset_days") ? [{ clock_offset_days: 0 }] : [],
  );
  assert.deepEqual(await createPgMcpKeyStore(client).revoke(WS, "u1", KEY_ID), { revoked: true });
  const sqls = calls.map((c) => c.sql);
  assert.equal(sqls[0], "BEGIN");
  assert.equal(sqls.at(-1), "COMMIT");
  const update = calls.find((c) => c.sql.startsWith("UPDATE public_tokens"));
  assert.ok(update);
  assert.match(update.sql, /SET revoked_at = now\(\) WHERE id = \$2::uuid AND workspace_id = \$1::uuid AND kind = 'mcp_key' AND revoked_at IS NULL/);
  assert.deepEqual(update.params, [WS, KEY_ID]);
  const audit = calls.find((c) => c.sql.startsWith("INSERT INTO audit_log"));
  assert.ok(audit);
  assert.ok(audit.params?.includes("mcp_key.revoke"));
  assert.ok(audit.params?.includes("mcp_key"));
  assert.ok(audit.params?.includes(KEY_ID));
  assert.ok(sqls.indexOf(update.sql) < sqls.indexOf(audit.sql));
});

test("the Postgres store writes no audit row when no active key matched", async () => {
  const { calls, client } = recordingClient(() => []);
  assert.deepEqual(await createPgMcpKeyStore(client).revoke(WS, "u1", "33333333-3333-4333-8333-333333333333"), { revoked: false });
  assert.equal(calls.some((c) => c.sql.startsWith("INSERT INTO audit_log")), false);
});

test("the Postgres store replaces only the active key, lists active keys first, and asks the boolean-only lookup", async () => {
  const { calls, client } = recordingClient((sql) =>
    sql.startsWith("SELECT id, created_at") ? [{ id: "k1", created_at: new Date("2026-12-01T10:00:00Z"), revoked_at: null }, { id: "k0", created_at: "2026-11-30T10:00:00Z", revoked_at: "2026-11-30T12:00:00Z" }] : sql.startsWith("SELECT mcp_key_revoked") ? [{ revoked: true }] : [],
  );
  const store = createPgMcpKeyStore(client);
  await createMcpKey(store, owner);
  assert.match(calls.find((c) => c.sql.startsWith("DELETE FROM public_tokens"))?.sql ?? "", /AND revoked_at IS NULL RETURNING id$/);
  assert.deepEqual(await store.list(WS), [
    { id: "k1", createdAt: "2026-12-01T10:00:00.000Z", revokedAt: null },
    { id: "k0", createdAt: "2026-11-30T10:00:00.000Z", revokedAt: "2026-11-30T12:00:00.000Z" },
  ]);
  assert.match(calls.find((c) => c.sql.startsWith("SELECT id, created_at"))?.sql ?? "", /ORDER BY \(revoked_at IS NULL\) DESC, created_at DESC/);
  const hash = hashToken(`${MCP_KEY_PREFIX}abc`);
  assert.equal(await store.revoked?.(hash), true);
  const lookup = calls.find((c) => c.sql.startsWith("SELECT mcp_key_revoked"));
  assert.equal(lookup?.sql, "SELECT mcp_key_revoked($1::bytea) AS revoked");
  assert.deepEqual(lookup?.params, [hash], "only the hash is sent");
});

test("migration 0027 keeps revoked rows, lets the app set revoked_at only, and skips revoked rows when resolving", () => {
  const sql = readFileSync("db/migrations/0027_mcp_key_revoke.sql", "utf8").replace(/--[^\n]*/g, "");
  assert.match(sql, /ALTER TABLE public_tokens ADD COLUMN revoked_at timestamptz;/);
  assert.match(sql, /CHECK \(revoked_at IS NULL OR kind = 'mcp_key'\)/);
  assert.match(sql, /GRANT UPDATE \(revoked_at\) ON public_tokens TO ap_app;/);
  assert.doesNotMatch(sql, /GRANT UPDATE ON public_tokens/);
  assert.match(sql, /CREATE UNIQUE INDEX public_tokens_one_active_mcp_key ON public_tokens \(workspace_id\) WHERE kind = 'mcp_key' AND revoked_at IS NULL;/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION resolve_public_token\(p_token_hash bytea, p_kind text\)\s+RETURNS TABLE \(workspace_id uuid, target_id uuid\)[\s\S]*AND t\.revoked_at IS NULL/);
  assert.match(sql, /CREATE FUNCTION mcp_key_revoked\(p_token_hash bytea\)\s+RETURNS boolean/);
  assert.match(sql, /ALTER FUNCTION mcp_key_revoked\(bytea\) OWNER TO ap_definer;/);
  assert.match(sql, /REVOKE ALL ON FUNCTION mcp_key_revoked\(bytea\) FROM PUBLIC;/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION mcp_key_revoked\(bytea\) TO ap_app;/);
});

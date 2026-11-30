import { test } from "node:test";
import assert from "node:assert/strict";
import { MCP_KEY_PREFIX, createMcpKey, verifyMcpKey, type McpKeyStore } from "../../src/modules/mcp-key/index.ts";
import { createPgMcpKeyStore } from "../../src/modules/mcp-key/pg-store.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { PAGE_REFUSAL } from "../../src/platform/auth/roles.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const owner = { workspaceId: WS, role: "owner" as const, userId: "u1" };

/** In-memory store: one hash per workspace, like the partial unique index. */
function memoryStore() {
  const hashes = new Map<string, Buffer>();
  const audits: { ws: string; actor: string }[] = [];
  const store: McpKeyStore = {
    async replace(ws, actor, hash) {
      const replaced = hashes.has(ws);
      hashes.set(ws, hash);
      audits.push({ ws, actor });
      return { replaced };
    },
    async resolve(hash) {
      for (const [ws, h] of hashes) if (h.equals(hash)) return { workspaceId: ws };
      return null;
    },
  };
  return { store, hashes, audits };
}

test("the owner gets a key once and only its hash is stored", async () => {
  const { store, hashes } = memoryStore();
  const r = await createMcpKey(store, owner);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.ok(r.key.startsWith(MCP_KEY_PREFIX));
  assert.equal(r.replaced, false);
  assert.match(r.notice, /shown once/);
  const stored = hashes.get(WS)!;
  assert.deepEqual(stored, hashToken(r.key));
  assert.equal(stored.length, 32);
  assert.equal(stored.toString("utf8").includes(r.key), false);
  assert.equal(JSON.stringify(r).includes(stored.toString("hex")), false);
});

test("a new key replaces the previous one and the old key stops working", async () => {
  const { store, hashes } = memoryStore();
  const first = await createMcpKey(store, owner);
  const second = await createMcpKey(store, owner);
  assert.ok(first.ok && second.ok);
  if (!first.ok || !second.ok) return;
  assert.notEqual(first.key, second.key);
  assert.equal(second.replaced, true);
  assert.equal(hashes.size, 1);
  assert.equal(await verifyMcpKey(store, first.key), null);
  assert.deepEqual(await verifyMcpKey(store, second.key), { workspaceId: WS });
});

test("staff cannot create a key and nothing is stored", async () => {
  const { store, hashes, audits } = memoryStore();
  const r = await createMcpKey(store, { ...owner, role: "staff" });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.message, PAGE_REFUSAL);
  assert.equal(hashes.size, 0);
  assert.equal(audits.length, 0);
});

test("verify refuses a key without the prefix, an unknown key and an oversize value", async () => {
  const { store } = memoryStore();
  await createMcpKey(store, owner);
  assert.equal(await verifyMcpKey(store, "nonsense"), null);
  assert.equal(await verifyMcpKey(store, MCP_KEY_PREFIX + "x".repeat(10)), null);
  assert.equal(await verifyMcpKey(store, MCP_KEY_PREFIX + "x".repeat(500)), null);
});

test("the Postgres store replaces the key and writes one audit row without the key, in one transaction", async () => {
  const calls: { sql: string; params?: unknown[] }[] = [];
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params });
      if (sql.startsWith("DELETE FROM public_tokens")) return { rows: [{ id: "old" }] };
      if (sql.startsWith("SELECT clock_offset_days")) return { rows: [{ clock_offset_days: 0 }] };
      return { rows: [] };
    },
  };
  const r = await createMcpKey(createPgMcpKeyStore(client), owner);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.replaced, true);
  const sqls = calls.map((c) => c.sql);
  assert.equal(sqls[0], "BEGIN");
  assert.ok(sqls.findIndex((s) => s.startsWith("DELETE FROM public_tokens")) < sqls.findIndex((s) => s.startsWith("INSERT INTO public_tokens")));
  assert.equal(sqls.at(-1), "COMMIT");
  const audit = calls.find((c) => c.sql.startsWith("INSERT INTO audit_log"))!;
  assert.ok(audit.params!.includes("mcp_key.create"));
  const everything = JSON.stringify(calls.map((c) => c.params));
  assert.equal(everything.includes(r.key), false);
  const insert = calls.find((c) => c.sql.startsWith("INSERT INTO public_tokens"))!;
  assert.deepEqual(insert.params![1], hashToken(r.key));
});

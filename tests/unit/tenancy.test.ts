import { test } from "node:test";
import assert from "node:assert/strict";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";

const ws = "0190aaaa-bbbb-7ccc-8ddd-eeeeffff0001";

function fake() {
  const calls: { sql: string; params?: unknown[] }[] = [];
  return { calls, client: { query: async (sql: string, params?: unknown[]) => void calls.push({ sql, params }) } };
}

test("begins, sets app.workspace_id locally, runs fn, commits", async () => {
  const { calls, client } = fake();
  const out = await withWorkspace(client, ws, async (tx) => {
    await tx.query("SELECT 1");
    return 42;
  });
  assert.equal(out, 42);
  assert.deepEqual(calls.map((c) => c.sql), ["BEGIN", "SELECT set_config('app.workspace_id', $1, true)", "SELECT 1", "COMMIT"]);
  assert.deepEqual(calls[1].params, [ws]);
});

test("rolls back and rethrows when fn fails", async () => {
  const { calls, client } = fake();
  await assert.rejects(withWorkspace(client, ws, async () => { throw new Error("boom"); }), /boom/);
  assert.equal(calls.at(-1)?.sql, "ROLLBACK");
  assert.ok(!calls.some((c) => c.sql === "COMMIT"));
});

test("rejects a workspace id that is not a UUID before touching the client", async () => {
  const { calls, client } = fake();
  await assert.rejects(withWorkspace(client, "x'; DROP TABLE y", async () => 1));
  assert.equal(calls.length, 0);
});

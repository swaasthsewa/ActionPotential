// /api/health logic (AC-R32.1, AC-R32.2, AC-R27.2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkHealth } from "../../src/platform/health/index.ts";

test("database up gives 200 with web and database up", async () => {
  const r = await checkHealth({ pingDatabase: async () => {} });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { status: "ok", web: "up", database: "up" });
});

test("a failing ping gives 503 and the response never carries the error text", async () => {
  const seen: unknown[] = [];
  const r = await checkHealth({ pingDatabase: async () => { throw new Error("password authentication failed for postgres://u:secret@db"); }, onError: (e) => seen.push(e) });
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { status: "degraded", web: "up", database: "down" });
  assert.ok(!JSON.stringify(r).includes("secret"));
  assert.equal(seen.length, 1);
});

test("a ping that never answers times out as database down", async () => {
  const r = await checkHealth({ pingDatabase: () => new Promise<void>(() => {}), timeoutMs: 10 });
  assert.equal(r.status, 503);
  assert.equal(r.body.database, "down");
});

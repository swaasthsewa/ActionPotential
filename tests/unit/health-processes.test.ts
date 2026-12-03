// /api/health with the Worker and Scheduler (CR1-R54.1, CR-O02; AC-R32.1, AC-R32.2, AC-R27.2). The database-only contract is
// in health.test.ts and is unchanged: without `processes` the body has no worker or scheduler fields.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkHealth } from "../../src/platform/health/index.ts";

test("worker and scheduler are reported from their heartbeats; the HTTP status follows the database only", async () => {
  const r = await checkHealth({ pingDatabase: async () => {}, processes: async () => ({ worker: "up", scheduler: "up" }) });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { status: "ok", web: "up", database: "up", worker: "up", scheduler: "up" });
  const down = await checkHealth({ pingDatabase: async () => {}, processes: async () => ({ worker: "down", scheduler: "up" }) });
  assert.equal(down.status, 200, "a stopped Worker does not make the Web fail its own health check");
  assert.deepEqual(down.body, { status: "ok", web: "up", database: "up", worker: "down", scheduler: "up" });
});

test("with the database down no heartbeat is read and both are down", async () => {
  let asked = false;
  const r = await checkHealth({
    pingDatabase: async () => { throw new Error("connect ECONNREFUSED"); },
    processes: async () => { asked = true; return { worker: "up", scheduler: "up" }; },
  });
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { status: "degraded", web: "up", database: "down", worker: "down", scheduler: "down" });
  assert.equal(asked, false);
});

test("a failing or hanging heartbeat read reports both down, logs the error and never shows its text", async () => {
  const seen: unknown[] = [];
  const r = await checkHealth({
    pingDatabase: async () => {},
    processes: async () => { throw new Error("permission denied for table process_heartbeats at postgres://u:secret@db"); },
    onError: (e) => seen.push(e),
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { status: "ok", web: "up", database: "up", worker: "down", scheduler: "down" });
  assert.ok(!JSON.stringify(r).includes("secret"));
  assert.equal(seen.length, 1);
  const hung = await checkHealth({ pingDatabase: async () => {}, processes: () => new Promise(() => {}), timeoutMs: 10 });
  assert.deepEqual([hung.body.worker, hung.body.scheduler], ["down", "down"]);
});

test("the body carries only the five status fields: no instance, commit or time", async () => {
  // A store that returns more than the statuses: only up or down reaches the body.
  const extra = { worker: "up", scheduler: "down", instance: "host:1", commit: "abc" } as unknown as { worker: "up"; scheduler: "down" };
  const r = await checkHealth({ pingDatabase: async () => {}, processes: async () => extra });
  assert.deepEqual(Object.keys(r.body).sort(), ["database", "scheduler", "status", "web", "worker"]);
});

// CR-01 task 59.1 (CR1-R54.2): the Jobs tab view-model. Counts by kind and state, the age of the oldest pending job across
// kinds, and the failures of the last 24 hours by error code only: a value that is not an error code never shows as text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FAILURES_EMPTY, jobsView, KINDS_EMPTY, NO_PENDING, OTHER_CODE } from "../../src/views/ops-jobs.ts";
import type { OpsJobStat } from "../../src/ops/pg-store.ts";

const stat = (kind: string, state: OpsJobStat["state"], count: number, oldestAgeSeconds = 0, failures24h: Record<string, number> = {}): OpsJobStat => ({
  kind,
  state,
  count,
  oldestAgeSeconds,
  failures24h,
});

test("counts per kind and state, totals and the oldest pending job", () => {
  const v = jobsView([
    stat("import_whatsapp", "queued", 3, 240),
    stat("import_whatsapp", "done", 1200, 86_400 * 9),
    stat("demo_cleanup", "queued", 1, 7_500),
    stat("demo_cleanup", "running", 1, 30),
    stat("capture_voice", "failed", 2, 3600, { TypeError: 1, lease_expired: 1 }),
  ]);
  assert.deepEqual(
    v.kinds.map((k) => [k.kind, k.counts.queued, k.counts.running, k.counts.done, k.counts.failed, k.oldestPending]),
    [
      ["capture_voice", "0", "0", "0", "2", "None pending"],
      ["demo_cleanup", "1", "1", "0", "0", "2 hours 5 minutes"],
      ["import_whatsapp", "3", "0", "1,200", "0", "4 minutes"],
    ],
  );
  assert.deepEqual(v.totals, { queued: "4", running: "1", done: "1,200", failed: "2" });
  assert.equal(v.oldestPending, "2 hours 5 minutes");
  assert.equal(v.oldestPendingKind, "demo_cleanup");
  assert.equal(v.kindsEmpty, null);
});

test("failures of the last 24 hours by kind and error code, most first; never an error text", () => {
  const leak = "could not send to asha@example.com";
  const v = jobsView([
    stat("a_kind", "failed", 9, 10, { pg_42501: 2, TypeError: 5, [leak]: 1 }),
    stat("b_kind", "failed", 1, 10, { TypeError: 1, zero: 0 }),
    // Only the failed state carries failures.
    stat("c_kind", "done", 1, 10, { TypeError: 4 }),
  ]);
  assert.deepEqual(
    v.failures.map((f) => [f.kind, f.code, f.count]),
    [
      ["a_kind", "TypeError", "5"],
      ["a_kind", "pg_42501", "2"],
      ["a_kind", OTHER_CODE, "1"],
      ["b_kind", "TypeError", "1"],
    ],
  );
  assert.equal(v.failuresTotal, "9");
  assert.ok(!JSON.stringify(v).includes("example.com"));
});

test("empty states in words", () => {
  const v = jobsView([]);
  assert.equal(v.kindsEmpty, KINDS_EMPTY);
  assert.equal(v.failuresEmpty, FAILURES_EMPTY);
  assert.equal(v.oldestPending, NO_PENDING);
  assert.equal(v.oldestPendingKind, null);
  // A queued row with no jobs is not pending.
  assert.equal(jobsView([stat("x", "queued", 0, 500)]).oldestPending, NO_PENDING);
});

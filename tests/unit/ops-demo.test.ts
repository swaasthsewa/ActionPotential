// CR-01 task 59.1 (CR1-R54.4, CR1-R53.5, CR1-P12): the Demo copies tab. The figures in words, the fixed notice and error
// texts (an unknown code shows nothing), and "Run demo purge now": one queueDemoPurge call for the signed-in operator, then a
// 303 back to the tab with a fixed code; a missing workspace and any other failure each get their own code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEMO_PURGE_ERRORS, DEMO_PURGE_NOTICES, demoErrorText, demoNoticeText, demoView } from "../../src/views/ops-demo.ts";
import { DEMO_COPIES_PATH, handleDemoPurge } from "../../src/ops/demo-purge.ts";

test("demoView: count, oldest age and size in words", () => {
  assert.deepEqual(demoView({ count: 3, oldestAgeSeconds: 5 * 3600 + 120, bytes: 3 * 1024 * 1024 }), {
    count: "3",
    oldest: "5 hours 2 minutes",
    size: "3 MB",
    sentence: "There are 3 demo copies. The oldest was made 5 hours 2 minutes ago, and together they take 3 MB in the database.",
  });
  assert.match(demoView({ count: 1, oldestAgeSeconds: 60, bytes: 10 }).sentence, /^There is 1 demo copy\. /);
  assert.deepEqual(demoView({ count: 0, oldestAgeSeconds: null, bytes: 0 }), { count: "0", oldest: "No demo copies", size: "0 bytes", sentence: "There are no demo copies right now." });
});

test("notice and error codes map to fixed text; anything else shows nothing", () => {
  assert.equal(demoNoticeText("purge_queued"), DEMO_PURGE_NOTICES.purge_queued);
  assert.equal(demoErrorText("purge_failed"), DEMO_PURGE_ERRORS.purge_failed);
  assert.equal(demoErrorText("no_workspace"), DEMO_PURGE_ERRORS.no_workspace);
  for (const bad of [undefined, "", "toString", "__proto__", "<b>hi</b>"]) {
    assert.equal(demoNoticeText(bad), null, String(bad));
    assert.equal(demoErrorText(bad), null, String(bad));
  }
  for (const t of [...Object.values(DEMO_PURGE_NOTICES), ...Object.values(DEMO_PURGE_ERRORS)]) assert.ok(!t.includes("!"));
});

const OPERATOR = "0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b";

test("handleDemoPurge queues once for the operator and answers 303 with the notice", async () => {
  const calls: string[] = [];
  const logged: string[] = [];
  const r = await handleDemoPurge(
    {
      store: async () => ({
        queueDemoPurge: async (id: string) => {
          calls.push(id);
          return "job-1";
        },
      }),
      logFailure: (w) => logged.push(w),
    },
    OPERATOR,
  );
  assert.deepEqual(r, { status: 303, location: `${DEMO_COPIES_PATH}?notice=purge_queued`, setCookies: [] });
  assert.deepEqual(calls, [OPERATOR]);
  assert.equal(logged.length, 0);
});

test("handleDemoPurge: no workspace to run the job in, and any other failure, each answer a fixed error", async () => {
  const logged: string[] = [];
  const failing = (e: unknown) => ({
    store: async () => ({
      queueDemoPurge: async () => {
        throw e;
      },
    }),
    logFailure: (w: string) => logged.push(w),
  });
  const noWs = Object.assign(new Error("there is no workspace to run the demo purge job in"), { code: "P0002" });
  assert.deepEqual(await handleDemoPurge(failing(noWs), OPERATOR), { status: 303, location: `${DEMO_COPIES_PATH}?error=no_workspace`, setCookies: [] });
  assert.equal(logged.length, 0);
  const denied = Object.assign(new Error("not an active operator"), { code: "42501" });
  assert.deepEqual(await handleDemoPurge(failing(denied), OPERATOR), { status: 303, location: `${DEMO_COPIES_PATH}?error=purge_failed`, setCookies: [] });
  // A pool that cannot connect is a failure like any other.
  const r = await handleDemoPurge(
    {
      store: async () => {
        throw new Error("connect ECONNREFUSED");
      },
      logFailure: (w) => logged.push(w),
    },
    OPERATOR,
  );
  assert.deepEqual(r, { status: 303, location: `${DEMO_COPIES_PATH}?error=purge_failed`, setCookies: [] });
  assert.deepEqual(logged, ["/api/ops/demo-purge", "/api/ops/demo-purge"]);
});

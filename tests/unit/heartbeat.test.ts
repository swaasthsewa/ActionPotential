// Process heartbeats, pure core (CR1-R54.1, CR-O02): the 90-second rule, the 30-second loop on the Clock, the throttled Web
// beat and the instance id. The Postgres side is in heartbeat-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_STALE_MS,
  INSTANCE_ID,
  beatOnce,
  instanceId,
  processStatus,
  readStatuses,
  runHeartbeat,
  throttledBeat,
  type Heartbeat,
} from "../../src/platform/heartbeat/index.ts";

const T0 = new Date("2026-12-01T09:00:00.000Z");
const at = (ms: number): Date => new Date(T0.getTime() + ms);

test("a process is up while its newest heartbeat is under 90 seconds old, and down from 90 seconds", () => {
  assert.equal(HEARTBEAT_INTERVAL_MS, 30_000);
  assert.equal(HEARTBEAT_STALE_MS, 90_000);
  assert.equal(processStatus(T0, at(0)), "up");
  assert.equal(processStatus(T0, at(89_999)), "up");
  assert.equal(processStatus(T0, at(90_000)), "down");
  assert.equal(processStatus(T0, at(3_600_000)), "down");
  assert.equal(processStatus(undefined, at(0)), "down", "no heartbeat at all");
  assert.equal(processStatus(at(5_000), at(0)), "up", "a heartbeat slightly ahead (clock skew) is fresh");
});

test("readStatuses answers for each named process from the newest heartbeats", async () => {
  const store = { newest: async () => ({ worker: at(0), web: at(0) }) };
  assert.deepEqual(await readStatuses(store, ["worker", "scheduler"], at(60_000)), { worker: "up", scheduler: "down" });
  assert.deepEqual(await readStatuses(store, ["worker", "scheduler"], at(90_000)), { worker: "down", scheduler: "down" });
});

test("the loop beats every process at once, then every 30 seconds on the Clock, keeping the instance's start", async () => {
  const beats: Heartbeat[] = [];
  const controller = new AbortController();
  let clock = 0;
  const sleeps: number[] = [];
  await runHeartbeat({
    store: { beat: async (h) => void beats.push(h) },
    processes: ["worker", "scheduler"],
    instance: "host-1:abc",
    commit: "32bde8a885d9",
    now: () => at(clock),
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
      if (sleeps.length === 3) controller.abort();
    },
    signal: controller.signal,
  });
  assert.deepEqual(sleeps, [30_000, 30_000, 30_000]);
  assert.deepEqual(
    beats.map((b) => [b.process, b.at.toISOString()]),
    [
      ["worker", "2026-12-01T09:00:00.000Z"],
      ["scheduler", "2026-12-01T09:00:00.000Z"],
      ["worker", "2026-12-01T09:00:30.000Z"],
      ["scheduler", "2026-12-01T09:00:30.000Z"],
      ["worker", "2026-12-01T09:01:00.000Z"],
      ["scheduler", "2026-12-01T09:01:00.000Z"],
    ],
  );
  for (const b of beats) {
    assert.equal(b.startedAt.toISOString(), T0.toISOString());
    assert.equal(b.instance, "host-1:abc");
    assert.equal(b.commit, "32bde8a885d9");
  }
});

test("a failed beat is reported and the loop carries on", async () => {
  const errors: unknown[] = [];
  const controller = new AbortController();
  let calls = 0;
  let sleeps = 0;
  await runHeartbeat({
    store: {
      beat: async () => {
        calls++;
        if (calls === 1) throw new Error("connection refused");
      },
    },
    processes: ["worker"],
    instance: "h:1",
    commit: "unknown",
    now: () => T0,
    sleep: async () => {
      if (++sleeps === 2) controller.abort();
    },
    signal: controller.signal,
    onError: (e) => errors.push(e),
  });
  assert.equal(calls, 2);
  assert.equal(errors.length, 1);
});

test("a clock stepped back before the start beats at the start, so at is never before started_at", async () => {
  const beats: Heartbeat[] = [];
  await beatOnce({ store: { beat: async (h) => void beats.push(h) }, processes: ["web"], instance: "h:1", commit: "c" }, at(10_000), at(0));
  assert.equal(beats[0]?.at.toISOString(), at(10_000).toISOString());
});

test("the Web beat from /api/health writes at most once per interval, whatever the traffic", async () => {
  const beats: Heartbeat[] = [];
  let clock = 0;
  const beat = throttledBeat({ store: { beat: async (h) => void beats.push(h) }, process: "web", instance: "web-1:x", commit: "c1", now: () => at(clock), minIntervalMs: 20_000 });
  for (const t of [0, 1_000, 19_999, 20_000, 25_000, 30_000, 40_000, 70_000]) {
    clock = t;
    await beat();
  }
  assert.deepEqual(beats.map((b) => b.at.getTime() - T0.getTime()), [0, 20_000, 40_000, 70_000]);
  assert.ok(beats.every((b) => b.process === "web" && b.startedAt.getTime() === T0.getTime()));
  // Calls that overlap a write in flight do not start another write.
  let release: () => void = () => undefined;
  const slow = throttledBeat({
    store: { beat: () => new Promise<void>((r) => (release = r)) },
    process: "web",
    instance: "web-1:y",
    commit: "c1",
    now: () => T0,
    minIntervalMs: 0,
  });
  const first = slow();
  await slow();
  release();
  await first;
});

test("a failed Web beat is retried at the next interval, not at the next request", async () => {
  let clock = 0;
  let calls = 0;
  const beat = throttledBeat({
    store: { beat: async () => { calls++; throw new Error("down"); } },
    process: "web",
    instance: "web-1:z",
    commit: "c1",
    now: () => at(clock),
    minIntervalMs: 20_000,
  });
  await assert.rejects(beat());
  clock = 5_000;
  await beat();
  assert.equal(calls, 1);
  clock = 20_000;
  await assert.rejects(beat());
  assert.equal(calls, 2);
});

test("instanceId gives one valid id per process start from the host name and a random part", () => {
  const id = instanceId("3f2a1b0c9d8e", "0b7c2a4e-1f3d-4c5b-9a8e-7d6c5b4a3f21");
  assert.equal(id, "3f2a1b0c9d8e:0b7c2a4e1f3d4c5b");
  assert.match(instanceId("my host/name", "abc"), INSTANCE_ID);
  assert.equal(instanceId("", "abc"), "host:abc");
  assert.equal(instanceId("-.-", "abc"), "host:abc");
  assert.ok(instanceId("h".repeat(300), "abc").length <= 128);
  assert.notEqual(instanceId("h", "a1"), instanceId("h", "b2"));
});

// CR-01 task 59.1 (CR1-R54.1, CR-O02): the Health tab view-model. Interval maths of the 24-hour uptime (clipping to the
// window, merging overlaps, gaps as downtime, the live span reaching now), "Not measured yet" without rows, the newest
// heartbeat per process with the 90-second rule, the database status and the deploy commits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { clipIntervals, coveredMs, healthView, mergeIntervals, NOT_MEASURED, percentText, uptimeOf, uptimeWords, UPTIME_WINDOW_MS } from "../../src/views/ops-health.ts";
import type { OpsHeartbeat } from "../../src/ops/pg-store.ts";

const NOW = new Date("2026-12-03T12:00:00.000Z");
const H = 3_600_000;
const at = (msBeforeNow: number): Date => new Date(NOW.getTime() - msBeforeNow);
const beat = (process: OpsHeartbeat["process"], instance: string, startedBefore: number, atBefore: number, commit = "abc1234"): OpsHeartbeat => ({
  process,
  instance,
  startedAt: at(startedBefore),
  at: at(atBefore),
  commit,
});

test("clipIntervals cuts spans to the window and drops those outside, empty or reversed", () => {
  assert.deepEqual(clipIntervals([[0, 10], [5, 15], [20, 30], [12, 12], [9, 3]], 5, 25), [[5, 10], [5, 15], [20, 25]]);
  assert.deepEqual(clipIntervals([[0, 4]], 5, 25), []);
});

test("mergeIntervals joins overlapping and touching spans, in order", () => {
  assert.deepEqual(mergeIntervals([[20, 30], [0, 10], [5, 12], [12, 15], [40, 41]]), [[0, 15], [20, 30], [40, 41]]);
  assert.deepEqual(mergeIntervals([[0, 100], [10, 20]]), [[0, 100]]);
  assert.deepEqual(mergeIntervals([]), []);
});

test("coveredMs adds the merged spans inside the window: overlaps count once, gaps not at all", () => {
  // Two overlapping runs [0, 50] and [40, 70], then a gap, then [80, 120] clipped at 100.
  assert.equal(coveredMs([[0, 50], [40, 70], [80, 120]], 0, 100), 90);
  assert.equal(coveredMs([[-50, 10]], 0, 100), 10);
});

test("uptime: no rows reads Not measured yet", () => {
  const u = uptimeOf([], NOW);
  assert.equal(u.upMs, null);
  assert.deepEqual(uptimeWords(u), { value: NOT_MEASURED, detail: "No heartbeat in the last 24 hours." });
});

test("uptime: a run that started before the window and is beating now is up for the whole 24 hours", () => {
  const u = uptimeOf([beat("worker", "a", 30 * H, 10_000)], NOW);
  assert.equal(u.upMs, UPTIME_WINDOW_MS);
  assert.equal(u.downSpans, 0);
  assert.deepEqual(uptimeWords(u), { value: "100%", detail: "Up for the whole 24 hours." });
});

test("uptime: a gap between two runs is downtime; an overlap during a deploy counts once", () => {
  const rows = [
    beat("web", "old", 30 * H, 10 * H), // up to 10 h ago
    beat("web", "new", 8 * H, 5_000), // from 8 h ago, beating now: a 2-hour gap
    beat("web", "side", 6 * H, 5 * H), // overlaps "new"
  ];
  const u = uptimeOf(rows, NOW);
  assert.equal(u.upMs, 22 * H);
  assert.equal(u.downSpans, 1);
  assert.deepEqual(uptimeWords(u), { value: "91.6%", detail: "Up for 22 hours of the last 24 hours; down for 2 hours in 1 stretch." });
});

test("uptime: a process that stopped is down from its last heartbeat to now; time before its first run is down too", () => {
  const u = uptimeOf([beat("scheduler", "a", 6 * H, 2 * H)], NOW);
  assert.equal(u.upMs, 4 * H);
  assert.equal(u.downSpans, 2);
  assert.equal(uptimeWords(u).value, "16.6%");
});

test("uptime: the newest span reaches now only while it is under 90 seconds old", () => {
  assert.equal(uptimeOf([beat("worker", "a", 1 * H, 89_000)], NOW).upMs, 1 * H);
  assert.equal(uptimeOf([beat("worker", "a", 1 * H, 90_000)], NOW).upMs, 1 * H - 90_000);
});

test("percentText rounds down, so only a full window reads 100%", () => {
  assert.equal(percentText(999_999, 1_000_000), "99.9%");
  assert.equal(percentText(1, 1), "100%");
  assert.equal(percentText(0, 0), "0%");
  assert.equal(percentText(5, 10), "50%");
});

test("healthView: newest heartbeat per process, up under 90 seconds, age in words, instance and commit", () => {
  const v = healthView(
    [beat("web", "web-1:aa", 2 * H, 12_000, "c0ffee1"), beat("web", "web-0:bb", 5 * H, 2 * H, "0ld0001"), beat("worker", "w-1:cc", 1 * H, 120_000, "c0ffee1")],
    "c0ffee1",
    NOW,
  );
  const [web, worker, scheduler] = v.processes;
  assert.deepEqual([web.label, web.status, web.statusText, web.age, web.instance, web.commit], ["Web", "up", "Up", "12 seconds ago", "web-1:aa", "c0ffee1"]);
  assert.deepEqual([worker.status, worker.age], ["down", "2 minutes ago"]);
  assert.deepEqual([scheduler.status, scheduler.age, scheduler.instance, scheduler.uptime], ["down", "No heartbeat in the last 24 hours", "None", NOT_MEASURED]);
  assert.equal(v.sentence, "Worker and Scheduler are down: no heartbeat in the last 90 seconds.");
  assert.equal(v.database.up, true);
  assert.equal(v.appCommit, "c0ffee1");
  assert.deepEqual(
    v.commits.map((c) => [c.commit, c.processes]),
    [
      ["c0ffee1", "Web and Worker"],
      ["0ld0001", "Web"],
    ],
  );
  assert.equal(v.commitMismatch, null);
});

test("healthView: all up, and running processes on different commits are called out", () => {
  const v = healthView([beat("web", "a", H, 1000, "aaa1111"), beat("worker", "b", H, 1000, "bbb2222"), beat("scheduler", "b", H, 1000, "bbb2222")], "aaa1111", NOW);
  assert.equal(v.sentence, "The Web, Worker and Scheduler are all up.");
  assert.match(v.commitMismatch ?? "", /different commits \(aaa1111, bbb2222\)/);
});

test("healthView: a failed database read says so and claims no status", () => {
  const v = healthView(null, "unknown", NOW);
  assert.equal(v.database.up, false);
  assert.match(v.database.text, /^Not reachable/);
  assert.ok(v.processes.every((p) => p.statusText === "Unknown" && p.uptime === "Unknown"));
  assert.equal(v.commitsEmpty, "The commits could not be read.");
});

test("healthView: no rows at all says every process is down and no commit was reported", () => {
  const v = healthView([], "unknown", NOW);
  assert.match(v.sentence, /all down/);
  assert.equal(v.commitsEmpty, "No process has reported a commit in the last 24 hours.");
  assert.ok(!/!/.test(JSON.stringify(v)));
});

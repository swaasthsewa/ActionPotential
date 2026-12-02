// Unstitch and the gate test, the pure parts (CR-01 tasks 24.1 and 25.3): CR1-R34a.1, CR1-R34a.2, CR1-R33.5, AC-R8.3.
// The route conventions of src/views/stage-move.ts: a fixed allow-list for `back`, fixed error codes mapped to fixed text.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MERGE_HISTORY_LIMIT,
  UNSTITCHED_NOTICE,
  UNSTITCH_ERRORS,
  mergeHistoryRows,
  mergeUndoBlock,
  unstitchAction,
  unstitchBack,
  unstitchErrorMessage,
  unstitchedNotice,
  type MergeSnapshotRecord,
  type UnstitchResult,
} from "../../src/views/unstitch.ts";
import { GATE_TEST_ERRORS, GATE_TEST_NOTICES, NOT_DEMO_TEXT, gateTestAction, gateTestErrorMessage, gateTestNotice, type GateTestDeps } from "../../src/views/gate-test.ts";
import { toMergeRecord } from "../../src/views/unstitch-store.ts";

const P = "01936a1e-0000-7000-8000-000000000001";
const M = "01936a1e-0000-5000-8000-0000000000e1";

const rec = (over: Partial<MergeSnapshotRecord> = {}): MergeSnapshotRecord => ({
  id: M, domainId: "merge_p_b", seq: 1, rule: "shared_email", value: "asha@example.com", status: "applied", at: "2026-11-04T00:00:00.000Z",
  survivorUuid: P, mergedUuid: "01936a1e-0000-5000-8000-0000000000b1", survivorDomainId: "p_a", mergedDomainId: "p_b", survivorName: "Asha Rao", mergedName: "Asha R", ...over,
});

test("back is /review or a /people/<uuid> path exactly; anything else is the person's own page", () => {
  assert.equal(unstitchBack("/review", P), "/review");
  assert.equal(unstitchBack(`/people/${P.toUpperCase()}`, P), `/people/${P}`);
  for (const bad of ["https://evil.example.com/review", "//evil.example.com", "/review?x=1", "/people/abc", `/people/${P}#x`, "/pipeline", 7, undefined, "x".repeat(300)]) {
    assert.equal(unstitchBack(bad, P), `/people/${P}`, String(bad));
  }
});

test("an undo answers with ?unstitched=1, and each refusal with a fixed code", async () => {
  const calls: [string, string][] = [];
  const deps = (r: UnstitchResult | Error) => ({
    unstitch: async (personId: string, mergeId: string) => {
      calls.push([personId, mergeId]);
      if (r instanceof Error) throw r;
      return r;
    },
  });
  assert.deepEqual(await unstitchAction(deps({ ok: true }), P, { mergeId: M.toUpperCase(), back: "/review" }), { location: "/review?unstitched=1" });
  assert.deepEqual(calls.at(-1), [P, M], "ids are passed lowercased");
  assert.deepEqual(await unstitchAction(deps({ ok: false, code: "later" }), P, { mergeId: M }), { location: `/people/${P}?error=unstitch_later`, error: UNSTITCH_ERRORS.unstitch_later });
  assert.equal((await unstitchAction(deps({ ok: false, code: "gone" }), P, { mergeId: M })).location, `/people/${P}?error=unstitch_gone`);
  assert.equal((await unstitchAction(deps({ ok: false, code: "done" }), P, { mergeId: M })).location, `/people/${P}?error=unstitch_done`);
  assert.equal((await unstitchAction(deps(new Error("db down")), P, { mergeId: M })).location, `/people/${P}?error=unstitch_unavailable`);
  const before = calls.length;
  for (const bad of [undefined, "", "merge_p_b", 42]) assert.equal((await unstitchAction(deps({ ok: true }), P, { mergeId: bad })).location, `/people/${P}?error=unstitch_bad`);
  assert.equal(calls.length, before, "a bad form reaches no store");
});

test("refusal and notice texts come from fixed tables, never from the URL", () => {
  assert.equal(unstitchErrorMessage("unstitch_later"), UNSTITCH_ERRORS.unstitch_later);
  assert.equal(unstitchErrorMessage("constructor"), null);
  assert.equal(unstitchErrorMessage("Your account is locked"), null);
  assert.equal(unstitchedNotice("1"), UNSTITCHED_NOTICE);
  assert.equal(unstitchedNotice("yes"), null);
  for (const t of Object.values(UNSTITCH_ERRORS)) assert.ok(!t.includes("!"));
});

test("an undo is blocked by a later merge that changed either person, as undoMerge requires", () => {
  const first = rec();
  const later = rec({ id: "01936a1e-0000-5000-8000-0000000000e2", domainId: "merge_p_c", seq: 2, survivorDomainId: "p_a", mergedDomainId: "p_c", mergedName: "A. Rao" });
  const unrelated = rec({ id: "01936a1e-0000-5000-8000-0000000000e3", domainId: "merge_p_z", seq: 3, survivorDomainId: "p_y", mergedDomainId: "p_z" });
  assert.equal(mergeUndoBlock(first, [first, unrelated]), null);
  assert.equal(mergeUndoBlock(first, [first, later]), "Undo the later merge with A. Rao first: it changed one of these people after this merge.");
  assert.equal(mergeUndoBlock(later, [first, later]), null);
  assert.equal(mergeUndoBlock(rec({ status: "undone" }), []), "This merge was already undone.");
  assert.equal(mergeUndoBlock(first, [first, { ...later, status: "undone" }]), null, "an undone later merge no longer blocks");
});

test("the Review page's Merged history lists applied merges, newest first, with the survivor to post to (CR1-R34a.2)", () => {
  const rows = mergeHistoryRows([rec(), rec({ id: "x2", seq: 2, rule: "reviewed", value: "prop_same_name", domainId: "m2", mergedDomainId: "p_d" }), rec({ id: "x3", seq: 3, status: "undone" })]);
  assert.deepEqual(rows.map((r) => [r.id, r.personId, r.value]), [["x2", P, null], [M, P, "asha@example.com"]]);
  assert.equal(rows[0]!.sentence, "Joined by a reviewer from a possible duplicate.");
  assert.equal(rows[1]!.title, "Asha Rao and Asha R");
  assert.equal(rows[1]!.at, "2026-11-04");
  const many = Array.from({ length: MERGE_HISTORY_LIMIT + 5 }, (_, i) => rec({ id: `m${i}`, seq: i, survivorDomainId: `s${i}`, mergedDomainId: `d${i}` }));
  assert.equal(mergeHistoryRows(many).length, MERGE_HISTORY_LIMIT);
});

test("a merges row becomes a record from its snapshot; a broken snapshot is skipped", () => {
  const snapshot = { id: "merge_p_b", seq: 4, survivorId: "p_a", mergedId: "p_b", rule: "shared_phone", value: "+919999901001", status: "applied", at: "2026-11-01T00:00:00.000Z", snapshot: { survivor: { name: "Asha" }, merged: { name: null } } };
  const r = toMergeRecord({ id: M.toUpperCase(), status: "applied", rule: "shared_phone", snapshot: JSON.stringify(snapshot), created_at: new Date("2026-11-01T00:00:00Z"), survivor_person_id: P, merged_person_id: "01936a1e-0000-5000-8000-0000000000b1" });
  assert.deepEqual(r && [r.id, r.domainId, r.seq, r.rule, r.survivorName, r.mergedName], [M, "merge_p_b", 4, "shared_phone", "Asha", null]);
  assert.equal(toMergeRecord({ id: M, snapshot: "{not json" }), null);
  assert.equal(toMergeRecord({ id: M, snapshot: { id: 1 } }), null);
});

// ---------- the gate test (CR1-R33.5) ----------

function gateDeps(demo: boolean, block: "done" | "nothing" = "done", restore: "done" | "open" | "no_contact" = "done") {
  const log: string[] = [];
  const deps: GateTestDeps = {
    isDemo: async () => demo,
    block: async (p) => (log.push(`block ${p}`), block),
    restore: async (p) => (log.push(`restore ${p}`), restore),
  };
  return { deps, log };
}

test("outside a demo copy the gate test answers 403 and changes nothing", async () => {
  const { deps, log } = gateDeps(false);
  assert.deepEqual(await gateTestAction(deps, { personId: P, action: "block" }), { status: 403, body: NOT_DEMO_TEXT });
  assert.deepEqual(log, []);
});

test("in a demo copy, block and restore go back to the person with a fixed notice or code", async () => {
  const ok = gateDeps(true);
  assert.deepEqual(await gateTestAction(ok.deps, { personId: P.toUpperCase(), action: "block" }), { status: 303, location: `/people/${P}?gate=blocked` });
  assert.deepEqual(await gateTestAction(ok.deps, { personId: P, action: "restore" }), { status: 303, location: `/people/${P}?gate=restored` });
  assert.deepEqual(ok.log, [`block ${P}`, `restore ${P}`]);
  assert.deepEqual(await gateTestAction(gateDeps(true, "nothing").deps, { personId: P, action: "block" }), { status: 303, location: `/people/${P}?error=gate_nothing` });
  assert.deepEqual(await gateTestAction(gateDeps(true, "done", "open").deps, { personId: P, action: "restore" }), { status: 303, location: `/people/${P}?error=gate_open` });
  assert.deepEqual(await gateTestAction(gateDeps(true, "done", "no_contact").deps, { personId: P, action: "restore" }), { status: 303, location: `/people/${P}?error=gate_no_contact` });
  assert.deepEqual(await gateTestAction(gateDeps(true).deps, { personId: P, action: "erase" }), { status: 303, location: `/people/${P}?error=gate_bad` });
  assert.deepEqual(await gateTestAction(gateDeps(true).deps, { personId: "nope", action: "block" }), { status: 303, location: "/people" });
  const failing: GateTestDeps = { isDemo: async () => true, block: async () => Promise.reject(new Error("x")), restore: async () => "done" };
  assert.deepEqual(await gateTestAction(failing, { personId: P, action: "block" }), { status: 303, location: `/people/${P}?error=gate_unavailable` });
});

test("gate test texts come from fixed tables", () => {
  assert.equal(gateTestErrorMessage("gate_open"), GATE_TEST_ERRORS.gate_open);
  assert.equal(gateTestErrorMessage("toString"), null);
  assert.equal(gateTestNotice("blocked"), GATE_TEST_NOTICES.blocked);
  assert.equal(gateTestNotice("restored"), GATE_TEST_NOTICES.restored);
  assert.equal(gateTestNotice("hacked"), null);
});

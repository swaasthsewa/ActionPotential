// The move and Outcome route actions (tasks 19.3 and 20.2): form parsing, the back-path allow-list and the fixed error and
// notice texts. CR1-R31.4, CR1-R32.3. The routes themselves are covered by tests/e2e/stages-outcomes.spec.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_MOVE_BACK,
  moveAction,
  moveErrorMessage,
  movedNotice,
  MOVE_ERRORS,
  safeBack,
  withQuery,
  type MoveActionDeps,
} from "../../src/views/stage-move.ts";
import { outcomeAction, outcomeErrorMessage, outcomeNoticeMessage, OUTCOME_ERRORS, type OutcomeActionDeps } from "../../src/views/outcome.ts";
import type { DealStage } from "../../src/modules/pipeline/board.ts";
import type { MoveResult } from "../../src/modules/pipeline/pg-store.ts";
import type { OutcomeResult } from "../../src/modules/outcomes/pg-store.ts";
import type { Outcome, OutcomeFields } from "../../src/modules/outcomes/index.ts";
import { checkText } from "../../scripts/check-copy.ts";

const DEAL = "0190a0b0-0000-7000-8000-000000000001";
const PERSON = "0190a0b0-0000-7000-8000-000000000002";

test("safeBack keeps allow-listed same-site paths with their filters and refuses everything else", () => {
  const ok: [string, string][] = [
    ["/pipeline", "/pipeline"],
    ["/pipeline?stage=quoted&chip=consent_valid&q=desk", "/pipeline?stage=quoted&chip=consent_valid&q=desk"],
    ["/pipeline?moved=won&deal=x&error=no_basis&q=a", "/pipeline?q=a"],
    ["/", "/"],
    ["/revival", "/revival"],
    ["/people", "/people"],
    [`/people/${PERSON}`, `/people/${PERSON}`],
    ["/pipeline/../people", "/people"],
  ];
  for (const [v, want] of ok) assert.equal(safeBack(v), want, v);
  const refused: unknown[] = [
    undefined,
    "",
    "pipeline",
    "//evil.example.com/pipeline",
    "/\\evil.example.com",
    "https://evil.example.com/pipeline",
    "javascript:alert(1)",
    "/settings",
    "/people/not-a-uuid",
    "/pipeline#x",
    "/pipe line",
    `/pipeline?q=${"a".repeat(500)}`,
    "/api/opportunities/x/move",
    42,
  ];
  for (const v of refused) assert.equal(safeBack(v), DEFAULT_MOVE_BACK, String(v));
});

test("withQuery adds values to the back path", () => {
  assert.equal(withQuery("/pipeline", { moved: "won" }), "/pipeline?moved=won");
  assert.equal(withQuery("/pipeline?q=desk", { error: "no_basis" }), "/pipeline?q=desk&error=no_basis");
});

const moveDeps = (result: MoveResult | Error, calls: [string, DealStage][] = []): MoveActionDeps => ({
  move: async (id, to) => {
    calls.push([id, to]);
    if (result instanceof Error) throw result;
    return result;
  },
});

test("moveAction answers ?moved=<stage>&deal=<id> on the back path", async () => {
  const calls: [string, DealStage][] = [];
  const r = await moveAction(moveDeps({ ok: true, opportunityId: DEAL, personId: PERSON, personName: "Kabir Mehta", from: "quoted", to: "won" }, calls), DEAL, {
    to: "won",
    back: "/pipeline?chip=consent_valid",
  });
  assert.deepEqual(r, { location: `/pipeline?chip=consent_valid&moved=won&deal=${DEAL}` });
  assert.deepEqual(calls, [[DEAL, "won"]]);
});

test("moveAction maps every refusal to its fixed code and text, and never calls the store for a bad stage", async () => {
  const calls: [string, DealStage][] = [];
  assert.deepEqual(await moveAction(moveDeps({ ok: false, code: "no_basis" }, calls), DEAL, { to: "quoted" }), {
    location: "/pipeline?error=no_basis",
    error: "There is no valid basis to work this deal. Record consent first.",
  });
  for (const code of ["not_found", "same_stage", "reopen_first", "no_basis"] as const) {
    const r = await moveAction(moveDeps({ ok: false, code }), DEAL, { to: "quoted", back: "/revival" });
    assert.deepEqual(r, { location: `/revival?error=${code}`, error: MOVE_ERRORS[code] });
  }
  calls.length = 0;
  assert.deepEqual(await moveAction(moveDeps({ ok: false, code: "not_found" }, calls), DEAL, { to: "quiet" }), { location: "/pipeline?error=quiet", error: MOVE_ERRORS.quiet });
  for (const to of [undefined, "", "captured", "WON", 3]) {
    assert.deepEqual(await moveAction(moveDeps({ ok: false, code: "not_found" }, calls), DEAL, { to }), { location: "/pipeline?error=bad_stage", error: MOVE_ERRORS.bad_stage });
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(await moveAction(moveDeps(new Error("db down")), DEAL, { to: "won", back: "//evil.example.com" }), { location: "/pipeline?error=unavailable", error: MOVE_ERRORS.unavailable });
});

test("the move page reads only fixed text for ?error and ?moved", () => {
  assert.equal(moveErrorMessage("no_basis"), MOVE_ERRORS.no_basis);
  assert.equal(moveErrorMessage("unavailable"), MOVE_ERRORS.unavailable);
  for (const code of [undefined, "", "toString", "__proto__", "<script>"]) assert.equal(moveErrorMessage(code), null, String(code));
  assert.equal(movedNotice("contacted", "Kabir Mehta"), "Moved Kabir Mehta to Talked");
  assert.equal(movedNotice("quiet", "Kabir Mehta"), null);
  assert.equal(movedNotice(undefined, "Kabir Mehta"), null);
});

const outcomeDeps = (result: OutcomeResult | Error, calls: [string, Outcome, OutcomeFields][] = []): OutcomeActionDeps => ({
  record: async (id, outcome, input) => {
    calls.push([id, outcome, input]);
    if (result instanceof Error) throw result;
    return result;
  },
});

const okOutcome = (outcome: Outcome): OutcomeResult => ({
  ok: true,
  draftId: DEAL,
  outcome,
  replaced: null,
  personId: PERSON,
  opportunityId: null,
  stage: null,
  nextActionDueOn: null,
  reminderId: null,
  interactionId: null,
});

test("outcomeAction passes the form through and answers /approvals?outcome=<kind>&draft=<id>", async () => {
  const calls: [string, Outcome, OutcomeFields][] = [];
  const r = await outcomeAction(outcomeDeps(okOutcome("won"), calls), DEAL, { outcome: "won", value: "45000", note: "n", reason: "r" });
  assert.deepEqual(r, { location: `/approvals?outcome=won&draft=${DEAL}` });
  assert.deepEqual(calls, [[DEAL, "won", { note: "n", value: "45000", reason: "r" }]]);
});

test("outcomeAction maps every refusal to its fixed code and text", async () => {
  const calls: [string, Outcome, OutcomeFields][] = [];
  for (const outcome of [undefined, "", "no", "WON"]) {
    assert.deepEqual(await outcomeAction(outcomeDeps(okOutcome("sent"), calls), DEAL, { outcome }), { location: "/approvals?error=bad_outcome", error: OUTCOME_ERRORS.bad_outcome });
  }
  assert.equal(calls.length, 0);
  const codes = ["not_found", "not_handed_over", "already_recorded", "no_open_deal", "reply_needed", "note_too_long", "value_needed", "reason_needed", "reason_too_long"] as const;
  for (const code of codes) {
    assert.deepEqual(await outcomeAction(outcomeDeps({ ok: false, code }), DEAL, { outcome: "sent" }), { location: `/approvals?error=${code}`, error: OUTCOME_ERRORS[code] });
  }
  assert.equal(OUTCOME_ERRORS.not_handed_over, "Hand the draft over first.");
  assert.deepEqual(await outcomeAction(outcomeDeps(new Error("db down")), DEAL, { outcome: "sent" }), { location: "/approvals?error=unavailable", error: OUTCOME_ERRORS.unavailable });
});

test("the Approval Desk reads only fixed text for ?error and ?outcome", () => {
  assert.equal(outcomeErrorMessage("already_recorded"), "An outcome is already recorded.");
  for (const code of [undefined, "", "constructor", "<b>"]) assert.equal(outcomeErrorMessage(code), null, String(code));
  assert.equal(outcomeNoticeMessage("sent"), "Recorded that you sent it, with a reminder on Today to check for their reply.");
  assert.equal(outcomeNoticeMessage("clear_no"), "Recorded their clear no. This deal will not be offered for revival.");
  assert.equal(outcomeNoticeMessage("maybe"), null);
  assert.equal(outcomeNoticeMessage(undefined), null);
});

test("every error text is plain copy", () => {
  const all = [...Object.values(MOVE_ERRORS), ...Object.values(OUTCOME_ERRORS)];
  for (const t of all) assert.ok(!t.includes("!") && t.endsWith("."), t);
  assert.deepEqual(checkText("errors.ts", all.join("\n")), []);
});

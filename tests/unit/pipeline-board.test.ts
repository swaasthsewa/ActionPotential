// Pipeline board mapping and the stage rule (task 19.2). CR1-R31.2, CR1-R31.4, OD-R = A; CR2-R10.1 (W1-C1, one stage vocabulary).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BOARD_COLUMNS,
  buildBoard,
  canMove,
  columnOf,
  COLUMN_LABELS,
  DEAL_STAGES,
  isDealStage,
  moveRefusal,
  moveTargets,
  movedMessage,
  MOVE_REFUSALS,
  QUIET_LABEL,
  stageBadge,
  stageForColumn,
  stalledIds,
  STAGE_LABELS,
  type DealStage,
} from "../../src/modules/pipeline/board.ts";
import { STAGES, type Opportunity } from "../../src/modules/revival/index.ts";
import { checkText } from "../../scripts/check-copy.ts";

test("the columns and their labels follow D2 and OD-R", () => {
  assert.deepEqual([...BOARD_COLUMNS], ["captured", "talked", "quoted", "quiet", "won", "lost"]);
  assert.deepEqual(
    BOARD_COLUMNS.map((c) => COLUMN_LABELS[c]),
    ["New or Expo capture", "Talked", "Quoted", "Quiet or Revival", "Won", "Lost"],
  );
  assert.deepEqual([...DEAL_STAGES], ["new", "contacted", "quoted", "negotiating", "won", "lost"]);
  assert.deepEqual([...STAGES], ["new", "contacted", "quoted", "negotiating"], "the revival score keeps its four open stages");
});

test("CR2-R10.1: one stage map names the stages and the columns; Negotiating keeps its own label", () => {
  assert.deepEqual(DEAL_STAGES.map((s) => STAGE_LABELS[s]), ["New or Expo capture", "Talked", "Quoted", "Negotiating", "Won", "Lost"]);
  // Every column but the derived Quiet is named by the stage it stores.
  for (const c of BOARD_COLUMNS) {
    const stored = stageForColumn(c);
    assert.equal(COLUMN_LABELS[c], stored === null ? QUIET_LABEL : STAGE_LABELS[stored], c);
  }
  assert.ok(!Object.values(STAGE_LABELS).some((l) => l.includes("Handed over")), "a stage is never called handed over");
});

test("CR2-R10.1: a card names its stored stage when the column does not", () => {
  assert.equal(stageBadge("negotiating", "quoted"), "Negotiating");
  assert.equal(stageBadge("quoted", "quoted"), null);
  assert.equal(stageBadge("negotiating", "quiet"), "Negotiating", "a stalled negotiating deal keeps its badge in Quiet");
  assert.equal(stageBadge("new", "quiet"), "New or Expo capture");
  for (const s of DEAL_STAGES) assert.equal(stageBadge(s, columnOf(s, false)), s === "negotiating" ? "Negotiating" : null, s);
});

test("each stored stage maps to its column; stalled wins for open deals only", () => {
  const notStalled: Record<DealStage, string> = { new: "captured", contacted: "talked", quoted: "quoted", negotiating: "quoted", won: "won", lost: "lost" };
  for (const s of DEAL_STAGES) assert.equal(columnOf(s, false), notStalled[s], s);
  for (const s of STAGES) assert.equal(columnOf(s, true), "quiet", `stalled ${s}`);
  assert.equal(columnOf("won", true), "won", "a closed deal is never Quiet");
  assert.equal(columnOf("lost", true), "lost");
});

test("a drop on a column stores its stage; Quiet stores nothing", () => {
  assert.equal(stageForColumn("captured"), "new");
  assert.equal(stageForColumn("talked"), "contacted");
  assert.equal(stageForColumn("quoted"), "quoted");
  assert.equal(stageForColumn("won"), "won");
  assert.equal(stageForColumn("lost"), "lost");
  assert.equal(stageForColumn("quiet"), null);
});

test("buildBoard places deals, keeps their order and shows Lost only with Show lost", () => {
  const deals = [
    { id: "a", stage: "new" as const },
    { id: "b", stage: "negotiating" as const },
    { id: "c", stage: "quoted" as const },
    { id: "d", stage: "lost" as const },
    { id: "e", stage: "won" as const },
    { id: "f", stage: "quoted" as const },
  ];
  const stalled = new Set(["c", "d"]);
  const board = buildBoard(deals, stalled);
  assert.deepEqual(board.map((c) => c.id), ["captured", "talked", "quoted", "quiet", "won"]);
  const ids = Object.fromEntries(board.map((c) => [c.id, c.deals.map((d) => d.id)]));
  assert.deepEqual(ids, { captured: ["a"], talked: [], quoted: ["b", "f"], quiet: ["c"], won: ["e"] });
  assert.equal(board[3]?.label, "Quiet or Revival");
  const withLost = buildBoard(deals, stalled, { showLost: true });
  assert.deepEqual(withLost.map((c) => c.id), [...BOARD_COLUMNS]);
  assert.deepEqual(withLost[5]?.deals.map((d) => d.id), ["d"]);
});

const opp = (id: string, daysQuiet: number, over: Partial<Opportunity> = {}): Opportunity => ({
  id,
  personId: `p-${id}`,
  status: "open",
  stage: "quoted",
  lastInteractionAt: new Date(Date.UTC(2026, 0, 31) - daysQuiet * 86_400_000).toISOString(),
  lastMessageFrom: "them",
  lastMessageClearNo: false,
  messageCount: 4,
  meetingCount: 0,
  valueQuoted: 45000,
  recent: [],
  ...over,
});

test("stalledIds is the Revival_Engine's stall rule: past the window, not a clear no", () => {
  const ctx = { workspaceId: "00000000-0000-4000-8000-000000000001", clockOffsetDays: 0, stallWindowDays: 45 };
  const system = () => new Date(Date.UTC(2026, 0, 31));
  const ids = stalledIds([opp("old", 100), opp("fresh", 10), opp("no", 100, { lastMessageClearNo: true }), opp("edge", 45)], ctx, system);
  assert.deepEqual([...ids], ["old"]);
  // The workspace clock offset moves "now", as everywhere else.
  assert.deepEqual([...stalledIds([opp("fresh", 10)], { ...ctx, clockOffsetDays: 40 }, system)], ["fresh"]);
});

test("the stage rule: open stages move both ways and close; closed deals only reopen; no same-stage move", () => {
  for (const from of DEAL_STAGES) {
    for (const to of DEAL_STAGES) {
      const closedFrom = from === "won" || from === "lost";
      const closedTo = to === "won" || to === "lost";
      const expected = from === to ? "same_stage" : closedFrom && closedTo ? "reopen_first" : null;
      assert.equal(moveRefusal(from, to), expected, `${from} -> ${to}`);
      assert.equal(canMove(from, to), expected === null);
    }
  }
  assert.deepEqual(moveTargets("quoted"), ["new", "contacted", "negotiating", "won", "lost"]);
  assert.deepEqual(moveTargets("won"), ["new", "contacted", "quoted", "negotiating"]);
  assert.deepEqual(moveTargets("lost"), ["new", "contacted", "quoted", "negotiating"]);
  for (const s of DEAL_STAGES) assert.ok(!(moveTargets(s) as string[]).includes("quiet"), "Quiet is never a target");
});

test("isDealStage accepts only stored stages", () => {
  for (const s of DEAL_STAGES) assert.ok(isDealStage(s));
  for (const v of ["quiet", "captured", "WON", "", null, undefined, 3]) assert.ok(!isDealStage(v), String(v));
});

test("the confirmation and every refusal are plain fixed sentences", () => {
  assert.equal(movedMessage("Kabir Mehta", "contacted"), "Moved Kabir Mehta to Talked");
  assert.equal(movedMessage("Kabir Mehta", "won"), "Moved Kabir Mehta to Won");
  assert.equal(MOVE_REFUSALS.no_basis, "There is no valid basis to work this deal. Record consent first.");
  const all = [...Object.values(MOVE_REFUSALS), ...Object.values(STAGE_LABELS), ...Object.values(COLUMN_LABELS)];
  for (const t of all) assert.ok(!t.includes("!"), t);
  assert.deepEqual(checkText("board.ts", all.join("\n")), []);
});

// The /pipeline board view-model (CR-01 tasks 22.1 and 22.2): CR1-R30.1 to CR1-R30.4 (funnel, search, chips, URL filters,
// quoted-value sums), CR1-R31.2, CR1-R31.3 (columns and deal cards), CR1-R37.2 (protected people, OD-P = A), and the pure
// rules of the drag and drop island (CR1-R31.4, WCAG 2.5.7); CR2-R10.1 (W1-C1, one stage vocabulary). D2 "Value flow funnel", "Search and filter chips", "Kanban board".
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BAR_PERCENTS,
  barPercent,
  BOARD_CHIPS,
  boardHref,
  boardQuery,
  boardSentence,
  CHIP_LABELS,
  countedValue,
  dealBadge,
  dealCard,
  DEFAULT_FILTERS,
  EMPTY_COLUMN,
  filterCards,
  FUNNEL_LABELS,
  FUNNEL_STAGES,
  hiddenFields,
  matchesSearch,
  parseBoardFilters,
  pipelineBoardView,
  PROTECTED_REASONS,
  PROTECTED_TITLE,
  protectedDisplay,
  SEARCH_LABEL,
  type BoardDealInput,
  type BoardFilters,
  type BoardLoad,
  type BoardViewer,
} from "../../src/views/pipeline-board.ts";
import { MOVE_REFUSALS, moveTargets } from "../../src/modules/pipeline/board.ts";
import { MOVE_ERRORS } from "../../src/views/stage-move.ts";
import { statusBadge } from "../../components/shell-model.ts";
import { dragStarted, dropDecision, DRAG_START_PX } from "../../components/pipeline/board-dnd-model.ts";
import type { NextActionFacts } from "../../src/modules/next-action/index.ts";
import { checkText } from "../../scripts/check-copy.ts";

const AT = new Date("2026-11-20T10:00:00Z");
const system = () => AT;
const CTX = { workspaceId: "00000000-0000-4000-8000-0000000000aa", clockOffsetDays: 0 };
const OWNER_DEMO: BoardViewer = { role: "owner", demo: true };
const STAFF_REAL: BoardViewer = { role: "staff", demo: false };
const OWNER_REAL: BoardViewer = { role: "owner", demo: false };

let seq = 0;
const uuid = (): string => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

const facts = (over: Partial<NextActionFacts> = {}): NextActionFacts => ({
  status: "active",
  withdrawnAt: null,
  hasFollowUpBasis: true,
  awaitingMyReply: false,
  promiseDueDates: [],
  hotEventTimes: [],
  opportunity: null,
  saidNo: false,
  isMinor: false,
  lastRevivedAt: null,
  ...over,
});

/** A deal with a valid basis and a quote that states its amount, unless overridden. */
function deal(over: Partial<BoardDealInput> = {}): BoardDealInput {
  const status = over.status ?? "active";
  return {
    id: uuid(),
    personId: uuid(),
    name: "Suresh Kulkarni",
    status,
    minor: false,
    stage: "quoted",
    valueMinor: 88_000_00,
    closedValueMinor: null,
    inr: true,
    organisation: "Deccan Vidya Mandir",
    event: "Pune Book Fair",
    tag: "warm",
    basisValid: status === "active",
    facts: facts({ status, hasFollowUpBasis: status === "active" }),
    evidence: [{ value: "Rs 88,000", quote: "Quoted Rs 88,000 for 400 lab manuals, delivery included", simulated: false }],
    ...over,
  };
}

const ready = (deals: BoardDealInput[], stalled: string[] = []): BoardLoad => ({ ok: true, ctx: CTX, deals, stalled: new Set(stalled) });
const view = (load: BoardLoad, f: Partial<BoardFilters> = {}, viewer: BoardViewer = OWNER_DEMO, notice = {}) => pipelineBoardView(load, { ...DEFAULT_FILTERS, ...f }, viewer, notice, system);

// ---- Filters in the URL (CR1-R30.3) ----

test("the filters are read from the query; unknown values fall back to the whole board", () => {
  assert.deepEqual(parseBoardFilters({}), DEFAULT_FILTERS);
  assert.deepEqual(parseBoardFilters({ stage: "quoted", chip: "hot_expo", q: "  Lotus   Trust " }), { stage: "quoted", chip: "hot_expo", q: "Lotus Trust" });
  assert.deepEqual(parseBoardFilters({ stage: "lost", chip: "toString", q: undefined }), DEFAULT_FILTERS, "lost has no funnel button; unknown chips are ignored");
  assert.deepEqual(parseBoardFilters({ stage: ["won", "quoted"], chip: ["owes_reply"], q: ["a", "b"] }), { stage: "won", chip: "owes_reply", q: "a" });
  assert.equal(parseBoardFilters({ q: "x".repeat(500) }).q.length, 200);
});

test("the query keeps every filter but the defaults, and each form carries the other two", () => {
  assert.equal(boardQuery(DEFAULT_FILTERS), "");
  assert.equal(boardHref(DEFAULT_FILTERS), "/pipeline");
  const f: BoardFilters = { stage: "quoted", chip: "consent_valid", q: "₹88,000 & co" };
  assert.equal(boardQuery(f), "?stage=quoted&chip=consent_valid&q=%E2%82%B988%2C000+%26+co");
  assert.deepEqual(parseBoardFilters(Object.fromEntries(new URLSearchParams(boardQuery(f)))), f, "the query reads back as the same filters");
  assert.deepEqual(hiddenFields(f, "stage"), [{ name: "chip", value: "consent_valid" }, { name: "q", value: "₹88,000 & co" }]);
  assert.deepEqual(hiddenFields(f, "chip"), [{ name: "stage", value: "quoted" }, { name: "q", value: "₹88,000 & co" }]);
  assert.deepEqual(hiddenFields(f, "q"), [{ name: "stage", value: "quoted" }, { name: "chip", value: "consent_valid" }]);
  assert.deepEqual(hiddenFields(DEFAULT_FILTERS, "q"), []);
});

test("the funnel names its stages with the board's columns (CR2-R10.1), and the copy passes the copy rules", () => {
  assert.deepEqual(FUNNEL_STAGES.map((s) => FUNNEL_LABELS[s]), ["All people", "New or Expo capture", "Talked", "Quoted", "Quiet or Revival", "Won"]);
  assert.deepEqual(BOARD_CHIPS.map((c) => CHIP_LABELS[c]), ["All contacts", "Consent valid", "Hot at Expo", "You owe a reply", "Minor protected", "Show lost"]);
  assert.equal(SEARCH_LABEL, "Search by name, organisation, event, tag or price");
  const copy = [...Object.values(FUNNEL_LABELS), ...Object.values(CHIP_LABELS), SEARCH_LABEL, EMPTY_COLUMN, PROTECTED_TITLE, ...Object.values(PROTECTED_REASONS)];
  for (const t of copy) {
    assert.deepEqual(checkText("pipeline-board.ts", t), [], t);
    assert.ok(!t.includes("!"), t);
  }
});

// ---- Protected people (CR1-R37.2, OD-P = A) ----

test("protected people: named with the reason in a demo copy; in a real workspace only the owner sees the name", () => {
  const withdrawn = { status: "withdrawn" as const, minor: false };
  const minor = { status: "active" as const, minor: true };
  const erased = { status: "erased" as const, minor: false };
  const plain = { status: "active" as const, minor: false };
  assert.deepEqual(protectedDisplay(plain, STAFF_REAL), { reason: null, showName: true });
  assert.deepEqual(protectedDisplay(withdrawn, { role: "staff", demo: true }), { reason: "withdrawn", showName: true });
  assert.deepEqual(protectedDisplay(minor, { role: "staff", demo: true }), { reason: "minor", showName: true });
  assert.deepEqual(protectedDisplay(withdrawn, STAFF_REAL), { reason: "withdrawn", showName: false });
  assert.deepEqual(protectedDisplay(minor, STAFF_REAL), { reason: "minor", showName: false });
  assert.deepEqual(protectedDisplay(withdrawn, OWNER_REAL), { reason: "withdrawn", showName: true });
  assert.deepEqual(protectedDisplay({ status: "withdrawn", minor: true }, STAFF_REAL), { reason: "withdrawn", showName: false }, "withdrawal is the first reason");
  for (const viewer of [OWNER_DEMO, OWNER_REAL, STAFF_REAL]) assert.deepEqual(protectedDisplay(erased, viewer), { reason: "erased", showName: false }, "erased is never named");
});

test("the consent badge reads the protection first, then the basis, in the design's words", () => {
  assert.equal(dealBadge({ status: "active", minor: false, basisValid: true }), "consent_valid");
  assert.equal(dealBadge({ status: "active", minor: false, basisValid: false }), "no_basis");
  assert.equal(dealBadge({ status: "active", minor: true, basisValid: true }), "minor_guardian");
  assert.equal(dealBadge({ status: "withdrawn", minor: true, basisValid: false }), "blocked_withdrawn");
  assert.equal(dealBadge({ status: "erased", minor: false, basisValid: false }), "details_erased");
  assert.equal(statusBadge("consent_valid").word, "Consent valid");
  assert.equal(statusBadge("blocked_withdrawn").word, "Blocked · withdrawn");
  assert.equal(statusBadge("minor_guardian").word, "Minor · guardian request");
});

test("a hidden card shows only 'Protected contact', the reason and Inspect rule, and no filter can reveal it", () => {
  const d = deal({ name: "Ananya Rao", organisation: "Lotus Public Trust", status: "withdrawn", tag: "hot", facts: facts({ status: "withdrawn", hasFollowUpBasis: false, awaitingMyReply: true }) });
  const c = dealCard(d, "quiet", STAFF_REAL, AT);
  assert.equal(c.hidden, true);
  assert.equal(c.title, PROTECTED_TITLE);
  assert.equal(c.protectedReason, PROTECTED_REASONS.withdrawn);
  assert.equal(c.badge, "blocked_withdrawn");
  for (const k of ["href", "tag", "context", "amount", "evidence", "next", "xrayHref", "move"] as const) assert.equal(c[k], null, k);
  assert.deepEqual(c.inspect, { href: `/people/${d.personId}`, label: "Inspect rule" }, "staff inspect on the person's page");
  assert.ok(!JSON.stringify(c).includes("Ananya"), "the name is nowhere in the card view");
  assert.ok(!JSON.stringify(c).includes("Lotus"), "nor the organisation");
  for (const q of ["Ananya", "Lotus", "hot", "88000", "Protected"]) assert.equal(matchesSearch(c, q), false, q);
  assert.equal(filterCards([c], { chip: "hot_expo", q: "" }).length, 0);
  assert.equal(filterCards([c], { chip: "owes_reply", q: "" }).length, 0);
  assert.equal(filterCards([c], { chip: "all", q: "" }).length, 1);
  assert.equal(c.quotedMinor, 0, "a withdrawn person's quote is not summed");
  const minorCard = dealCard(deal({ minor: true }), "quoted", STAFF_REAL, AT);
  assert.equal(minorCard.hidden, true);
  assert.equal(filterCards([minorCard], { chip: "minor", q: "" }).length, 1, "Minor protected finds the card by the reason it shows");
});

test("in a demo copy a withdrawn person is named and blocked, with the quote but no Move control (OD-P = A)", () => {
  const d = deal({ name: "Ananya Rao", status: "withdrawn", valueMinor: 65_000_00, evidence: [{ value: "Rs 65,000", quote: "Quoted Rs 65,000 for three library sets", simulated: false }] });
  const c = dealCard(d, "quiet", OWNER_DEMO, AT);
  assert.equal(c.hidden, false);
  assert.equal(c.title, "Ananya Rao");
  assert.equal(c.badge, "blocked_withdrawn");
  assert.equal(c.protectedReason, PROTECTED_REASONS.withdrawn);
  assert.equal(c.amount, "₹65,000");
  assert.equal(c.evidence?.quote, "Quoted Rs 65,000 for three library sets");
  assert.equal(c.move, null);
  assert.deepEqual(c.inspect, { href: "/consent", label: "Inspect rule" }, "the owner inspects the rule on /consent");
  assert.equal(c.next?.label, "Do not contact");
  assert.equal(c.quotedMinor, 0);
});

// ---- Deal cards (CR1-R31.3) ----

test("a deal card with a valid basis: name link, tag, organisation and event, badge, amount, evidence, next action and Move to", () => {
  const d = deal({ tag: "hot", facts: facts({ awaitingMyReply: true }) });
  const c = dealCard(d, "quoted", OWNER_DEMO, AT);
  assert.equal(c.title, "Suresh Kulkarni");
  assert.equal(c.href, `/people/${d.personId}`);
  assert.equal(c.xrayHref, `/people/${d.personId}`);
  assert.deepEqual(c.tag, { label: "HOT", tint: "coral" });
  assert.equal(c.context, "Deccan Vidya Mandir · Pune Book Fair");
  assert.equal(c.badge, "consent_valid");
  assert.equal(c.amount, "₹88,000");
  assert.deepEqual(c.evidence, { quote: "Quoted Rs 88,000 for 400 lab manuals, delivery included", simulated: false });
  assert.deepEqual(c.next, { label: "Follow up", reason: "You owe them a reply", simulated: false });
  assert.equal(c.inspect, null);
  assert.equal(c.move?.action, `/api/opportunities/${d.id}/move`);
  assert.deepEqual(c.move?.targets.map((t) => t.stage), moveTargets("quoted"));
  assert.deepEqual(c.move?.targets.map((t) => t.label), ["New or Expo capture", "Talked", "Negotiating", "Won", "Lost"]);
  assert.equal(c.quotedMinor, 88_000_00);
  assert.deepEqual(dealCard(deal({ tag: "warm" }), "quoted", OWNER_DEMO, AT).tag, { label: "WARM", tint: "sun" });
  assert.deepEqual(dealCard(deal({ tag: "cold" }), "quoted", OWNER_DEMO, AT).tag, { label: "COLD", tint: "glass" });
  assert.equal(dealCard(deal({ tag: null, event: null }), "quoted", OWNER_DEMO, AT).context, "Deccan Vidya Mandir");
  assert.equal(dealCard(deal({ organisation: "  ", event: null }), "quoted", OWNER_DEMO, AT).context, null);
});

test("no valid basis: Inspect rule instead of Move to; the owner goes to /consent, staff to the person", () => {
  const d = deal({ basisValid: false, facts: facts({ hasFollowUpBasis: false }) });
  const owner = dealCard(d, "quoted", OWNER_REAL, AT);
  assert.equal(owner.badge, "no_basis");
  assert.equal(owner.move, null);
  assert.deepEqual(owner.inspect, { href: "/consent", label: "Inspect rule" });
  assert.deepEqual(dealCard(d, "quoted", STAFF_REAL, AT).inspect, { href: `/people/${d.personId}`, label: "Inspect rule" });
  assert.equal(owner.next?.label, "Ask first");
});

test("the evidence peek and the sums use only a quote that states the amount (the Today rule, CR1-R30.4)", () => {
  const noFact = deal({ evidence: [] });
  assert.equal(countedValue(noFact), 0);
  assert.equal(dealCard(noFact, "quoted", OWNER_DEMO, AT).evidence, null);
  assert.equal(dealCard(noFact, "quoted", OWNER_DEMO, AT).amount, "₹88,000", "the amount still shows, without a quote");
  const other = deal({ evidence: [{ value: "Rs 80,000", quote: "Rs 80,000 is our price", simulated: false }] });
  assert.equal(countedValue(other), 0);
  const second = deal({ evidence: [{ value: "Rs 80,000", quote: "Rs 80,000", simulated: false }, { value: "Rs 88,000", quote: "Final Rs 88,000", simulated: true }] });
  assert.deepEqual(dealCard(second, "quoted", OWNER_DEMO, AT).evidence, { quote: "Final Rs 88,000", simulated: true }, "a Simulator's Fact carries Simulated");
  assert.equal(countedValue(deal({ inr: false })), 0, "another currency is not summed");
  assert.equal(dealCard(deal({ inr: false }), "quoted", OWNER_DEMO, AT).amount, null, "nor shown as rupees");
  assert.equal(countedValue(deal({ basisValid: false })), 0);
  assert.equal(countedValue(deal({ valueMinor: null })), 0);
  assert.equal(countedValue(deal({ valueMinor: 0 })), 0);
  const long = deal({ evidence: [{ value: "Rs 88,000", quote: `Rs 88,000 ${"for the lab manuals ".repeat(30)}`, simulated: false }] });
  assert.ok((dealCard(long, "quoted", OWNER_DEMO, AT).evidence?.quote.length ?? 0) <= 240);
});

test("a won deal shows the confirmed value", () => {
  const c = dealCard(deal({ stage: "won", valueMinor: 185_000_00, closedValueMinor: 180_000_00, evidence: [{ value: "Rs 1,85,000", quote: "Quoted Rs 1,85,000", simulated: false }] }), "won", OWNER_DEMO, AT);
  assert.equal(c.amount, "₹1,80,000");
  assert.equal(c.quotedMinor, 185_000_00, "the sum is the quoted value its Evidence states");
  assert.deepEqual(c.move?.targets.map((t) => t.stage), ["new", "contacted", "quoted", "negotiating"], "a closed deal only reopens");
});

// ---- Search and chips (CR1-R30.2) ----

test("search covers name, organisation, event, tag and price; folded and as written amounts", () => {
  const c = dealCard(deal({ name: "Kabir Mehta", organisation: "Mehta Stationers", event: "Délhi Stationery Expo", tag: "hot", valueMinor: 200_000_00, evidence: [] }), "quiet", OWNER_DEMO, AT);
  for (const q of ["kabir", "MEHTA STAT", "delhi stationery", "hot", "200000", "2,00,000", "₹2,00,000", "Rs 2,00,000", "rs. 200000", "2 lakh", "INR 2 lakh", ""]) assert.equal(matchesSearch(c, q), true, q);
  for (const q of ["priya", "warm", "300000", "Rs 1.5 lakh", "₹"]) assert.equal(matchesSearch(c, q), false, q);
  assert.equal(matchesSearch(dealCard(deal({ valueMinor: null }), "captured", OWNER_DEMO, AT), "88000"), false);
});

test("the chips select one kind of contact; Show lost adds the Lost column", () => {
  const valid = dealCard(deal({ name: "Valid" }), "quoted", OWNER_DEMO, AT);
  const hot = dealCard(deal({ name: "Hot", tag: "hot", basisValid: false, facts: facts({ hasFollowUpBasis: false }) }), "captured", OWNER_DEMO, AT);
  const owes = dealCard(deal({ name: "Owes", facts: facts({ awaitingMyReply: true }) }), "quoted", OWNER_DEMO, AT);
  const minor = dealCard(deal({ name: "Minor", minor: true }), "captured", OWNER_DEMO, AT);
  const cards = [valid, hot, owes, minor];
  const names = (chip: (typeof BOARD_CHIPS)[number]) => filterCards(cards, { chip, q: "" }).map((c) => c.title);
  assert.deepEqual(names("all"), ["Valid", "Hot", "Owes", "Minor"]);
  assert.deepEqual(names("show_lost"), ["Valid", "Hot", "Owes", "Minor"]);
  assert.deepEqual(names("consent_valid"), ["Valid", "Owes"], "a minor's badge is the guardian request, not Consent valid");
  assert.deepEqual(names("hot_expo"), ["Hot"]);
  assert.deepEqual(names("owes_reply"), ["Owes"]);
  assert.deepEqual(names("minor"), ["Minor"]);
  assert.deepEqual(filterCards(cards, { chip: "consent_valid", q: "owe" }).map((c) => c.title), ["Owes"], "chip and search combine");
});

test("funnel bars are a share of everyone in 4% steps, never under 12%", () => {
  assert.equal(barPercent(0, 10), 12);
  assert.equal(barPercent(1, 10), 12);
  assert.equal(barPercent(3, 10), 32, "30% rounds to the nearest 4% step");
  assert.equal(barPercent(1, 4), 24);
  assert.equal(barPercent(5, 10), 52);
  assert.equal(barPercent(10, 10), 100);
  assert.equal(barPercent(12, 10), 100);
  assert.equal(barPercent(3, 0), 12);
  assert.equal(BAR_PERCENTS[0], 12);
  assert.equal(BAR_PERCENTS.at(-1), 100);
  for (let total = 1; total <= 30; total++) for (let n = 0; n <= total; n++) assert.ok(BAR_PERCENTS.includes(barPercent(n, total)), `${n}/${total}`);
});

// ---- The page (CR1-R30, CR1-R31.2) ----

function seedBoard() {
  const rohan = deal({ name: "Rohan Mehta", stage: "new", valueMinor: null, tag: "hot", organisation: "Apex Engineering", event: "Mumbai Stationery Expo", evidence: [] });
  const suresh = deal({ name: "Suresh Kulkarni", facts: facts({ awaitingMyReply: true }) });
  const kabir = deal({ name: "Kabir Mehta", stage: "negotiating", valueMinor: 200_000_00, organisation: "Mehta Stationers", event: null, tag: null, evidence: [{ value: "Rs 2,00,000", quote: "Final: Rs 2,00,000 for the full order", simulated: false }] });
  const ananya = deal({ name: "Ananya Rao", status: "withdrawn", valueMinor: 65_000_00, organisation: "Lotus Public Trust", event: null, tag: null, evidence: [{ value: "Rs 65,000", quote: "Quoted Rs 65,000", simulated: false }] });
  const vikram = deal({ name: "Vikram Desai", stage: "won", valueMinor: 185_000_00, closedValueMinor: 185_000_00, organisation: "Narmada Publishers", event: null, tag: null, evidence: [{ value: "Rs 1,85,000", quote: "Quoted Rs 1,85,000", simulated: false }] });
  const lost = deal({ name: "Lost Lead", stage: "lost", valueMinor: 10_000_00, evidence: [] });
  return { rohan, suresh, kabir, ananya, vikram, lost, load: ready([rohan, suresh, kabir, ananya, vikram, lost], [kabir.id, ananya.id]) };
}

test("the board: columns per OD-R, stalled deals in Quiet, sums per column and for the page, funnel counts", () => {
  const s = seedBoard();
  const v = view(s.load);
  assert.equal(v.state, "ready");
  assert.equal(v.kicker, "Pipeline");
  assert.equal(v.sentence, "4 open deals are on your board, and 2 have gone quiet");
  assert.deepEqual(v.columns.map((c) => c.label), ["New or Expo capture", "Talked", "Quoted", "Quiet or Revival", "Won"], "Lost only with Show lost");
  const col = (id: string) => v.columns.find((c) => c.id === id);
  assert.deepEqual(col("captured")?.cards.map((c) => c.title), ["Rohan Mehta"]);
  assert.deepEqual(col("talked")?.cards, []);
  assert.equal(col("talked")?.empty, "No matching contacts in this column.");
  assert.deepEqual(col("quoted")?.cards.map((c) => c.title), ["Suresh Kulkarni"]);
  assert.deepEqual(col("quiet")?.cards.map((c) => c.title), ["Kabir Mehta", "Ananya Rao"]);
  assert.deepEqual(col("won")?.cards.map((c) => c.title), ["Vikram Desai"]);
  // CR2-R10.1: a card names its stored stage when the column does not (Kabir negotiating, Ananya quoted, both stalled).
  assert.deepEqual(col("quiet")?.cards.map((c) => c.stageBadge), ["Negotiating", "Quoted"]);
  assert.deepEqual([col("captured"), col("quoted"), col("won")].flatMap((c) => c?.cards.map((x) => x.stageBadge) ?? []), [null, null, null]);
  assert.equal(col("quoted")?.sumLabel, "Quoted value ₹88,000");
  assert.equal(col("quiet")?.sumLabel, "Quoted value ₹2,00,000", "Ananya's withdrawn deal is not summed");
  assert.equal(col("won")?.sumLabel, "Quoted value ₹1,85,000");
  assert.equal(col("captured")?.sumLabel, "Quoted value ₹0");
  assert.equal(v.total.label, "Quoted value ₹4,73,000");
  assert.deepEqual(
    v.funnel.items.map((i) => [i.label, i.count, i.barPercent, i.pressed]),
    [
      ["All people", 5, 100, true],
      ["New or Expo capture", 1, 20, false],
      ["Talked", 0, 12, false],
      ["Quoted", 1, 20, false],
      ["Quiet or Revival", 2, 40, false],
      ["Won", 1, 20, false],
    ],
  );
  assert.deepEqual(v.chips.items.map((c) => [c.label, c.pressed]), BOARD_CHIPS.map((c) => [CHIP_LABELS[c], c === "all"]));
  assert.deepEqual(v.funnel.showAll, { label: "Show all stages", href: "/pipeline" });
  assert.equal(col("quiet")?.dropStage, null);
  assert.equal(col("quiet")?.dropRefusal, MOVE_REFUSALS.quiet);
  assert.equal(col("captured")?.dropStage, "new");
  assert.equal(col("talked")?.dropStage, "contacted");
  assert.equal(col("won")?.dropStage, "won");
  assert.equal(v.noMatch, null);
  assert.equal(v.back, "/pipeline");
});

test("stage, chip and search combine; the funnel counts follow the chip and search; the forms keep the rest", () => {
  const s = seedBoard();
  const quoted = view(s.load, { stage: "quoted" });
  assert.deepEqual(quoted.columns.map((c) => c.id), ["quoted"], "a stage shows its column alone");
  assert.equal(quoted.total.label, "Quoted value ₹88,000");
  assert.equal(quoted.funnel.items.find((i) => i.id === "quoted")?.pressed, true);
  assert.equal(quoted.funnel.items.find((i) => i.id === "all")?.pressed, false);
  assert.equal(quoted.back, "/pipeline?stage=quoted");

  const valid = view(s.load, { chip: "consent_valid", q: "mehta" });
  assert.deepEqual(valid.columns.flatMap((c) => c.cards.map((x) => x.title)), ["Rohan Mehta", "Kabir Mehta"]);
  assert.deepEqual(valid.funnel.items.map((i) => i.count), [2, 1, 0, 0, 1, 0]);
  assert.deepEqual(valid.funnel.hidden, [{ name: "chip", value: "consent_valid" }, { name: "q", value: "mehta" }]);
  assert.deepEqual(valid.funnel.showAll.href, "/pipeline?chip=consent_valid&q=mehta");
  assert.equal(valid.search.value, "mehta");

  const all3 = view(s.load, { stage: "quiet", chip: "consent_valid", q: "Mehta Stationers" });
  assert.deepEqual(all3.columns.flatMap((c) => c.cards.map((x) => x.title)), ["Kabir Mehta"]);
  assert.equal(all3.back, "/pipeline?stage=quiet&chip=consent_valid&q=Mehta+Stationers");

  const owes = view(s.load, { chip: "owes_reply" });
  assert.deepEqual(owes.columns.flatMap((c) => c.cards.map((x) => x.title)), ["Suresh Kulkarni"]);

  const lost = view(s.load, { chip: "show_lost" });
  assert.deepEqual(lost.columns.map((c) => c.label).at(-1), "Lost");
  assert.deepEqual(lost.columns.at(-1)?.cards.map((c) => c.title), ["Lost Lead"]);
  assert.equal(lost.funnel.items[0]?.count, 6);

  const none = view(s.load, { q: "nobody-by-this-name" });
  assert.equal(none.shown, 0);
  assert.ok(none.columns.every((c) => c.cards.length === 0 && c.empty === EMPTY_COLUMN));
  assert.deepEqual(none.noMatch, { text: "No deals match these filters.", href: "/pipeline", label: "Clear the filters" });
  assert.equal(none.sentence, "4 open deals are on your board, and 2 have gone quiet", "the h1 describes the whole board");
});

test("in a real workspace a staff member sees protected people as 'Protected contact', never by name", () => {
  const s = seedBoard();
  const v = view(s.load, {}, STAFF_REAL);
  const titles = v.columns.flatMap((c) => c.cards.map((x) => x.title));
  assert.deepEqual(titles, ["Rohan Mehta", "Suresh Kulkarni", "Kabir Mehta", PROTECTED_TITLE, "Vikram Desai"]);
  assert.equal(view(s.load, { q: "Ananya" }, STAFF_REAL).shown, 0);
  assert.equal(view(s.load, { q: "Ananya" }, OWNER_REAL).shown, 1, "the owner sees the name");
});

test("after a move the notice names the deal; a refused move shows the fixed text only", () => {
  const s = seedBoard();
  assert.equal(view(s.load, {}, OWNER_DEMO, { moved: "won", deal: s.suresh.id }).notice, "Moved Suresh Kulkarni to Won");
  assert.equal(view(s.load, {}, OWNER_DEMO, { moved: "contacted", deal: "not-a-deal" }).notice, "Moved the deal to Talked");
  assert.equal(view(s.load, {}, OWNER_DEMO, { moved: "quiet", deal: s.suresh.id }).notice, null, "an unknown stage shows nothing");
  assert.equal(view(s.load, {}, OWNER_DEMO, { error: "quiet" }).error, MOVE_ERRORS.quiet);
  assert.equal(view(s.load, {}, OWNER_DEMO, { error: "<script>" }).error, null);
});

test("empty and error states", () => {
  const empty = view(ready([]));
  assert.equal(empty.state, "empty");
  assert.equal(empty.sentence, "You have no deals yet");
  assert.deepEqual(empty.action, { label: "Add your first import", href: "/imports/new" });
  assert.deepEqual(empty.columns, []);
  const err = view({ ok: false }, { stage: "won" });
  assert.equal(err.state, "error");
  assert.equal(err.sentence, "Your pipeline could not be loaded");
  assert.deepEqual(err.action, { label: "Try again", href: "/pipeline?stage=won" });
  assert.equal(boardSentence([{ column: "won" }]), "No deal is open on your board");
  assert.equal(boardSentence([{ column: "quoted" }]), "1 open deal is on your board");
  assert.equal(boardSentence([{ column: "quoted" }, { column: "quiet" }]), "2 open deals are on your board, and 1 has gone quiet");
});

// ---- Drag and drop rules (components/pipeline/board-dnd-model.ts) ----

test("a drop posts the column's stored stage; Quiet refuses with its reason; the same column or no column does nothing", () => {
  assert.deepEqual(dropDecision({ from: "quoted", to: "won", dropStage: "won", refusal: null }), { kind: "post", stage: "won" });
  assert.deepEqual(dropDecision({ from: "captured", to: "talked", dropStage: "contacted", refusal: null }), { kind: "post", stage: "contacted" });
  assert.deepEqual(dropDecision({ from: "quoted", to: "quiet", dropStage: "", refusal: MOVE_REFUSALS.quiet }), { kind: "refuse", message: MOVE_REFUSALS.quiet });
  assert.deepEqual(dropDecision({ from: "quoted", to: "quoted", dropStage: "quoted", refusal: null }), { kind: "none" });
  assert.deepEqual(dropDecision({ from: "quoted", to: null, dropStage: null, refusal: null }), { kind: "none" });
  assert.deepEqual(dropDecision({ from: "quoted", to: "quiet", dropStage: "", refusal: null }), { kind: "none" });
  assert.equal(dragStarted(DRAG_START_PX - 1, 0), false);
  assert.equal(dragStarted(4, 5), true);
});

test("CR2-R10.1: a negotiating deal in Quoted shows a Negotiating badge; a protected card shows no stage", () => {
  assert.equal(dealCard(deal({ stage: "negotiating" }), "quoted", OWNER_DEMO, AT).stageBadge, "Negotiating");
  assert.equal(dealCard(deal({ stage: "quoted" }), "quoted", OWNER_DEMO, AT).stageBadge, null);
  const hidden = dealCard(deal({ stage: "negotiating", status: "withdrawn" }), "quoted", STAFF_REAL, AT);
  assert.equal(hidden.hidden, true);
  assert.equal(hidden.stageBadge, null);
});

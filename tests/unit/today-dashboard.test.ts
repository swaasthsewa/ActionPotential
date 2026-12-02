// CR1-R29.1, CR1-R29.2, CR1-R29.3, AC-R34.9, OD-U: the Today header, KPI row and weekly brief (src/views/today.ts), the
// rupee formatter and amount reader (src/views/money.ts), and the clipboard rule behind "Copy weekly team brief"
// (src/platform/ui/clipboard.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatInr, groupIndian, rupeeAmountsIn } from "../../src/views/money.ts";
import { quoteBacksValue, todayDashboardView, weeklyBrief, type TodayDashboard, type WeeklyBriefInput } from "../../src/views/today.ts";
import { copyText } from "../../src/platform/ui/clipboard.ts";
import { todaySentence } from "../../src/modules/today/index.ts";

const rupees = (n: number): number => n * 100;

test("money: Indian digit grouping, paise shown only when there are some", () => {
  assert.equal(groupIndian("0"), "0");
  assert.equal(groupIndian("999"), "999");
  assert.equal(groupIndian("1000"), "1,000");
  assert.equal(groupIndian("485000"), "4,85,000");
  assert.equal(groupIndian("12345678"), "1,23,45,678");
  assert.equal(formatInr(0), "₹0");
  assert.equal(formatInr(rupees(485_000)), "₹4,85,000");
  assert.equal(formatInr(rupees(200_000)), "₹2,00,000");
  assert.equal(formatInr(rupees(123_456_789)), "₹12,34,56,789");
  assert.equal(formatInr(125_050), "₹1,250.50");
  assert.equal(formatInr(125_005), "₹1,250.05");
  assert.equal(formatInr(-rupees(1_500)), "-₹1,500");
  assert.throws(() => formatInr(1.5), RangeError);
  assert.throws(() => formatInr(Number.NaN), RangeError);
});

test("money: rupee amounts need a rupee mark or a lakh or crore unit, and other currencies are not read", () => {
  assert.deepEqual(rupeeAmountsIn("Quoted Rs 2,00,000 for the full order"), [rupees(200_000)]);
  assert.deepEqual(rupeeAmountsIn("₹1,45,000 for 200 lab kits"), [rupees(145_000)], "200 kits is a count, not money");
  assert.deepEqual(rupeeAmountsIn("Rs.4500 per box"), [rupees(4_500)]);
  assert.deepEqual(rupeeAmountsIn("INR 50k"), [rupees(50_000)]);
  assert.deepEqual(rupeeAmountsIn("1.45 lakh final"), [rupees(145_000)]);
  assert.deepEqual(rupeeAmountsIn("2 crore budget"), [rupees(20_000_000)]);
  assert.deepEqual(rupeeAmountsIn("₹ 1,250.50"), [125_050]);
  assert.deepEqual(rupeeAmountsIn("USD 500 or $1,200"), []);
  assert.deepEqual(rupeeAmountsIn("USD 2 lakh"), [], "a lakh of dollars is not rupees");
  assert.deepEqual(rupeeAmountsIn("we need 300 notebooks by Friday"), []);
});

test("quoted value: a deal counts only when a price Fact with a quote states its amount", () => {
  const v = rupees(200_000);
  assert.equal(quoteBacksValue(v, [{ value: "Rs 2,00,000 for the full order", quote: "Final price Rs 2,00,000 for the full order" }]), true);
  assert.equal(quoteBacksValue(v, [{ value: "₹2 lakh", quote: "2 lakh ho jayega" }]), true, "the same amount in lakh");
  assert.equal(quoteBacksValue(v, [{ value: "Rs 2,00,000", quote: "  " }]), false, "a Fact without a quote is not Evidence");
  assert.equal(quoteBacksValue(v, [{ value: "Rs 1,80,000", quote: "Rs 1,80,000 is our best" }]), false, "a different amount");
  assert.equal(quoteBacksValue(v, []), false, "no Fact at all");
  assert.equal(quoteBacksValue(v, [{ value: "the full order", quote: "Rs 2,00,000 for the full order" }]), true, "a value without an amount falls back to the quote");
  assert.equal(quoteBacksValue(v, [{ value: "Rs 1,80,000", quote: "Rs 2,00,000 was last year, Rs 1,80,000 now" }]), false, "the value wins over the quote");
  assert.equal(quoteBacksValue(0, [{ value: "₹0", quote: "₹0" }]), false, "a zero deal is not a quoted value");
  assert.equal(quoteBacksValue(v, [{ value: "Rs 9", quote: "Rs 9" }, { value: "Rs 2,00,000", quote: "Rs 2,00,000" }]), true, "any one Fact is enough");
});

const brief = (over: Partial<WeeklyBriefInput> = {}): string =>
  weeklyBrief({ workspaceName: "Sharma Educational Supplies", quotedValueMinor: rupees(485_000), quotedDeals: 3, draftsWaiting: 6, revivalCandidates: 2, blockedCount: 1, demo: false, ...over });

test("weekly brief: one plain paragraph with the quoted value, follow-ups waiting, stalled deals ready and the basis rule", () => {
  assert.equal(
    brief(),
    "Weekly brief for Sharma Educational Supplies: ₹4,85,000 quoted across 3 deals with a valid basis. 6 follow-ups are waiting for approval. " +
      "2 stalled deals are ready for revival. 1 person is blocked or withdrawn, so drafting for them has stopped. " +
      "Drafts for anyone without a valid basis are blocked automatically.",
  );
  const text = brief();
  assert.doesNotMatch(text, /!/, "no exclamation marks");
  assert.doesNotMatch(text, /\n/, "one paragraph");
  assert.doesNotMatch(text, /AC-|CR1-|_/, "no ids or column names (OD-U)");
});

test("weekly brief: singular, zero and demo wording", () => {
  const one = brief({ quotedValueMinor: rupees(200_000), quotedDeals: 1, draftsWaiting: 1, revivalCandidates: 1, blockedCount: 2 });
  assert.match(one, /₹2,00,000 quoted across 1 deal with a valid basis\./);
  assert.match(one, / 1 follow-up is waiting for approval\./);
  assert.match(one, / 1 stalled deal is ready for revival\./);
  assert.match(one, / 2 people are blocked or withdrawn/);
  const none = brief({ quotedValueMinor: 0, quotedDeals: 0, draftsWaiting: 0, revivalCandidates: 0, blockedCount: 0 });
  assert.equal(
    none,
    "Weekly brief for Sharma Educational Supplies: no deal with a valid basis has a confirmed quote yet. No follow-ups are waiting for approval. " +
      "No stalled deals are ready for revival. Nobody is blocked or withdrawn. Drafts for anyone without a valid basis are blocked automatically.",
  );
  assert.match(brief({ demo: true }), / These numbers come from a demo copy with sample data\.$/);
  assert.match(brief({ workspaceName: "  Two\n lines  " }), /^Weekly brief for Two lines: /, "whitespace in the name is collapsed");
  assert.match(brief({ workspaceName: "" }), /^Weekly brief for your workspace: /);
});

const dashboard = (over: Partial<TodayDashboard["summary"]> = {}, kpis: Partial<TodayDashboard["kpis"]> = {}): TodayDashboard => {
  const counts = { reviewsWaiting: 4, followUpsDue: 2, revivalCandidates: 3, draftsWaiting: 6, ...over };
  return {
    summary: { ...counts, sentence: todaySentence(counts) },
    kpis: { workspaceName: "Sharma Educational Supplies", quotedValueMinor: rupees(485_000), quotedDeals: 3, hotCaptures72h: 5, blockedCount: 1, ...kpis },
  };
};

test("Today header: the kicker names the workspace, the h1 is the status sentence, the revival button carries the count (CR1-R29.1)", () => {
  const v = todayDashboardView({ ok: true, dashboard: dashboard(), demo: false });
  assert.equal(v.kicker, "Today · Sharma Educational Supplies");
  assert.equal(v.sentence, todaySentence({ reviewsWaiting: 4, followUpsDue: 2, revivalCandidates: 3, draftsWaiting: 6 }), "AC-R34.9: the existing sentence");
  assert.deepEqual(v.revival, { label: "Review revival queue (3)", href: "/revival" });
  assert.equal(v.brief, brief({ revivalCandidates: 3 }));
  assert.equal(todayDashboardView({ ok: true, dashboard: dashboard({}, { workspaceName: " " }), demo: false }).kicker, "Today");
});

test("Today KPI row: four cards in the D2 order, with their notes, link and tint; Simulated only in a demo copy (CR1-R29.2, OD-U)", () => {
  const v = todayDashboardView({ ok: true, dashboard: dashboard(), demo: false });
  assert.deepEqual(
    v.kpis.map((k) => [k.label, k.value, k.note]),
    [
      ["Quoted value", "₹4,85,000", "Sum across confirmed quotes"],
      ["Open review items", "4", null],
      ["Hot Expo captures (under 72 h)", "5", null],
      ["Blocked or withdrawn", "1", "Drafting halted automatically"],
    ],
  );
  assert.deepEqual(v.kpis.find((k) => k.key === "reviews")?.link, { href: "/review", label: "Open Review" });
  assert.deepEqual(v.kpis.map((k) => k.tint), [null, null, null, "tint-sun"]);
  assert.deepEqual(v.kpis.map((k) => k.simulated), [false, false, false, false]);
  assert.ok(!v.kpis.some((k) => /recoverable/i.test(k.label)), "OD-U: the real-workspace label is Quoted value");
  const demo = todayDashboardView({ ok: true, dashboard: dashboard(), demo: true });
  assert.deepEqual(demo.kpis.map((k) => k.simulated), [true, false, false, false]);
  assert.match(demo.brief ?? "", /demo copy with sample data/);
});

test("Today keeps its lists, the empty action and the error state", () => {
  const ready = todayDashboardView({ ok: true, dashboard: dashboard({ reviewsWaiting: 1, followUpsDue: 3, revivalCandidates: 0, draftsWaiting: 2 }), demo: false });
  assert.equal(ready.state, "ready");
  assert.deepEqual(ready.lists.map((l) => [l.key, l.href, l.linkLabel]), [
    ["follow_ups", "/pipeline", "See your pipeline"],
    ["reviews", "/review", "Open the review queue"],
    ["drafts", "/approvals", "Open the approval desk"],
  ]);
  assert.deepEqual(ready.revival, { label: "Review revival queue (0)", href: "/revival" });
  const empty = todayDashboardView({ ok: true, dashboard: dashboard({ reviewsWaiting: 0, followUpsDue: 0, revivalCandidates: 0, draftsWaiting: 0 }), demo: false });
  assert.equal(empty.state, "empty");
  assert.equal(empty.sentence, "Nothing needs you today");
  assert.deepEqual(empty.action, { label: "Add an import", href: "/imports/new" });
  assert.equal(empty.kpis.length, 4, "the KPI row shows even when nothing needs the user");
  const failed = todayDashboardView({ ok: false });
  assert.equal(failed.state, "error");
  assert.equal(failed.kicker, null);
  assert.deepEqual(failed.kpis, []);
  assert.equal(failed.brief, null, "nothing to copy when Today could not be loaded");
  assert.equal(failed.revival, null);
});

test("copy: the clipboard takes the text, and a refusal or a missing Clipboard API asks for the copy-by-hand box", async () => {
  const written: string[] = [];
  assert.equal(await copyText("Weekly brief", { writeText: async (t) => void written.push(t) }), true);
  assert.deepEqual(written, ["Weekly brief"]);
  assert.equal(await copyText("Weekly brief", { writeText: () => Promise.reject(new Error("NotAllowedError")) }), false);
  assert.equal(await copyText("Weekly brief", undefined), false);
  assert.equal(await copyText("Weekly brief", null), false);
  assert.equal(await copyText("   ", { writeText: async () => assert.fail("blank text is never written") }), false);
});

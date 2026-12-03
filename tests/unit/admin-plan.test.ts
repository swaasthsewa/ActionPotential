// CR-01 task 65.2 (CR1-R59.1, CR1-R59.2, CR1-R56.4, CR1-R56.5, CR1-R51.1): the /admin Plan and usage tab's view-model and the
// owner's "Request a plan change" action, pure. The plan with version and start date or "No plan yet"; each limit as a bar
// with "41 of 50" (sun from 80%, coral at the limit) and what happens at the limit; the per-minute and per-file keys as words;
// this month's charges and the statement estimate with its fixed labels; one open request at a time; staff refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MESSAGE_MAX, NO_PLAN_TEXT, PLAN_DONE, PLAN_ERRORS, parseMessage, planRequestAction, planTabView } from "../../src/views/admin-plan.ts";
import type { PlanUsageRecord, PlanRequestResult } from "../../src/views/admin-plan-store.ts";
import type { WorkspacePlan } from "../../src/platform/limits/pg-store.ts";
import { BAR_STEPS } from "../../src/views/admin-ai-usage.ts";
import { readFileSync } from "node:fs";

const NOW = new Date("2026-12-10T08:00:00Z");
const PLAN: WorkspacePlan = {
  id: "wp",
  planId: "p",
  code: "starter",
  version: 2,
  name: "Starter",
  priceMonthlyInr: 999,
  priceYearlyInr: null,
  limits: {
    members: { value: 2, mode: "hard" },
    captures_month: { value: 50, mode: "soft" },
    imports_month: { value: 10, mode: "hard" },
    ai_tokens_day: { value: 100_000, mode: "hard" },
    mcp_calls_minute: { value: 60, mode: "hard" },
    import_max_mb: { value: 20, mode: "hard" },
  },
  startedAt: new Date("2026-11-05T12:00:00Z"),
  assignedBy: "op",
};

function record(extra: Partial<PlanUsageRecord> = {}): PlanUsageRecord {
  return {
    plan: PLAN,
    levels: { members: 2, captures_month: 41, imports_month: 1, ai_tokens_day: 0 },
    counters: { captures_month: { value: 41, overage: 0 } },
    charges: [{ code: "onboarding", name: "Onboarding", kind: "one_time", unitPriceInr: 5000, quantity: 1, addedAt: new Date("2026-12-02T09:00:00Z") }],
    requests: [],
    published: [
      { code: "starter", name: "Starter", version: 2, priceMonthlyInr: 999 },
      { code: "growth", name: "Growth", version: 1, priceMonthlyInr: 4999 },
    ],
    now: NOW,
    month: "2026-12",
    timeZone: "UTC",
    demo: false,
    ...extra,
  };
}

test("each limit as a bar with its figure, tone and what happens at the limit; minute and per-file keys in words", () => {
  const v = planTabView({ record: record(), globalBudget: 50_000, query: {} });
  assert.deepEqual(v.plan, { name: "Starter", version: "Version 2", started: "5 Nov 2026" });
  assert.equal(v.noPlan, null);
  assert.deepEqual(v.bars.map((b) => [b.key, b.figure, b.tone, b.fillClass]), [
    ["members", "2 of 2", "coral", "usage-fill w-100 plan-tone-coral"],
    ["captures_month", "41 of 50", "sun", "usage-fill w-84 plan-tone-sun"],
    ["imports_month", "1 of 10", "ok", "usage-fill w-12 plan-tone-ok"],
    // The plan's 1,00,000 tokens a day are capped by AI_DAILY_TOKEN_BUDGET.
    ["ai_tokens_day", "0 of 50,000", "ok", "usage-fill w-0 plan-tone-ok"],
  ]);
  for (const b of v.bars) assert.ok(BAR_STEPS.includes(Number(/w-(\d+)/.exec(b.fillClass)?.[1])), b.fillClass);
  const captures = v.bars.find((b) => b.key === "captures_month");
  assert.equal(captures?.sentence, "You have used 41 of 50 captures this month.");
  assert.equal(captures?.modeLabel, "Soft limit");
  assert.match(captures?.atLimit ?? "", /^Past the limit, use still goes ahead and is recorded for your statement/);
  const imports = v.bars.find((b) => b.key === "imports_month");
  assert.equal(imports?.atLimit, "At the limit, new imports are refused, with the reason. The count resets on 1 January.");
  assert.match(v.bars.find((b) => b.key === "ai_tokens_day")?.atLimit ?? "", /The count resets at 00:00 UTC on 11 December\.$/);
  assert.deepEqual(v.others.map((o) => [o.key, o.value]), [
    ["import_max_mb", "20 MB per file, hard"],
    ["mcp_calls_minute", "60 a minute, hard"],
  ]);
  assert.equal(v.limitsNote, "Anything not listed here is not limited by the plan.");
});

test("a soft limit's overage this month is said; no plan says what that means and limits nothing", () => {
  const over = planTabView({ record: record({ levels: { captures_month: 55 }, counters: { captures_month: { value: 55, overage: 5 } } }), globalBudget: 50_000, query: {} });
  const c = over.bars.find((b) => b.key === "captures_month");
  assert.deepEqual([c?.figure, c?.tone, c?.overage], ["55 of 50", "coral", "5 past the limit this month, recorded for your statement."]);
  const none = planTabView({ record: record({ plan: null, levels: {}, counters: {} }), globalBudget: 50_000, query: {} });
  assert.equal(none.plan, null);
  assert.equal(none.noPlan, `${NO_PLAN_TEXT}. No plan limit applies to this workspace: only the site's daily AI budget of 50,000 tokens caps AI use, and nothing else is counted against a limit.`);
  assert.deepEqual([none.bars, none.others, none.limitsNote], [[], [], null]);
  assert.equal(none.statement.plan, NO_PLAN_TEXT);
  assert.equal(none.statement.total, "₹5,000");
});

test("this month's charges and the statement estimate: plan plus charges, excluding GST, with the fixed labels", () => {
  const v = planTabView({ record: record(), globalBudget: 50_000, query: {} });
  assert.deepEqual(v.charges, [{ name: "Onboarding", quantity: "1", unitPrice: "₹5,000", amount: "₹5,000", added: "2 Dec 2026" }]);
  assert.deepEqual(v.statement, { plan: "₹999", charges: "₹5,000", total: "₹5,999", label: "Estimate. You will receive an invoice separately.", gstNote: "Excluding GST." });
  assert.equal(v.month, "December 2026");
  const bare = planTabView({ record: record({ charges: [], plan: { ...PLAN, priceMonthlyInr: null } }), globalBudget: 50_000, query: {} });
  assert.equal(bare.chargesEmpty, "No service charge was added this month.");
  assert.deepEqual([bare.statement.plan, bare.statement.total], ["No price yet", "₹0"]);
});

test("the request form: published plans to choose from, closed while a request is open, on a demo copy or with no plan published", () => {
  const v = planTabView({ record: record(), globalBudget: 50_000, query: {} });
  assert.deepEqual(v.choices, [
    { value: "starter", label: "Starter, ₹999 a month excluding GST" },
    { value: "growth", label: "Growth, ₹4,999 a month excluding GST" },
  ]);
  assert.equal(v.formClosed, null);
  const requests = [
    { id: "r2", requestedPlanCode: "growth", message: "We are three now.", status: "open" as const, operatorNote: null, createdAt: NOW, closedAt: null },
    { id: "r1", requestedPlanCode: "custom", message: null, status: "declined" as const, operatorNote: "Custom is for teams of 20 or more.", createdAt: new Date("2026-11-20T08:00:00Z"), closedAt: new Date("2026-11-21T08:00:00Z") },
  ];
  const open = planTabView({ record: record({ requests }), globalBudget: 50_000, query: { done: "requested" } });
  assert.match(open.formClosed ?? "", /^You have an open request/);
  assert.deepEqual(open.requests.map((r) => [r.plan, r.statusLabel, r.asked, r.closed, r.note]), [
    ["Growth", "Open", "10 Dec 2026", null, null],
    ["custom", "Declined", "20 Nov 2026", "21 Nov 2026", "Custom is for teams of 20 or more."],
  ]);
  assert.equal(open.done, PLAN_DONE.requested);
  assert.equal(planTabView({ record: record({ demo: true }), globalBudget: 1, query: {} }).formClosed, PLAN_ERRORS.demo);
  assert.match(planTabView({ record: record({ published: [] }), globalBudget: 1, query: {} }).formClosed ?? "", /^No plan is published yet/);
  assert.deepEqual([planTabView({ record: record(), globalBudget: 1, query: { error: "valueOf" } }).error, planTabView({ record: record(), globalBudget: 1, query: { error: "open_exists" } }).error], [null, PLAN_ERRORS.open_exists]);
});

test("planRequestAction: owner only, a plan code and an optional message of up to 500 characters, the store's refusals as codes", async () => {
  const calls: unknown[] = [];
  const store = (r: PlanRequestResult) => ({
    request: async (...args: unknown[]) => {
      calls.push(args);
      return r;
    },
  });
  const owner = { workspaceId: "ws", memberId: "m1", role: "owner" as const };
  assert.equal(await planRequestAction(store({ ok: true, id: "r" }), owner, { plan: "growth", message: " We are three now.\r\n " }), "/admin?tab=plan&done=requested");
  assert.deepEqual(calls, [["ws", "m1", { code: "growth", message: "We are three now." }]]);
  assert.equal(await planRequestAction(store({ ok: true, id: "r" }), owner, { plan: "growth", message: "" }), "/admin?tab=plan&done=requested");
  assert.deepEqual(calls[1], ["ws", "m1", { code: "growth", message: null }]);
  assert.equal(await planRequestAction(store({ ok: false, code: "open_exists" }), owner, { plan: "growth" }), "/admin?tab=plan&error=open_exists");
  assert.equal(await planRequestAction(store({ ok: false, code: "demo" }), owner, { plan: "growth" }), "/admin?tab=plan&error=demo");
  calls.length = 0;
  assert.equal(await planRequestAction(store({ ok: true, id: "r" }), { ...owner, role: "staff" }, { plan: "growth" }), "/admin");
  assert.equal(await planRequestAction(store({ ok: true, id: "r" }), owner, { plan: "Growth plan" }), "/admin?tab=plan&error=bad_plan");
  assert.equal(await planRequestAction(store({ ok: true, id: "r" }), owner, {}), "/admin?tab=plan&error=bad_plan");
  assert.equal(await planRequestAction(store({ ok: true, id: "r" }), owner, { plan: "growth", message: "m".repeat(MESSAGE_MAX + 1) }), "/admin?tab=plan&error=bad_message");
  assert.equal(calls.length, 0, "no refused request reaches the store");
  assert.equal(parseMessage("m".repeat(MESSAGE_MAX)), "m".repeat(MESSAGE_MAX));
  assert.equal(parseMessage("bell\u0007"), "invalid");
  for (const t of [...Object.values(PLAN_DONE), ...Object.values(PLAN_ERRORS)]) assert.ok(t.endsWith(".") && !t.includes("!"), t);
});

test("the tab's styles: every tone class has a rule, and the page shows the tab from components/admin/plan-tab.tsx", () => {
  const css = readFileSync("styles/pages/admin-tabs.css", "utf8");
  for (const tone of ["ok", "sun", "coral"]) assert.match(css, new RegExp(`\\.usage-fill\\.plan-tone-${tone} \\{`), tone);
  const tab = readFileSync("components/admin/plan-tab.tsx", "utf8");
  assert.doesNotMatch(tab, /\sstyle=\{/);
  assert.match(tab, /action="\/api\/admin\/plan-requests"/);
  assert.match(readFileSync("app/admin/page.tsx", "utf8"), /<PlanTab \{\.\.\.props\} \/>/);
});

// CR-01 task 59.2 (CR1-R54.7, CR1-R53.5): the Operator audit tab view-model. GET filters by operator, action and UTC dates
// with strict validation (a bad value is dropped with a fixed message and never echoed), 50 rows a page with the pager
// keeping the filters, and each row with the operator's email, the action in words, the target and a short summary.
// CR2-R16.1 (W1-J1): every Phase M action the console writes (plans, service charges, unit costs, plan requests) has words and
// a named target, and money in a summary reads in ₹ with Indian grouping.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MAX_OPS_AUDIT_PAGE,
  OPS_ACTION_WORDS,
  OPS_AUDIT_ERRORS,
  OPS_AUDIT_PAGE_SIZE,
  opsActionWords,
  opsAuditHref,
  opsAuditStoreQuery,
  opsAuditView,
  opsChangeSummary,
  opsTargetText,
  parseOpsAuditQuery,
} from "../../src/views/ops-audit.ts";
import type { OpsAuditRow } from "../../src/ops/pg-store.ts";

const OP = "0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b";
const JOB = "0190a5b2-7c3d-7e4f-8a9b-aaaaaaaaaaaa";
const WS = "0190a5b2-7c3d-7e4f-8a9b-bbbbbbbbbbbb";

test("parse: valid filters are kept", () => {
  assert.deepEqual(parseOpsAuditQuery({ operator: OP.toUpperCase(), action: "demo_purge_queued", from: "2026-12-01", to: "2026-12-03", page: "2" }), {
    operator: OP,
    action: "demo_purge_queued",
    from: "2026-12-01",
    to: "2026-12-03",
    page: 2,
    errors: [],
  });
  assert.deepEqual(parseOpsAuditQuery({}), { operator: null, action: null, from: null, to: null, page: 1, errors: [] });
  assert.deepEqual(parseOpsAuditQuery({ operator: "", action: "", from: "", to: "", page: "" }).errors, []);
});

test("parse: each bad value is dropped with its fixed message", () => {
  const f = parseOpsAuditQuery({ operator: "x' OR 1=1", action: "Demo Purge!", from: "2026-02-30", page: "0" });
  assert.deepEqual([f.operator, f.action, f.from, f.to, f.page], [null, null, null, null, 1]);
  assert.deepEqual(f.errors, ["operator", "action", "day", "page"]);
  const swapped = parseOpsAuditQuery({ from: "2026-12-03", to: "2026-12-01" });
  assert.deepEqual([swapped.from, swapped.to, swapped.errors], [null, null, ["order"]]);
  assert.deepEqual(parseOpsAuditQuery({ page: String(MAX_OPS_AUDIT_PAGE + 1) }).errors, ["page"]);
  for (const t of Object.values(OPS_AUDIT_ERRORS)) assert.ok(!t.includes("!"));
});

test("the store query asks for one page of 50", () => {
  assert.deepEqual(opsAuditStoreQuery(parseOpsAuditQuery({ operator: OP, page: "3" })), {
    operatorId: OP,
    action: null,
    from: null,
    to: null,
    limit: OPS_AUDIT_PAGE_SIZE,
    offset: 2 * OPS_AUDIT_PAGE_SIZE,
  });
});

const row = (extra: Partial<OpsAuditRow> = {}): OpsAuditRow => ({
  id: "r1",
  operatorId: OP,
  operatorEmail: "ops-one@example.com",
  action: "demo_purge_queued",
  targetKind: "job",
  targetId: JOB,
  before: null,
  after: { queue: "demo_cleanup", workspace_id: WS },
  at: new Date("2026-12-03T14:05:00Z"),
  ...extra,
});

test("rows show the operator's email, the action in words, the target and a short summary", () => {
  const v = opsAuditView({ rows: [row()], hasMore: false }, { operators: [{ id: OP, email: "ops-one@example.com" }], actions: ["demo_purge_queued", "signed_in"] }, parseOpsAuditQuery({}));
  assert.deepEqual(v.rows[0], {
    id: "r1",
    at: "3 Dec 2026, 14:05 UTC",
    atIso: "2026-12-03T14:05:00.000Z",
    operator: "ops-one@example.com",
    action: "Demo purge queued",
    code: "demo_purge_queued",
    target: "Job",
    targetRef: "…aaaaaaaa",
    summary: "queue: demo_cleanup; workspace id: …bbbbbb",
  });
  assert.equal(v.sentence, "Rows 1 to 1, newest first. Times are in UTC.");
  assert.deepEqual(v.operatorChoices, [
    { value: "", label: "All operators" },
    { value: OP, label: "ops-one@example.com" },
  ]);
  assert.deepEqual(
    v.actionChoices.map((c) => c.label),
    ["All actions", "Demo purge queued (demo_purge_queued)", "Signed in (signed_in)"],
  );
  assert.equal(v.clearHref, null);
  assert.equal(opsActionWords("plan_assigned"), "Plan assigned to a workspace");
});

test("the pager keeps the filters; an unlisted filter value still has a choice", () => {
  const f = parseOpsAuditQuery({ operator: OP, action: "signed_in", from: "2026-12-01", page: "2" });
  const v = opsAuditView({ rows: [row()], hasMore: true }, { operators: [], actions: [] }, f);
  assert.equal(v.prevHref, `/ops/audit?operator=${OP}&action=signed_in&from=2026-12-01`);
  assert.equal(v.nextHref, `/ops/audit?operator=${OP}&action=signed_in&from=2026-12-01&page=3`);
  assert.equal(v.clearHref, "/ops/audit");
  assert.equal(v.sentence, "Rows 51 to 51, newest first, filtered. Times are in UTC.");
  assert.ok(v.operatorChoices.some((c) => c.value === OP && c.label === "An operator not listed"));
  assert.ok(v.actionChoices.some((c) => c.value === "signed_in"));
  assert.equal(opsAuditHref({ operator: null, action: null, from: null, to: null }), "/ops/audit");
});

test("empty, filtered-empty and failed reads are said in words", () => {
  assert.equal(opsAuditView({ rows: [], hasMore: false }, null, parseOpsAuditQuery({})).sentence, "No operator audit rows yet.");
  assert.equal(opsAuditView({ rows: [], hasMore: false }, null, parseOpsAuditQuery({ action: "signed_in" })).sentence, "No operator audit rows match these filters.");
  const failed = opsAuditView(null, null, parseOpsAuditQuery({ action: "bad action" }));
  assert.match(failed.sentence, /could not be loaded/);
  assert.deepEqual(failed.errors, [OPS_AUDIT_ERRORS.action]);
});

/** Every action code written into ops_audit by the App and the migrations, read from the source. */
function writtenCodes(): string[] {
  const files = ["src/ops/pg-store.ts", "src/ops/auth-store.ts", "src/ops/add-operator.ts", "db/migrations/0035_ops_functions.sql", "db/migrations/0036_workspace_plans_usage.sql", "db/migrations/0040_workspace_go_live.sql", "db/migrations/0043_password_reset.sql"];
  const codes = new Set<string>();
  for (const f of files) {
    const t = readFileSync(f, "utf8");
    for (const m of t.matchAll(/audit\(tq?, operatorId, "([a-z_]+)"/g)) codes.add(m[1] ?? "");
    for (const m of t.matchAll(/ops_audit \(operator_id, action[^)]*\)\s*VALUES \(\S+, '([a-z_]+)'/g)) codes.add(m[1] ?? "");
    for (const m of t.matchAll(/AUDIT_SQL, \[[^,]+, "([a-z_]+)"/g)) codes.add(m[1] ?? "");
    // ops_set_live (0040) picks its code with a CASE: both branches are codes.
    for (const m of t.matchAll(/ops_audit \(operator_id, action[^)]*\)\s*VALUES \(\S+, CASE WHEN \S+ THEN '([a-z_]+)' ELSE '([a-z_]+)' END/g)) {
      codes.add(m[1] ?? "");
      codes.add(m[2] ?? "");
    }
  }
  codes.delete("");
  return [...codes].sort();
}

test("CR2-R16.1: every action code written to ops_audit has its own words", () => {
  const codes = writtenCodes();
  for (const c of ["plan_assigned", "charge_added", "plan_request_closed", "plan_created", "plan_published", "charge_created", "unit_cost_added", "demo_purge_queued", "signed_in", "workspace_went_live", "workspace_returned_to_sandbox"]) assert.ok(codes.includes(c), `${c} found in the source`);
  for (const c of codes) assert.ok(Object.hasOwn(OPS_ACTION_WORDS, c), `${c} has words`);
  for (const w of Object.values(OPS_ACTION_WORDS)) assert.ok(!w.includes("_") && !w.includes("!"), w);
  // A code from a newer release (for example a limit change) still reads as words.
  assert.equal(opsActionWords("limit_changed"), "Limit changed");
});

test("CR2-R16.1: the target of a Phase M row names the plan, charge, unit cost or requested plan", () => {
  const plan = { code: "starter", version: 2, name: "Starter", price_monthly_inr: 1500, price_yearly_inr: 15000, state: "draft", limits: {} };
  assert.equal(opsTargetText("plan", null, plan), "Plan starter, version 2");
  assert.equal(opsTargetText("plan", { code: "starter", version: 2, state: "published" }, { code: "starter", version: 2, state: "retired" }), "Plan starter, version 2");
  assert.equal(opsTargetText("plan", { display_order: { starter: 1 } }, { display_order: { starter: 0 } }), "Plans", "the reorder names no single plan");
  assert.equal(opsTargetText("service_charge", null, { code: "onboarding", name: "Onboarding", kind: "one_time", price_inr: 5000, state: "draft" }), "Service charge onboarding");
  assert.equal(opsTargetText("unit_cost", null, { key: "ai_input_per_1k_tokens", model: "model-a", value_inr: "0.0100" }), "Unit cost: AI cost per 1,000 input tokens (model-a)");
  assert.equal(opsTargetText("unit_cost", null, { key: "fixed_monthly", model: null, value_inr: "2500.0000", sharing: "even" }), "Unit cost: Fixed monthly cost of the stack");
  assert.equal(opsTargetText("plan_request", { status: "open", requested_plan_code: "growth" }, { status: "done" }), "Plan request for growth");
  assert.equal(opsTargetText("workspace", null, { plan_code: "starter" }), "Workspace");
  // Values that are not codes are left out rather than shown.
  assert.equal(opsTargetText("plan", null, { code: "<script>", version: 1 }), "Plans");
  assert.equal(opsTargetText("unit_cost", null, { key: "nope" }), "Unit cost");
});

test("CR2-R16.1: money in a Phase M summary reads in ₹ with Indian grouping, never Rs or a bare _inr field", () => {
  assert.equal(
    opsChangeSummary(null, { workspace_charge_id: WS, charge_code: "onboarding", quantity: 3, unit_price_inr: 45000, total_inr: 135000, note: false }),
    "workspace charge id: …bbbbbb; charge code: onboarding; quantity: 3; unit price: ₹45,000; 2 more",
  );
  assert.equal(opsChangeSummary({ price_monthly_inr: 1500 }, { price_monthly_inr: 2500 }), "monthly price: ₹1,500 → ₹2,500");
  assert.equal(opsChangeSummary(null, { price_yearly_inr: 1234567 }), "yearly price: ₹12,34,567");
  assert.equal(opsChangeSummary(null, { key: "ai_input_per_1k_tokens", value_inr: "0.0250" }), "key: ai_input_per_1k_tokens; rate: ₹0.025");
  assert.equal(opsChangeSummary(null, { price_inr: null }), "price: none");
  const v = opsAuditView(
    { rows: [row({ action: "charge_added", targetKind: "workspace", targetId: WS, after: { charge_code: "onboarding", total_inr: 150000 } })], hasMore: false },
    { operators: [], actions: ["charge_added"] },
    parseOpsAuditQuery({}),
  );
  assert.deepEqual([v.rows[0]?.action, v.rows[0]?.target, v.rows[0]?.summary], ["Service charge added to a workspace", "Workspace", "charge code: onboarding; total: ₹1,50,000"]);
  assert.ok(!JSON.stringify(v).includes("Rs "));
});

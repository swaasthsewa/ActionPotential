// CR-01 task 59.2 (CR1-R54.7, CR1-R53.5): the Operator audit tab view-model. GET filters by operator, action and UTC dates
// with strict validation (a bad value is dropped with a fixed message and never echoed), 50 rows a page with the pager
// keeping the filters, and each row with the operator's email, the action in words, the target and a short summary.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_OPS_AUDIT_PAGE, OPS_AUDIT_ERRORS, OPS_AUDIT_PAGE_SIZE, opsActionWords, opsAuditHref, opsAuditStoreQuery, opsAuditView, parseOpsAuditQuery } from "../../src/views/ops-audit.ts";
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
  assert.equal(opsActionWords("plan_assigned"), "Plan assigned");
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

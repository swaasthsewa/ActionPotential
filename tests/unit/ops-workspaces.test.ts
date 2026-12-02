// CR-01 task 59.2 (CR1-R54.6, CR1-P9): the Workspaces tab view-model. One row per workspace with the plan ("Not assigned"
// until plans exist), members, this month's usage per ops_usage key, storage, the estimated AI cost of the month, and the
// price and margin in plain words; demo copies after the others; 50 a page. The rows carry workspace-level fields only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_PLAN, NOT_ASSIGNED, NOT_PRICED, parseWorkspacesPage, USAGE_COLUMNS, USAGE_KEYS_SHOWN, workspacesView, WORKSPACES_PAGE_SIZE } from "../../src/views/ops-workspaces.ts";
import { OPS_USAGE_KEYS, type OpsWorkspaceSummary } from "../../src/ops/pg-store.ts";

const ws = (id: string, name: string, extra: Partial<OpsWorkspaceSummary> = {}): OpsWorkspaceSummary => ({
  id,
  name,
  planCode: null,
  planVersion: null,
  priceMonthlyInr: null,
  memberCount: 2,
  createdAt: new Date("2026-11-01T00:00:00Z"),
  sandbox: false,
  demo: false,
  ...extra,
});
const RATES = { inputPer1kInr: 0.5, outputPer1kInr: 1 };

test("every ops_usage key except members has a column; members has its own", () => {
  assert.deepEqual([...USAGE_KEYS_SHOWN].sort(), [...OPS_USAGE_KEYS].sort());
  assert.ok(!USAGE_COLUMNS.some((c) => (c.key as string) === "members"));
});

test("one row per workspace with usage, storage, estimated AI cost and plain words for plan, price and margin", () => {
  const v = workspacesView({
    summary: [ws("b", "Zed traders", { memberCount: 4 }), ws("d", "Sharma Educational Supplies", { demo: true, sandbox: true }), ws("a", "Asha exports", { planCode: "growth" })],
    usage: [
      { workspaceId: "b", key: "events", value: 3 },
      { workspaceId: "b", key: "captures_month", value: 1200 },
      { workspaceId: "b", key: "ai_tokens_month", value: 150_000 },
      { workspaceId: "a", key: "mcp_keys", value: 1 },
    ],
    storage: [
      { workspaceId: "b", bytes: 2048 },
      { workspaceId: "d", bytes: 5 * 1024 * 1024 },
    ],
    ai: [
      { workspaceId: "b", day: "2026-12-01", purpose: "chat_extract", model: "anthropic.claude", inputTokens: 2000, outputTokens: 1000, calls: 2 },
      { workspaceId: "d", day: "2026-12-01", purpose: "card_read", model: "simulator", inputTokens: 9999, outputTokens: 9999, calls: 9 },
    ],
    rates: RATES,
    month: "2026-12",
    page: 1,
  });
  assert.deepEqual(
    v.rows.map((r) => [r.name, r.tag, r.plan, r.members, r.storage, r.aiCost, r.price, r.margin]),
    [
      ["Asha exports", null, "growth", "2", "0 bytes", "Rs 0", NOT_PRICED, NO_PLAN],
      ["Zed traders", null, NOT_ASSIGNED, "4", "2 KB", "Rs 2", NOT_PRICED, NO_PLAN],
      ["Sharma Educational Supplies", "Demo copy", NOT_ASSIGNED, "2", "5 MB", "Rs 0", NOT_PRICED, NO_PLAN],
    ],
  );
  assert.deepEqual(v.rows[1]?.usage, { events: "3", mcp_keys: "0", captures_month: "1,200", imports_month: "0", ai_calls_month: "0", ai_tokens_month: "1,50,000" });
  assert.equal(v.sentence, "3 workspaces, of which 1 is a demo copy. Usage counts December 2026 in UTC.");
  assert.equal(v.empty, null);
  assert.deepEqual([v.prevHref, v.nextHref], [null, null]);
  assert.match(v.costNote, /estimate/);
  assert.ok(!/Phase M/i.test(JSON.stringify(v)));
});

test("no workspaces is said in words", () => {
  const v = workspacesView({ summary: [], usage: [], storage: [], ai: [], rates: RATES, month: "2026-12", page: 1 });
  assert.equal(v.empty, "There are no workspaces yet.");
  assert.deepEqual(v.rows, []);
});

test("50 rows a page, with previous and next links; a page past the end shows the last", () => {
  const summary = Array.from({ length: WORKSPACES_PAGE_SIZE + 7 }, (_, i) => ws(`id-${String(i).padStart(3, "0")}`, `Workspace ${String(i).padStart(3, "0")}`));
  const base = { summary, usage: [], storage: [], ai: [], rates: RATES, month: "2026-12" };
  const first = workspacesView({ ...base, page: 1 });
  assert.equal(first.rows.length, WORKSPACES_PAGE_SIZE);
  assert.deepEqual([first.prevHref, first.nextHref], [null, "/ops/workspaces?page=2"]);
  const second = workspacesView({ ...base, page: 2 });
  assert.equal(second.rows.length, 7);
  assert.deepEqual([second.prevHref, second.nextHref], ["/ops/workspaces", null]);
  assert.match(second.sentence, /Page 2 of 2\.$/);
  assert.equal(workspacesView({ ...base, page: 99 }).page, 2);
});

test("parseWorkspacesPage accepts whole numbers from 1 to 10,000 only", () => {
  assert.equal(parseWorkspacesPage("3"), 3);
  for (const bad of [undefined, "", "0", "-1", "1.5", "abc", "100001", "1e3"]) assert.equal(parseWorkspacesPage(bad), 1, String(bad));
});

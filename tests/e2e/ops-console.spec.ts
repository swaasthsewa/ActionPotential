// CR-01 tasks 59.1 and 59.2 (CR1-R54.1 to CR1-R54.7, CR1-R53.5, CR1-P9, CR1-P12) and the phase M tabs of tasks 62 to 65: the
// operator console tabs. An operator
// signs in and opens each tab (heading, key content, the tab marked current, no horizontal scroll, axe in every theme);
// queues a demo purge, which adds exactly one demo_purge_queued ops_audit row that the Operator audit tab then lists when
// filtered by action and by operator; and the Workspaces tab shows no person data of a Demo_Copy (no name, email or phone).
// Each test and viewport signs in with its own operator email (tests/e2e/ops-session.ts), all on OPS_ALLOWED_EMAILS.
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newOwner, test } from "./fixtures.ts";
import { persona, settled } from "./demo-helpers.ts";
import { demoPersonData, opsAuditCount } from "./ops-db.ts";
import { signInOperator } from "./ops-session.ts";
import { OPS_TABS } from "../../src/ops/tabs.ts";
import { DEMO_PURGE_NOTICES } from "../../src/views/ops-demo.ts";
import { AI_SPEND_ERRORS } from "../../src/views/ops-ai-spend.ts";
import { OPS_AUDIT_ERRORS } from "../../src/views/ops-audit.ts";

// Twelve tabs since phase M, each checked with axe in four themes: more than the default 30 s.
test.describe.configure({ timeout: 180_000 });

/** What each tab must show besides its heading. */
const KEY_CONTENT: Record<string, string[]> = {
  health: ["Processes", "Web", "Worker", "Scheduler", "Database", "Last deploy", "Uptime, last 24 hours"],
  jobs: ["Pending jobs", "Oldest pending job", "By kind and state", "Failures in the last 24 hours"],
  "ai-spend": ["Daily ceiling, tokens per workspace", "Cost (estimate), all workspaces", "Estimate"],
  "demo-copies": ["Age of the oldest", "Database size used", "Run demo purge now"],
  flags: ["/actionpotential/DEMO_ENABLED", "/actionpotential/AI_MODE", "/actionpotential/SANDBOX_MODE", "/actionpotential/AI_DAILY_TOKEN_BUDGET", "Sign-up mode", "/actionpotential/SIGNUP_OPEN", "Text model"],
  workspaces: ["Plan price", "Margin (Estimate)", "AI cost this month (Estimate)", "Costing per plan"],
  // Phase M (tasks 62 to 65): the seeded plans and charges of migrations 0029 and 0036.
  plans: ["Create a plan", "Starter, version 1", "Demo, version 1"],
  limits: ["What the modes do", "Team members", "Limits of Starter, version 1"],
  "unit-costs": ["Rates in force for", "Add a rate"],
  "service-charges": ["Booth kit", "Create a service charge"],
  "plan-requests": ["Open requests"],
  audit: ["Signed in", "Before and after"],
};

test("an operator opens every tab: heading, key content, current tab, no sideways scroll, no axe violations", async ({ page }, info) => {
  await signInOperator(page, "tabs", info);
  for (const tab of OPS_TABS) {
    await page.goto(`/ops/${tab.slug}`);
    await settled(page);
    const main = page.locator("main.ops-page");
    await expect(main.getByRole("heading", { level: 1, name: tab.label, exact: true }), tab.slug).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Operator console tabs" }).getByRole("link", { name: tab.label, exact: true })).toHaveAttribute("aria-current", "page");
    for (const text of KEY_CONTENT[tab.slug] ?? []) await expect(main, `${tab.slug}: ${text}`).toContainText(text);
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);
  }

  // Health: one row per process.
  await page.goto("/ops/health");
  await settled(page);
  for (const p of ["web", "worker", "scheduler"]) await expect(page.locator(`tr[data-process="${p}"]`)).toHaveCount(1);
  // Flags are read-only: the tab has no form, button, input or select.
  await page.goto("/ops/flags");
  await settled(page);
  await expect(page.locator("main :is(form, button, input, select, textarea)")).toHaveCount(0);
  // AI spend refuses a day that does not exist with its fixed text and shows the default window.
  await page.goto("/ops/ai-spend?from=2026-02-30&to=2026-03-01");
  await settled(page);
  await expect(page.locator("main [role=alert]")).toHaveText(AI_SPEND_ERRORS.bad_day);
  await expect(page.locator("main.ops-page")).not.toContainText("2026-02-30");
  // The audit list drops a malformed filter with its fixed text.
  await page.goto("/ops/audit?operator=not-an-id");
  await settled(page);
  await expect(page.locator("main [role=alert]")).toContainText(OPS_AUDIT_ERRORS.operator);
});

test("Run demo purge now queues the job with one ops_audit row, and the audit list filters by action and operator", async ({ page }, info) => {
  // ops_queue_demo_purge runs the job in a workspace, so make sure one exists. The workspace session does not reach /ops.
  await newOwner(page);
  const email = await signInOperator(page, "purge", info);
  const before = await opsAuditCount(email, "demo_purge_queued");

  await page.goto("/ops/demo-copies");
  await settled(page);
  await page.getByRole("button", { name: "Run demo purge now" }).click();
  await page.waitForURL((u) => u.pathname === "/ops/demo-copies" && u.searchParams.get("notice") === "purge_queued");
  await settled(page);
  await expect(page.locator("main [role=status]")).toHaveText(DEMO_PURGE_NOTICES.purge_queued);
  expect(await opsAuditCount(email, "demo_purge_queued")).toBe(before + 1);
  await expectNoHorizontalScroll(page);

  // Filter by action.
  await page.goto("/ops/audit");
  await settled(page);
  await page.getByLabel("Action", { exact: true }).selectOption("demo_purge_queued");
  await page.getByRole("button", { name: "Filter" }).click();
  await page.waitForURL((u) => u.pathname === "/ops/audit" && u.searchParams.get("action") === "demo_purge_queued");
  await settled(page);
  const rows = page.locator("main tbody tr");
  await expect(rows.first()).toBeVisible();
  const actions = await rows.evaluateAll((trs) => trs.map((tr) => tr.getAttribute("data-action")));
  expect(new Set(actions)).toEqual(new Set(["demo_purge_queued"]));

  // Then by operator as well: exactly this operator's purge rows, one more than before.
  await page.getByLabel("Operator", { exact: true }).selectOption({ label: email });
  await page.getByRole("button", { name: "Filter" }).click();
  await page.waitForURL((u) => u.searchParams.get("operator") !== null && u.searchParams.get("action") === "demo_purge_queued");
  await settled(page);
  await expect(rows).toHaveCount(before + 1);
  for (const cell of await rows.locator("td:nth-child(2)").allInnerTexts()) expect(cell.trim()).toBe(email);
  await expect(rows.first()).toContainText("Demo purge queued");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  // Filter by operator alone: the sign-in of this test is there too.
  await page.getByLabel("Action", { exact: true }).selectOption("");
  await page.getByRole("button", { name: "Filter" }).click();
  await page.waitForURL((u) => u.searchParams.get("operator") !== null && u.searchParams.get("action") === "");
  await settled(page);
  await expect(page.locator('main tbody tr[data-action="signed_in"]').first()).toBeVisible();
});

test("the Workspaces tab shows no person data of a demo copy: no name, email or phone", async ({ page }, info) => {
  // A Demo_Copy of the seed, full of people, then the operator console in the same browser (the zones keep the sessions apart).
  await persona(page);
  await signInOperator(page, "people", info);
  await page.goto("/ops/workspaces");
  await settled(page);
  const main = page.locator("main.ops-page");
  await expect(main.getByRole("heading", { level: 1, name: "Workspaces" })).toBeVisible();
  await expect(main.locator("tbody tr").first()).toBeVisible();
  await expect(main).toContainText("Demo copy");
  await expect(main).toContainText("Not assigned");
  await expect(main).toContainText("Not priced");
  await expect(main).toContainText("No plan");
  const text = await main.innerText();
  const people = await demoPersonData();
  expect(people.length, "the demo copy has people").toBeGreaterThan(0);
  for (const value of people) expect(text.toLowerCase(), "person data on the Workspaces tab").not.toContain(value.toLowerCase());
  expect(text).not.toMatch(/@/);
  expect(text).not.toMatch(/\+91|\b\d{5}\s?\d{5}\b/);
  await expectNoHorizontalScroll(page);
});

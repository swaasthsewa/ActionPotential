// CR-01 tasks 59.1 and 59.2 (CR1-R54.1 to CR1-R54.7, CR1-R53.5, CR1-P9, CR1-P12) and the phase M tabs of tasks 62 to 65: the
// operator console tabs. An operator
// signs in and opens each tab (heading, key content, the tab marked current, no horizontal scroll, axe in every theme);
// queues a demo purge, which adds exactly one demo_purge_queued ops_audit row that the Operator audit tab then lists when
// filtered by action and by operator; and the Workspaces tab shows no person data of a Demo_Copy (no name, email or phone).
// Each test and viewport signs in with its own operator email (tests/e2e/ops-session.ts), all on OPS_ALLOWED_EMAILS.
// CR-02 W2-J5 (CR2-R30.1, CR2-R30.2): Go live and Return to sandbox from the Workspaces tab, with the preflight checks and a
// required reason, one ops_audit row each, and the owner's read-only status on /admin; a demo copy offers neither.
// WRITTEN, NOT YET RUN (CR-02 Wave 2): Z0 runs Playwright at the end of the wave.
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newEmail, newOwner, signIn, signUp, test } from "./fixtures.ts";
import { persona, settled } from "./demo-helpers.ts";
import { demoPersonData, opsAuditCount } from "./ops-db.ts";
import { signInOperator } from "./ops-session.ts";
import { OPS_TABS } from "../../src/ops/tabs.ts";
import { DEMO_PURGE_NOTICES } from "../../src/views/ops-demo.ts";
import { AI_SPEND_ERRORS } from "../../src/views/ops-ai-spend.ts";
import { OPS_AUDIT_ERRORS } from "../../src/views/ops-audit.ts";
import { WORKSPACE_ERRORS, WORKSPACE_NOTICES } from "../../src/views/ops-workspaces.ts";
import { GO_LIVE_WORDS } from "../../src/ops/go-live.ts";

// Twelve tabs since phase M, each checked with axe in four themes: more than the default 30 s.
test.describe.configure({ timeout: 180_000 });

/** What each tab must show besides its heading. */
const KEY_CONTENT: Record<string, string[]> = {
  health: ["Processes", "Web", "Worker", "Scheduler", "Database", "Last deploy", "Uptime, last 24 hours"],
  jobs: ["Pending jobs", "Oldest pending job", "By kind and state", "Failures in the last 24 hours"],
  "ai-spend": ["Daily ceiling, tokens per workspace", "Cost (estimate), all workspaces", "Estimate"],
  "demo-copies": ["Age of the oldest", "Database size used", "Run demo purge now"],
  flags: ["/actionpotential/DEMO_ENABLED", "/actionpotential/AI_MODE", "/actionpotential/SANDBOX_MODE", "/actionpotential/AI_DAILY_TOKEN_BUDGET", "Sign-up mode", "/actionpotential/SIGNUP_OPEN", "Text model"],
  workspaces: ["Plan price", "Margin (Estimate)", "AI cost this month (Estimate)", "Costing per plan", "Sandbox mode"],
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
  // CR2-R30.1: a demo copy offers no Go live and no Return to sandbox, only its checks.
  const demoRows = main.locator("tbody tr").filter({ hasText: "Demo copy" });
  await expect(demoRows.first()).toBeVisible();
  await expect(demoRows.first().locator('[data-go-live-action="none"]')).toHaveCount(1);
  await expect(demoRows.locator("textarea[name=reason]")).toHaveCount(0);
  const text = await main.innerText();
  const people = await demoPersonData();
  expect(people.length, "the demo copy has people").toBeGreaterThan(0);
  for (const value of people) expect(text.toLowerCase(), "person data on the Workspaces tab").not.toContain(value.toLowerCase());
  expect(text).not.toMatch(/@/);
  expect(text).not.toMatch(/\+91|\b\d{5}\s?\d{5}\b/);
  await expectNoHorizontalScroll(page);
});

test("CR2-R30.1, CR2-R30.2: Go live needs the checks and a reason, Return to sandbox needs a reason, each adds one ops_audit row, and the owner sees it", async ({ page }, info) => {
  // A real workspace with a name only this test uses, so the search finds its one row.
  const name = `E2E go live ${info.project.name} ${Date.now().toString(36)}`;
  const creds = await signUp(page, newEmail(), name);
  await signIn(page, creds.email, creds.password);
  await page.waitForURL((u) => u.pathname === "/");

  // The owner sees Sandbox mode and the open checks, read-only.
  await page.goto("/admin?tab=workspace");
  await settled(page);
  const status = page.locator("section.admin-go-live");
  await expect(status.getByRole("heading", { name: "Go live status" })).toBeVisible();
  await expect(status).toHaveAttribute("data-go-live", "sandbox");
  await expect(status.locator('[data-check="grievance_contact"]')).toContainText("Open");
  await expect(status.locator('[data-check="plan"]')).toContainText("Open");
  await expect(status.locator('[data-check="owner_mfa"]')).toContainText("Not available yet");
  await expect(status.locator('[data-check="domain"]')).toContainText("Not required");
  await expect(status.locator("form, button, input, textarea, select")).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  await page.locator("input[name=grievanceContact]").fill("grievance@example.com");
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.waitForURL(/\/admin\?tab=workspace&saved=1/);
  await expect(page.locator("section.admin-go-live").locator('[data-check="grievance_contact"]')).toContainText("Met");

  const email = await signInOperator(page, "golive", info);
  const liveBefore = await opsAuditCount(email, "workspace_went_live");
  const backBefore = await opsAuditCount(email, "workspace_returned_to_sandbox");
  const search = `/ops/workspaces?q=${encodeURIComponent(name)}`;
  await page.goto(search);
  await settled(page);
  const row = page.locator("main.ops-page tbody tr").filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row.locator('[data-cell="go-live"]')).toHaveText("Sandbox mode");
  // No plan yet: the checks show, and Go live is not offered.
  await expect(row.locator('[data-go-live-action="none"]')).toHaveCount(1);
  await row.getByText("Go live checks").click();
  await expect(row.locator('[data-check="plan"]')).toContainText(GO_LIVE_WORDS.plan_missing);

  // Assign the published Demo plan, then the row offers Go live.
  await row.getByText("Assign plan").click();
  const select = row.locator("select[name=planId]");
  const demoPlan = await select.locator("option").filter({ hasText: /^Demo, version \d+/ }).first().getAttribute("value");
  expect(demoPlan).toBeTruthy();
  await select.selectOption(demoPlan ?? "");
  await row.getByRole("button", { name: "Assign", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/ops/workspaces" && u.searchParams.get("notice") === "plan_assigned");
  await settled(page);

  const ready = page.locator("main.ops-page tbody tr").filter({ hasText: name });
  await expect(ready.locator('[data-go-live-action="go_live"]')).toHaveCount(1);
  await ready.locator('[data-go-live-action="go_live"] > summary').click();
  await expect(ready.locator("ul.ops-go-live-checks li[data-ok=no]")).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  // A blank reason is refused with its fixed words, and nothing changes.
  await ready.locator("textarea[name=reason]").fill("   ");
  await ready.getByRole("button", { name: "Go live", exact: true }).click();
  await page.waitForURL((u) => u.searchParams.get("error") === "bad_reason");
  await settled(page);
  await expect(page.locator("main [role=alert]")).toHaveText(WORKSPACE_ERRORS.bad_reason);
  expect(await opsAuditCount(email, "workspace_went_live")).toBe(liveBefore);

  const again = page.locator("main.ops-page tbody tr").filter({ hasText: name });
  await again.locator('[data-go-live-action="go_live"] > summary').click();
  await again.locator("textarea[name=reason]").fill("Checks met and the owner asked to go live.");
  await again.getByRole("button", { name: "Go live", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/ops/workspaces" && u.searchParams.get("notice") === "went_live");
  await settled(page);
  await expect(page.locator("main [role=status][data-notice]")).toHaveText(WORKSPACE_NOTICES.went_live);
  expect(await opsAuditCount(email, "workspace_went_live")).toBe(liveBefore + 1);
  const live = page.locator("main.ops-page tbody tr").filter({ hasText: name });
  await expect(live.locator('[data-cell="go-live"]')).toContainText(/^Live since \d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2} UTC$/);

  // Return to sandbox, with its own reason.
  await live.locator('[data-go-live-action="return_to_sandbox"] > summary').click();
  await live.locator("textarea[name=reason]").fill("The owner asked to pause.");
  await live.getByRole("button", { name: "Return to sandbox", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/ops/workspaces" && u.searchParams.get("notice") === "returned_to_sandbox");
  await settled(page);
  expect(await opsAuditCount(email, "workspace_returned_to_sandbox")).toBe(backBefore + 1);
  expect(await opsAuditCount(email, "workspace_went_live")).toBe(liveBefore + 1);
  await expect(page.locator("main.ops-page tbody tr").filter({ hasText: name }).locator('[data-cell="go-live"]')).toHaveText("Sandbox mode");
  await expectNoAxeViolationsInAllThemes(page);

  // The operator audit lists both, by action.
  await page.goto("/ops/audit?action=workspace_went_live");
  await settled(page);
  await expect(page.locator('main tbody tr[data-action="workspace_went_live"]').first()).toContainText("Workspace went live");

  // The owner (the workspace session is still there) sees Sandbox mode, the newest change and its reason, and the audit row.
  await page.goto("/admin?tab=workspace");
  await settled(page);
  const after = page.locator("section.admin-go-live");
  await expect(after).toHaveAttribute("data-go-live", "sandbox");
  await expect(after).toContainText("Returned to Sandbox mode on");
  await expect(after).toContainText("Reason given by the operator: The owner asked to pause.");
  await page.goto("/admin?tab=audit&action=workspace.");
  await settled(page);
  const rows = page.locator('.admin-panel tbody tr[data-action^="workspace."]');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Site operator");
});

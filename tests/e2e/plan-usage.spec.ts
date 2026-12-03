// CR-01 task 65.2 (CR1-R59.1, CR1-R59.2, CR1-R56.4, CR1-R51.1, CR1-R13.1, CR1-P12): the /admin Plan and usage tab and the
// plan change request, end to end. The owner sees the plan, a bar per limit with "41 of 50" (sun at 80%, coral at the limit),
// what happens at each limit and the statement estimate; requests a plan change; an operator in a separate browser marks it
// done with a note on the Plan requests tab of /ops (one ops_audit row); the owner then sees the note. Staff cannot open the
// tab. axe in every theme and no sideways scroll at every viewport.
// Isolation: the workspace is this test's own (a new sign-up) and its plan has a unique code, removed afterwards
// (tests/e2e/plans-db.ts), so no other spec sees its low limits; while it is published the test holds the catalogue lock shared
// (catalogue-lock.ts).
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newEmail, signIn, signUp, test } from "./fixtures.ts";
import { open, persona, settled } from "./demo-helpers.ts";
import { signInOperator } from "./ops-session.ts";
import { setUsage, workspaceOfEmail } from "./limits-db.ts";
import { assignPricedPlan, opsWriteCount, removeConsoleData, testPlanCode, uniqueHex } from "./plans-db.ts";
import { holdWhilePublishing } from "./catalogue-lock.ts";
import { PLAN_DONE } from "../../src/views/admin-plan.ts";
import { REQUEST_NOTICES } from "../../src/views/ops-plan-requests.ts";
import { STATEMENT_GST_NOTE, STATEMENT_LABEL } from "../../src/ops/costing.ts";

test.describe.configure({ timeout: 240_000 });

const REFUSAL = "Only the owner can open this page. Ask the owner if you need it.";
const planTab = (page: Page) => page.locator('.admin-panel[data-tab="plan"]');

test("the owner sees the bars and the statement estimate, asks for a plan change, and sees the operator's note once it is done", async ({ page, browser, clientIp }, info) => {
  const tag = uniqueHex();
  const planName = `E2E Usage ${tag}`;
  const owner = await signUp(page, newEmail(), `E2E usage ${tag}`);
  await signIn(page, owner.email, owner.password);
  await page.waitForURL((u) => u.pathname === "/");
  const ws = await workspaceOfEmail(owner.email);
  // The plan below is published; /pricing's "nothing published" check waits until it is removed (catalogue-lock.ts).
  const code = testPlanCode("e2e_use");
  const release = await holdWhilePublishing();
  try {
    await assignPricedPlan(ws, {
      code,
      name: planName,
      priceMonthlyInr: 999,
      limits: {
        members: { value: 1, mode: "hard" },
        captures_month: { value: 50, mode: "soft" },
        imports_month: { value: 10, mode: "hard" },
        mcp_calls_minute: { value: 60, mode: "hard" },
      },
    });
    await setUsage(ws, "captures_month", 41);

    // ── The tab: plan, bars, what happens at each limit, the statement estimate ──
    await open(page, "/admin?tab=plan");
    const tab = planTab(page);
    await expect(page.getByRole("navigation", { name: "Admin sections" }).getByRole("link", { name: "Plan and usage" })).toHaveAttribute("aria-current", "page");
    await expect(tab.getByRole("heading", { level: 2, name: planName })).toBeVisible();
    await expect(tab).toContainText("Version 1");
    const captures = tab.locator('li[data-limit="captures_month"]');
    await expect(captures).toHaveAttribute("data-tone", "sun");
    await expect(captures.locator(".usage-num")).toHaveText("41 of 50");
    await expect(captures).toContainText("You have used 41 of 50 captures this month.");
    await expect(captures).toContainText("Soft limit. Past the limit, use still goes ahead and is recorded for your statement.");
    const members = tab.locator('li[data-limit="members"]');
    await expect(members).toHaveAttribute("data-tone", "coral");
    await expect(members.locator(".usage-num")).toHaveText("1 of 1");
    await expect(members).toContainText("Hard limit. At the limit, new invites are refused, with the reason.");
    await expect(tab.locator('li[data-limit="imports_month"]')).toHaveAttribute("data-tone", "ok");
    await expect(tab.locator('li[data-limit="imports_month"]')).toContainText("The count resets on 1 ");
    await expect(tab.locator('li[data-limit="mcp_calls_minute"]')).toContainText("60 a minute, hard");
    await expect(tab).toContainText("No service charge was added this month.");
    await expect(tab.locator(".plan-statement-total")).toContainText("₹999");
    await expect(tab).toContainText(STATEMENT_LABEL);
    await expect(tab).toContainText(STATEMENT_GST_NOTE);
    // The 80% notice of CR1-R56.4 is on the page too.
    await expect(page.getByRole("region", { name: "Plan limits" })).toContainText("You have used 41 of 50 captures this month.");
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);

    // ── Request a plan change ──
    await tab.locator("#plan-request-plan").selectOption({ label: `${planName}, ₹999 a month excluding GST` });
    await tab.locator("#plan-request-message").fill("We are three people now.");
    await tab.getByRole("button", { name: "Request a plan change" }).click();
    await page.waitForURL((u) => u.pathname === "/admin" && u.searchParams.get("tab") === "plan" && u.searchParams.get("done") === "requested");
    await settled(page);
    await expect(tab.locator("[role=status]")).toHaveText(PLAN_DONE.requested);
    const mine = tab.locator("li[data-request]");
    await expect(mine).toHaveCount(1);
    await expect(mine).toHaveAttribute("data-status", "open");
    await expect(mine).toContainText("Your message: We are three people now.");
    // One open request at a time: the form is gone until the operator answers.
    await expect(tab.getByRole("button", { name: "Request a plan change" })).toHaveCount(0);
    await expect(tab).toContainText("You have an open request.");
    await expectNoHorizontalScroll(page);
    const requestId = await mine.getAttribute("data-request");
    expect(requestId).toBeTruthy();

    // ── An operator, in a separate browser, marks it done with a note ──
    const ops = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": clientIp }, viewport: page.viewportSize() ?? undefined });
    try {
      const op = await ops.newPage();
      const email = await signInOperator(op, "requests", info);
      const writes = await opsWriteCount(email);
      await op.goto("/ops/plan-requests");
      await settled(op);
      const req = op.locator(`li[data-request="${requestId}"]`);
      await expect(req).toContainText(`E2E usage ${tag}`);
      await expect(req).toContainText(`${planName} (${code})`);
      await expect(req).toContainText("We are three people now.");
      await expectNoHorizontalScroll(op);
      await expectNoAxeViolationsInAllThemes(op);
      await req.locator("textarea[name=note]").fill("Done: you now have room for three members.");
      await req.getByRole("button", { name: "Mark done" }).click();
      await op.waitForURL((u) => u.pathname === "/ops/plan-requests" && u.searchParams.get("notice") === "request_done");
      await settled(op);
      await expect(op.locator("main [role=status]")).toHaveText(REQUEST_NOTICES.request_done);
      expect(await opsWriteCount(email), "exactly one ops_audit row").toBe(writes + 1);
      await expect(op.locator(`li[data-request="${requestId}"]`)).toHaveCount(0);
      await op.goto("/ops/plan-requests?status=done");
      await settled(op);
      await expect(op.locator(`li[data-request="${requestId}"]`)).toContainText("Done: you now have room for three members.");
      await expectNoHorizontalScroll(op);
    } finally {
      await ops.close();
    }

    // ── The owner sees the note, and may ask again ──
    await open(page, "/admin?tab=plan");
    const closed = planTab(page).locator(`li[data-request="${requestId}"]`);
    await expect(closed).toHaveAttribute("data-status", "done");
    await expect(closed).toContainText("Operator's note: Done: you now have room for three members.");
    await expect(planTab(page).getByRole("button", { name: "Request a plan change" })).toBeVisible();
    await expectNoHorizontalScroll(page);
  } finally {
    await removeConsoleData({ planCodes: [code] });
    await release();
  }
});

test("staff cannot open the Plan and usage tab or post a plan change request", async ({ page }) => {
  await persona(page, "Booth staff");
  await open(page, "/admin?tab=plan");
  await expect(page.locator("main [role=alert]")).toHaveText(REFUSAL);
  await expect(page.locator('.admin-panel[data-tab="plan"]')).toHaveCount(0);
  await expect(page.locator("main form")).toHaveCount(0);
  const origin = new URL(page.url()).origin;
  const res = await page.request.post("/api/admin/plan-requests", { form: { plan: "starter" }, headers: { origin }, maxRedirects: 0 });
  expect(res.status()).toBe(303);
  expect(res.headers()["location"]).toBe("/admin");
  await expectNoHorizontalScroll(page);
});

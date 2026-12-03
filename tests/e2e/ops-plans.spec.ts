// CR-01 tasks 62.1, 63.1, 64.1 and 65.1 (CR1-R55.1, CR1-R55.2, CR1-R55.4, CR1-R56.1, CR1-R57.1, CR1-R57.3, CR1-R58.1,
// CR1-R58.3, CR1-R54.6, CR1-R59.1, CR1-R53.5, CR1-P12): the operator console's plan, limit, service charge and unit cost
// writes, end to end. An operator creates a plan draft with prices and features, sets its limits on the Limits tab, publishes
// it, edits it (a new draft version appears and the published version is unchanged), publishes a service charge, assigns the
// plan to a fresh workspace and adds the charge to it on the Workspaces tab, then enters a unit cost and sees the workspace's
// estimate change. Every write adds exactly one ops_audit row. The workspace's owner then sees the plan, the charge and the
// statement estimate on the Plan and usage tab of /admin.
// Isolation: the workspace is this test's own (a new sign-up with a unique name, which no other spec uses), the plan and
// charge codes are unique, and both are removed afterwards (tests/e2e/plans-db.ts). The unit cost step runs one test at a
// time across workers (withUnitCostLock) and its rate is deleted before the lock is released. While its plan is published the
// test holds the catalogue lock shared, so the /pricing check of marketing.spec.ts never sees it (catalogue-lock.ts).
import type { Locator, Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newEmail, signIn, signUp, test } from "./fixtures.ts";
import { settled } from "./demo-helpers.ts";
import { signInOperator } from "./ops-session.ts";
import { workspaceOfEmail } from "./limits-db.ts";
import { lastDayOfThisMonth, opsWriteCount, removeConsoleData, removeUnitCost, uniqueHex, withUnitCostLock } from "./plans-db.ts";
import { holdWhilePublishing } from "./catalogue-lock.ts";
import { PLAN_NOTICES } from "../../src/views/ops-plans.ts";
import { LIMIT_NOTICES } from "../../src/views/ops-limits.ts";
import { CHARGE_NOTICES } from "../../src/views/ops-charges.ts";
import { UNIT_COST_NOTICES } from "../../src/views/ops-unit-costs.ts";
import { WORKSPACE_NOTICES } from "../../src/views/ops-workspaces.ts";
import { STATEMENT_GST_NOTE, STATEMENT_LABEL } from "../../src/ops/costing.ts";

test.describe.configure({ timeout: 300_000 });

const main = (page: Page): Locator => page.locator("main.ops-page");
const notice = (page: Page): Locator => main(page).locator("[role=status][data-notice]");

/** Submits a form and waits for the 303 back to `path` with ?notice=`code`. */
async function expectNotice(page: Page, path: string, code: string, text: string): Promise<void> {
  await page.waitForURL((u) => u.pathname === path && u.searchParams.get("notice") === code);
  await settled(page);
  await expect(notice(page)).toHaveText(text);
}

test("an operator prices, limits, publishes and versions a plan, assigns it with a service charge, and a unit cost moves the estimate", async ({ page }, info) => {
  const tag = uniqueHex();
  const code = `e2e_plan_${tag}`;
  const planName = `E2E Plan ${tag}`;
  const chargeCode = `e2e_chg_${tag}`;
  const chargeName = `E2E set-up ${tag}`;
  const wsName = `E2E plans ${tag}`;
  const owner = await signUp(page, newEmail(), wsName);
  await signIn(page, owner.email, owner.password);
  await page.waitForURL((u) => u.pathname === "/");
  const ws = await workspaceOfEmail(owner.email);

  // This test publishes a plan; /pricing's "nothing published" check waits until it is removed (catalogue-lock.ts).
  const release = await holdWhilePublishing();
  try {
    const email = await signInOperator(page, "plans", info);
    let writes = await opsWriteCount(email);
    const oneMoreWrite = async (): Promise<void> => {
      writes += 1;
      expect(await opsWriteCount(email), "exactly one ops_audit row for the write").toBe(writes);
    };

    // ── Create a plan draft with its prices and features ──
    await page.goto("/ops/plans");
    await settled(page);
    await page.locator("#new-plan-code").fill(code);
    await page.locator("#new-plan-name").fill(planName);
    await page.locator("#new-plan-description").fill("A plan made by the console spec.");
    await page.locator("#new-plan-monthly").fill("1499");
    await page.locator("#new-plan-yearly").fill("14990");
    await page.locator("#new-plan-features").fill("Expo Mode capture\nKiro Lab");
    await page.getByRole("button", { name: "Create plan" }).click();
    await expectNotice(page, "/ops/plans", "plan_created", PLAN_NOTICES.plan_created);
    await oneMoreWrite();
    const v1 = main(page).locator(`article[data-plan-code="${code}"][data-version="1"]`);
    await expect(v1).toHaveAttribute("data-state", "draft");
    await expect(v1).toContainText("₹1,499 a month, excluding GST");
    await expect(v1).toContainText("Kiro Lab");
    const v1Id = await v1.getAttribute("data-plan-id");
    expect(v1Id).toBeTruthy();
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);

    // A wrong price is refused with its fixed words and writes nothing.
    await v1.locator("summary", { hasText: "Edit draft" }).click();
    await v1.locator('input[name="monthly"]').fill("1,999");
    // The browser's own pattern check would stop the form; the server's check is what is tested here.
    await v1.locator("form.ops-form").evaluate((f) => f.setAttribute("novalidate", ""));
    await v1.getByRole("button", { name: "Save draft" }).click();
    await page.waitForURL((u) => u.searchParams.get("error") === "bad_price");
    await settled(page);
    await expect(main(page).locator("[role=alert][data-error]")).toContainText("Prices are whole rupees excluding GST");
    await expect(v1).toContainText("₹1,499 a month, excluding GST");
    expect(await opsWriteCount(email)).toBe(writes);

    // Edit the draft's price.
    await v1.locator("summary", { hasText: "Edit draft" }).click();
    await v1.locator('input[name="monthly"]').fill("1999");
    await v1.getByRole("button", { name: "Save draft" }).click();
    await expectNotice(page, "/ops/plans", "draft_saved", PLAN_NOTICES.draft_saved);
    await oneMoreWrite();
    await expect(v1).toContainText("₹1,999 a month, excluding GST");

    // ── Set its limits on the Limits tab ──
    await page.goto("/ops/limits");
    await settled(page);
    const form = main(page).locator(`section[data-plan-id="${v1Id}"]`);
    await form.locator('input[name="limit_members_value"]').fill("5");
    await form.locator('select[name="limit_members_mode"]').selectOption("hard");
    await form.locator('input[name="limit_captures_month_value"]').fill("500");
    await form.locator('select[name="limit_captures_month_mode"]').selectOption("soft");
    await form.getByRole("button", { name: /^Save the limits of / }).click();
    await expectNotice(page, "/ops/limits", "limits_saved", LIMIT_NOTICES.limits_saved);
    await oneMoreWrite();
    const membersRow = main(page).locator('tr[data-limit="members"]');
    await expect(membersRow).toContainText("5 members");
    await expect(main(page).locator('tr[data-limit="captures_month"]')).toContainText("500 a month");
    await expect(main(page)).toContainText("At the limit the action is refused");
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);

    // ── Publish it ──
    await page.goto("/ops/plans");
    await settled(page);
    await v1.getByRole("button", { name: `Publish ${planName}, version 1` }).click();
    await expectNotice(page, "/ops/plans", "plan_published", PLAN_NOTICES.plan_published);
    await oneMoreWrite();
    await expect(v1).toHaveAttribute("data-state", "published");
    await expect(v1.locator("summary", { hasText: "Edit draft" })).toHaveCount(0);

    // ── Edit it: a new draft version; the published version is unchanged ──
    await v1.getByRole("button", { name: `Edit ${planName}, version 1 as a new draft version` }).click();
    await expectNotice(page, "/ops/plans", "draft_created", PLAN_NOTICES.draft_created);
    await oneMoreWrite();
    const v2 = main(page).locator(`article[data-plan-code="${code}"][data-version="2"]`);
    await expect(v2).toHaveAttribute("data-state", "draft");
    await v2.locator("summary", { hasText: "Edit draft" }).click();
    await v2.locator('input[name="monthly"]').fill("2999");
    await v2.getByRole("button", { name: "Save draft" }).click();
    await expectNotice(page, "/ops/plans", "draft_saved", PLAN_NOTICES.draft_saved);
    await oneMoreWrite();
    await expect(v2).toContainText("₹2,999 a month, excluding GST");
    await expect(v1).toHaveAttribute("data-state", "published");
    await expect(v1).toContainText("₹1,999 a month, excluding GST");
    await expect(v1.locator('li[data-limit="members"]')).toContainText("5 members");

    // ── A service charge: create and publish ──
    await page.goto("/ops/service-charges");
    await settled(page);
    await page.locator("#new-charge-code").fill(chargeCode);
    await page.locator("#new-charge-name").fill(chargeName);
    await page.locator("#new-charge-kind").selectOption("one_time");
    await page.locator("#new-charge-description").fill("A set-up day for the console spec.");
    await page.locator("#new-charge-price").fill("5000");
    await page.getByRole("button", { name: "Create service charge" }).click();
    await expectNotice(page, "/ops/service-charges", "charge_created", CHARGE_NOTICES.charge_created);
    await oneMoreWrite();
    const charge = main(page).locator(`article[data-charge-code="${chargeCode}"]`);
    await charge.getByRole("button", { name: `Publish ${chargeName}` }).click();
    await expectNotice(page, "/ops/service-charges", "charge_published", CHARGE_NOTICES.charge_published);
    await oneMoreWrite();
    await expect(charge).toHaveAttribute("data-state", "published");
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);

    // ── Assign the plan to the workspace ──
    const wsPath = `/ops/workspaces?q=${encodeURIComponent(wsName)}`;
    await page.goto(wsPath);
    await settled(page);
    const row = main(page).locator(`tr[data-workspace="${ws}"]`);
    await expect(row).toContainText("Not assigned");
    await row.locator("summary", { hasText: "Assign plan" }).click();
    await row.locator('select[name="planId"]').selectOption({ label: `${planName}, version 1 (₹1,999 a month or ₹14,990 a year)` });
    await row.getByRole("button", { name: "Assign", exact: true }).click();
    await page.waitForURL((u) => u.pathname === "/ops/workspaces" && u.searchParams.get("notice") === "plan_assigned" && u.searchParams.get("q") === wsName);
    await settled(page);
    await expect(notice(page)).toHaveText(WORKSPACE_NOTICES.plan_assigned);
    await oneMoreWrite();
    await expect(row.locator('[data-cell="plan"]')).toContainText(`${planName}, version 1`);
    await expect(row.locator('[data-cell="price"]')).toHaveText("₹1,999 a month or ₹14,990 a year");

    // ── Add the service charge ──
    await row.locator("summary", { hasText: "Add service charge" }).click();
    await row.locator('select[name="chargeCode"]').selectOption({ label: `${chargeName} (one-time, ₹5,000 excluding GST)` });
    await row.locator('input[name="quantity"]').fill("2");
    await row.locator('textarea[name="note"]').fill("Two set-up days.");
    await row.getByRole("button", { name: "Add charge" }).click();
    await page.waitForURL((u) => u.pathname === "/ops/workspaces" && u.searchParams.get("notice") === "charge_added");
    await settled(page);
    await expect(notice(page)).toHaveText(WORKSPACE_NOTICES.charge_added);
    await oneMoreWrite();
    await expect(row.locator('[data-cell="revenue"]')).toContainText("₹11,999");
    await expect(row.locator('[data-cell="revenue"]')).toContainText(`${chargeName} × 2: ₹10,000`);
    await expect(main(page).locator("thead").first()).toContainText("Margin (Estimate)");
    await expect(main(page).locator(`tr[data-rollup="plan:${code}"]`)).toContainText(planName);
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);

    // ── A unit cost changes the estimate ──
    const day = lastDayOfThisMonth();
    await withUnitCostLock(async () => {
      try {
        await page.goto(wsPath);
        await settled(page);
        const before = (await row.locator('[data-cell="cost"]').innerText()).trim();
        await page.goto("/ops/unit-costs");
        await settled(page);
        await page.locator("#uc-key").selectOption("fixed_monthly");
        await page.locator("#uc-value").fill("2500000");
        await page.locator("#uc-day").fill(day);
        await page.locator("#uc-sharing").selectOption("even");
        await page.getByRole("button", { name: "Add rate" }).click();
        await expectNotice(page, "/ops/unit-costs", "unit_cost_added", UNIT_COST_NOTICES.unit_cost_added);
        await oneMoreWrite();
        const rate = main(page).locator('section[data-unit-cost="fixed_monthly"] tr[data-status="in_force"]');
        await expect(rate).toContainText("₹25,00,000");
        await expect(rate).toContainText("In force this month");
        await expectNoHorizontalScroll(page);
        await page.goto(wsPath);
        await settled(page);
        const after = (await row.locator('[data-cell="cost"]').innerText()).trim();
        expect(after, "the estimate follows the new rate").not.toBe(before);
        await expect(main(page)).toContainText("Every cost, revenue and margin figure is an estimate");
      } finally {
        await removeUnitCost("fixed_monthly", null, day);
      }
    });

    // ── The owner sees the plan, the charge and the statement estimate on /admin ──
    await page.goto("/admin?tab=plan");
    await settled(page);
    const tab = page.locator('.admin-panel[data-tab="plan"]');
    await expect(tab.getByRole("heading", { level: 2, name: planName })).toBeVisible();
    await expect(tab).toContainText("Version 1");
    await expect(tab.locator('li[data-limit="members"]')).toContainText("1 of 5");
    await expect(tab.locator("table")).toContainText(chargeName);
    await expect(tab.locator(".plan-statement-total")).toContainText("₹11,999");
    await expect(tab).toContainText(STATEMENT_LABEL);
    await expect(tab).toContainText(STATEMENT_GST_NOTE);
    await expectNoHorizontalScroll(page);
  } finally {
    await removeConsoleData({ planCodes: [code], chargeCodes: [chargeCode] });
    await release();
  }
});

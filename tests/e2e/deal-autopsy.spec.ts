// The Deal_Autopsy on /revival and the live number check on /approvals (CR-01 tasks 28.1 to 28.4 and 29.1): CR1-R35.1,
// CR1-R35.3 (Revival lens), CR1-R36.1 to CR1-R36.5, CR1-R37.1 to CR1-R37.3, CR1-R38.2, CR1-P4 (off motion), AC-R34.9 (320 px),
// CR2-R10.2 (Revival naming), and axe in every theme. Each test signs in as the Owner Demo_Persona, so it has its own Demo_Copy with the seed's stalled
// deal (Kabir Mehta, Mehta Stationers, negotiating, Rs 2,00,000, a valid WhatsApp and email basis), the withdrawn Ananya Rao
// (Lotus Public Trust, stalled) and the minor Aarav Patel (no deal).
// WRITTEN, NOT RUN YET (the lead runs Playwright at the phase gate).
import type { Locator, Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";
import { open, persona, settled } from "./demo-helpers.ts";
import { REVIVE_CHECK_IDS } from "../../src/modules/revival/checks.ts";
import { GENERIC_CHIPS } from "../../src/modules/revival/why-now.ts";

test.describe.configure({ timeout: 150_000 });

const KABIR = "Kabir Mehta · Mehta Stationers";
const autopsy = (page: Page): Locator => page.locator("main li.autopsy-card").filter({ has: page.getByRole("heading", { level: 2, name: KABIR }) });
const protectedBox = (page: Page): Locator => page.locator("main details.protected-people");

test("Kabir's autopsy: pills, finding, seismograph, the six preflight pills and a preselected fact chip (CR1-R36.1 to CR1-R36.5)", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/revival");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Revival › Deal autopsy: ?1 stalled deal is worth reviving$/);
  // CR2-R10.2: "Resurrection" is only the Kiroween theme's kicker, outside the h1, so the heading is the same in every theme.
  const themeKicker = page.locator(".revival-theme-kicker");
  await expect(themeKicker).toBeHidden();
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "kiroween"));
  await expect(themeKicker).toBeVisible();
  await expect(themeKicker).toHaveText("Resurrection");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Revival › Deal autopsy: ?1 stalled deal is worth reviving$/);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
  await expect(themeKicker).toBeHidden();
  const deal = autopsy(page);
  await expect(deal).toHaveCount(1);
  await expect(deal.locator(".autopsy-pill")).toHaveText([/^Score 82 · 1[12]\d days quiet$/, "Basis: valid", "Quoted ₹2,00,000"]);
  await expect(deal.locator(".autopsy-finding")).toContainText("Autopsy finding: They went quiet after the price");
  await expect(deal.locator(".autopsy-finding .sim-tag")).toBeVisible();
  await expect(deal).toContainText("Went quiet after the price, 4 months ago, score 82.");
  const stitch = deal.getByRole("link", { name: /^Inspect the \d-source stitch$/ });
  await expect(stitch).toHaveAttribute("href", /^\/people\/[0-9a-f-]{36}$/);

  // The seismograph: an image with its words, the quote marker, "n days quiet" and the way back in.
  const chart = deal.getByRole("img", { name: /^Activity from .+ to .+, then 1[12]\d days with no reply\. Quoted ₹2,00,000 on .+\.$/ });
  await expect(chart).toBeVisible();
  await expect(chart.locator(".seismo-sun")).toHaveCount(1);
  await expect(chart.locator(".seismo-quiet")).toHaveText(/^1[12]\d days quiet$/);
  await expect(chart.locator(".seismo-spark-label")).toHaveText("A respectful way back in");
  await expect(chart.locator("path.vein-path.active")).toHaveCount(1);
  await expect(chart.locator("path.vein-pulse.firing")).toHaveCount(1);

  // The six preflight pills, in the gate's order; the last two run once a draft is written.
  const items = deal.locator(".preflight-grid > li");
  await expect(items).toHaveCount(6);
  expect(await items.evaluateAll((els) => els.map((e) => e.getAttribute("data-check")))).toEqual([...REVIVE_CHECK_IDS]);
  await expect(deal.locator(".preflight-grid .pill")).toHaveCount(6);
  await expect(items.filter({ hasText: "Runs after the draft is written" })).toHaveCount(2);
  await expect(deal.locator(".preflight-grid > li[data-state=fail]")).toHaveCount(0);

  // The chips: a fact chip first and preselected; the generic chips follow, never preselected.
  const radios = deal.locator("input[name=chip]");
  expect(await radios.count()).toBeGreaterThanOrEqual(3);
  const checked = deal.locator("input[name=chip]:checked");
  await expect(checked).toHaveCount(1);
  await expect(deal.locator("label.why-now-chip.is-fact").first().locator("input")).toBeChecked();
  for (const g of GENERIC_CHIPS) await expect(deal.getByRole("radio", { name: g.label })).not.toBeChecked();
  await expect(deal.getByLabel("Selected reason (editable)")).not.toHaveValue("");
  await expect(deal.getByRole("button", { name: "Update draft on the Approval Desk" })).toBeEnabled();
  await expectNoHorizontalScroll(page);
});

test("choose a chip and WhatsApp, update the draft, then the live number check blocks 99999 and disables Approve (CR1-R36.4, CR1-R38.2)", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/revival");
  const deal = autopsy(page);
  // Choosing a chip fills the editable reason.
  await deal.getByRole("radio", { name: GENERIC_CHIPS[1].label }).check();
  await expect(deal.getByLabel("Selected reason (editable)")).toHaveValue(GENERIC_CHIPS[1].reason);
  // Back to the fact chip, which states the quoted amount from the record.
  await deal.locator("label.why-now-chip.is-fact").first().click();
  await expect(deal.getByLabel("Selected reason (editable)")).toHaveValue(/₹2,00,000/);
  await deal.locator("select[name=channel]").selectOption("whatsapp");
  await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);

  const draft = page.locator("main li.app-card").filter({ hasText: "Kabir Mehta" });
  await expect(draft.getByRole("heading", { level: 2 })).toHaveText("Kabir Mehta: Follow-up by WhatsApp");
  await expect(draft.locator("pre.app-draft")).toContainText("₹2,00,000");
  const approve = draft.getByRole("button", { name: "Approve" });
  await expect(approve).toBeEnabled();

  await draft.getByText("Edit", { exact: true }).click();
  const box = draft.locator("textarea[name=body]");
  const line = draft.locator(".desk-numbers[aria-live=polite]");
  await expect(line).toHaveText("Every number matches a source quote (2,00,000).");
  await box.fill(`${await box.inputValue()} We have 99999 units ready.`);
  await expect(line).toHaveText("Blocked: these numbers are not in any source: 99999. Remove them or confirm them from a source.");
  await expect(line).toHaveClass(/\bcoral\b/);
  await expect(approve).toBeDisabled();
  await expect(draft.getByRole("button", { name: "Save changes" })).toBeDisabled();

  // Removing the number lifts the block.
  await box.fill((await box.inputValue()).replace(" We have 99999 units ready.", ""));
  await expect(line).toHaveText("Every number matches a source quote (2,00,000).");
  await expect(approve).toBeEnabled();

  // The server enforces the rule without script: a forced Save with 99999 is refused with fixed words.
  await box.fill("Only 99999 left.");
  await draft.locator("form:has(textarea[name=body])").evaluate((f: HTMLFormElement) => {
    const b = document.createElement("input");
    b.type = "hidden";
    b.name = "action";
    b.value = "edit";
    f.appendChild(b);
    f.submit();
  });
  await page.waitForURL(/\/approvals\?error=ungrounded/);
  await settled(page);
  await expect(page.locator("main [role=alert]").first()).toContainText("Blocked: a number in the message is not in any source");
  await expect(page.locator("main li.app-card pre.app-draft").first()).not.toContainText("99999");
  await expectNoAxeViolationsInAllThemes(page);
});

test("after a revival the strip shows the cooldown and the button is disabled with the reason", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/revival");
  await autopsy(page).getByRole("button", { name: "Update draft on the Approval Desk" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await open(page, "/revival");
  const deal = autopsy(page);
  await expect(deal.locator(".preflight-grid > li[data-check=cooldown]")).toHaveAttribute("data-state", "fail");
  await expect(deal.locator(".preflight-grid > li[data-check=digits]")).toHaveAttribute("data-state", "pass");
  await expect(deal.getByRole("button", { name: "Update draft on the Approval Desk" })).toBeDisabled();
  await expect(deal.locator(".autopsy-blocked")).toHaveText("A revival was drafted for this person in the last 90 days.");
});

test("protected people: Ananya is listed by name with her reason in a demo copy, and is never a revival card (CR1-R37)", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/revival");
  const box = protectedBox(page);
  await expect(box.locator("summary")).toHaveText(/^\d+ stalled contacts? stopped by the Consent Gate\s*Protected$/);
  await expect(box.locator("summary .pill.solid")).toHaveText("Protected");
  await box.locator("summary").click();
  const ananya = box.locator("li.protected-card").filter({ hasText: "Ananya Rao" });
  await expect(ananya).toContainText("Lotus Public Trust");
  await expect(ananya).toContainText(/Withdrew their consent on the receipt link (\d+ days? ago|today)\./);
  await expect(page.locator("main li.autopsy-card").filter({ hasText: "Ananya Rao" })).toHaveCount(0);
  await expectNoAxeViolationsInAllThemes(page);
});

test("the audit lens is kept in the URL and shows each check's AC ids, the stall reading and the dates (CR1-R35)", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/revival");
  const lens = page.getByRole("navigation", { name: "Lens" });
  await expect(lens.getByRole("link", { name: "Sales action lens" })).toHaveAttribute("aria-current", "true");
  await expect(autopsy(page).locator(".autopsy-audit")).toHaveCount(0);
  await lens.getByRole("link", { name: "DPDP audit lens" }).click();
  await page.waitForURL((u) => u.searchParams.get("lens") === "audit");
  await settled(page);
  const audit = autopsy(page).locator(".autopsy-audit");
  await expect(audit).toBeVisible();
  for (const ac of ["AC-R10.1", "AC-R10.5", "AC-P10"]) await expect(audit).toContainText(ac);
  await expect(audit).toContainText(/went_quiet_after_price, read by the Simulator's fixed rules/);
  await audit.getByText(/^Interaction dates \(\d+\)$/).click();
  expect(await audit.locator(".audit-dates li").count()).toBeGreaterThan(10);
  await expect(lens.getByRole("link", { name: "DPDP audit lens" })).toHaveAttribute("aria-current", "true");
  await expectNoAxeViolationsInAllThemes(page);
});

test("at off no animation runs on /revival, the pulse is hidden and the arc ends in the arrow (CR1-P4)", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/revival");
  await page.evaluate(() => localStorage.setItem("ap-motion", "off"));
  await page.reload();
  await settled(page);
  await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
  await autopsy(page).getByRole("button", { name: "Update draft on the Approval Desk" }).hover();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  const chart = autopsy(page).locator(".seismograph-svg");
  await expect(chart.locator("path.vein-pulse")).toBeHidden();
  expect(await chart.locator("path.vein-path.active").evaluate((p) => getComputedStyle(p).markerEnd)).toMatch(/#ap-arrow/);
  await expect(page.locator("marker#ap-arrow")).toHaveCount(1);
});

test("/revival fits 320 px with no sideways scroll and passes axe in every theme", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await persona(page, "Owner");
  await open(page, "/revival");
  await expectNoHorizontalScroll(page);
  await expect(autopsy(page).locator(".seismograph-caption")).toBeVisible();
  await protectedBox(page).locator("summary").click();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expectNoAxeViolationsInAllThemes(page);
});

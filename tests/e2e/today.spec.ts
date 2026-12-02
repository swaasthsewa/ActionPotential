// Today in a Demo_Copy (CR-01 task 21.2): CR1-R29.1 (kicker, status h1, the two buttons), CR1-R29.2 (the four KPI cards),
// CR1-R29.3 (the weekly brief copied to the clipboard, confirmed by a toast; a refused clipboard shows the text instead),
// AC-R34.9, AC-R34.10 (no sideways scroll at 320 px) and axe in every theme. Runs in each viewport project
// (desktop-1440, mobile-360, narrow-320). Needs DEMO_ENABLED=true (playwright.config.ts).
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";
import { persona, settled } from "./demo-helpers.ts";

const KPI_LABELS = ["Quoted value", "Open review items", "Hot Expo captures (under 72 h)", "Blocked or withdrawn"];

test("Today shows the D2 header and the four KPI cards in a demo copy", async ({ page }) => {
  await persona(page, "Owner");
  const h1 = page.getByRole("heading", { level: 1 });
  await expect(h1).toContainText("Today · Sharma Educational Supplies");
  await expect(page.locator(".today-title .today-sentence")).not.toBeEmpty();
  await expect(page.getByRole("button", { name: "Copy weekly team brief" })).toBeVisible();
  const revival = page.getByRole("link", { name: /^Review revival queue \(\d+\)$/ });
  await expect(revival).toHaveAttribute("href", "/revival");

  const kpis = page.getByRole("region", { name: "Key numbers" }).getByRole("listitem");
  await expect(kpis).toHaveCount(4);
  for (const [i, label] of KPI_LABELS.entries()) await expect(kpis.nth(i).locator(".kpi-label")).toHaveText(label);
  // Money in Indian digit grouping, with the note and the Simulated tag of a demo copy.
  await expect(kpis.nth(0).locator(".kpi-value")).toHaveText(/^₹(?:\d{1,2}(?:,\d{2})*,\d{3}|\d{1,3})$/);
  await expect(kpis.nth(0)).toContainText("Sum across confirmed quotes");
  await expect(kpis.nth(0).locator(".sim-tag")).toBeVisible();
  await expect(kpis.nth(1).getByRole("link", { name: "Open Review" })).toHaveAttribute("href", "/review");
  for (const i of [1, 2, 3]) await expect(kpis.nth(i).locator(".kpi-value")).toHaveText(/^\d+$/);
  await expect(kpis.nth(3)).toHaveClass(/tint-sun/);
  await expect(kpis.nth(3)).toContainText("Drafting halted automatically");

  // The existing Today content stays: the demo actions run from here (tests/e2e/demo-helpers.ts demoAction).
  await expect(page.getByRole("region", { name: "Demo actions" })).toContainText("This is a demo copy with sample data.");
});

test("the KPI grid is 4, 2 or 1 columns by width, and Today fits the viewport", async ({ page }) => {
  await persona(page, "Owner");
  const width = page.viewportSize()?.width ?? 0;
  const lefts = await page
    .getByRole("region", { name: "Key numbers" })
    .getByRole("listitem")
    .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
  const columns = new Set(lefts).size;
  expect(columns).toBe(width > 960 ? 4 : width > 720 ? 2 : 1);
  await expectNoHorizontalScroll(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await settled(page);
  await expectNoHorizontalScroll(page);
});

test("Copy weekly team brief puts one plain paragraph on the clipboard and confirms with a toast", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(baseURL ?? "http://localhost:3000").origin });
  await persona(page, "Owner");
  const button = page.getByRole("button", { name: "Copy weekly team brief" });
  const expected = (await button.getAttribute("data-brief")) ?? "";
  expect(expected).toMatch(/^Weekly brief for Sharma Educational Supplies: /);
  expect(expected).not.toMatch(/!|\n/);
  await button.click();
  await expect(page.locator(".ap-toast-region")).toHaveText("Copied the weekly brief");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("when the browser refuses the clipboard, the brief is shown in a box to copy by hand", async ({ page }) => {
  await persona(page, "Owner");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new DOMException("denied", "NotAllowedError")) } });
  });
  const button = page.getByRole("button", { name: "Copy weekly team brief" });
  const expected = (await button.getAttribute("data-brief")) ?? "";
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Weekly team brief" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Brief text" })).toHaveValue(expected);
  await expectNoHorizontalScroll(page);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
});

test("Today passes axe in every theme", async ({ page }) => {
  await persona(page, "Owner");
  await expectNoAxeViolationsInAllThemes(page);
});

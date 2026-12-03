// The /pipeline board (CR-01 tasks 22.1 and 22.2): CR1-R30.1 to CR1-R30.4, CR1-R31.2 to CR1-R31.5, CR1-R37.2; page spec D2
// "Value flow funnel", "Search and filter chips" and "Kanban board"; OD-P = A, OD-R = A; CR2-R10.1 (one stage vocabulary); WCAG 2.5.7 (the "Move to" menu beside
// drag and drop). Each test signs in as the Owner Demo_Persona, so it has a private Demo_Copy with the seed's deals:
// - New or Expo capture: Rohan Mehta (Apex Engineering, hot at the Mumbai Stationery Expo, booth form basis);
// - Quoted: Suresh Kulkarni (Deccan Vidya Mandir, Rs 88,000 with its quote, owes a reply, card basis);
// - Quiet or Revival: Kabir Mehta (negotiating, stalled) and Ananya Rao (withdrawn, quoted Rs 65,000, stalled);
// - Won: Vikram Desai.
// Aarav Patel (a minor) and Priya Nair have no deal, so they are not on the board.
// WRITTEN, NOT RUN YET (the lead runs Playwright at the phase gate).
import type { Locator, Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";
import { open, persona, settled } from "./demo-helpers.ts";
import { MOVE_REFUSALS } from "../../src/modules/pipeline/board.ts";

test.describe.configure({ timeout: 150_000 });

const board = (page: Page): Locator => page.locator("[data-board]");
const column = (page: Page, label: RegExp): Locator => board(page).getByRole("region", { name: label });
const card = (scope: Page | Locator, name: string): Locator => scope.locator("li.deal-card").filter({ hasText: name });
const funnel = (page: Page): Locator => page.getByRole("region", { name: "Value flow funnel" });
const query = (page: Page): URLSearchParams => new URL(page.url()).searchParams;

const COLUMNS = [/^New or Expo capture/, /^Talked/, /^Quoted/, /^Quiet or Revival/, /^Won/];

test("the funnel shows six stages with counts, and the board its five columns with sums", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/pipeline");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Pipeline: ?\d+ open deals? (is|are) on your board/);
  const buttons = funnel(page).getByRole("button");
  await expect(buttons).toHaveCount(6);
  for (const [label, count] of [
    ["All people", 5],
    ["New or Expo capture", 1],
    ["Talked", 0],
    ["Quoted", 1],
    ["Quiet or Revival", 2],
    ["Won", 1],
  ] as const) {
    await expect(funnel(page).getByRole("button", { name: `${label} ${count}`, exact: true })).toBeVisible();
  }
  await expect(funnel(page).getByRole("button", { name: /^All people/ })).toHaveAttribute("aria-pressed", "true");
  await expect(funnel(page).getByRole("button", { name: /^Quoted/ })).toHaveAttribute("aria-pressed", "false");
  await expect(funnel(page).getByRole("link", { name: "Show all stages" })).toHaveAttribute("href", "/pipeline");

  const headings = board(page).getByRole("heading", { level: 2 });
  await expect(headings).toHaveText([/^New or Expo capture \(1\)$/, /^Talked \(0\)$/, /^Quoted \(1\)$/, /^Quiet or Revival \(2\)$/, /^Won \(1\)$/]);
  for (const label of COLUMNS) await expect(column(page, label).locator(".pipeline-column-sum")).toHaveText(/^Quoted value ₹[\d,]+$/);
  await expect(column(page, /^Quoted/).locator(".pipeline-column-sum")).toHaveText("Quoted value ₹88,000");
  // Kabir's seeded price Fact backs his ₹2,00,000; Ananya's withdrawn ₹65,000 is not summed.
  await expect(column(page, /^Quiet or Revival/).locator(".pipeline-column-sum")).toHaveText("Quoted value ₹2,00,000");
  await expect(page.locator(".pipeline-total-value")).toHaveText("Quoted value ₹4,73,000");
  await expect(column(page, /^Talked/)).toContainText("No matching contacts in this column.");
  await expect(page.locator(".pipeline-total-value")).toHaveText(/^Quoted value ₹[\d,]+$/);

  // The chips, single choice.
  const chips = page.getByRole("form", { name: "Filter the contacts" }).getByRole("button");
  await expect(chips).toHaveText(["All contacts", "Consent valid", "Hot at Expo", "You owe a reply", "Minor protected", "Show lost"]);
  await expect(chips.filter({ hasText: "All contacts" })).toHaveAttribute("aria-pressed", "true");

  // A deal card: name link, tag, organisation and event, badge, amount, evidence, next action, Stitch X-ray and Move to.
  const suresh = card(board(page), "Suresh Kulkarni");
  await expect(suresh.getByRole("link", { name: "Suresh Kulkarni", exact: true })).toHaveAttribute("href", /^\/people\/[0-9a-f-]{36}$/);
  await expect(suresh.locator(".deal-tag")).toHaveText("WARM");
  await expect(suresh.locator(".deal-context")).toContainText("Deccan Vidya Mandir");
  await expect(suresh.locator(".status-badge")).toHaveText("Consent valid");
  await expect(suresh.locator(".deal-amount")).toHaveText("₹88,000");
  await expect(suresh.locator(".deal-evidence")).toContainText("88,000");
  await expect(suresh).toContainText(/Next: [^.]+\. \S+/);
  await expect(suresh.getByRole("link", { name: /^Stitch X-ray/ })).toHaveAttribute("href", /^\/people\/[0-9a-f-]{36}$/);
  await expect(suresh.locator("summary")).toContainText("Move to");
  const rohan = card(board(page), "Rohan Mehta");
  await expect(rohan.locator(".deal-tag")).toHaveText("HOT");
  await expect(rohan.locator(".deal-context")).toHaveText("Apex Engineering · Mumbai Stationery Expo");
  // CR2-R10.1: a card names its stored stage when the column does not. Kabir's stalled negotiating deal sits in Quiet or
  // Revival with a Negotiating badge; Suresh in Quoted and Rohan in New or Expo capture carry none.
  await expect(card(column(page, /^Quiet or Revival/), "Kabir Mehta").locator("[data-stage-badge]")).toHaveText("Stage: Negotiating");
  await expect(suresh.locator("[data-stage-badge]")).toHaveCount(0);
  await expect(rohan.locator("[data-stage-badge]")).toHaveCount(0);
});

test("clicking Quoted filters the board; chip and search combine with it, and the URL keeps all three", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/pipeline");
  await funnel(page).getByRole("button", { name: /^Quoted/ }).click();
  await page.waitForURL((u) => u.searchParams.get("stage") === "quoted");
  await settled(page);
  await expect(board(page).locator("section")).toHaveCount(1);
  await expect(board(page).getByRole("heading", { level: 2 })).toHaveText("Quoted (1)");
  await expect(funnel(page).getByRole("button", { name: /^Quoted/ })).toHaveAttribute("aria-pressed", "true");
  await expect(card(board(page), "Suresh Kulkarni")).toBeVisible();
  await expect(card(board(page), "Kabir Mehta")).toHaveCount(0);

  await page.getByRole("form", { name: "Filter the contacts" }).getByRole("button", { name: "Consent valid" }).click();
  await page.waitForURL((u) => u.searchParams.get("chip") === "consent_valid");
  await settled(page);
  expect(query(page).get("stage")).toBe("quoted");

  const search = page.getByRole("search");
  await search.getByLabel("Search by name, organisation, event, tag or price").fill("Suresh");
  await search.getByRole("button", { name: "Search" }).click();
  await page.waitForURL((u) => u.searchParams.get("q") === "Suresh");
  await settled(page);
  expect(query(page).get("stage")).toBe("quoted");
  expect(query(page).get("chip")).toBe("consent_valid");
  await expect(board(page).locator("li.deal-card")).toHaveCount(1);

  // A reload keeps every filter.
  await page.reload();
  await settled(page);
  await expect(funnel(page).getByRole("button", { name: /^Quoted/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("form", { name: "Filter the contacts" }).getByRole("button", { name: "Consent valid" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("search").getByLabel("Search by name, organisation, event, tag or price")).toHaveValue("Suresh");
  await expect(card(board(page), "Suresh Kulkarni")).toBeVisible();

  // "Show all stages" clears only the stage.
  await funnel(page).getByRole("link", { name: "Show all stages" }).click();
  await page.waitForURL((u) => !u.searchParams.has("stage"));
  await settled(page);
  expect(query(page).get("chip")).toBe("consent_valid");
  expect(query(page).get("q")).toBe("Suresh");
  await expect(board(page).locator("section")).toHaveCount(5);
});

test("search narrows the board by organisation and by price; a search with no match says so", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/pipeline?q=Lotus");
  await expect(board(page).locator("li.deal-card")).toHaveCount(1);
  await expect(card(column(page, /^Quiet or Revival/), "Ananya Rao")).toBeVisible();
  await expect(funnel(page).getByRole("button", { name: "All people 1", exact: true })).toBeVisible();
  await expect(column(page, /^Quoted/)).toContainText("No matching contacts in this column.");

  await open(page, "/pipeline?q=88%2C000");
  await expect(board(page).locator("li.deal-card")).toHaveCount(1);
  await expect(card(board(page), "Suresh Kulkarni")).toBeVisible();

  await open(page, "/pipeline?q=nobody-by-this-name");
  await expect(board(page).locator("li.deal-card")).toHaveCount(0);
  await expect(page.getByText("No deals match these filters.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Clear the filters" })).toHaveAttribute("href", "/pipeline");
});

test("Move to moves Suresh from Quoted to Won, with the notice and the card in its new column", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/pipeline?chip=consent_valid");
  const suresh = card(column(page, /^Quoted/), "Suresh Kulkarni");
  await suresh.locator("summary").click();
  await suresh.getByRole("button", { name: "Won", exact: true }).click();
  await page.waitForURL((u) => u.searchParams.get("moved") === "won" && /^[0-9a-f-]{36}$/.test(u.searchParams.get("deal") ?? ""));
  await settled(page);
  expect(query(page).get("chip")).toBe("consent_valid");
  await expect(page.getByRole("status").filter({ hasText: "Moved Suresh Kulkarni to Won" })).toBeVisible();
  await expect(card(column(page, /^Won/), "Suresh Kulkarni")).toBeVisible();
  await expect(card(column(page, /^Quoted/), "Suresh Kulkarni")).toHaveCount(0);
  await expect(card(board(page), "Suresh Kulkarni")).toHaveClass(/deal-card-moved/);
  await expect(funnel(page).getByRole("button", { name: /^Won/ })).toHaveAccessibleName("Won 2");

  // A closed deal's menu only reopens it; it never offers the other closed stage.
  const moved = card(board(page), "Suresh Kulkarni");
  await moved.locator("summary").click();
  await expect(moved.locator(".deal-move-menu").getByRole("button")).toHaveText(["New or Expo capture", "Talked", "Quoted", "Negotiating"]);
});

test("Ananya is shown as blocked and withdrawn, with Inspect rule and no Move control (OD-P = A, demo copy)", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/pipeline");
  const ananya = card(column(page, /^Quiet or Revival/), "Ananya Rao");
  await expect(ananya.getByRole("link", { name: "Ananya Rao", exact: true })).toBeVisible();
  await expect(ananya.locator(".status-badge")).toHaveText("Blocked · withdrawn");
  await expect(ananya.locator(".deal-reason")).toHaveText("They withdrew their consent, so nobody may contact them.");
  await expect(ananya.locator("summary")).toHaveCount(0);
  await expect(ananya.locator("form")).toHaveCount(0);
  expect(await ananya.getAttribute("data-draggable")).toBeNull();
  await expect(ananya.getByRole("link", { name: /^Inspect rule/ })).toHaveAttribute("href", "/consent");
  // Her quote is shown, but a withdrawn person's value is not summed.
  await expect(ananya.locator(".deal-amount")).toHaveText("₹65,000");
});

test("the board fits the viewport: it scrolls inside its own box, and the columns stack at 320 px", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/pipeline");
  await expectNoHorizontalScroll(page);
  const width = page.viewportSize()?.width ?? 0;
  const boxes = await board(page).locator("section.pipeline-column").evaluateAll((cols) => cols.map((c) => c.getBoundingClientRect()).map((r) => ({ x: r.x, w: r.width, h: r.height })));
  expect(boxes).toHaveLength(5);
  if (width <= 320) {
    // Stacked: one column per row, each inside the viewport.
    for (const b of boxes) {
      expect(Math.abs(b.x - boxes[0]!.x)).toBeLessThan(1);
      expect(b.x + b.w).toBeLessThanOrEqual(width);
    }
  } else {
    for (const b of boxes) {
      expect(b.w).toBeGreaterThanOrEqual(220);
      expect(b.h).toBeGreaterThanOrEqual(360);
    }
    // Side by side; any overflow scrolls the board, never the page.
    expect(boxes[1]!.x).toBeGreaterThan(boxes[0]!.x);
    const { scroll, client, overflow } = await board(page).evaluate((b) => ({ scroll: b.scrollWidth, client: b.clientWidth, overflow: getComputedStyle(b).overflowX }));
    expect(overflow).toBe("auto");
    if (scroll > client) {
      await board(page).evaluate((b) => b.scrollTo({ left: b.scrollWidth }));
      await expectNoHorizontalScroll(page);
    }
  }
});

test("axe finds nothing on the board in every theme", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/pipeline");
  await expectNoAxeViolationsInAllThemes(page);
  // With a filter, a notice and an open Move to menu as well.
  await open(page, "/pipeline?stage=quoted&chip=consent_valid&error=quiet");
  await expect(page.getByRole("alert").filter({ hasText: MOVE_REFUSALS.quiet })).toBeVisible();
  await card(board(page), "Suresh Kulkarni").locator("summary").click();
  await expectNoAxeViolationsInAllThemes(page);
});

test("drag and drop moves a card at 1440 px, and a drop on Quiet or Revival is refused with the reason", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1440", "drag and drop is checked at 1440 px; the Move to menu is checked at every width");
  await persona(page, "Owner");
  await open(page, "/pipeline");
  await expect(board(page)).toHaveClass(/\bdnd-ready\b/);

  /** Presses on the card's organisation line (not a link or button) and drops near the top of the column, on screen. */
  async function drag(name: string, to: RegExp): Promise<void> {
    await board(page).scrollIntoViewIfNeeded();
    const from = await card(board(page), name).locator(".deal-context").boundingBox();
    const target = await column(page, to).boundingBox();
    expect(from && target).toBeTruthy();
    await page.mouse.move(from!.x + 12, from!.y + from!.height / 2);
    await page.mouse.down();
    await page.mouse.move(target!.x + target!.width / 2, target!.y + Math.min(90, target!.height / 2), { steps: 15 });
    await expect(column(page, to)).toHaveClass(/\bis-drop-target\b/);
    await page.mouse.up();
  }

  // Quiet or Revival is worked out from the dates, so a drop there is refused and nothing moves.
  await drag("Suresh Kulkarni", /^Quiet or Revival/);
  await expect(page.locator(".ap-toast")).toHaveText(MOVE_REFUSALS.quiet);
  expect(query(page).has("moved")).toBe(false);
  await expect(card(column(page, /^Quoted/), "Suresh Kulkarni")).toBeVisible();

  // Rohan, a new capture, dragged to Talked: the same POST as the menu, the same notice.
  await drag("Rohan Mehta", /^Talked/);
  await page.waitForURL((u) => u.searchParams.get("moved") === "contacted");
  await settled(page);
  await expect(page.getByRole("status").filter({ hasText: "Moved Rohan Mehta to Talked" })).toBeVisible();
  await expect(card(column(page, /^Talked/), "Rohan Mehta")).toBeVisible();
  await expect(card(column(page, /^New or Expo capture/), "Rohan Mehta")).toHaveCount(0);

  // And back again with the menu (the non-drag path every card keeps, WCAG 2.5.7).
  const rohan = card(column(page, /^Talked/), "Rohan Mehta");
  await rohan.locator("summary").click();
  await rohan.getByRole("button", { name: "New or Expo capture" }).click();
  await page.waitForURL((u) => u.searchParams.get("moved") === "new");
  await settled(page);
  await expect(card(column(page, /^New or Expo capture/), "Rohan Mehta")).toBeVisible();
});

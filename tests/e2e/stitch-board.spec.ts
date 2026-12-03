// The Stitch_Board, the card X-ray and the lens on /people/[id] (CR-01 tasks 24.1, 25.2, 25.3, 26.1, 27.1): CR1-R33.1 to
// CR1-R33.6, CR1-R34a.1, CR1-R34a.2, CR1-R34.1 to CR1-R34.3, CR1-R35.1 to CR1-R35.3, AC-R34.13, CR1-R23.3, CR1-P4.
// Each test runs in its own Demo_Copy (owner persona). Priya Nair has the expo capture, the WhatsApp chat (she is named in it)
// and the mail thread after the two sample imports (AC-R46.5); Rohan Mehta signed up at the booth and has a read card with its
// photo (seed case hot_capture). Ritu Joshi is two people in the sample mailbox until a reviewer merges them (review.spec.ts).
import type { Locator, Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";
import { demoImport, open, persona, settled } from "./demo-helpers.ts";

test.describe.configure({ timeout: 240_000 });

/** Opens a person's page from /people by name. */
async function openPerson(page: Page, name: string, query = name): Promise<string> {
  await open(page, `/people?q=${encodeURIComponent(query)}`);
  await page.locator("main li.app-card").filter({ hasText: name }).first().getByRole("link", { name }).click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}/);
  await settled(page);
  return new URL(page.url()).pathname;
}

const board = (page: Page): Locator => page.getByRole("region", { name: "Click or hover any fact to trace it back to its source" });
const status = (page: Page): Locator => board(page).getByRole("status");
const sourceLine = (page: Page): Locator => page.locator("#stitch-source-line");

/** Waits until no animation or transition runs, so a reading or axe sees the settled page. */
async function quiet(page: Page): Promise<void> {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"), undefined, { timeout: 6_000 });
}

test("the header, the network and every fact: hover, focus and click each trace it to its source line (CR1-R33.1 to CR1-R33.3)", async ({ page }) => {
  await persona(page, "Owner");
  await demoImport(page, "chat");
  await demoImport(page, "mailbox");
  await openPerson(page, "Priya Nair");

  await expect(page.getByRole("link", { name: "Back to pipeline" })).toHaveAttribute("href", "/pipeline");
  // CR-02 W2-C6: the person page is on AppPage, so the h1 is "People: <name · organisation>".
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^People:\s?Priya Nair · Nair Books$/);
  await expect(page.locator(".person-summary")).toHaveText(/^\d sources? stitched into 1 timeline/);
  await expect(page.getByRole("navigation", { name: "Lens" }).getByRole("link")).toHaveText(["Sales action lens", "DPDP audit lens"]);
  await expect(board(page).locator(".kicker").first()).toHaveText("Axon and vein evidence view");

  // One source node per source, a vein per node, the hub's initials and the synapse.
  const nodes = board(page).locator(".source-node");
  await expect(nodes).toHaveCount(await board(page).locator(".vein-path:not(.axon)").count());
  await expect(nodes.filter({ hasText: "Card read" })).toHaveCount(1);
  await expect(nodes.filter({ hasText: "WhatsApp export" })).toHaveCount(1);
  await expect(nodes.filter({ hasText: "Mailbox thread" })).toHaveCount(1);
  await expect(board(page).locator(".stitch-initials")).toHaveText("PN");
  await expect(board(page).locator("svg marker#ap-arrow path.vein-arrow")).toHaveCount(1);
  await expect(board(page).locator("svg.stitch-svg")).toHaveAttribute("aria-hidden", "true");

  const facts = board(page).locator(".fact-pill");
  const n = await facts.count();
  expect(n).toBeGreaterThan(1);
  const sentences = new Set<string>();
  for (let i = 0; i < n; i++) {
    const fact = facts.nth(i);
    for (const how of ["hover", "focus", "click"] as const) {
      // Move off to another fact first, so each way of activating is seen on its own.
      await facts.nth((i + 1) % n).click();
      if (how === "hover") await fact.hover();
      else if (how === "focus") await fact.focus();
      else await fact.click();
      await expect(fact, `${how} activates fact ${i}`).toHaveAttribute("aria-pressed", "true");
      await expect(board(page).locator(".source-node.active")).toHaveCount(1);
      await expect(board(page).locator(".vein-path.active:not(.axon)")).toHaveCount(1);
      await expect(sourceLine(page).locator("blockquote")).not.toBeEmpty();
    }
    sentences.add((await status(page).innerText()).trim());
    expect((await status(page).innerText()).trim()).toMatch(/^Tracing .+ to Priya$/);
  }
  expect(sentences.size, "the status sentence changes with the fact").toBeGreaterThan(1);

  // The WhatsApp fact names its export line (AC-R34.13).
  const wa = facts.filter({ hasText: /WhatsApp L\d+/ }).first();
  await wa.click();
  await expect(status(page)).toHaveText(/^Tracing the WhatsApp export, line \d+, to Priya$/);
  await expect(sourceLine(page)).toContainText(/WhatsApp export, line \d+/);

  // A source node traces too.
  await nodes.filter({ hasText: "Mailbox thread" }).click();
  await expect(nodes.filter({ hasText: "Mailbox thread" })).toHaveAttribute("aria-pressed", "true");

  // The Timeline stays below the board, with its Evidence (AC-R46.5).
  const items = page.locator("main ol.app-list > li");
  for (const kind of [/Event capture|Business card/, /WhatsApp/, /Email/]) await expect(items.filter({ hasText: kind }).first()).toBeVisible();
  await quiet(page);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

test("the lens switches between the Sales action lens and the DPDP audit lens, kept in the URL (CR1-R35)", async ({ page }) => {
  await persona(page, "Owner");
  await openPerson(page, "Rohan Mehta", "Rohan");
  await expect(page.getByRole("heading", { level: 3, name: "Recommended action" })).toBeVisible();
  await expect(page.locator(".output-card .pill").first()).toHaveText("Gate open · draft permitted");
  await expect(page.getByRole("link", { name: "Prepare revival draft" })).toHaveAttribute("href", "/revival");
  await expect(page.getByRole("link", { name: "View public receipt" })).toHaveAttribute("href", "/consent");

  await page.getByRole("link", { name: "DPDP audit lens" }).click();
  await page.waitForURL(/[?&]lens=audit/);
  await settled(page);
  await expect(page.getByRole("link", { name: "DPDP audit lens" })).toHaveAttribute("aria-current", "true");
  const dl = page.locator("dl.audit-dl");
  for (const term of ["Lawful basis", "Ledger", "Signing key", "Retention", "Grounding check", "AI provenance"]) await expect(dl.locator("dt", { hasText: term })).toHaveCount(1);
  await expect(dl).toContainText("self_qr");
  await expect(dl).toContainText("SHA-256 intact");
  await expect(dl).toContainText("Every number in a draft must appear in a source");
  await expect(dl).toContainText(/AC-R\d/);
  await expect(page.getByRole("heading", { name: "Each value and what read it" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Audit rows, newest first" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "Recommended action" })).toHaveCount(0);

  await page.getByRole("link", { name: "Sales action lens" }).click();
  await page.waitForURL(/[?&]lens=sales/);
  await settled(page);
  await expect(page.getByRole("heading", { level: 3, name: "Recommended action" })).toBeVisible();
  await quiet(page);
  await expectNoAxeViolationsInAllThemes(page);
});

test("Undo stitch splits a merged person back into two, from the Person page; the Review page lists the merge (CR1-R34a)", async ({ page }) => {
  // The sample mailbox joins Kabir Mehta's mail with his saved record on the shared email address: an automatic merge.
  await persona(page, "Owner");
  await demoImport(page, "mailbox");
  await open(page, "/review");
  await expect(page.getByRole("region", { name: "Merged" }).locator("li").filter({ hasText: "Kabir Mehta" }).getByRole("button", { name: "Undo stitch / split source" })).toBeVisible();

  const path = await openPerson(page, "Kabir Mehta", "Kabir");
  const merge = page.locator("#merge-audit");
  await expect(merge).toContainText("Role emails and shared booth phones are never merged automatically.");
  await merge.getByRole("button", { name: "Undo stitch / split source" }).click();
  await page.waitForURL((u) => u.pathname === path && u.searchParams.get("unstitched") === "1");
  await settled(page);
  await expect(page.getByRole("status").filter({ hasText: "Unstitched" }).first()).toBeVisible();
  await open(page, "/people?q=Kabir");
  await expect(page.locator("main li.app-card").filter({ hasText: "Kabir Mehta" })).toHaveCount(2);
  // The undone merge leaves the Review page's history.
  await open(page, "/review");
  await expect(page.getByRole("region", { name: "Merged" }).locator("li").filter({ hasText: "Kabir Mehta" })).toHaveCount(0);
});

test("the gate test blocks through the receipt, then a new demo consent opens it again (CR1-R33.4, CR1-R33.5)", async ({ page }) => {
  await persona(page, "Owner");
  const path = await openPerson(page, "Rohan Mehta", "Rohan");
  await expect(board(page).locator(".syn-label")).toHaveText("Gate open");

  await page.getByRole("button", { name: "Test consent gate block" }).click();
  await page.waitForURL((u) => u.pathname === path && u.searchParams.get("gate") === "blocked");
  await settled(page);
  await expect(page.getByRole("status").filter({ hasText: "Gate blocked: drafting stopped for this person." }).first()).toBeVisible();
  await expect(board(page).locator(".syn-label")).toHaveText("Gate blocked");
  await expect(board(page).locator("circle.syn-blocked")).toHaveCount(1);
  await expect(board(page).locator(".axon-pulse")).toHaveCount(0);
  await expect(page.locator(".output-card")).toHaveClass(/synapse-blocked/);
  await expect(page.getByRole("button", { name: "Prepare revival draft" })).toBeDisabled();
  await expect(page.locator("#revive-why")).toHaveText("Consent withdrawn: drafting stopped for this person.");
  await expect(page.locator(".person-tags .pill").first()).toHaveText("Consent withdrawn");

  await page.getByRole("button", { name: "Record new consent (demo)" }).click();
  await page.waitForURL((u) => u.pathname === path && u.searchParams.get("gate") === "restored");
  await settled(page);
  await expect(board(page).locator(".syn-label")).toHaveText("Gate open");
  await expect(page.getByRole("link", { name: "Prepare revival draft" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Test consent gate block" })).toBeVisible();
});

test("the card X-ray's reticle moves to the focused field and to the active fact's region (CR1-R34.1, CR1-R34.2)", async ({ page }) => {
  await persona(page, "Owner");
  await openPerson(page, "Rohan Mehta", "Rohan");
  const xray = page.locator("#card-xray");
  await expect(xray.getByRole("heading", { level: 2 })).toHaveText("Focus any field to lock the reticle onto the card region");
  const photo = xray.locator("img.cr-img");
  await expect(photo).toBeVisible();

  // Both boxes are read in one frame: focusing a field scrolls the page (smooth at the full motion level), so two separate
  // reads could straddle a scroll step (CR2-R1.2).
  const top = () =>
    xray.evaluate((el) => {
      const b = el.querySelector(".cr-highlight")?.getBoundingClientRect();
      const i = el.querySelector("img.cr-img")?.getBoundingClientRect();
      return (b?.y ?? 0) - (i?.y ?? 0);
    });
  await xray.locator("input[name='name:0']").focus();
  await expect(xray.locator(".cr-highlight")).toHaveCount(1);
  await expect(xray.locator("figcaption")).toHaveText('Outlined on the photo: where "Name" was read.');
  const nameTop = await top();
  await xray.locator("input[name='organisation:0']").focus();
  await expect.poll(async () => (await top()) - nameTop, { timeout: 2_000 }).toBeGreaterThan(5);
  await expect(xray.locator("label.cr-focused")).toContainText("Organisation");
  await expect(xray.getByRole("button", { name: "Confirm card and delete raw photo" })).toBeVisible();
  await expect(xray).toContainText("Unconfirmed card photos are deleted after 7 days.");

  // A card fact on the board moves the reticle to its region.
  await xray.locator("input[name='organisation:0']").blur();
  await board(page).locator(".fact-pill").filter({ hasText: "Role" }).click();
  await expect(xray.locator(".cr-highlight")).toHaveCount(1);
  await expect(xray.locator("figcaption")).toHaveText('Outlined on the photo: where "Job title" was read.');
});

test("at the off motion level no animation runs on the board, and the active path ends in an arrow (CR1-R23.3, CR1-P4)", async ({ page }) => {
  await persona(page, "Owner");
  const path = await openPerson(page, "Rohan Mehta", "Rohan");
  await page.evaluate(() => localStorage.setItem("ap-motion", "off"));
  await open(page, path);
  const facts = board(page).locator(".fact-pill");
  await facts.nth(0).hover();
  await facts.nth(1).click();
  await page.locator("#card-xray input[name='title:0']").focus();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await expect(board(page).locator(".vein-pulse").first()).toBeHidden();
  expect(await board(page).locator(".vein-path.active:not(.axon)").evaluate((el) => getComputedStyle(el).markerEnd)).toContain("ap-arrow");
  await page.evaluate(() => localStorage.removeItem("ap-motion"));
});

test("no sideways scroll at 320 px, and axe passes in every theme at full motion", async ({ page }) => {
  await persona(page, "Owner");
  await demoImport(page, "mailbox");
  const path = await openPerson(page, "Priya Nair");
  await page.setViewportSize({ width: 320, height: 900 });
  await open(page, path);
  await expectNoHorizontalScroll(page);
  await board(page).locator(".fact-pill").first().click();
  await quiet(page);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

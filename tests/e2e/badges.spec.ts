// Task 16.1: every status shows as a StatusBadge, a pill with an original icon and a plain word (CR1-R12.1, CR1-R12.2,
// AC-R34.12, AC-R34.6). One Demo_Copy (owner persona) with both sample imports and one revival, so every listed page has a
// status to show. Needs DEMO_ENABLED=true and the Worker (playwright.config.ts).
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { demoImport, open, persona } from "./demo-helpers.ts";

test.describe.configure({ timeout: 300_000 });

/** The page shows at least one badge that has an icon (a hidden svg) and a word, and every badge on it is built the same way. */
async function expectBadges(page: Page, path: string): Promise<void> {
  await open(page, path);
  const badges = page.locator("main .status-badge");
  await expect(badges.first(), `${path} shows a status badge`).toBeVisible();
  for (const b of await badges.all()) {
    await expect(b).toHaveClass(/\bpill\b/);
    await expect(b).toHaveClass(/\b(coral|leaf|sun|glass|plum|solid)\b/);
    const icon = b.locator("svg");
    await expect(icon, `${path}: each badge has its icon`).toHaveCount(1);
    await expect(icon).toHaveAttribute("aria-hidden", "true");
    // The board's protected-person badges add a second phrase after a middle dot ("Blocked · withdrawn", D2).
    await expect(b).toHaveText(/^[A-Z][a-z -]+( · [a-z -]+)?$/);
  }
}

test("Approvals, Imports, Review, People, Pipeline and Revival show their statuses as badges with icons", async ({ page }) => {
  await persona(page, "Owner");
  const chat = await demoImport(page, "chat");
  await demoImport(page, "mailbox");

  await test.step("Revival: the stalled deal is badged Stalled, and Revive puts a badged draft on the desk", async () => {
    await expectBadges(page, "/revival");
    const deal = page.locator("main li.autopsy-card").filter({ hasText: "Kabir Mehta" });
    await expect(deal.locator(".status-badge")).toHaveText("Stalled");
    await deal.locator("input[name=reasonNow]").fill("Our new term prices start next month.");
    await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
    await page.waitForURL((u) => u.pathname === "/approvals");
  });

  await test.step("Approvals: the waiting draft is badged Waiting for you", async () => {
    await expectBadges(page, "/approvals");
    const draft = page.locator("main li.app-card").filter({ hasText: "Our new term prices start next month." });
    await expect(draft.locator(".app-status .status-badge")).toHaveText("Waiting for you");
  });

  await test.step("Imports: the list and the import page badge Finished", async () => {
    await expectBadges(page, "/imports");
    await expect(page.locator("main .app-status .status-badge").filter({ hasText: /^Finished$/ }).first()).toBeVisible();
    await expectBadges(page, chat);
    await expect(page.locator("main .app-status .status-badge")).toHaveText("Finished");
    // The chat has an overdue promise, badged Overdue (AC-R46.2).
    await expect(page.getByRole("region", { name: "Promises" }).locator(".status-badge").filter({ hasText: "Overdue" })).toHaveCount(1);
  });

  await test.step("Review: items and possible duplicates are badged", async () => {
    await expectBadges(page, "/review");
    await expect(page.getByRole("region", { name: "Possible duplicates" }).locator(".status-badge").first()).toHaveText("Possible duplicate");
  });

  await test.step("People and Pipeline: the consent status of each card is a badge", async () => {
    await expectBadges(page, "/people");
    await expect(page.locator("main li.app-card").filter({ hasText: "Kabir Mehta" }).locator(".app-status .status-badge")).toHaveText("Agreed to follow-ups");
    await expectBadges(page, "/pipeline");
  });
});

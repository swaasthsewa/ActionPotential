// Task 16.3: in a Demo_Copy the AI ports are Simulators, so every AI-made value carries the *Simulated* tag (CR1-R14.2,
// AC-R34.15, AC-R13.1): each draft on the Approval desk, the revival stall reason, and the Import result's facts. The flags come
// from the port (migration 0021), not from AI_MODE. Needs DEMO_ENABLED=true and the Worker (playwright.config.ts).
import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { demoImport, open, persona } from "./demo-helpers.ts";

test.describe.configure({ timeout: 300_000 });

async function expectSimulatedTag(scope: Locator): Promise<void> {
  const tag = scope.locator(".sim-tag").first();
  await expect(tag).toBeVisible();
  await expect(tag).toHaveText("Simulated");
  await expect(tag).toHaveAttribute("title", "This is sample content, not real data.");
}

test("every AI-made value on the Approval desk shows the Simulated tag", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/revival");
  const deal = page.locator("main li.autopsy-card").filter({ hasText: "Kabir Mehta" });
  // The stall reason and the summary built on it were read by the Simulator.
  await expectSimulatedTag(deal);
  await deal.locator("input[name=reasonNow]").fill("Our new term prices start next month.");
  await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");

  const drafts = page.locator("main li.app-card").filter({ has: page.locator(".app-draft") });
  await expect(drafts.first()).toBeVisible();
  const n = await drafts.count();
  expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) await expectSimulatedTag(drafts.nth(i));
});

test("the Import result tags every fact and promise the Simulator read", async ({ page }) => {
  await persona(page, "Owner");
  await demoImport(page, "chat");
  // Prices and promises only come from the model. A name can also be read by a fixed rule from the chat's sender lines, and
  // such a value is not AI-made, so People needs only some tags.
  for (const region of ["Prices quoted", "Promises"]) {
    const cards = page.getByRole("region", { name: region }).locator("li.app-card");
    await expect(cards.first()).toBeVisible();
    for (const card of await cards.all()) await expectSimulatedTag(card);
  }
  await expectSimulatedTag(page.getByRole("region", { name: "People" }));
  // Review_Queue items wait because the model gave them low confidence (rule facts are always high), so each is tagged.
  await open(page, "/review");
  const rows = page.getByRole("region", { name: "Details to check" }).locator("li.app-card").filter({ hasText: "treated as true" });
  for (const row of await rows.all()) await expectSimulatedTag(row);
});

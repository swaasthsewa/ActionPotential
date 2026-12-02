// Upload and import (tasks 18.3, 19.3, 20.2): AC-R5.3b, AC-R5.4, AC-R5.5, AC-R5.10, AC-R6.4b, AC-R6.6, AC-R6.7, AC-R29.7, AC-R32.10, AC-R35.1
// Needs the Worker (second webServer in playwright.config.ts) to run the pipeline. Files are the synthetic seed (reserved names and domains).
import type { Page } from "@playwright/test";
import { buildSeed } from "../../seed/index.ts";
import { OWNER } from "../../seed/whatsapp.ts";
import { OWNER_ADDRESS } from "../../seed/mailbox.ts";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newOwner, test } from "./fixtures.ts";

const seed = buildSeed(new Date());

// One Worker serves every parallel test, so a full pipeline run can take tens of seconds.
test.describe.configure({ timeout: 120_000 });

async function ownerWithGrievance(page: Page): Promise<void> {
  await newOwner(page);
  await page.goto("/admin?tab=workspace");
  await page.locator("input[name=grievanceContact]").fill("grievance@example.com");
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.waitForURL(/\/admin\?tab=workspace&saved=1/);
}

async function send(page: Page, kind: "whatsapp" | "mbox", name: string, body: string): Promise<void> {
  await page.goto("/imports/new");
  await page.locator(`input[name=kind][value=${kind}]`).check();
  await page.locator("input[name=file]").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(body) });
  await page.getByRole("button", { name: "Send the file" }).click();
  await page.waitForURL(/\/imports\/[0-9a-f-]{36}/);
}

/** Reloads with the page's own "Check again" button until the Worker has finished. */
async function waitFinished(page: Page): Promise<void> {
  await expect(async () => {
    if ((await page.locator(".app-status").innerText()) !== "Finished") {
      await page.getByRole("button", { name: "Check again" }).click();
      await page.waitForLoadState("load");
    }
    await expect(page.locator(".app-status")).toHaveText("Finished", { timeout: 1_000 });
  }).toPass({ timeout: 90_000, intervals: [500, 1_000, 2_000] });
}

test("a WhatsApp chat asks who you are, then shows people, prices and promises with their quotes", async ({ page }) => {
  await ownerWithGrievance(page);
  await send(page, "whatsapp", "WhatsApp Chat with Meera Kapoor.txt", seed.chat.text);
  await expect(page.locator(".app-status")).toHaveText("Needs your answer");
  await expect(page.getByText("600 messages", { exact: false })).toBeVisible();
  await expect(page.getByRole("group", { name: "Which of these is you?" })).toBeVisible();
  await page.getByLabel(new RegExp(`^${OWNER} \\(`)).check();
  await page.getByRole("button", { name: "This is me" }).click();
  await waitFinished(page);

  const people = page.getByRole("region", { name: "People" });
  for (const name of ["Meera Kapoor", "Sunita Verma", "Rajiv Menon", "Priya Nair"]) await expect(people.getByRole("paragraph").filter({ hasText: new RegExp(`^${name}$`) })).toBeVisible();
  await expect(people.getByRole("paragraph").filter({ hasText: new RegExp(`^${OWNER}$`) })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Prices quoted" }).locator("li.app-card")).toHaveCount(3);
  await expect(page.getByRole("region", { name: "Promises" }).locator("li.app-card")).toHaveCount(2);
  await expect(page.getByRole("region", { name: "Organisations" }).getByRole("paragraph").filter({ hasText: /^Kapoor Public School$/ })).toBeVisible();
  // Scoped to the page: in a demo copy the top bar also shows a "Simulated demo" tag.
  await expect(page.locator("main").getByText("Simulated").first()).toBeVisible();
  // Every fact shows the words it came from.
  const first = page.getByRole("region", { name: "Prices quoted" }).locator("details").first();
  await first.locator("summary").click();
  await expect(first).toContainText("Rs 48,500");

  // The same file again is the same import (AC-R29.7).
  await send(page, "whatsapp", "again.txt", seed.chat.text);
  await expect(page.getByText("This file was imported before")).toBeVisible();
  await expect(page.locator(".app-status")).toHaveText("Finished");

  await page.goto("/imports");
  await expect(page.getByText("1 import finished", { exact: true })).toBeVisible();
});

test("a mailbox reports what was skipped and the thread that owes a reply", async ({ page }) => {
  await ownerWithGrievance(page);
  await send(page, "mbox", "sales.mbox", seed.mailbox.mbox);
  await expect(page.getByRole("group", { name: /Which of these addresses are yours\?/ })).toBeVisible();
  await page.getByLabel(new RegExp(`^${OWNER_ADDRESS.replace(/[.]/g, "\\.")} \\(`)).check();
  await page.getByRole("button", { name: "Read the mails" }).click();
  await waitFinished(page);
  const filter = page.getByRole("region", { name: "What was kept and skipped" });
  await expect(filter).toContainText(`${seed.mailbox.mailCount - seed.mailbox.newsletters} mails kept, in ${seed.mailbox.threads} threads.`);
  await expect(filter).toContainText(`Newsletters and mailing lists: ${seed.mailbox.newsletters} skipped`);
  const owe = page.getByRole("region", { name: "You owe a reply" });
  await expect(owe.locator("li")).toHaveCount(1);
  await expect(owe).toContainText("revised quote for lab notebooks");
});

test("a group chat is refused and nothing is imported", async ({ page }) => {
  await ownerWithGrievance(page);
  const chat = ["13/03/2024, 10:00 - Asha: Hi all", "13/03/2024, 10:01 - Ravi: Hello", "13/03/2024, 10:02 - Kiran: Hey"].join("\n");
  await send(page, "whatsapp", "group.txt", chat);
  await page.getByLabel(/^Ravi \(/).check();
  await page.getByRole("button", { name: "This is me" }).click();
  await expect(page.locator(".app-status")).toHaveText("Not imported");
  await expect(page.getByText("Group chats are not supported yet.", { exact: false })).toBeVisible();
});

test("a file of the wrong kind is refused with the reason, and imports need a grievance contact first", async ({ page }) => {
  await newOwner(page);
  await page.goto("/imports/new");
  await expect(page.locator("main [role=alert]")).toContainText("Add a grievance contact in Admin, on the Workspace tab");
  await expect(page.getByRole("button", { name: "Send the file" })).toHaveCount(0);

  await page.goto("/admin?tab=workspace");
  await page.locator("input[name=grievanceContact]").fill("grievance@example.com");
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.waitForURL(/saved=1/);
  await page.goto("/imports/new");
  await page.locator("input[name=kind][value=mbox]").check();
  await page.locator("input[name=file]").setInputFiles({ name: "photo.mbox", mimeType: "application/mbox", buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]) });
  await page.getByRole("button", { name: "Send the file" }).click();
  await page.waitForURL(/\/imports\/new\?error=type_mismatch/);
  await expect(page.locator("main [role=alert]")).toContainText("does not look like the kind you chose");
  await page.goto("/imports");
  await expect(page.getByText("You have not imported anything yet", { exact: true })).toBeVisible();
});

test("the import pages fit the viewport and pass axe in every theme", async ({ page }) => {
  await ownerWithGrievance(page);
  await page.goto("/imports/new");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await send(page, "whatsapp", "chat.txt", seed.chat.text);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await page.getByLabel(new RegExp(`^${OWNER} \\(`)).check();
  await page.getByRole("button", { name: "This is me" }).click();
  await waitFinished(page);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

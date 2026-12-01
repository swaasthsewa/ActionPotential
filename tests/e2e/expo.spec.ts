// Expo_Mode (tasks 21.2 to 21.6): AC-R3.1, AC-R3.2a, AC-R3.3a, AC-R3.4a, AC-R3.5, AC-R3.7a, AC-R3.9, AC-R3.10, AC-R46.8, AC-R34.10.
// Signs in as the booth staff Demo_Persona (a staff member), whose copy holds the "Delhi Stationery Expo" Event with five seed cards.
import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";

test.describe.configure({ timeout: 120_000 });

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const photo = () => ({ name: "card.png", mimeType: "image/png", buffer: Buffer.concat([PNG, randomBytes(256)]) });

async function openExpo(page: Page): Promise<string> {
  await page.goto("/demo");
  await page.getByRole("button", { name: "Sign in as booth staff" }).click();
  await page.waitForURL((u) => u.pathname === "/");
  await page.goto("/events");
  await page.getByRole("link", { name: "Delhi Stationery Expo" }).click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
  const eventPath = new URL(page.url()).pathname;
  await page.getByRole("link", { name: "Open Expo Mode" }).click();
  await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Expo Mode" })).toBeVisible();
  return eventPath;
}

async function capture(page: Page, tag: "Hot" | "Warm" | "Cold"): Promise<number> {
  await page.locator(".expo-shutter input[type=file]").setInputFiles(photo());
  await expect(page.getByRole("button", { name: tag, exact: true })).toBeEnabled();
  const t0 = Date.now();
  await page.getByRole("button", { name: tag, exact: true }).click();
  await expect(page.locator(".expo-saved")).toContainText(`Saved: ${tag}.`);
  return Date.now() - t0;
}

const status = (page: Page) => page.locator(".expo-status");

test("a card is captured in two taps, saved within a second, and synced", async ({ page }) => {
  await openExpo(page);
  const start = Date.now();
  // "Not asked" is first and preselected (AC-R3.7a).
  await expect(page.getByRole("group", { name: "How did they agree?" }).getByRole("radio").first()).toHaveAccessibleName("Not asked");
  await expect(page.getByRole("radio", { name: "Not asked" })).toBeChecked();
  await page.getByRole("radio", { name: "They gave me their card for a follow-up" }).check();
  const savedMs = await capture(page, "Hot");
  expect(savedMs, "Saved shows within one second of the tag").toBeLessThan(1_000);
  expect(Date.now() - start, "a capture takes under 10 seconds").toBeLessThan(10_000);
  await expect(status(page)).toHaveText(/^Online\. Nothing waiting to sync\. 1 sent from this phone\.$/, { timeout: 15_000 });

  // The answer stays selected for the next card at this Event (AC-R3.7a).
  await page.reload();
  await expect(page.getByRole("radio", { name: "They gave me their card for a follow-up" })).toBeChecked();
});

test("with the network off, two captures wait on the phone, survive a reload, and each syncs once", async ({ page, context }) => {
  const eventPath = await openExpo(page);
  // The service worker must control the page before the network goes away.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });

  await context.setOffline(true);
  await expect(status(page)).toHaveText(/^Offline\. 0 waiting to sync\./);
  await capture(page, "Hot");
  await capture(page, "Warm");
  await expect(status(page)).toHaveText(/^Offline\. 2 waiting to sync\./);

  // A reload with no network: the page comes from the service worker and the queue from IndexedDB.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Expo Mode" })).toBeVisible();
  await expect(status(page)).toHaveText(/^Offline\. 2 waiting to sync\./);

  await context.setOffline(false);
  await expect(status(page)).toHaveText(/^Online\. Nothing waiting to sync\. 2 sent from this phone\.$/, { timeout: 20_000 });

  // The seed has five cards at this Event; the two new ones are stored once each and then read (Simulated).
  await page.goto(eventPath);
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("7 cards captured", { exact: false })).toBeVisible({ timeout: 1_000 });
    await expect(page.getByText("Waiting to be read", { exact: false })).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const cards = page.getByRole("region", { name: "Captured cards" }).locator("li.app-card");
  await expect(cards).toHaveCount(7);
  await expect(cards.first().getByText("Simulated")).toBeVisible();
  await expect(cards.first().getByText("Not asked", { exact: true })).toBeVisible();
});

test("a HEIC photo is refused with a request for JPEG", async ({ page }) => {
  await openExpo(page);
  const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic"), randomBytes(64)]);
  await page.locator(".expo-shutter input[type=file]").setInputFiles({ name: "IMG_0001.HEIC", mimeType: "image/heic", buffer: heic });
  await expect(page.locator("main [role=alert]")).toContainText("HEIC format");
  await expect(page.getByRole("button", { name: "Hot", exact: true })).toBeDisabled();
});

test("Expo Mode and the event summary fit the viewport and pass axe in every theme", async ({ page }) => {
  const eventPath = await openExpo(page);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await page.goto(eventPath);
  await expect(page.getByRole("heading", { name: "Event summary" })).toBeVisible();
  await expect(page.getByText("5 people agreed only to a follow-up; ask before adding them to updates.")).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

test("a card given for a follow-up gets a follow-up draft on the Approval desk (task 21.5)", async ({ page }) => {
  const eventPath = await openExpo(page);
  await page.getByRole("radio", { name: "They gave me their card for a follow-up" }).check();
  await capture(page, "Hot");
  await expect(status(page)).toHaveText(/Nothing waiting to sync/, { timeout: 15_000 });
  await page.goto(eventPath);
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("Follow-up drafted: waiting on the Approval desk.")).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await page.goto("/approvals");
  await expect(page.locator("li.app-card").filter({ hasText: "thank you for stopping by our stall at Delhi Stationery Expo" }).locator(".app-status")).toHaveText("Waiting for you");
});

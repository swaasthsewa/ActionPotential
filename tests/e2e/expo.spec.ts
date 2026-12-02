// Expo_Mode (tasks 21.2 to 21.6): AC-R3.1, AC-R3.2a, AC-R3.3a, AC-R3.4a, AC-R3.5, AC-R3.7a, AC-R3.9, AC-R3.10, AC-R46.8, AC-R34.10.
// The D6 layout of CR-01 task 40.1: CR1-R43.1, CR1-R43.2, CR1-R15.1, AC-R29.6, OD-T = A. The two-tap capture is unchanged.
// Since CR-01 phase J (CR1-R44.2) the Badge QR and Voice note chips are offered; tests/e2e/capture-modes.spec.ts covers them.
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
  await expect(page.locator(".expo-net")).toHaveText("Offline: saving on this phone");
  await capture(page, "Hot");
  await expect(page.locator(".ap-toast-region")).toHaveText("Saved offline on this phone");
  await capture(page, "Warm");
  await expect(status(page)).toHaveText(/^Offline\. 2 waiting to sync\./);
  await expect(page.locator(".expo-item .pill")).toHaveText(["Queued offline", "Queued offline"]);

  // A reload with no network: the page comes from the service worker and the queue from IndexedDB.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Expo Mode" })).toBeVisible();
  await expect(status(page)).toHaveText(/^Offline\. 2 waiting to sync\./);

  await context.setOffline(false);
  await expect(status(page)).toHaveText(/^Online\. Nothing waiting to sync\. 2 sent from this phone\.$/, { timeout: 20_000 });
  await expect(page.locator(".expo-net")).toHaveText("Online");
  await expect(page.locator(".expo-item .pill")).toHaveText(["Synced once", "Synced once"]);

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

// CR1-R15.1: the phone first tries to decode the HEIC photo and export a JPEG; only when it cannot does it ask for a JPEG photo.
// Headless Chromium usually cannot decode HEIC (and this fixture is a header only), so the request is the usual outcome here;
// either outcome passes as long as it is honest: a JPEG queued and saved, or the request with nothing queued.
test("a HEIC photo is converted to JPEG on the phone, or refused with a request for a JPEG photo", async ({ page }) => {
  await openExpo(page);
  for (const brand of ["heic", "msf1"]) {
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Expo Mode" })).toBeVisible();
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from(`ftyp${brand}`), randomBytes(64)]);
    await page.locator(".expo-shutter input[type=file]").setInputFiles({ name: "IMG_0001.HEIC", mimeType: "image/heic", buffer: heic });
    const refused = page.locator("main [role=alert]").filter({ hasText: "Use a JPEG photo" });
    const ready = page.locator("#expo-photo-hint").filter({ hasText: "Photo ready" });
    await expect(refused.or(ready)).toBeVisible();
    if (await refused.isVisible()) {
      await expect(page.locator(".expo-preview")).toHaveCount(0);
      await expect(page.locator(".expo-item")).toHaveCount(0);
      // A tag tapped now only chooses the tag: there is no photo to save.
      await page.getByRole("button", { name: "Hot", exact: true }).click();
      await expect(page.locator(".expo-saved")).toHaveText("");
    } else {
      await page.getByRole("button", { name: "Hot", exact: true }).click();
      await expect(page.locator(".expo-saved")).toContainText("Saved: Hot.");
      // What was queued is a JPEG; once synced the photo leaves the phone, and the server refuses HEIC, so a sync proves it too.
      const kept = await page.evaluate(
        () =>
          new Promise<string[]>((resolve) => {
            const r = indexedDB.open("ap-expo", 1);
            r.onsuccess = () => {
              const all = r.result.transaction("captures").objectStore("captures").getAll();
              all.onsuccess = () => resolve((all.result as { image?: Blob; syncedAt?: string }[]).map((q) => (q.syncedAt ? "synced" : String(q.image?.type))));
            };
          }),
      );
      expect(kept.every((t) => t === "image/jpeg" || t === "synced"), kept.join(", ")).toBe(true);
    }
  }
});

test("the D6 layout at phone width: pill, mode chips, 48 px tags, note, capture button and queue card; tag first works too", async ({ page }) => {
  await openExpo(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Expo Mode · Delhi Stationery Expo");
  await expect(page.locator(".expo-net")).toHaveText("Online");
  // CR1-R44.2 (CR-01 phase J): Badge QR and Voice note work, so all three chips are offered; Card photo is chosen first.
  const modes = page.getByRole("group", { name: "Step 1: choose capture mode" });
  await expect(modes.getByRole("button", { name: "Card photo" })).toHaveAttribute("aria-pressed", "true");
  for (const name of ["Badge QR", "Voice note"]) {
    const chip = modes.getByRole("button", { name, exact: true });
    await expect(chip).toBeEnabled();
    await expect(chip).toHaveAttribute("aria-pressed", "false");
    await expect(chip).not.toContainText("Coming soon");
  }
  const tags = page.getByRole("group", { name: "Step 2: tag the visitor" }).getByRole("button");
  await expect(tags).toHaveText(["Hot", "Warm", "Cold"]);
  const boxes = await Promise.all((await tags.all()).map((t) => t.boundingBox()));
  for (const b of boxes) expect(b?.height ?? 0).toBeGreaterThanOrEqual(48);
  expect(new Set(boxes.map((b) => Math.round(b?.y ?? -1))).size, "the three tags share one row").toBe(1);
  await expect(page.getByLabel("Step 3: optional quick note")).toBeVisible();
  // CR1-R43.2: nothing is measured in a new demo copy, so the button does not promise 10 seconds yet.
  await expect(page.locator(".expo-shutter")).toHaveText("Capture");
  const queue = page.getByRole("region", { name: "Offline queue (each capture syncs once)" });
  await expect(queue.getByRole("button", { name: "Sync now" })).toBeVisible();
  await expect(queue).toContainText("Nothing on this phone yet.");

  // Tag first, then the photo: the photo is the second tap and saves at once.
  await page.getByRole("button", { name: "Cold", exact: true }).click();
  await expect(page.getByRole("button", { name: "Cold", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Step 3: optional quick note").fill("Wants the price list");
  await page.locator(".expo-shutter input[type=file]").setInputFiles(photo());
  await expect(page.locator(".expo-saved")).toContainText("Saved: Cold.");
  await expect(page.getByRole("button", { name: "Cold", exact: true })).toHaveAttribute("aria-pressed", "false");
  const item = queue.locator(".expo-item").first();
  await expect(item).toContainText("Card photo · Cold");
  await expect(item.locator(".pill")).toHaveText("Synced once", { timeout: 15_000 });
  await expect(item).toContainText("Note: Wants the price list");
  // This phone has now measured one capture well under 10 seconds.
  await expect(page.locator(".expo-shutter")).toHaveText("Capture in under 10 seconds");
  await page.reload();
  await expect(page.locator(".expo-shutter")).toHaveText("Capture in under 10 seconds");
  await expectNoHorizontalScroll(page);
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

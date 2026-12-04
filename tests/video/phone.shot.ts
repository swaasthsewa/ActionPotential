// The phone shot of the submission video (docs/video/README.md), recorded at 412 x 915 by the "phone" project of
// playwright.video.config.ts.
import { test } from "@playwright/test";
import { cardPhoto, open, persona, settled } from "../e2e/demo-helpers.ts";
import { finish, hold, pointer } from "./shot-helpers.ts";

test.beforeEach(async ({ page }) => {
  await pointer(page);
});

test("shot 5: Expo Mode at the booth, offline, then the visitor QR (1:40 to 2:10)", async ({ page, context }) => {
  await persona(page, "Owner");
  await open(page, "/events");
  await page.getByRole("link", { name: "Delhi Stationery Expo" }).click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
  await settled(page);
  await hold(page);
  await page.getByRole("link", { name: "Open Expo Mode" }).click();
  await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
  await settled(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await hold(page);
  await context.setOffline(true);
  await hold(page);
  await page.locator(".expo-shutter input[type=file]").setInputFiles(cardPhoto(1));
  await hold(page, 1200);
  await page.getByRole("button", { name: "Hot", exact: true }).click();
  await hold(page, 2500);
  await context.setOffline(false);
  await hold(page, 3000);
  const ask = page.locator(".expo-ask");
  if (await ask.count()) {
    await ask.getByRole("button", { name: /visitor QR/ }).first().click();
    await hold(page, 3500);
  }
  await finish(page, "shot-5-expo-phone");
});

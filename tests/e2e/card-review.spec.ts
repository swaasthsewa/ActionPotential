// Card review (task 21.1): AC-R4.3, AC-R4.4, AC-R4.5, AC-R34.13, AC-R35.1. The owner persona captures one card in Expo_Mode;
// the Vision Simulator reads it as "Kavya Reddy" (tests/e2e/demo-helpers.ts cardPhoto(0)). The review screen shows the photo
// with the fields, outlines where a field was read when it has focus, and confirming saves the fields and deletes the photo.
import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";
import { captureAndRead, openExpoEvent, persona, settled } from "./demo-helpers.ts";

test.describe.configure({ timeout: 150_000 });

async function openReview(page: Page): Promise<{ eventPath: string; reviewPath: string }> {
  await persona(page, "Owner");
  const eventPath = await openExpoEvent(page);
  await captureAndRead(page, eventPath, { card: 0 });
  const card = page.getByRole("region", { name: "Captured cards" }).locator("li.app-card").filter({ hasText: "Kavya Reddy" });
  await expect(card).toHaveCount(1);
  await card.getByRole("link", { name: "Review this card" }).click();
  await page.waitForURL(/\/captures\/[0-9a-f-]{36}$/);
  await settled(page);
  return { eventPath, reviewPath: new URL(page.url()).pathname };
}

test("the card opens from the event page with its photo and fields; a focused field outlines its region", async ({ page }) => {
  const { reviewPath } = await openReview(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Review this card/);
  await expect(page.getByRole("heading", { level: 1 }).getByText("Simulated")).toBeVisible();
  const photo = page.locator("figure.cr-photo img.cr-img");
  await expect(photo).toHaveAttribute("src", `/api${reviewPath}/image`);
  expect(await photo.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  await expect(page.locator("input[name='name:0']")).toHaveValue("Kavya Reddy");
  await expect(page.locator("input[name='organisation:0']")).toHaveValue("Reddy International School");

  // Nothing is outlined until a field has focus.
  await expect(page.locator(".cr-highlight")).toHaveCount(0);
  await expect(page.locator("figure.cr-photo figcaption")).toHaveText("Select a detail to see where it was read on the photo.");
  await page.locator("input[name='name:0']").focus();
  await expect(page.locator(".cr-highlight")).toHaveCount(1);
  await expect(page.locator("figure.cr-photo figcaption")).toHaveText('Outlined on the photo: where "Name" was read.');
  await expect(page.locator("label.cr-focused")).toContainText("Name");
  // Positions are taken relative to the photo, since focusing a field can scroll the page on a phone. Both boxes are read in
  // one frame, so a smooth scroll step cannot fall between the two reads (CR2-R1.2).
  const onPhoto = () =>
    page.locator("figure.cr-photo").evaluate((fig) => {
      const b = fig.querySelector(".cr-highlight")?.getBoundingClientRect();
      const i = fig.querySelector("img.cr-img")?.getBoundingClientRect();
      if (!b || !i) return { top: 0, left: 0, bottom: 0, height: 0 };
      return { top: b.y - i.y, left: b.x - i.x, bottom: b.y + b.height - i.y, height: i.height };
    });
  const nameBox = await onPhoto();

  // Another field moves the outline to its own region (the Simulator puts each line lower on the card).
  await page.locator("input[name='organisation:0']").focus();
  await expect(page.locator("figure.cr-photo figcaption")).toHaveText('Outlined on the photo: where "Organisation" was read.');
  // The outline moves with a short transition when motion is allowed, so wait for it to settle below the name.
  await expect.poll(async () => (await onPhoto()).top - nameBox.top, { timeout: 2_000 }).toBeGreaterThan(5);
  const orgBox = await onPhoto();
  // The outline sits on the photo.
  expect(orgBox.left).toBeGreaterThanOrEqual(-1);
  expect(orgBox.bottom).toBeLessThanOrEqual(orgBox.height + 1);

  await page.locator("input[name='organisation:0']").blur();
  await expect(page.locator(".cr-highlight")).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

test("confirm saves the corrected fields and deletes the photo", async ({ page }) => {
  const { eventPath, reviewPath } = await openReview(page);
  const imageUrl = `/api${reviewPath}/image`;
  expect((await page.request.get(imageUrl)).status()).toBe(200);

  await page.locator("input[name='title:0']").fill("Head of Purchase and Stores");
  // CR1-R34.3 (CR-01 task 26.1): the button reads "Confirm card and delete raw photo".
  await page.getByRole("button", { name: "Confirm card and delete raw photo" }).click();
  await page.waitForURL((u) => u.pathname === reviewPath);
  await settled(page);
  await expect(page.locator(".app-lede")).toHaveText("This card is confirmed. Its photo has been deleted.");
  await expect(page.locator("dl.cr-saved")).toContainText("Head of Purchase and Stores");
  await expect(page.locator("dl.cr-saved")).toContainText("Kavya Reddy");
  await expect(page.locator("img.cr-img")).toHaveCount(0);

  // The photo is gone from storage, not only from the page.
  const gone = await page.request.get(imageUrl);
  expect(gone.status()).toBe(404);
  expect(gone.headers()["cache-control"]).toBe("no-store");

  // A second confirm is refused with fixed words.
  const origin = new URL(page.url()).origin;
  const again = await page.request.post(`/api${reviewPath}/confirm`, { form: { name: "Someone else" }, headers: { origin }, maxRedirects: 0 });
  expect(again.headers()["location"]).toBe(`${reviewPath}?error=reviewed`);

  await page.getByRole("link", { name: "Back to the event" }).click();
  await page.waitForURL((u) => u.pathname === eventPath);
});

test("a card of another workspace is not found", async ({ page, browser }) => {
  const { reviewPath } = await openReview(page);
  const other = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `10.88.${randomBytes(1)[0]}.${randomBytes(1)[0] || 1}` } });
  const p2 = await other.newPage();
  await persona(p2, "Owner");
  // The page streams behind its loading state, so the not-found answer is the page's content rather than the status code.
  await p2.goto(reviewPath);
  await expect(p2.getByText("This page does not exist.")).toBeVisible();
  await expect(p2.locator("img.cr-img")).toHaveCount(0);
  expect((await p2.request.get(`/api${reviewPath}/image`)).status()).toBe(404);
  await other.close();
});

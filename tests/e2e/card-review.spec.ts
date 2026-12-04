// Card review (task 21.1): AC-R4.3, AC-R4.4, AC-R4.5, AC-R34.13, AC-R35.1. The owner persona captures one card in Expo_Mode;
// the Vision Simulator reads it as "Kavya Reddy" (tests/e2e/demo-helpers.ts cardPhoto(0)). The review screen shows the photo
// with the fields, outlines where a field was read when it has focus, and confirming saves the fields and deletes the photo.
// CR-02 W2-E6 (CR2-R22.1, CR2-R22.2; AC-R4.1, AC-R4.2a, AC-R4.2b, AC-R4.8): a card batch shows its estimated AI cost first (₹0
// and Simulated here, where the Simulator reads cards), reads nothing until it is confirmed, sends the photos one per
// request, records card_given only when ticked, and every card goes to this same review; the no-script form works with
// JavaScript off; "Upload 12 sample cards" in a demo copy (ZK's demo action, which calls startSampleCardBatch). W2-E9: the h1
// is AppPage's "Card review: Review this card" and the sentence is the lede. Written for the end-of-wave run, not run here.
// CR-02 W3-E11 (CR2-R43.1): the back of a card in Expo Mode, merged into one capture, and its review.
import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";
import { captureAndRead, cardPhoto, demoAction, open, openExpoEvent, persona, settled, waitCardsRead } from "./demo-helpers.ts";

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
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Card review: Review this card/);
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
  await expect(page.locator(".ap-page-lede")).toHaveText("This card is confirmed. Its photo has been deleted.");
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

// CR-02 W3-E11 (CR2-R43.1): the back of a card. After the front photo, "Add the back of the card" puts the back under the front
// in one photo on the phone; the tag saves it as one capture; the review says the photo holds both sides and names the details
// read from the back (the Simulator's lower lines fall on the back half). Written for the end-of-wave run, not run by ZE.
test("a card's front and back are captured as one card, and the review shows both sides", async ({ page }) => {
  await persona(page, "Owner");
  const eventPath = await openExpoEvent(page);
  await open(page, eventPath);
  const before = await page.getByRole("region", { name: "Captured cards" }).locator("li.app-card").count();
  await page.getByRole("link", { name: "Open Expo Mode" }).click();
  await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
  await settled(page);
  await page.getByRole("radio", { name: "They gave me their card for a follow-up" }).check();
  // No back control until the front is taken.
  await expect(page.getByLabel("Add the back of the card", { exact: true })).toHaveCount(0);
  await page.locator(".expo-shutter input[type=file]").setInputFiles(cardPhoto(0));
  const back = page.getByLabel("Add the back of the card", { exact: true });
  await expect(back).toHaveCount(1);
  await expect(page.locator("#expo-back-hint")).toHaveText("Details on the back too? Add a photo of the back before you choose the tag. Both sides are read as one card.");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await back.setInputFiles(cardPhoto(3));
  await expect(page.locator(".expo-notice")).toHaveText("Back added. Both sides are sent as one card; choose the tag to save it.");
  // One back per card: the control goes once the back is added.
  await expect(page.getByLabel("Add the back of the card", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Warm", exact: true }).click();
  await expect(page.locator(".expo-saved")).toContainText("Saved: Warm.");
  await expect(page.locator(".expo-status")).toHaveText(/Nothing waiting to sync/, { timeout: 20_000 });
  await waitCardsRead(page, eventPath, before + 1);

  // The newest capture is the two-sided card: one capture, not two.
  const cards = page.getByRole("region", { name: "Captured cards" }).locator("li.app-card");
  await expect(cards).toHaveCount(before + 1);
  await cards.first().getByRole("link", { name: "Review this card" }).click();
  await page.waitForURL(/\/captures\/[0-9a-f-]{36}$/);
  await settled(page);
  const reviewPath = new URL(page.url()).pathname;
  const photo = page.locator("figure.cr-photo img.cr-img");
  await expect(photo).toHaveAttribute("src", `/api${reviewPath}/image`);
  expect(await photo.evaluate((i: HTMLImageElement) => i.complete && i.naturalHeight > i.naturalWidth), "front above back: the photo is taller than wide").toBe(true);
  const sides = page.getByRole("region", { name: "Front and back" });
  await expect(sides).toContainText("Both sides of this card: the front is above, the back below.");
  await expect(sides.locator("dt", { hasText: "Read from the back" })).toHaveCount(1);
  // A field read on the back still outlines its region, on the lower half of the photo.
  await page.locator("input[name='phone:0']").focus();
  await expect(page.locator(".cr-highlight")).toHaveCount(1);
  const lower = await page.locator("figure.cr-photo").evaluate((fig) => {
    const b = fig.querySelector(".cr-highlight")?.getBoundingClientRect();
    const i = fig.querySelector("img.cr-img")?.getBoundingClientRect();
    return b && i ? b.y + b.height / 2 - i.y > i.height / 2 : false;
  });
  expect(lower, "the phone number was read on the back").toBe(true);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  // Confirming deletes the one photo of both sides.
  await page.getByRole("button", { name: "Confirm card and delete raw photo" }).click();
  await page.waitForURL((u) => u.pathname === reviewPath);
  await settled(page);
  await expect(page.locator(".ap-page-lede")).toHaveText("This card is confirmed. Its photo has been deleted.");
  expect((await page.request.get(`/api${reviewPath}/image`)).status()).toBe(404);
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

/** Reloads a batch page until no card waits to be read. */
async function waitBatchRead(page: Page, batchPath: string, cards: number): Promise<void> {
  await expect(async () => {
    await open(page, batchPath);
    await expect(page.getByRole("region", { name: "Cards in this batch" }).locator("li.app-card")).toHaveCount(cards, { timeout: 1_000 });
    await expect(page.getByText("Waiting to be read")).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 90_000, intervals: [1_000, 2_000] });
}

test("a card batch shows the estimate first, reads nothing before the confirm, then each card goes to the card review", async ({ page }) => {
  await persona(page, "Owner");
  const eventPath = await openExpoEvent(page);
  await page.getByRole("link", { name: "Upload a card batch" }).click();
  await page.waitForURL((u) => u.pathname === `${eventPath}/cards`);
  await expect(page.getByRole("heading", { level: 1, name: "Card batch: Upload business cards for Delhi Stationery Expo" })).toBeVisible();
  const island = page.getByRole("region", { name: "Pick the card photos" });
  await expect(island).toHaveAttribute("data-ready", "true");

  await island.getByLabel(/^Card photos/).setInputFiles([cardPhoto(1), cardPhoto(2), cardPhoto(3)]);
  // AC-R4.2a, AC-R4.2b: the estimate before anything is sent; zero and Simulated where the Simulator reads the cards.
  await expect(island.locator(".cb-estimate-words")).toContainText(/^Estimated AI cost for 3 cards: ₹0\. (Sandbox mode is on|AI is not live on this site), so the Simulator reads these cards/);
  await expect(island.locator(".cb-estimate-words .sim-tag")).toHaveText("Simulated");
  // AC-R4.8: card_given is not ticked unless the member ticks it.
  const given = island.getByLabel("These people gave me their cards for a follow-up");
  await expect(given).not.toBeChecked();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  const uploads: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/api/captures?batch=")) uploads.push(r.url());
  });
  await island.getByRole("button", { name: "Confirm and read 3 cards" }).click();
  await expect(island.getByRole("status")).toHaveText("Uploaded 3 of 3 cards. Each card is read in the background and then waits for your review.", { timeout: 30_000 });
  expect(uploads, "one photo per request").toHaveLength(3);
  await island.getByRole("link", { name: "Open this batch" }).click();
  await page.waitForURL(new RegExp(`${eventPath}/cards/[0-9a-f-]{36}$`));
  const batchPath = new URL(page.url()).pathname;
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Card batch: All 3 cards uploaded");
  await expect(page.locator(".ap-page-lede")).toContainText('No basis is recorded for these cards: each person shows "No basis to contact yet: ask first".');
  await waitBatchRead(page, batchPath, 3);
  const cards = page.getByRole("region", { name: "Cards in this batch" }).locator("li.app-card");
  await expect(cards.first()).toContainText("Read: waiting for your review");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  // The event page lists them as captures from a card batch, not asked; the booth number still counts Expo Mode only.
  await open(page, eventPath);
  const listed = page.getByRole("region", { name: "Captured cards" }).locator("li.app-card").filter({ hasText: "From a card batch" });
  await expect(listed).toHaveCount(3);
  await expect(listed.first()).toContainText("Not asked");
  await expect(page.getByRole("list", { name: "Booth numbers" }).getByRole("listitem").nth(1).locator(".kpi-value")).toHaveText("5");

  // Each card opens the same review as an Expo Mode card.
  await open(page, batchPath);
  await cards.first().getByRole("link", { name: "Review this card" }).click();
  await page.waitForURL(/\/captures\/[0-9a-f-]{36}$/);
  await settled(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Card review: Review this card/);
  await expect(page.getByRole("button", { name: "Confirm card and delete raw photo" })).toBeVisible();
});

test("ticking card_given records it on every card of the batch", async ({ page }) => {
  await persona(page, "Owner");
  const eventPath = await openExpoEvent(page);
  await open(page, `${eventPath}/cards`);
  const island = page.getByRole("region", { name: "Pick the card photos" });
  await expect(island).toHaveAttribute("data-ready", "true");
  await island.getByLabel(/^Card photos/).setInputFiles([cardPhoto(4)]);
  await island.getByLabel("These people gave me their cards for a follow-up").check();
  await island.getByRole("button", { name: "Confirm and read 1 card" }).click();
  await expect(island.getByRole("status")).toContainText("Uploaded 1 of 1 card.", { timeout: 30_000 });
  await island.getByRole("link", { name: "Open this batch" }).click();
  await expect(page.locator(".ap-page-lede")).toContainText("You confirmed these people gave you their cards for a follow-up");
  await open(page, eventPath);
  await expect(page.getByRole("region", { name: "Captured cards" }).locator("li.app-card").filter({ hasText: "From a card batch" }).first()).toContainText("They gave me their card for a follow-up");
});

test("with JavaScript off a batch starts by its number of cards, confirms on its page and takes the photos a few per post", async ({ page, browser, clientIp }) => {
  // Parked (docs/parked.md): on a site with S3 the photos go straight to the bucket from the page's script, so without
  // JavaScript the batch cannot take photos there. Locally (no S3) the plain form posts still work and are tested here.
  test.skip(!!process.env.E2E_BASE_URL, "no-script photo upload is not available on a site with S3 uploads");
  await persona(page, "Owner");
  const eventPath = await openExpoEvent(page);
  const off = await browser.newContext({ storageState: await page.context().storageState(), javaScriptEnabled: false, extraHTTPHeaders: { "x-forwarded-for": clientIp } });
  try {
    const p = await off.newPage();
    await p.goto(`${eventPath}/cards`);
    // No loading state sits above the batch pages, so they render without script; the island's picker stays disabled.
    await expect(p.getByRole("heading", { level: 1, name: /^Card batch: Upload business cards/ })).toBeVisible();
    await expect(p.getByLabel(/^Card photos/)).toBeDisabled();
    await p.getByLabel("How many cards are in this batch").fill("2");
    await p.getByRole("button", { name: "See the estimate" }).click();
    await p.waitForURL(new RegExp(`${eventPath}/cards/[0-9a-f-]{36}$`));
    await expect(p.getByRole("heading", { level: 1 })).toHaveText("Card batch: 2 cards: confirm the estimate before any card is read");
    await expect(p.locator(".cb-estimate-words")).toContainText("Estimated AI cost for 2 cards: ₹0.");
    await expect(p.getByLabel("These people gave me their cards for a follow-up")).not.toBeChecked();
    await expect(p.getByLabel(/^Add card photos/)).toHaveCount(0, { timeout: 1_000 });
    await p.getByRole("button", { name: "Confirm and read 2 cards" }).click();
    await p.waitForURL(/\?done=confirmed$/);
    await expect(p.locator("main").getByRole("status")).toHaveText("Confirmed. Upload the photos below; each card is read once it arrives.");
    await p.getByLabel(/^Add card photos/).setInputFiles([cardPhoto(0), cardPhoto(5)]);
    await p.getByRole("button", { name: "Upload these photos" }).click();
    await p.waitForURL(/\?done=added$/);
    await expect(p.getByRole("heading", { level: 1 })).toHaveText("Card batch: All 2 cards uploaded");
    await expect(p.getByLabel(/^Add card photos/)).toHaveCount(0);
  } finally {
    await off.close();
  }
});

test("the routes refuse a batch over 200 cards, a photo before the confirm, and a batch of another event", async ({ page }) => {
  await persona(page, "Owner");
  const eventPath = await openExpoEvent(page);
  const eventId = eventPath.split("/").pop() ?? "";
  const origin = new URL(page.url()).origin;
  const big = await page.request.post(`/api/events/${eventId}/cards`, { form: { count: "201" }, headers: { origin }, maxRedirects: 0 });
  expect(big.headers()["location"]).toBe(`${eventPath}/cards?error=count`);
  const made = await page.request.post(`/api/events/${eventId}/cards`, { form: { count: "1" }, headers: { origin, accept: "application/json" } });
  const body = (await made.json()) as { ok: boolean; batchId: string; simulated: boolean; estimateMicros: number };
  expect(body).toMatchObject({ ok: true, simulated: true, estimateMicros: 0 });
  const photo = cardPhoto(2);
  const early = await page.request.post(`/api/captures?batch=${body.batchId}&event=${eventId}`, {
    multipart: { index: "0", image: { name: photo.name, mimeType: photo.mimeType, buffer: photo.buffer } },
    headers: { origin, accept: "application/json" },
  });
  expect(early.status()).toBe(422);
  // On a site with S3 (a deployed one, E2E_BASE_URL) photos arrive by object key only, so a posted file is refused first.
  expect(await early.json()).toMatchObject({ ok: false, code: process.env.E2E_BASE_URL ? "no_files" : "not_confirmed" });
  const wrong = await page.request.post(`/api/captures?batch=${body.batchId}&event=${randomUUIDish()}`, {
    multipart: { index: "0", image: { name: photo.name, mimeType: photo.mimeType, buffer: photo.buffer } },
    headers: { origin, accept: "application/json" },
  });
  // On a site with S3 the posted file is refused before the event is looked up (nothing is found or changed either way).
  expect(wrong.status()).toBe(process.env.E2E_BASE_URL ? 422 : 404);
});

test("in a demo copy, Upload 12 sample cards opens a batch that is read only after its confirm", async ({ page }) => {
  await persona(page, "Owner");
  await demoAction(page, "Upload 12 sample cards");
  await page.waitForURL(/\/events\/[0-9a-f-]{36}\/cards\/[0-9a-f-]{36}$/);
  const batchPath = new URL(page.url()).pathname;
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Card batch: 12 cards ready: confirm the estimate to read them");
  await expect(page.locator(".cb-estimate-words")).toContainText("Estimated AI cost for 12 cards: ₹0.");
  await expect(page.getByRole("region", { name: "Cards in this batch" })).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await page.getByRole("button", { name: "Confirm and read 12 cards" }).click();
  await page.waitForURL(/\?done=confirmed$/);
  await waitBatchRead(page, batchPath, 12);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Card batch: All 12 cards uploaded");
  await expect(page.getByLabel(/^Add card photos/)).toHaveCount(0);
});

/** A well-formed id that names no event. */
function randomUUIDish(): string {
  const h = randomBytes(16).toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-7${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

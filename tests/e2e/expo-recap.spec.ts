// Expo Mode recap, standee QR, visitor link, note after sync and the demo network pill (CR-01 tasks 40.1 and 40.2).
// CR1-R43.1 to CR1-R43.5, CR1-R15.2, AC-R3.7b, OD-Q = A, OD-S = A, OD-T = A. Each test signs in as the booth staff Demo_Persona,
// whose private demo copy holds the "Delhi Stationery Expo" event with five seed cards (no capture timing in the seed).
// CR-02 W2-E8 (CR2-R24.1): the owner also sees, per staff member, captures, consent rate and drafts approved, and the
// event's quoted pipeline ("Quoted value" in ₹ with Indian grouping); booth staff do not. W2-E9: Expo Mode's h1 is AppPage's
// "Expo Mode: {event}". Written for the end-of-wave run, not run here.
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, submitVisitorForm, test } from "./fixtures.ts";
import { captureAndRead, captureCard, open, openExpoEvent, persona, settled, waitCardsRead } from "./demo-helpers.ts";

test.describe.configure({ timeout: 180_000 });

const AGREED = "They gave me their card for a follow-up";

async function openExpoMode(page: Page, eventPath: string): Promise<void> {
  await open(page, eventPath);
  await page.getByRole("link", { name: "Open Expo Mode" }).click();
  await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Expo Mode" })).toBeVisible();
}

const metrics = (page: Page) => page.getByRole("list", { name: "Booth numbers" }).getByRole("listitem");
const metricValue = (page: Page, i: number) => metrics(page).nth(i).locator(".kpi-value");

test("two captures in a demo copy are measured in the recap, and the booth form link is copied, never a receipt", async ({ page, context, baseURL }) => {
  await persona(page, "Booth staff");
  const eventPath = await openExpoEvent(page);
  const recap = page.getByRole("region", { name: "Booth numbers and the printable or lock-screen QR" });
  await expect(recap.getByText("Post-event recap")).toBeVisible();
  // The seed's cards carry no timing (OD-S = A): the capture time is not measured yet.
  await expect(metrics(page)).toHaveCount(3);
  await expect(metricValue(page, 0)).toHaveText("Not measured yet");
  await expect(metricValue(page, 1)).toHaveText("5");

  await openExpoMode(page, eventPath);
  await captureCard(page, { tag: "Hot", card: 1, agreement: AGREED });
  await captureCard(page, { tag: "Warm", card: 2, agreement: AGREED });
  await expect(page.locator(".expo-status")).toHaveText(/Nothing waiting to sync/, { timeout: 20_000 });
  await waitCardsRead(page, eventPath, 7);

  await expect(metricValue(page, 0)).toHaveText(/^\d+(\.\d)? s$/);
  await expect(metrics(page).nth(0)).toContainText("Average capture time (median)");
  await expect(metricValue(page, 1)).toHaveText("7");
  await expect(metrics(page).nth(1)).toContainText("Cards captured in Expo Mode");

  // The standee: the real booth code, black on white, with its words and the address printed under it (CR1-R43.4).
  const standee = recap.locator("figure.standee-qr");
  await expect(standee).toContainText("Booth self-consent standee QR (");
  await expect(standee).toContainText("Show on a tablet or print A5 when the venue Wi-Fi drops");
  await expect(standee.getByRole("img")).toBeVisible();
  const address = (await standee.locator(".standee-path").innerText()).replace("Booth form address:", "").trim();
  expect(address).toMatch(/\/c\/e\/[A-Za-z0-9_-]+$/);
  expect(address).toBe((await page.locator(".poster-url").innerText()).trim());
  const fills = await standee.evaluate((f) => {
    const svg = f.querySelector("svg");
    const light = svg?.querySelector("rect");
    const dark = svg?.querySelector("path");
    return [light ? getComputedStyle(light).fill : "", dark ? getComputedStyle(dark).fill : "", getComputedStyle(f).backgroundColor];
  });
  expect(fills).toEqual(["rgb(255, 255, 255)", "rgb(0, 0, 0)", "rgb(255, 255, 255)"]);

  // OD-Q = A: "Copy visitor link" copies the booth form link.
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(baseURL ?? "http://localhost:3000").origin });
  await recap.getByRole("button", { name: "Copy visitor link" }).click();
  await expect(page.locator(".ap-toast-region")).toHaveText("Copied the booth form link");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe(address);
  expect(copied).toMatch(/\/c\/e\/[A-Za-z0-9_-]+$/);
  expect(copied).not.toContain("/c/r/");

  // A visitor fills in the booth form themselves: the self-consent share is measured from receipts by method.
  const visitor = await context.newPage();
  await submitVisitorForm(visitor, new URL(copied).pathname);
  await visitor.close();
  await open(page, eventPath);
  await expect(metricValue(page, 2)).toHaveText(/^\d{1,3}%$/);
  await expect(metrics(page).nth(2)).toContainText(/[1-9]\d* of \d+ (person|people) reached here filled in the booth form themselves/);
});

test("a member edits the note of a synced capture on the card review page", async ({ page }) => {
  await persona(page, "Booth staff");
  const eventPath = await openExpoEvent(page);
  await openExpoMode(page, eventPath);
  await page.getByLabel("Step 3: optional quick note").fill("Asked about bulk notebooks");
  await captureCard(page, { tag: "Hot", card: 3 });
  const item = page.locator(".expo-item").first();
  await expect(item.locator(".pill")).toHaveText("Synced once", { timeout: 20_000 });
  await item.getByRole("link", { name: "Edit the note" }).click();
  await page.waitForURL(/\/captures\/[0-9a-f-]{36}#capture-note$/);
  await settled(page);
  const note = page.getByRole("region", { name: "Booth note" });
  await expect(note.getByLabel("Note for this card")).toHaveValue("Asked about bulk notebooks");
  await note.getByLabel("Note for this card").fill("Asked about bulk notebooks for 40 classrooms");
  await note.getByRole("button", { name: "Save note" }).click();
  await page.waitForURL(/\?note=saved/);
  await settled(page);
  await expect(page.getByRole("region", { name: "Booth note" }).getByRole("status")).toHaveText("Note saved. Only your team sees it.");
  await expect(page.getByLabel("Note for this card")).toHaveValue("Asked about bulk notebooks for 40 classrooms");
  await open(page, eventPath);
  await expect(page.getByRole("region", { name: "Captured cards" })).toContainText("Note: Asked about bulk notebooks for 40 classrooms");
});

test("in a demo copy the network pill simulates offline: saves queue on the phone and sync once when back online", async ({ page }) => {
  await persona(page, "Booth staff");
  const eventPath = await openExpoEvent(page);
  await openExpoMode(page, eventPath);
  await expect(page.locator(".expo-sim .sim-tag")).toHaveText("Demo copy: tap the network pill to simulate offline");
  await page.getByRole("button", { name: "Online", exact: true }).click();
  await expect(page.getByRole("button", { name: "Offline: saving on this phone" })).toBeVisible();
  await expect(page.locator(".expo-status")).toHaveText(/^Offline\. 0 waiting to sync\./);

  await captureCard(page, { tag: "Warm", card: 4 });
  await expect(page.locator(".ap-toast-region")).toHaveText("Saved offline on this phone");
  await expect(page.locator(".expo-item .pill")).toHaveText(["Queued offline"]);
  // The browser is really online, but the simulated offline keeps the capture on the phone.
  await page.waitForTimeout(1_500);
  await expect(page.locator(".expo-status")).toHaveText(/^Offline\. 1 waiting to sync\./);
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.locator(".ap-toast-region")).toHaveText("Switch to online first to sync queued captures", { timeout: 10_000 });

  await page.getByRole("button", { name: "Offline: saving on this phone" }).click();
  await expect(page.getByRole("button", { name: "Online", exact: true })).toBeVisible();
  await expect(page.locator(".ap-toast-region")).toHaveText("Back online. Queued captures synced once", { timeout: 15_000 });
  await expect(page.locator(".expo-item .pill")).toHaveText(["Synced once"]);
  await expect(page.locator(".expo-status")).toHaveText(/^Online\. Nothing waiting to sync\. 1 sent from this phone\.$/);
  // Sync now again sends nothing twice.
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.locator(".ap-toast-region")).toHaveText("Nothing is waiting to sync", { timeout: 10_000 });
});

test("at 360 px Expo Mode and the recap fit the screen, pass axe in every theme, and the tags are 48 px or more", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await persona(page, "Booth staff");
  const eventPath = await openExpoEvent(page);
  await expect(page.getByRole("region", { name: "Booth numbers and the printable or lock-screen QR" })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  await openExpoMode(page, eventPath);
  for (const name of ["Hot", "Warm", "Cold"]) {
    const box = await page.getByRole("button", { name, exact: true }).boundingBox();
    expect(box?.height ?? 0, name).toBeGreaterThanOrEqual(48);
    expect(box?.width ?? 0, name).toBeGreaterThanOrEqual(48);
  }
  const shutter = await page.locator(".expo-shutter").boundingBox();
  expect(shutter?.height ?? 0).toBeGreaterThanOrEqual(48);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  // The simulated offline state passes too.
  await page.getByRole("button", { name: "Online", exact: true }).click();
  await expect(page.getByRole("button", { name: "Offline: saving on this phone" })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

const staffRegion = (page: Page) => page.getByRole("region", { name: "Staff and quoted pipeline" });
const memberRow = (page: Page) => staffRegion(page).getByRole("table", { name: "Per staff member at this event" }).locator("tbody tr").filter({ has: page.getByRole("rowheader", { name: /@demo\.test$/ }) });
const cell = (page: Page, i: number) => memberRow(page).getByRole("cell").nth(i);

test("the owner sees per member captures, consent rate and drafts approved, and the event's quoted pipeline", async ({ page }) => {
  await persona(page, "Owner");
  const eventPath = await openExpoEvent(page);
  const region = staffRegion(page);
  await expect(region.getByText("Owner only")).toBeVisible();
  await expect(region.locator(".staff-quoted .kpi-value")).toHaveText(/^Quoted value ₹[\d,]+(\.\d{2})?$/);
  const headers = region.getByRole("table", { name: "Per staff member at this event" }).getByRole("columnheader");
  await expect(headers).toHaveText(["Member", "Captures", "Consent rate", "Under 18", "Drafts approved"]);
  // The owner persona captured the seed's cards; every one was handed over for a follow-up.
  await expect(memberRow(page)).toHaveCount(1);
  const captures = Number(await cell(page, 0).innerText());
  expect(captures).toBeGreaterThan(0);
  await expect(cell(page, 1)).toHaveText(`100% (${captures} of ${captures})`);
  await expect(cell(page, 2)).toHaveText("None");
  const drafts = Number(await cell(page, 3).innerText());

  // One more card with a follow-up agreement, then its draft approved: the captures and the drafts approved go up by one.
  await captureAndRead(page, eventPath, { card: 0, agreement: AGREED });
  await open(page, "/approvals");
  const draft = page.locator("main li.app-card").filter({ hasText: "Kavya Reddy" }).first();
  await draft.getByRole("button", { name: "Approve" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  await open(page, eventPath);
  await expect(cell(page, 0)).toHaveText(String(captures + 1));
  await expect(cell(page, 1)).toHaveText(`100% (${captures + 1} of ${captures + 1})`);
  await expect(cell(page, 3)).toHaveText(String(drafts + 1));

  // A card saved with no agreement lowers the consent rate. Expo Mode remembers the last answer for this event, so the
  // visitor here is marked Not asked.
  await page.getByRole("link", { name: "Open Expo Mode" }).click();
  await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
  await captureCard(page, { tag: "Cold", card: 5, agreement: "Not asked" });
  await expect(page.locator(".expo-status")).toHaveText(/Nothing waiting to sync/, { timeout: 20_000 });
  await open(page, eventPath);
  await expect(cell(page, 0)).toHaveText(String(captures + 2));
  await expect(cell(page, 1)).toHaveText(new RegExp(`^\\d{1,2}% \\(${captures + 1} of ${captures + 2}\\)$`));
  await expect(region.locator(".staff-definitions")).toContainText("Drafts approved: drafts for the people that member captured here, made after the capture and approved by anyone.");
});

test("booth staff see the booth recap but not the staff attribution", async ({ page }) => {
  await persona(page, "Booth staff");
  await openExpoEvent(page);
  await expect(page.getByRole("region", { name: "Booth numbers and the printable or lock-screen QR" })).toBeVisible();
  await expect(staffRegion(page)).toHaveCount(0);
  await expect(page.getByText("Quoted value")).toHaveCount(0);
});

test("at 360 px the owner's staff table scrolls inside its own region, with no page scroll, and passes axe in every theme", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await persona(page, "Owner");
  await openExpoEvent(page);
  await expect(staffRegion(page)).toBeVisible();
  await expect(page.getByRole("region", { name: "Per staff member at this event" })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

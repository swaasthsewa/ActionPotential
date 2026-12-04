// Helpers shared by the page, golden-path and target specs (tasks 10.3, 16.5, 17.4, 21.1, 23.3, 28.1, 28.2). Each test signs in
// as a Demo_Persona, which gives it a private Demo_Copy of the seed (DEMO_ENABLED=true), so tests never share data.
import type { Locator, Page } from "@playwright/test";
import { expect } from "./fixtures.ts";
import { DEMO_SAMPLES } from "../../src/modules/demo/index.ts";

export type Persona = "Owner" | "Booth staff" | "Admissions officer";

/**
 * CR2-R31.4 (W5-04): an owner copy starts with the sample campaign's first wave on the Approval desk: one waiting email
 * follow-up for Rohan Mehta, the one person with a Hot card who agreed to it. A spec that counts the desk adds it; one that
 * reads "the" draft on the desk leaves it out with `notSampleCampaign`.
 */
export const SAMPLE_CAMPAIGN_DRAFTS = 1;
/** The desk's sentence part for `n` waiting drafts, as approvalsSentence words it. */
export const draftsWaiting = (n: number): string => `${n} ${n === 1 ? "draft is" : "drafts are"} waiting for your approval`;
/** Words every sample campaign draft holds, and no other draft a spec makes. */
export const SAMPLE_CAMPAIGN_LINE = "Reply here if you would like a copy";
if (!DEMO_SAMPLES.campaign.body.includes(SAMPLE_CAMPAIGN_LINE)) throw new Error("SAMPLE_CAMPAIGN_LINE is not in the sample campaign's template");
/** The same cards without the sample campaign's drafts. */
export const notSampleCampaign = (cards: Locator): Locator => cards.filter({ hasNotText: SAMPLE_CAMPAIGN_LINE });
/** The sample Reminders on an owner copy's Today: one overdue by 2 days, one due tomorrow. */
export const SAMPLE_REMINDERS = DEMO_SAMPLES.reminders;

/**
 * Signs in as a Demo_Persona from /demo and waits for the landing page: Today for the owner, Expo Mode for booth staff and
 * the admissions officer (CR-02 W6-04, CR2-R32.9; their buttons send `next` "expo").
 */
export async function persona(page: Page, label: Persona = "Owner"): Promise<void> {
  await page.goto("/demo");
  await page.getByRole("button", { name: `Sign in as ${label.toLowerCase()}` }).click();
  await page.waitForURL((u) => (label === "Owner" ? u.pathname === "/" : /^\/capture\/[0-9a-f-]{36}$/.test(u.pathname)));
  await settled(page);
}

/**
 * Waits until the streamed page has replaced its loading state (every loading.tsx marks itself aria-busy). `goto` resolves on
 * the load event, which can come before the page's content is swapped in.
 */
export async function settled(page: Page): Promise<void> {
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0, { timeout: 15_000 });
}

/** Goes to a path and waits for its content. */
export async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await settled(page);
}

/** Runs one Demo_Action from the Today page. */
export async function demoAction(page: Page, label: string): Promise<void> {
  await open(page, "/");
  await page.getByRole("region", { name: "Demo actions" }).getByRole("button", { name: label }).click();
}

/** Reloads an import's page until the Worker has finished it. */
export async function waitImportFinished(page: Page): Promise<void> {
  await expect(async () => {
    await page.reload();
    await settled(page);
    await expect(page.locator(".app-status").first()).toHaveText("Finished", { timeout: 1_000 });
  }).toPass({ timeout: 90_000, intervals: [1_000, 2_000] });
}

/** Runs a sample import Demo_Action and returns its page path once finished. */
export async function demoImport(page: Page, which: "chat" | "mailbox"): Promise<string> {
  await demoAction(page, which === "chat" ? "Import the sample WhatsApp chat" : "Import the sample mailbox");
  await page.waitForURL(/\/imports\/[0-9a-f-]{36}/);
  await waitImportFinished(page);
  return new URL(page.url()).pathname;
}

/** Opens the owner's or staff member's copy of the seed's expo event and returns its path. */
export async function openExpoEvent(page: Page): Promise<string> {
  await open(page, "/events");
  await page.getByRole("link", { name: "Delhi Stationery Expo" }).click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
  await settled(page);
  return new URL(page.url()).pathname;
}

// Card photos: real PNGs the Vision Simulator reads as a chosen card (scripts/lib/card-photo.ts, shared with scripts/gallery.ts).
export { cardPhoto } from "../../scripts/lib/card-photo.ts";
import { cardPhoto } from "../../scripts/lib/card-photo.ts";

/** Captures one card in Expo Mode (already open) and waits for "Saved". */
export async function captureCard(page: Page, opts: { tag?: "Hot" | "Warm" | "Cold"; card?: number; agreement?: string } = {}): Promise<void> {
  const tag = opts.tag ?? "Hot";
  // Expo Mode streams behind its loading state; a photo set before the page is swapped in is lost.
  await settled(page);
  if (opts.agreement) await page.getByRole("radio", { name: opts.agreement }).check();
  await page.locator(".expo-shutter input[type=file]").setInputFiles(cardPhoto(opts.card));
  await expect(page.getByRole("button", { name: tag, exact: true })).toBeEnabled();
  await page.getByRole("button", { name: tag, exact: true }).click();
  await expect(page.locator(".expo-saved")).toContainText(`Saved: ${tag}.`);
}

/** Reloads the event page until no card waits to be read. */
export async function waitCardsRead(page: Page, eventPath: string, count: number): Promise<void> {
  await open(page, eventPath);
  await expect(async () => {
    await page.reload();
    await settled(page);
    await expect(page.getByText(`${count} cards captured`, { exact: false })).toBeVisible({ timeout: 1_000 });
    await expect(page.getByText("Waiting to be read", { exact: false })).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
}

/** Opens Expo Mode for an event page and captures one card, then waits until it is read. Returns the new card's list item. */
export async function captureAndRead(page: Page, eventPath: string, opts: { card?: number; agreement?: string } = {}): Promise<void> {
  await open(page, eventPath);
  const before = await page.getByRole("region", { name: "Captured cards" }).locator("li.app-card").count();
  await page.getByRole("link", { name: "Open Expo Mode" }).click();
  await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
  await captureCard(page, { agreement: opts.agreement ?? "They gave me their card for a follow-up", card: opts.card });
  await expect(page.locator(".expo-status")).toHaveText(/Nothing waiting to sync/, { timeout: 20_000 });
  await waitCardsRead(page, eventPath, before + 1);
}

/**
 * Clicks a hand-over button and returns where the App sent the browser (the 303 Location: a wa.me or mailto: link). The route
 * answers the browser with the App's own response, so the browser then opens the link as it would for a user.
 */
export async function handOverLink(page: Page, button: Locator): Promise<string> {
  let location = "";
  await page.route("**/api/approvals", async (route) => {
    const res = await route.fetch({ maxRedirects: 0 });
    location = res.headers()["location"] ?? "";
    await route.fulfill({ response: res });
  });
  await button.click();
  await expect.poll(() => location, { timeout: 15_000 }).not.toBe("");
  await page.unroute("**/api/approvals");
  return location;
}

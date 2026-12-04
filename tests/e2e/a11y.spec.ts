// Accessibility on every key page (task 10.3): AC-R23.4, AC-R23.5, AC-R34.6, AC-R34.10, AC-R35.1; the Booth_QR (AC-R2.2a).
// axe (WCAG 2 A and AA) in all four themes and no horizontal scroll, in each Playwright project (1440, 360 and 320 px).
// Data comes from a Demo_Copy (owner persona) plus the demo actions, so every page has content rather than its empty state.
// CR-02 W2-B6 (CR2-R19.3, CR2-R32.6): the Approval desk is on AppPage (h1 "Approvals: <sentence>"), checked with its
// "Keyboard shortcuts" list open; W2-B4 (CR2-R19.1): the composer page. WRITTEN FOR WAVE 2, NOT RUN (Z0 runs e2e at the gate).
// W2-C6 (CR2-R20.5, CR2-R32.6): Review, People, a Person, /people/new, the Pipeline and Revival on AppPage.
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";
import { captureAndRead, demoAction, demoImport, draftsWaiting, open, openExpoEvent, persona, SAMPLE_CAMPAIGN_DRAFTS, settled } from "./demo-helpers.ts";

test.describe.configure({ timeout: 180_000 });

/** Opens a page, checks its heading, then axe in every theme and the viewport width. */
async function check(page: Page, path: string | null, heading: string | RegExp): Promise<void> {
  await test.step(`${path ?? page.url()}: ${heading}`, async () => {
    if (path) await open(page, path);
    else await settled(page);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);
  });
}

test("Today, Events (list, new, detail with the Booth_QR), Expo Mode and card review", async ({ page }) => {
  await persona(page, "Owner");
  await check(page, "/", "Today");
  await check(page, "/events", "Events");
  await check(page, "/events/new", "Add an event");
  const eventPath = await openExpoEvent(page);
  await expect(page.getByRole("article", { name: "Booth poster" }).getByRole("img")).toBeVisible();
  await check(page, null, "Delhi Stationery Expo");
  await check(page, eventPath.replace("/events/", "/capture/"), "Expo Mode");

  await captureAndRead(page, eventPath, { card: 0 });
  await page.getByRole("region", { name: "Captured cards" }).locator("li.app-card").filter({ hasText: "Kavya Reddy" }).getByRole("link", { name: "Review this card" }).click();
  await page.waitForURL(/\/captures\/[0-9a-f-]{36}$/);
  await check(page, null, /^Card review: Review this card/);
});

test("Imports (list, new, result), Review, People, a Person and the Pipeline", async ({ page }) => {
  await persona(page, "Owner");
  // CR2-R32.3 (W2-G6): the import pages are on AppPage, so each h1 reads "Imports: <title>".
  await check(page, "/imports/new", /^Imports: Add an import$/);
  const chat = await demoImport(page, "chat");
  await check(page, chat, /^Imports: WhatsApp chat$/);
  await demoImport(page, "mailbox");
  await check(page, null, /^Imports: Mailbox file$/);
  await check(page, "/imports", /^Imports: /);
  // CR2-R20.5, CR2-R32.6 (W2-C6): Review, People, a Person, the quick lead page and the Pipeline are on AppPage.
  await check(page, "/review", /^Review: /);
  await check(page, "/people", /^People: /);
  await page.locator("main").getByRole("link", { name: "Kabir Mehta" }).first().click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  await check(page, null, /^People: Kabir Mehta/);
  await check(page, "/people/new", /^People: Add a person$/);
  await check(page, "/pipeline", /^Pipeline: /);
});

test("Revival, Approvals (with a waiting and a blocked draft), Consent and Admin", async ({ page }) => {
  await persona(page, "Owner");
  // CR-01 task 28.3: the h1 is the Deal_Autopsy kicker and the revival sentence; CR2-R10.2: the kicker says Revival.
  await check(page, "/revival", /^Revival › Deal autopsy/);
  await demoAction(page, "Simulate a visitor consenting at the booth");
  await page.waitForURL(/\/c\/r\//);
  // The booth draft and the sample campaign's draft the owner copy starts with (CR2-R31.3).
  await check(page, "/approvals", new RegExp(`^Approvals:\\s?${draftsWaiting(1 + SAMPLE_CAMPAIGN_DRAFTS)}$`));
  // The shortcut hint and the open "Keyboard shortcuts" list pass too.
  await page.locator("details.desk-keys-list").getByText("Keyboard shortcuts", { exact: true }).click();
  await check(page, null, /^Approvals: /);
  await demoAction(page, "Withdraw as a visitor");
  await page.waitForURL(/withdrawn=/);
  await open(page, "/approvals");
  await expect(page.locator(".app-status").filter({ hasText: /^Blocked$/ })).toHaveCount(1);
  await check(page, null, new RegExp(`^Approvals:\\s?${draftsWaiting(SAMPLE_CAMPAIGN_DRAFTS)}; 1 is blocked$`));
  // The manual composer (W2-B4) for the seed's Kabir Mehta.
  await open(page, "/people");
  await page.locator("main").getByRole("link", { name: "Kabir Mehta" }).first().click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  const person = new URL(page.url()).pathname.split("/").pop() ?? "";
  await check(page, `/approvals/compose?person=${person}`, /^Approvals:\s?New draft$/);
  // CR2-R32.4, CR2-R32.6 (W2-I3): /consent on AppPage ("Consent ledger: <sentence>"); /verify (W2-I2) likewise.
  await check(page, "/consent", /^Consent ledger: /);
  await check(page, "/verify", /^Verify an export: /);
  await check(page, "/admin?tab=workspace", /^Admin/);
  await check(page, "/admin?tab=members", /^Admin/);
});

test("the Docs index, a Docs_Page and the demo page", async ({ page }) => {
  await check(page, "/docs", /./);
  await expect(page.locator("main a.doc-index-link")).not.toHaveCount(0);
  await check(page, "/docs/consent", /./);
  await check(page, "/docs/approvals", /./);
  await check(page, "/demo", /./);
});

// CR-02 W2-F5 (CR2-R32.2, CR2-R32.6): the public booth form and the guardian page use the V1 public style of /trust, pass axe
// in every theme and have no horizontal scroll at each project's width (320 px included). WRITTEN FOR WAVE 2, NOT RUN.
test("the public booth form and the guardian page on the V1 public style", async ({ page }) => {
  // The admissions persona (signed out, as in minors.spec.ts) lands on Aarav Patel's pending guardian link.
  await page.goto("/");
  await settled(page);
  await page.getByRole("button", { name: "Admissions and minors rule" }).click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}#guardian$/);
  const guardianLink = new URL((await page.getByRole("region", { name: "Guardian consent" }).locator("code").innerText()).trim()).pathname;
  await page.context().clearCookies();
  await persona(page, "Owner");
  await openExpoEvent(page);
  const form = new URL((await page.locator(".poster-url").innerText()).trim()).pathname;
  await page.context().clearCookies();
  await check(page, form, "Delhi Stationery Expo");
  await expect(page.locator("main.ap-wrap.public-page .kicker")).toBeVisible();
  await expect(page.getByRole("region", { name: "Consent notice" })).toHaveClass(/card/);
  await check(page, guardianLink, /asks for your agreement$/);
  await expect(page.locator("main.ap-wrap.public-page")).toBeVisible();
  await check(page, `${guardianLink}?new=1`, "Ask your parent or guardian");
  await check(page, "/c/g/not-a-real-guardian-token", "This link is not valid");
});

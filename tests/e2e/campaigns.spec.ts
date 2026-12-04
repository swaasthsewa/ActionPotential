// Campaigns (CR-02 W2-H1, W2-H2): CR2-R27.1 (/campaigns is owner only; the audience builder filters by purpose, channel,
// event, tag and stage with live counts from eligibleAudience, "N eligible · …"), CR2-R27.2 and CR2-P4 (a wave makes one
// waiting draft per eligible person with the receipt's withdraw link; the template's numbers must be the workspace's own; a
// double submit makes no second wave), CR2-R27.3 (progress per wave; the desk link filtered by the campaign). axe in four
// themes and no horizontal scroll in each Playwright project (1440, 360 and 320 px). Data: a Demo_Copy (owner persona; its
// seed holds follow-up consents by WhatsApp from its booth-form visitors). WRITTEN FOR WAVE 2, NOT RUN (Z0 runs e2e at the gate).
// CR-02 W5-04 (CR2-R31.4): a fresh owner copy already holds the sample campaign with its first wave launched. WRITTEN, NOT RUN.
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test, withoutAppScript } from "./fixtures.ts";
import { open, persona, SAMPLE_CAMPAIGN_DRAFTS, SAMPLE_CAMPAIGN_LINE, settled } from "./demo-helpers.ts";
import { DEMO_SAMPLES } from "../../src/modules/demo/index.ts";

test.describe.configure({ timeout: 150_000 });

const REFUSAL = "Only the owner can open this page. Ask the owner if you need it.";
const COUNT_LINE = /^\d+ eligible( · \d+ [A-Za-z0-9 -]+)*$/;
const heading = (page: Page) => page.getByRole("heading", { level: 1 });

/** Builds a follow-up campaign by WhatsApp to everyone (the seed's booth-form visitors agreed to it) and returns its path. */
async function newCampaign(page: Page, name: string): Promise<string> {
  await open(page, "/campaigns/new");
  await expect(heading(page)).toHaveText(/^Campaigns:\s?New campaign$/);
  await page.getByLabel("Purpose").selectOption("follow_up");
  await page.waitForURL(/\/campaigns\/new\?.*purpose=follow_up/);
  await settled(page);
  await page.getByLabel("Channel").selectOption("whatsapp");
  await expect(page.locator("#campaign-counts")).toHaveText(COUNT_LINE);
  await expect(page.locator("#campaign-counts")).not.toHaveText(/^0 eligible/);
  await page.getByLabel("Campaign name").fill(name);
  await page.getByLabel("Message").fill("Hello {name}, thank you for visiting our stall. The new term catalogue is ready; reply if you would like a copy.");
  await page.getByRole("button", { name: "Save campaign" }).click();
  await page.waitForURL(/\/campaigns\/[0-9a-f-]{36}\?done=created$/);
  await settled(page);
  return new URL(page.url()).pathname;
}

test("a fresh owner copy lists the sample campaign; its first wave's draft waits on the desk, Simulated, for the consented only (CR2-R31.4)", async ({ page }) => {
  const sample = DEMO_SAMPLES.campaign;
  await persona(page, "Owner");
  await open(page, "/campaigns");
  await expect(heading(page)).toHaveText(/^Campaigns:\s?1 campaign$/);
  const row = page.getByRole("row", { name: new RegExp(`^${sample.name}`) });
  await expect(row.getByRole("cell")).toHaveText(["Follow-up about their conversation with you · Email", "1 wave", String(SAMPLE_CAMPAIGN_DRAFTS), "0"]);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  await row.getByRole("link", { name: sample.name }).click();
  await page.waitForURL(/\/campaigns\/[0-9a-f-]{36}$/);
  await settled(page);
  await expect(heading(page)).toHaveText(new RegExp(`^Campaign:\\s?${sample.name}$`));
  // The Consent_Gate's counts for the Hot cards: Rohan Mehta agreed on the booth form; Priya Nair gave her card only.
  await expect(page.locator(".campaign-counts")).toHaveText("1 eligible · 1 no agreement to a follow-up");
  const wave = page.getByRole("region", { name: "Progress per wave" }).getByRole("row", { name: /Wave 1/ });
  await expect(wave).toContainText(`${SAMPLE_CAMPAIGN_DRAFTS} waiting · 0 approved · 0 opened · 0 sent`);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  await page.locator("main").getByRole("link", { name: "Open its drafts on the Approval desk" }).click();
  await page.waitForURL(/\/approvals\?campaign=[0-9a-f-]{36}$/);
  await settled(page);
  const drafts = page.locator("main li.desk-card");
  await expect(drafts).toHaveCount(SAMPLE_CAMPAIGN_DRAFTS);
  const draft = drafts.filter({ hasText: "Rohan Mehta" });
  await expect(draft.getByRole("heading", { level: 2 })).toHaveText("Rohan Mehta: Follow-up by Email");
  await expect(draft.locator(".app-status")).toHaveText("Waiting for you");
  await expect(draft).toContainText("Allowed: they agreed to this kind of message on this channel");
  await expect(draft).toContainText(`Subject: ${sample.subject}`);
  await expect(draft.locator("pre.app-draft")).toContainText(SAMPLE_CAMPAIGN_LINE);
  await expect(draft.locator(".sim-tag").first()).toHaveText("Simulated");
  await expect(draft.locator(".app-footer-text")).toContainText("To stop further messages, open your receipt and withdraw:");
  // Nothing was handed over or sent, and no one else has a draft from it.
  await expect(draft.getByRole("button", { name: "Open in email" })).toHaveCount(0);
  for (const name of ["Priya Nair", "Kabir Mehta", "Suresh Kulkarni", "Vikram Desai", "Ananya Rao", "Aarav Patel"]) await expect(drafts.filter({ hasText: name })).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

test("the owner builds an audience with live counts, and the page passes axe at every width (CR2-R27.1)", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/campaigns");
  await expect(heading(page)).toHaveText(/^Campaigns:\s?(No campaigns yet|\d+ campaigns?)$/);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await page.locator("main").getByRole("link", { name: "New campaign" }).first().click();
  await page.waitForURL(/\/campaigns\/new$/);
  await settled(page);
  for (const label of ["Purpose", "Channel", "Event", "Tag", "Deal stage", "Campaign name", "Message"]) await expect(page.getByLabel(label, { exact: true })).toBeVisible();
  await expect(page.locator("#campaign-counts")).toHaveText(COUNT_LINE);
  // A filter change counts again (the select submits the form through Update counts); the message typed so far is kept.
  await page.getByLabel("Message").fill("Hello {name}, the catalogue is ready.");
  await page.getByLabel("Purpose").selectOption("follow_up");
  await page.waitForURL(/purpose=follow_up/);
  await settled(page);
  await expect(page.getByLabel("Message")).toHaveValue("Hello {name}, the catalogue is ready.");
  await page.getByLabel("Event").selectOption({ label: "Delhi Stationery Expo" });
  await page.waitForURL(/event=[0-9a-f-]{36}/);
  await settled(page);
  await page.getByLabel("Tag", { exact: true }).selectOption("hot");
  await page.waitForURL(/tag=hot/);
  await settled(page);
  await expect(page.locator("#campaign-counts")).toHaveText(COUNT_LINE);
  await expect(page.locator("main")).toContainText("Counting reads each person's consent and records nothing.");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

test("a number that is not the business's own is named and nothing is saved (CR2-R9.3 on a template)", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/campaigns/new?purpose=follow_up&channel=whatsapp");
  await page.getByLabel("Campaign name").fill("Price list");
  await page.getByLabel("Message").fill("Hello {name}, our art kits are now Rs 450 each.");
  await page.getByRole("button", { name: "Save campaign" }).click();
  await page.waitForURL(/\/campaigns\/new\?.*error=numbers/);
  await settled(page);
  await expect(page.locator("main p[role=alert]").first()).toHaveText("A number in the message is not one of your own numbers, so it was held back. Nothing was saved.");
  await expect(page.locator("#campaign-check")).toContainText("This number is not one of your own numbers: 450.");
  // The owner's input is back in the form.
  await expect(page.getByLabel("Campaign name")).toHaveValue("Price list");
  await expect(page.getByLabel("Message")).toHaveValue("Hello {name}, our art kits are now Rs 450 each.");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

test("a wave makes one waiting draft per eligible person with the withdraw link; a double submit makes no second wave (CR2-R27.2, CR2-R27.3, CR2-P4)", async ({ page }) => {
  await persona(page, "Owner");
  const path = await newCampaign(page, "Expo thank you");
  await expect(heading(page)).toHaveText(/^Campaign:\s?Expo thank you$/);
  await expect(page.locator("main p[role=status]").first()).toHaveText("Campaign saved. Nothing was drafted yet: check the counts, then launch the first wave.");
  await expect(page.locator(".campaign-counts")).toHaveText(COUNT_LINE);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  await page.getByRole("button", { name: "Launch wave 1" }).click();
  await page.waitForURL(new RegExp(`${path}\\?done=launched&wave=1&drafted=\\d+$`));
  await settled(page);
  const drafted = Number(new URL(page.url()).searchParams.get("drafted"));
  expect(drafted).toBeGreaterThan(0);
  await expect(page.locator("main p[role=status]").first()).toHaveText(new RegExp(`^Wave 1 launched: ${drafted} drafts? (is|are) waiting on the Approval desk\\. Nothing was sent\\.$`));
  const row = page.getByRole("region", { name: "Progress per wave" }).getByRole("row", { name: /Wave 1/ });
  await expect(row).toContainText(`${drafted} waiting · 0 approved · 0 opened · 0 sent`);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  // The same form submitted again (back, then Launch wave 1 once more) changes nothing.
  await page.goBack();
  await settled(page);
  const again = page.getByRole("button", { name: "Launch wave 1" });
  if (await again.count()) {
    await again.click();
    await page.waitForURL(new RegExp(`${path}\\?done=(already|launched)&wave=1`));
  }
  const origin = new URL(page.url()).origin;
  const res = await page.request.post(`/api${path}/waves`, { form: { wave: "1" }, headers: { origin }, maxRedirects: 0 });
  expect(res.status()).toBe(303);
  expect(res.headers()["location"]).toBe(`${path}?done=already&wave=1`);
  await open(page, path);
  await expect(page.getByRole("region", { name: "Progress per wave" }).getByRole("row")).toHaveCount(2);

  // The drafts wait on the desk, each with the receipt's withdraw link.
  await page.locator("main").getByRole("link", { name: "Open its drafts on the Approval desk" }).click();
  await page.waitForURL(/\/approvals\?campaign=[0-9a-f-]{36}$/);
  await settled(page);
  const draft = page.locator("main li.desk-card").filter({ hasText: "thank you for visiting our stall" }).first();
  await expect(draft.locator(".app-footer-text")).toContainText("To stop further messages, open your receipt and withdraw:");
});

test("without script, Update counts keeps every field (CR2-R27.1)", async ({ page, browser, clientIp }) => {
  await persona(page, "Owner");
  const off = await browser.newContext({ storageState: await page.context().storageState(), extraHTTPHeaders: { "x-forwarded-for": clientIp } });
  try {
    await withoutAppScript(off);
    const p = await off.newPage();
    // /campaigns/new streams behind its loading state; with the bundles blocked React's inline scripts still swap it in.
    await p.goto("/campaigns/new");
    await expect(p.getByRole("heading", { level: 1 })).toHaveText(/^Campaigns:\s?New campaign$/);
    await p.getByLabel("Campaign name").fill("Noscript");
    await p.getByLabel("Stage", { exact: false }).selectOption("quoted");
    await p.getByRole("button", { name: "Update counts" }).click();
    await p.waitForURL(/stage=quoted/);
    await expect(p.getByLabel("Campaign name")).toHaveValue("Noscript");
    await expect(p.locator("#campaign-counts")).toHaveText(COUNT_LINE);
  } finally {
    await off.close();
  }
});

test("as booth staff, the campaign pages and the export routes are refused (CR2-R27.1, CR2-R28.1)", async ({ page }) => {
  await persona(page, "Booth staff");
  for (const path of ["/campaigns", "/campaigns/new"]) {
    await open(page, path);
    await expect(page.locator("main [role=alert]")).toHaveText(REFUSAL);
    await expect(page.locator("main form")).toHaveCount(0);
  }
  const origin = new URL(page.url()).origin;
  for (const kind of ["people", "pipeline", "audience"]) {
    const res = await page.request.post(`/api/exports/${kind}`, { form: { purpose: "follow_up", channel: "whatsapp" }, headers: { origin }, maxRedirects: 0 });
    expect(res.status(), kind).toBe(403);
    expect(await res.text()).toBe("Only the owner can download exports.");
  }
  const made = await page.request.post("/api/campaigns", { form: { purpose: "follow_up", channel: "whatsapp", name: "Sneaky", body: "Hello." }, headers: { origin }, maxRedirects: 0 });
  expect(made.status()).toBe(303);
  expect(made.headers()["location"]).toBe("/campaigns");
});

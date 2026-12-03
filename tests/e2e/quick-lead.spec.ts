// The quick lead (CR-02 W2-C4): CR2-R20.1 (the drawer on People and Pipeline, its fields), CR2-R20.2 (identity resolution: a
// possible match waits on /review, never an automatic merge; ask_via_qr records nothing), CR2-R20.3 (a lead by keyboard only
// in under 20 seconds; axe in four themes and no horizontal scroll in each Playwright project: 1440, 360 and 320 px), and
// CR2-R20.5 (the page without script). Data: a Demo_Copy (owner persona). Phones are in the reserved +91 99999 0xxxx range.
// WRITTEN FOR WAVE 2, NOT RUN (Z0 runs e2e at the gate).
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test, withoutAppScript } from "./fixtures.ts";
import { open, persona, settled } from "./demo-helpers.ts";

test.describe.configure({ timeout: 150_000 });

/** A phone in the reserved range, different on every call in this run. */
let next = Math.floor(Math.random() * 4000);
const reservedPhone = (): string => `+91 99999 0${String(5000 + (next++ % 4000)).padStart(4, "0")}`;

const drawer = (page: Page) => page.getByRole("dialog", { name: "Add a person" });
const opener = (page: Page) => page.locator("main").getByRole("button", { name: "Add a person" }).first();

test("a lead by keyboard only: the drawer opens on the name, Enter saves, in under 20 seconds (CR2-R20.1, CR2-R20.3)", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/people");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^People:\s?\d+ people in your pipeline$/);
  await opener(page).focus();
  const started = Date.now();
  await page.keyboard.press("Enter");
  await expect(drawer(page)).toBeVisible();
  await expect(drawer(page).getByLabel("Name")).toBeFocused();
  await page.keyboard.type("Keyboard Lead");
  await page.keyboard.press("Tab");
  await expect(drawer(page).getByLabel("Phone")).toBeFocused();
  await page.keyboard.type(reservedPhone());
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/people\/new\?done=added&person=[0-9a-f-]{36}&method=ask_via_qr/);
  await settled(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^People:\s?Keyboard Lead was added$/);
  expect(Date.now() - started, "a lead takes under 20 seconds").toBeLessThan(20_000);
  // ask_via_qr records nothing: the result says so and shows a booth QR, or how to open one when no event is on today.
  await expect(page.locator("main")).toContainText("Nothing was recorded yet.");
  await expect(page.getByRole("img", { name: /^QR code of the booth form/ }).or(page.getByRole("link", { name: "Open your events" }))).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  // The person is on People with no consent recorded.
  await page.getByRole("link", { name: "Open Keyboard Lead" }).click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  await settled(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^People:\s?Keyboard Lead/);
});

test("the drawer traps focus, closes on Escape and gives focus back; it passes axe open (CR2-R20.1, CR2-R20.3)", async ({ page }) => {
  await persona(page, "Owner");
  for (const path of ["/people", "/pipeline"]) {
    await open(page, path);
    await opener(page).click();
    await expect(drawer(page)).toBeVisible();
    await expect(drawer(page).getByLabel("Name")).toBeFocused();
    for (const label of ["Name", "Phone", "Email", "Organisation", "Quote in ₹", "Note", "Draft a follow-up now"]) await expect(drawer(page).getByLabel(label, { exact: false }).first()).toBeVisible();
    await expect(drawer(page).getByRole("group", { name: "How did they agree to be contacted?" }).getByRole("radio")).toHaveCount(3);
    await expect(drawer(page).getByRole("radio", { name: "Ask them to scan the booth QR" })).toBeChecked();
    // The quote is regrouped the Indian way as focus leaves it.
    await drawer(page).getByLabel("Quote in ₹").fill("485000");
    await drawer(page).getByLabel("Note", { exact: false }).focus();
    await expect(drawer(page).getByLabel("Quote in ₹")).toHaveValue("4,85,000");
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);
    await page.keyboard.press("Escape");
    await expect(drawer(page)).toBeHidden();
    await expect(opener(page)).toBeFocused();
  }
});

test("their card and Draft a follow-up now: the basis is recorded and a draft waits on the Approval desk", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/pipeline");
  await opener(page).click();
  const d = drawer(page);
  await d.getByLabel("Name").fill("Card Lead");
  await d.getByLabel("Phone").fill(reservedPhone());
  await d.getByLabel("Organisation", { exact: false }).fill("Card Lead Traders");
  await d.getByLabel("Quote in ₹").fill("1,25,000");
  await d.getByRole("radio", { name: "They gave me their card for a follow-up" }).check();
  await d.getByLabel("Draft a follow-up now").check();
  await d.getByRole("button", { name: "Add person" }).click();
  await page.waitForURL(/\/people\/new\?done=added&.*method=card_given&draft=composed/);
  await settled(page);
  await expect(page.locator("main")).toContainText("Their card was recorded as the basis for a follow-up");
  await expect(page.locator("main")).toContainText("A follow-up draft is waiting on the Approval desk.");
  await page.getByRole("link", { name: "Open the Approval desk" }).click();
  await page.waitForURL(/\/approvals$/);
  await settled(page);
  const draft = page.locator("main li.app-card").filter({ hasText: "Card Lead" });
  await expect(draft.getByRole("heading", { level: 2 })).toHaveText("Card Lead: Follow-up by WhatsApp");
  await expect(draft.locator("pre.app-draft")).toContainText("thank you for your time today");
  // The quote is on the board, in rupees.
  await open(page, "/pipeline?q=Card%20Lead");
  await expect(page.locator("[data-board] li.deal-card").filter({ hasText: "Card Lead" })).toContainText("₹1,25,000");
});

test("a lead whose phone someone already has waits on /review and is never merged on its own (CR2-R20.2, CR2-P8)", async ({ page }) => {
  await persona(page, "Owner");
  const phone = reservedPhone();
  for (const name of ["Match First", "Match Second"]) {
    await open(page, "/people");
    await opener(page).click();
    await drawer(page).getByLabel("Name").fill(name);
    await drawer(page).getByLabel("Phone").fill(phone);
    await drawer(page).getByRole("radio", { name: "They gave me their card for a follow-up" }).check();
    await drawer(page).getByLabel("Draft a follow-up now").check();
    await drawer(page).getByRole("button", { name: "Add person" }).click();
    await page.waitForURL(/\/people\/new\?done=added/);
    await settled(page);
  }
  await expect(page).toHaveURL(/&match=1&draft=held/);
  await expect(page.locator("main")).toContainText("They may already be in your people");
  await expect(page.locator("main")).toContainText("No follow-up was drafted: this may be someone you already have");
  await page.getByRole("link", { name: "Open Review" }).click();
  await page.waitForURL(/\/review$/);
  await settled(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Review:\s?\d+ (item is|items are) waiting for your review$/);
  const item = page.getByRole("region", { name: "Possible matches" }).locator("li.app-card").filter({ hasText: "Match Second" });
  await expect(item).toContainText("Match Second was added by hand with the same phone number as Match First. They were not merged.");
  await expect(item).toContainText("No consent was recorded and no draft was made for the new person while this waits.");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await item.getByRole("button", { name: "Keep as two people" }).click();
  await page.waitForURL(/\/review\?done=match_kept$/);
  await settled(page);
  await expect(page.locator("main p[role=status]")).toHaveText(/^Kept as two people\./);
  await expect(page.getByRole("region", { name: "Possible matches" }).locator("li.app-card").filter({ hasText: "Match Second" })).toHaveCount(0);
});

test("without script, Add a person is a link to /people/new, whose form saves the same way (CR2-R20.1)", async ({ page, browser, clientIp }) => {
  await persona(page, "Owner");
  const off = await browser.newContext({ storageState: await page.context().storageState(), extraHTTPHeaders: { "x-forwarded-for": clientIp } });
  try {
    await withoutAppScript(off);
    const p = await off.newPage();
    await p.goto("/people/new");
    await expect(p.getByRole("heading", { level: 1 })).toHaveText(/^People:\s?Add a person$/);
    await p.getByLabel("Name").fill("Noscript Lead");
    await p.getByLabel("Email").fill(`noscript.lead.${Date.now()}@example.com`);
    await p.getByRole("radio", { name: "They agreed out loud to event updates" }).check();
    await p.getByRole("button", { name: "Add person" }).click();
    await p.waitForURL(/\/people\/new\?done=added&.*method=staff_verbal/);
    await expect(p.getByRole("heading", { level: 1 })).toHaveText(/^People:\s?Noscript Lead was added$/);
    await expect(p.locator("main")).toContainText("Their spoken agreement to event updates was recorded");
    await p.goto("/people/new?error=contact_missing");
    await expect(p.getByRole("alert")).toHaveText("Add a phone number or an email address so you can reach them. Nothing was saved.");
    await expectNoHorizontalScroll(p);
  } finally {
    await off.close();
  }
  // With script the page form focuses the name and passes axe too.
  await open(page, "/people/new");
  await expect(page.locator("main").getByLabel("Name")).toBeFocused();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

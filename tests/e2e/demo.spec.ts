// The demo (tasks 25.2, 25.3): AC-R13.1, AC-R13.2a, AC-R13.2c, AC-R13.3a, AC-R13.3d, AC-R13.5, AC-R46.1, AC-R46.2, AC-R46.3,
// AC-R46.9, AC-R46.10, AC-R35.2. Needs DEMO_ENABLED=true and the Worker (playwright.config.ts) for the imports.
// CR-02 W2-K5 and W2-K6 (CR2-R26.3, CR2-R32.5): /demo on AppPage ("Demo: Try ActionPotential") with the persona buttons as
// they were, and the paste box: the sample chat joins the copy's Priya Nair and "Draft a reply" leaves a waiting draft.
// CR-02 W2-E6: "Upload 12 sample cards" is a demo action for every role. Time travel is tests/e2e/time-travel.spec.ts.
// The CR-02 parts were written in Wave 2 and not run by the zone (owner rule: local e2e runs only at the end of a wave, by Z0).
// CR-02 W5-03 (CR2-R32.7): /demo for the three viewers. A visitor and a member of a real workspace see it as before; inside a
// demo copy it has the member top bar with Sign out and "Start a fresh copy as ..." buttons with one line under them. The
// Judge Mode panel starts folded except on /demo and Today (wide screens), and at 360 px it covers no button on /demo.
// WRITTEN IN WAVE 5, NOT RUN BY THE HELPER (Z0 runs e2e at three widths).
import type { Browser, Locator, Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newOwner, test } from "./fixtures.ts";
import { open, settled } from "./demo-helpers.ts";

test.describe.configure({ timeout: 120_000 });

// W6-04 (CR2-R32.9): booth staff and the admissions officer start in Expo Mode, the owner on Today.
async function persona(page: Page, label: "Owner" | "Booth staff" | "Admissions officer"): Promise<void> {
  await page.goto("/demo");
  await page.getByRole("button", { name: `Sign in as ${label.toLowerCase()}` }).click();
  await page.waitForURL((u) => (label === "Owner" ? u.pathname === "/" : /^\/capture\/[0-9a-f-]{36}$/.test(u.pathname)));
}

async function act(page: Page, label: string): Promise<void> {
  await page.goto("/");
  await page.getByRole("region", { name: "Demo actions" }).getByRole("button", { name: label }).click();
}

async function waitFinished(page: Page): Promise<void> {
  await expect(async () => {
    await page.reload();
    await expect(page.locator(".app-status").first()).toHaveText("Finished", { timeout: 1_000 });
  }).toPass({ timeout: 90_000, intervals: [1_000, 2_000] });
}

const otherBrowser = async (browser: Browser, ip: string) => browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": ip } });

const REPLACES = "This replaces your current demo copy.";
const ROLES = ["owner", "booth staff", "admissions officer"] as const;
const nav = (page: Page): Locator => page.getByRole("navigation", { name: "Main" });
const tour = (page: Page): Locator => page.getByRole("complementary", { name: "Judge Mode tour" });
const tourHead = (page: Page): Locator => tour(page).getByRole("button", { name: /^Judge Mode \(3-minute tour · \d+\/\d+\)$/ });
const sessionCookie = async (page: Page): Promise<string | undefined> => (await page.context().cookies()).find((c) => c.name === "ap_session")?.value;
/** TOUR_WIDE_QUERY in src/platform/judge-tour.ts: below 640 px the panel starts as its header button alone. */
const isWide = (page: Page): boolean => (page.viewportSize()?.width ?? 0) >= 640;

/** Waits until the tour island has read its stored state, then checks whether it is open. */
async function expectTour(page: Page, open: boolean): Promise<void> {
  // The islands have hydrated once the theme switch has pressed one button; before that the panel is always folded.
  await expect(page.getByRole("group", { name: "Theme" }).locator('[aria-pressed="true"]')).toHaveCount(1);
  await expect(tourHead(page)).toBeVisible();
  await expect(tourHead(page)).toHaveAttribute("aria-expanded", open ? "true" : "false");
}

/** Each visible button in main, scrolled to the middle of the screen, is the element under its own centre: the panel is not over it. */
async function expectButtonsClear(page: Page): Promise<void> {
  const buttons = await page.locator("main").getByRole("button").all();
  expect(buttons.length).toBeGreaterThan(0);
  for (const b of buttons) {
    if (!(await b.isVisible())) continue;
    await b.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    const clear = await b.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit !== null && el.contains(hit);
    });
    expect(clear, `${await b.innerText()} is not covered`).toBe(true);
    const panel = await tour(page).boundingBox();
    const box = await b.boundingBox();
    if (panel && box) {
      const overlap = box.x < panel.x + panel.width && panel.x < box.x + box.width && box.y < panel.y + panel.height && panel.y < box.y + box.height;
      expect(overlap, `the Judge Mode panel is clear of ${await b.innerText()}`).toBe(false);
    }
  }
}

test("the demo page offers three roles and the owner lands on Today with the demo actions", async ({ page }) => {
  await page.goto("/demo");
  await expect(page.getByRole("heading", { level: 1, name: "Demo: Try ActionPotential" })).toBeVisible();
  await expect(page.locator("main .ap-page-lede")).toHaveText(/^Pick a role\. Each click makes your own private copy/);
  for (const r of ["owner", "booth staff", "admissions officer"]) await expect(page.getByRole("button", { name: `Sign in as ${r}` })).toBeVisible();
  // W6-04 (CR2-R32.9): the staff buttons send "expo" unless the link to /demo carries its own `next`; the owner's sends none.
  // The role cards only: the paste box's own "Start a demo copy to paste" form also posts persona owner, with its own next.
  const sentNext = (p: string): Locator => page.locator(`main .app-list form[action="/api/auth/demo"]:has(input[name=persona][value=${p}]) input[name=next]`);
  await expect(sentNext("owner")).toHaveCount(0);
  for (const p of ["booth_staff", "admissions_officer"]) await expect(sentNext(p)).toHaveValue("expo");
  await page.goto("/demo?next=%2Fpipeline");
  for (const p of ["owner", "booth_staff", "admissions_officer"]) await expect(sentNext(p)).toHaveValue("/pipeline");
  await page.goto("/demo");
  // W5-03: a visitor's page is as before: no fresh-copy wording, no time travel, the showcase nav and no Sign out.
  await expect(page.getByRole("button", { name: /^Start a fresh copy as / })).toHaveCount(0);
  await expect(page.getByText(REPLACES)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Time travel" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Try the demo" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Sign out" })).toHaveCount(0);
  // A visitor sees the sample chat and starts an owner copy to paste it.
  const paste = page.getByRole("region", { name: "Paste a chat and watch it stitch" });
  await expect(paste.getByLabel("Sample chat")).toHaveValue(/ - Priya Nair: Namaste Anil ji/);
  await expect(paste.getByRole("button", { name: "Start a demo copy to paste" })).toBeVisible();
  await persona(page, "Owner");
  const actions = page.getByRole("region", { name: "Demo actions" });
  for (const a of ["Import the sample WhatsApp chat", "Import the sample mailbox", "Simulate a visitor consenting at the booth", "Withdraw as a visitor", "Tamper with the ledger", "Upload 12 sample cards"]) {
    await expect(actions.getByRole("button", { name: a })).toBeVisible();
  }
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Consent" })).toBeVisible();
});

test("the sample chat and mailbox import through the real flow", async ({ page }) => {
  await persona(page, "Owner");
  await act(page, "Import the sample WhatsApp chat");
  await page.waitForURL(/\/imports\/[0-9a-f-]{36}/);
  await waitFinished(page);
  await expect(page.getByRole("region", { name: "People" }).getByRole("paragraph").filter({ hasText: /^Sunita Verma$/ })).toBeVisible();

  await act(page, "Import the sample mailbox");
  await page.waitForURL(/\/imports\/[0-9a-f-]{36}/);
  await waitFinished(page);
  await expect(page.getByRole("region", { name: "You owe a reply" }).locator("li")).toHaveCount(1);
});

test("a simulated visitor consents, withdraws, and the tampered export breaks while the stored ledger holds", async ({ page }) => {
  await persona(page, "Owner");
  await act(page, "Withdraw as a visitor");
  await expect(page.getByRole("region", { name: "Demo actions" }).getByRole("alert")).toContainText("Run \"Simulate a visitor consenting at the booth\" first");

  await act(page, "Simulate a visitor consenting at the booth");
  await page.waitForURL(/\/c\/r\/[A-Za-z0-9_-]+/);
  await expect(page.getByRole("heading", { level: 1, name: "Your receipt" })).toBeVisible();
  await expect(page.getByText("You agreed", { exact: true })).toHaveCount(1);
  const receipt = new URL(page.url()).pathname;

  // The follow-up Draft waits on the Approval_Desk (AC-R13.3d), next to the sample campaign's draft the owner copy starts
  // with (CR2-R31.4).
  await page.goto("/approvals");
  await expect(page.locator(".app-status").filter({ hasText: /^Waiting for you$/ })).toHaveCount(2);

  await act(page, "Withdraw as a visitor");
  await page.waitForURL(/withdrawn=/);
  await expect(page.getByText("You withdrew", { exact: true })).toHaveCount(1);
  await page.goto(receipt);
  await expect(page.getByText("You agreed", { exact: true })).toHaveCount(0);
  // Withdrawal blocks the waiting Draft in the same request (AC-R12.4b, AC-R46.9).
  await page.goto("/approvals");
  await expect(page.locator(".app-status").filter({ hasText: /^Blocked$/ })).toHaveCount(1);

  await act(page, "Tamper with the ledger");
  await page.waitForURL(/\/consent\?check=break/);
  await expect(page.getByRole("alert", { name: "Check of the uploaded file" })).toContainText("Failed: Break found in the file at event");
  await expect(page.getByRole("status", { name: "Check of the stored ledger" })).toContainText("Passed: No break found");
  // Granted events for the visitor's receipts plus the withdrawal; the check of the stored ledger finds no break.
  await expect(page.locator("main h1 .ap-page-sentence")).toHaveText(/^Your ledger holds \d+ consent events for \d+ receipts\. The check on this page found no break\.$/);
});

test("two demo sign-ins get two private copies with different signing keys", async ({ page, browser }) => {
  await persona(page, "Owner");
  await act(page, "Simulate a visitor consenting at the booth");
  await page.waitForURL(/\/c\/r\//);
  await open(page, "/consent");
  const keyA = await page.getByLabel("Public signing key in PEM format").innerText();

  const other = await otherBrowser(browser, "10.77.0.2");
  const p2 = await other.newPage();
  await persona(p2, "Owner");
  // The second copy has only its own seed receipts, not the first copy's visitor: the stalled deal's earlier conversation (by
  // mail and on WhatsApp), and the dashboard cases' (CR1-R49.1; tests/unit/demo-seed-cases-pg.test.ts counts them): one
  // withdrawn, so 8 events for 7 receipts.
  await open(p2, "/consent");
  await expect(p2.locator("main h1 .ap-page-sentence")).toHaveText("Your ledger holds 8 consent events for 7 receipts. The check on this page found no break.");
  expect(await p2.getByLabel("Public signing key in PEM format").innerText()).not.toEqual(keyA);
  await other.close();
});

test("booth staff and the admissions officer are staff: no owner pages, visitor actions only", async ({ page, browser }) => {
  // W6-04 (CR2-R32.9): each staff card names only the pages staff cannot open, and its button opens Expo Mode.
  await page.goto("/demo");
  const card = (name: string): Locator => page.locator("main li.app-card").filter({ has: page.getByRole("heading", { level: 2, name, exact: true }) });
  const STAFF_SEES = "Sees the team's people and deals, with no settings, campaigns or consent ledger.";
  await expect(card("Booth staff").locator("p")).toHaveText(`Opens Expo Mode to capture cards at the booth. ${STAFF_SEES}`);
  await expect(card("Admissions officer").locator("p")).toHaveText(
    `Runs a school open house and a college fair, and opens Expo Mode at the fair, where students under 18 need a guardian's consent first. ${STAFF_SEES}`,
  );
  await persona(page, "Booth staff");
  await settled(page);
  await expect(page.getByRole("heading", { level: 1, name: /^Expo Mode/ })).toContainText("Delhi Stationery Expo");
  // Today, Pipeline, People and Imports are open to staff; the demo actions are on Today.
  await open(page, "/");
  const nav = page.getByRole("navigation", { name: "Main" });
  for (const name of ["Today", "People", "Pipeline", "Imports"]) await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Campaigns" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Today" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Consent" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Admin" })).toHaveCount(0);
  // W6-01 (CR2-R5.4): staff in a demo copy get Kiro Lab as the last nav link too, and /lab opens for them.
  await expect(nav.getByRole("link").last()).toHaveText("Kiro Lab");
  await nav.getByRole("link", { name: "Kiro Lab", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/lab");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("How Kiro built ActionPotential, and what its MCP server sees");
  await page.goto("/");
  const actions = page.getByRole("region", { name: "Demo actions" });
  await expect(actions.getByRole("button", { name: "Simulate a visitor consenting at the booth" })).toBeVisible();
  await expect(actions.getByRole("button", { name: "Tamper with the ledger" })).toHaveCount(0);
  await expect(actions.getByRole("button", { name: "Upload 12 sample cards" })).toBeVisible();
  await page.goto("/consent");
  // CR1-R13.1: the refusal is on the page itself (tests/e2e/owner-only.spec.ts covers every owner page).
  await expect(page.locator("main [role=alert]")).toHaveText("Only the owner can open this page. Ask the owner if you need it.");

  const other = await otherBrowser(browser, "10.77.0.3");
  const p2 = await other.newPage();
  await persona(p2, "Admissions officer");
  await settled(p2);
  // W6-04: Expo Mode on the college fair, which asks each visitor's age; the open house is on Events.
  await expect(p2.getByRole("heading", { level: 1, name: /^Expo Mode/ })).toContainText("BrightFuture College Fair");
  await expect(p2.getByRole("group", { name: "Ask: Are you 18 or older?" })).toBeVisible();
  await open(p2, "/events");
  await expect(p2.getByText("Greenfield School Open House", { exact: false }).first()).toBeVisible();
  await other.close();
});

test("paste and stitch: the sample chat joins Priya Nair's card, and Draft a reply leaves a waiting draft (CR2-R26.3)", async ({ page }) => {
  await persona(page, "Owner");
  await page.goto("/demo");
  const paste = page.getByRole("region", { name: "Paste a chat and watch it stitch" });
  const box = paste.getByLabel("Chat text");
  await expect(box).toHaveValue(/ - Priya Nair: Mera WhatsApp number \+91 99999 01010 hai\./);
  await paste.getByRole("button", { name: "Paste and stitch" }).click();
  await page.waitForURL((u) => u.pathname === "/demo" && /^[0-9a-f-]{36}$/.test(u.searchParams.get("pasted") ?? ""));
  const status = paste.locator(".demo-stitch-sentence");
  await expect(async () => {
    await page.reload();
    await expect(status).toHaveText(/^The pasted chat joined Priya Nair: 2 sources, one person\./, { timeout: 1_000 });
  }).toPass({ timeout: 90_000, intervals: [1_000, 2_000] });
  await expect(paste.getByRole("heading", { level: 3, name: "Sources joined" })).toBeVisible();
  await expect(paste.locator(".demo-stitch-sources li")).toHaveText(["Card read at Pune Book Fair", /^WhatsApp export/]);
  await expect(paste.getByRole("link", { name: "Open Priya Nair" })).toHaveAttribute("href", /^\/people\/[0-9a-f-]{36}$/);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  await paste.getByRole("button", { name: "Draft a reply" }).click();
  await page.waitForURL((u) => u.pathname === "/demo" && u.searchParams.has("pasted") && !u.searchParams.has("paste_error"));
  await expect(status).toHaveText(/A draft reply is waiting for your approval on the Approval desk\. Nothing is sent until you hand it over\.$/);
  await expect(paste.getByRole("button", { name: "Draft a reply" })).toHaveCount(0);
  await paste.getByRole("link", { name: "WhatsApp draft, waiting for your approval" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await expect(page.locator("li.app-card").filter({ hasText: "Namaste Priya ji, thank you for your message." }).locator(".app-status")).toHaveText("Waiting for you");

  // The same text again is the earlier import, already joined and drafted.
  await page.goto("/demo");
  await page.getByRole("region", { name: "Paste a chat and watch it stitch" }).getByRole("button", { name: "Paste and stitch" }).click();
  await page.waitForURL((u) => u.pathname === "/demo" && u.searchParams.has("pasted"));
  await expect(page.locator(".demo-stitch-sentence")).toHaveText(/A draft reply is waiting/);
});

test("a paste with no sender is refused on /demo with the importer's words, and nothing is imported", async ({ page }) => {
  await persona(page, "Owner");
  await page.goto("/demo");
  const paste = page.getByRole("region", { name: "Paste a chat and watch it stitch" });
  await paste.getByLabel("Chat text").fill("Please send the price list.");
  await paste.getByRole("button", { name: "Paste and stitch" }).click();
  await page.waitForURL((u) => u.pathname === "/demo" && u.searchParams.get("paste_error") === "paste_no_sender");
  await expect(page.getByRole("region", { name: "Paste a chat and watch it stitch" }).getByRole("alert")).toHaveText(/^Start the text with the name of the person who wrote it/);
});

test("the demo page and Today in a demo copy pass axe and fit the viewport", async ({ page }) => {
  await page.goto("/demo");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await persona(page, "Owner");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

test("the owner's copy lists the stalled deal at score 82, and Revive puts a draft on the Approval desk (tasks 23.5, 25.1)", async ({ page }) => {
  await persona(page, "Owner");
  await page.goto("/revival");
  // CR-01 task 28.3: each deal is a Deal_Autopsy card; its h2 is the name and organisation and the score is in a pill.
  const deal = page.locator("li.autopsy-card").filter({ hasText: "Kabir Mehta" });
  await expect(deal.getByRole("heading", { level: 2, name: "Kabir Mehta · Mehta Stationers" })).toBeVisible();
  await expect(deal.locator(".autopsy-pill").first()).toHaveText(/^Score 82 · /);
  await expect(deal.locator(".autopsy-finding-text")).toHaveText("They went quiet after the price");
  // The deal was talked over on WhatsApp too, so the seeded Basis lets the gate allow a WhatsApp draft (AC-R46.7).
  await deal.locator("input[name=reasonNow]").fill("Our new term prices start next month.");
  await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  const draft = page.locator("li.app-card").filter({ hasText: "Our new term prices start next month." });
  await expect(draft.getByRole("heading", { level: 2 })).toHaveText("Kabir Mehta: Follow-up by WhatsApp");
  await expect(draft.locator(".app-status")).toHaveText("Waiting for you");
  await expect(draft).toContainText("Would it help to talk about the price again?");

  // A second revival of the same deal right away is refused (AC-R10.5: revived in the last 90 days). The preflight strip shows
  // the failed cooldown and disables the button (CR1-R36.5); a forced post is still refused by the server with the reason.
  await page.goto("/revival");
  const again = page.locator("li.autopsy-card").filter({ hasText: "Kabir Mehta" });
  await again.locator("select[name=channel]").selectOption("email");
  await again.locator("input[name=reasonNow]").fill("A second try by email.");
  await expect(again.getByRole("button", { name: "Update draft on the Approval Desk" })).toBeDisabled();
  await expect(again.locator(".autopsy-blocked")).toHaveText("A revival was drafted for this person in the last 90 days.");
  await again.locator("form.autopsy-form").evaluate((f: HTMLFormElement) => f.submit());
  await page.waitForURL(/\/revival\?error=cooldown/);
  await expect(page.locator("main [role=alert]").first()).toBeVisible();
});

// ---------- W5-03 (CR2-R32.7): /demo for each viewer, and where the Judge Mode panel starts open ----------

test("in a demo copy /demo is part of the app: the member top bar and Sign out, fresh-copy buttons, time travel and paste as before (CR2-R32.7)", async ({ page }) => {
  await persona(page, "Owner");
  const today = await nav(page).getByRole("link").allInnerTexts();
  const copy = await sessionCookie(page);
  // `next` is ignored in a copy: each button makes a new copy, so the owner sign-in cannot quietly keep this one.
  await open(page, "/demo?next=%2Fpipeline");
  await expect(page.getByRole("heading", { level: 1, name: "Demo: Try ActionPotential" })).toBeVisible();
  // The app's own top bar, as on Today: the same member links, none of them current, and Sign out.
  expect(await nav(page).getByRole("link").allInnerTexts()).toEqual(today);
  await expect(nav(page).getByRole("link", { name: "Today" })).not.toHaveAttribute("aria-current", /.*/);
  await expect(nav(page).getByRole("button", { name: "Sign out" })).toHaveCount(1);
  // W6-01 (CR2-R5.4): "Kiro Lab" left this list of showcase links: in a copy it is the member nav's last link, to /lab.
  for (const name of ["Product", "How it works", "Pricing", "Trust", "Try the demo"]) await expect(nav(page).getByRole("link", { name, exact: true })).toHaveCount(0);
  await expect(nav(page).getByRole("link").last()).toHaveText("Kiro Lab");
  await expect(page.locator("header#ap-topbar").getByRole("button", { name: "Simulated demo" })).toBeVisible();
  await expect(page.getByRole("contentinfo")).toContainText("All contact names, quotes and phones here are sample data.");
  // The three buttons offer a fresh copy, with one line under them.
  for (const r of ROLES) await expect(page.getByRole("button", { name: `Start a fresh copy as ${r}`, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Sign in as / })).toHaveCount(0);
  await expect(page.getByText(REPLACES, { exact: true })).toHaveCount(1);
  // The link's `next` (/pipeline) is not carried. W6-04 (CR2-R32.9): the owner button sends none, so it makes a new copy;
  // the two staff buttons send their own "expo", so the fresh copy opens in Expo Mode.
  await expect(page.locator('main form[action="/api/auth/demo"]:has(input[name=persona][value=owner]) input[name=next]')).toHaveCount(0);
  for (const p of ["booth_staff", "admissions_officer"]) {
    await expect(page.locator(`main form[action="/api/auth/demo"]:has(input[name=persona][value=${p}]) input[name=next]`)).toHaveValue("expo");
  }
  // Time travel and paste-and-stitch stay as they are.
  const clock = page.getByRole("region", { name: "Time travel" });
  for (const name of ["+14 days", "+30 days", "Reset"]) await expect(clock.getByRole("button", { name })).toBeVisible();
  const paste = page.getByRole("region", { name: "Paste a chat and watch it stitch" });
  await expect(paste.getByRole("button", { name: "Paste and stitch" })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  // A fresh copy replaces the current one: a new session, as booth staff (no owner pages).
  // W6-04 (CR2-R32.9): the new copy opens in Expo Mode at its Delhi expo.
  await page.getByRole("button", { name: "Start a fresh copy as booth staff", exact: true }).click();
  await page.waitForURL((u) => /^\/capture\/[0-9a-f-]{36}$/.test(u.pathname));
  await settled(page);
  expect(await sessionCookie(page)).not.toBe(copy);
  await expect(page.getByRole("heading", { level: 1, name: /^Expo Mode/ })).toContainText("Delhi Stationery Expo");
  await open(page, "/");
  await expect(nav(page).getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
  await expect(nav(page).getByRole("link", { name: "Consent" })).toHaveCount(0);
  await open(page, "/demo");
  await expect(page.getByRole("button", { name: "Start a fresh copy as owner", exact: true })).toBeVisible();
});

test("a member of a real workspace sees /demo as before: the showcase nav, Sign in as ..., Paste a chat on Imports, no Judge Mode", async ({ page }) => {
  await newOwner(page);
  await open(page, "/demo");
  for (const name of ["Product", "How it works", "Pricing", "Trust", "Kiro Lab"]) await expect(nav(page).getByRole("link", { name, exact: true })).toHaveCount(1);
  await expect(nav(page).getByRole("link", { name: "Try the demo" })).toHaveAttribute("aria-current", "page");
  await expect(nav(page).getByRole("button", { name: "Sign out" })).toHaveCount(0);
  for (const r of ROLES) await expect(page.getByRole("button", { name: `Sign in as ${r}`, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Start a fresh copy as / })).toHaveCount(0);
  await expect(page.getByText(REPLACES)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Time travel" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Paste a chat and watch it stitch" }).getByRole("link", { name: "Paste a chat on Imports" })).toHaveAttribute("href", "/imports/new");
  await expect(page.locator("aside.ap-hud")).toHaveCount(0);
});

test("the Judge Mode panel starts folded except on /demo and Today, keeps the judge's choice there, and covers no button at 360 px (CR2-R32.7)", async ({ page }) => {
  const wide = isWide(page);
  // A visitor with no stored tour state: open on /demo on a wide screen, the header button alone on a phone; folded on the
  // showcase pages.
  await page.goto("/demo");
  await page.evaluate(() => localStorage.removeItem("ap-judge-tour"));
  await open(page, "/demo");
  await expectTour(page, wide);
  for (const path of ["/trust", "/pricing"]) {
    await open(page, path);
    await expectTour(page, false);
  }
  if (!wide) {
    // Left open on a phone, it still starts folded on /demo, and no button on the page is under it.
    await page.evaluate(() => localStorage.setItem("ap-judge-tour", JSON.stringify({ done: [], open: true })));
    await open(page, "/demo");
    await expectTour(page, false);
    expect((await tour(page).boundingBox())?.height ?? 999, "folded to the header").toBeLessThanOrEqual(60);
    await expectButtonsClear(page);
  }

  // In a demo copy: open on Today and /demo (wide), folded on every other page even when it was left open.
  await persona(page, "Owner");
  await page.evaluate(() => localStorage.removeItem("ap-judge-tour"));
  await open(page, "/");
  await expectTour(page, wide);
  if (!wide) {
    await tourHead(page).click();
    await expectTour(page, true);
  }
  for (const path of ["/pipeline", "/people", "/revival", "/consent"]) {
    await open(page, path);
    await expectTour(page, false);
  }
  await open(page, "/demo");
  await expectTour(page, wide);
  if (!wide) {
    await expectButtonsClear(page);
  } else {
    // The choice is still remembered: closed on /demo, it stays closed on Today.
    await tourHead(page).click();
    await expectTour(page, false);
    await open(page, "/");
    await expectTour(page, false);
    await tourHead(page).click();
    await expectTour(page, true);
    await open(page, "/demo");
    await expectTour(page, true);
  }
});

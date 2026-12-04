// A judging session never sees a limit refusal (CR-01 task 63.3; CR1-R56.8 to CR1-R56.10, Addendum 16.12). The full
// Judge_Tour runs twice in one demo copy, and then once from each of five demo copies on one address, with no refusal: no
// answer of 429, no page with a fixed error code (?error=, ?demo_error=) and no limit words on any page. The tour reuses the
// visitor's copy, so one browser keeps one session through both runs. Steps that act do so: the playground (1), Revive (6),
// the tamper lab's verify (7), the Kiro Lab MCP run (9), the paste (10) and the quick lead (11). On the second run in the same
// copy Revive is held back by the product's own 90-day rule (a revival was just drafted), which is a preflight check, not a
// limit: the step then checks that.
// CR2-R33.2 (W5-05): 11 steps. Step 9's link opens Expo Mode for the copy's booth event, and its MCP redaction is on Kiro Lab,
// still step 9, so the run opens /lab from there; the same sample chat pasted again is the earlier import, not a refusal.
// WRITTEN, NOT RUN on the W5-05 branch (Z0 runs e2e at the gate).
// CR-02 W6-01 (CR2-R5.4): the run reaches /lab through step 9's own "Kiro Lab" link instead of typing the address.
// WRITTEN, NOT RUN on the W6-01 branch.
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { settled } from "./demo-helpers.ts";
import { demoCopiesSince } from "./limits-db.ts";

test.describe.configure({ timeout: 600_000 });

/** The revival preflight's 90-day rule (src/views/deal-autopsy.ts), shown under the disabled button. */
const RECENT_REVIVAL = "A revival was drafted for this person in the last 90 days.";
const tour = (page: Page): Locator => page.getByRole("complementary", { name: "Judge Mode tour" });
const sessionCookie = async (page: Page): Promise<string | undefined> => (await page.context().cookies()).find((c) => c.name === "ap_session")?.value;

/** Records every refusal the browser meets: a 429, or a navigation to a page with a fixed error code. */
function watchRefusals(page: Page): string[] {
  const seen: string[] = [];
  page.on("response", (r) => {
    if (r.status() === 429) seen.push(`429 ${r.url()}`);
  });
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame() && /[?&](error|demo_error)=/.test(f.url())) seen.push(`error page ${f.url()}`);
  });
  return seen;
}

async function openTour(page: Page): Promise<void> {
  const head = tour(page).getByRole("button", { name: /^Judge Mode \(3-minute tour · \d+\/11\)$/ });
  await expect(head).toBeVisible();
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
}

/** Follows step `n` from the tour panel and waits for its page. */
async function step(page: Page, n: number, at: (u: URL) => boolean): Promise<void> {
  await openTour(page);
  await tour(page).getByRole("link", { name: new RegExp(`^${n}\\. `) }).click();
  await page.waitForURL(at);
  await settled(page);
  // No limit words anywhere on the page (the refusal and notice components carry data-limit).
  await expect(page.locator("[data-limit]")).toHaveCount(0);
}

/** The eleven steps in order, each acting where the step asks for it. `run` keeps the quick lead's email unique. */
async function runTour(page: Page, run = 1): Promise<void> {
  await step(page, 1, (u) => u.pathname === "/");
  await page.getByRole("button", { name: "Extract facts and check consent" }).click();
  await expect(page.locator(".playground-output")).toBeVisible();
  await step(page, 2, (u) => u.pathname === "/");
  await expect(page.locator("#venn-stage")).toBeVisible();
  await step(page, 3, (u) => u.pathname === "/pipeline");
  await step(page, 4, (u) => /^\/people\/[0-9a-f-]{36}$/.test(u.pathname));
  await step(page, 5, (u) => /^\/people\/[0-9a-f-]{36}$/.test(u.pathname));
  await step(page, 6, (u) => u.pathname === "/revival");
  const deal = page.locator("li.autopsy-card").filter({ hasText: "Kabir Mehta" });
  await expect(deal).toBeVisible();
  if (await deal.getByText(RECENT_REVIVAL).count()) {
    await expect(deal.getByRole("button", { name: "Update draft on the Approval Desk" })).toBeDisabled();
  } else {
    await deal.locator("input[name=reasonNow]").fill("Our new term prices start next month.");
    await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
    await page.waitForURL((u) => u.pathname === "/approvals");
    await settled(page);
  }
  await step(page, 7, (u) => u.pathname === "/consent");
  const lab = page.getByRole("region", { name: "Hash-chain tamper lab" });
  const verified = page.waitForResponse((r) => r.url().endsWith("/api/consent/verify") && r.request().method() === "POST");
  await lab.getByRole("button", { name: "Verify exported copy" }).click();
  expect((await verified).status()).toBe(200);
  await step(page, 8, (u) => u.pathname === "/consent");
  await step(page, 9, (u) => /^\/capture\/[0-9a-f-]{36}$/.test(u.pathname));
  await expect(page.locator(".expo-status")).toBeVisible();
  // The rest of step 9: the MCP privacy redaction on Kiro Lab, which the panel still counts as step 9. W6-01: the words
  // "Kiro Lab" in the step are their own link to /lab.
  await openTour(page);
  const labLink = tour(page).getByRole("link", { name: "Kiro Lab", exact: true });
  await expect(labLink).toHaveAttribute("href", "/lab");
  await labLink.click();
  await page.waitForURL((u) => u.pathname === "/lab");
  await settled(page);
  await expect(page.locator("[data-limit]")).toHaveCount(0);
  await openTour(page);
  await expect(tour(page).getByRole("link", { name: /^9\. / })).toHaveAttribute("aria-current", "step");
  const ran = page.waitForResponse((r) => r.url().endsWith("/api/lab/mcp-run") && r.request().method() === "POST");
  await page.locator("#privacy-check").getByRole("button", { name: "Run the Kiro power prompt" }).click();
  expect((await ran).status()).toBe(200);
  await step(page, 10, (u) => u.pathname === "/demo" && u.hash === "#paste");
  const paste = page.getByRole("region", { name: "Paste a chat and watch it stitch" });
  await paste.getByRole("button", { name: "Paste and stitch" }).click();
  await page.waitForURL((u) => u.pathname === "/demo" && /^[0-9a-f-]{36}$/.test(u.searchParams.get("pasted") ?? "") && !u.searchParams.has("paste_error"));
  await settled(page);
  await expect(page.locator("[data-limit]")).toHaveCount(0);
  await step(page, 11, (u) => u.pathname === "/people/new");
  const form = page.locator("main");
  await form.getByLabel("Name").fill("Tour Lead");
  await form.getByLabel("Email").fill(`tour.lead.${run}.${Date.now()}@example.com`);
  await form.getByRole("radio", { name: "They agreed out loud to event updates" }).check();
  await form.getByRole("button", { name: "Add person" }).click();
  await page.waitForURL((u) => u.pathname === "/people/new" && u.searchParams.get("done") === "added");
  await settled(page);
  await expect(page.locator("[data-limit]")).toHaveCount(0);
}

/** A fresh browser on the test's address, signed out, on the showcase with no stored tour progress. */
async function freshVisitor(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto("/");
  await page.evaluate(() => localStorage.removeItem("ap-judge-tour"));
  await page.reload();
  await settled(page);
  return page;
}

test("the full Judge_Tour twice in one demo copy, with no refusal and one session throughout (CR1-R56.9, CR1-R56.10)", async ({ page }) => {
  const seen = watchRefusals(page);
  await page.context().clearCookies();
  await page.goto("/");
  await page.evaluate(() => localStorage.removeItem("ap-judge-tour"));
  await page.reload();
  await settled(page);
  await runTour(page, 1);
  const copy = await sessionCookie(page);
  expect(copy, "the tour started a demo copy").toBeTruthy();
  await runTour(page, 2);
  expect(await sessionCookie(page), "the second run reused the copy").toBe(copy);
  expect(seen).toEqual([]);
});

test("the full Judge_Tour from five demo copies on one address, with no refusal (CR1-R56.9, CR1-R56.10)", async ({ browser, clientIp }) => {
  const started = new Date(Date.now() - 1000);
  const cookies = new Set<string>();
  for (let i = 0; i < 5; i++) {
    // Each judge has their own browser; all five share the address, as a team on one network does.
    const context = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": clientIp } });
    try {
      const page = await freshVisitor(context);
      const seen = watchRefusals(page);
      await runTour(page, i + 1);
      expect(seen, `judge ${i + 1}`).toEqual([]);
      const c = await sessionCookie(page);
      expect(c, `judge ${i + 1} has a copy`).toBeTruthy();
      cookies.add(c ?? "");
    } finally {
      await context.close();
    }
  }
  expect(cookies.size, "five separate copies").toBe(5);
  expect(await demoCopiesSince(started)).toBeGreaterThanOrEqual(5);
});

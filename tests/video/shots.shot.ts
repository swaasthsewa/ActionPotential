// The product shots of the submission video (PRD section 15.3; docs/video/README.md has the voice-over, the timing and how
// each clip is cut). One test per shot, each in a fresh demo copy (owner persona), recorded by playwright.video.config.ts.
// These are recordings, not checks: a step waits for the page to settle so the clip shows a finished screen, and the pauses
// (`hold`) give the viewer time to read. The pointer is drawn on the page through the CSSOM (the CSP refuses style tags).
import { test } from "@playwright/test";
import { demoAction, demoImport, open, persona, settled } from "../e2e/demo-helpers.ts";
import { finish, hold, pointer, show } from "./shot-helpers.ts";

test.beforeEach(async ({ page }) => {
  await pointer(page);
});

test("shot 2: the WhatsApp chat becomes people, prices and promises, each with its line (0:15 to 0:45)", async ({ page }) => {
  await persona(page, "Owner");
  await hold(page);
  await demoImport(page, "chat");
  await hold(page, 2000);
  await show(page, "People");
  await show(page, "Prices quoted");
  const price = page.getByRole("region", { name: "Prices quoted" }).locator("li.app-card").first();
  await price.locator("details summary").click();
  await hold(page, 2500);
  await show(page, "Promises");
  const promise = page.getByRole("region", { name: "Promises" }).locator("li.app-card").filter({ hasText: "Overdue" }).first();
  await promise.locator("details summary").click();
  await hold(page, 2500);
  await finish(page, "shot-2-whatsapp");
});

test("shot 3: the mailbox joins the chat and the booth card into one person (0:45 to 1:10)", async ({ page }) => {
  await persona(page, "Owner");
  await demoImport(page, "chat");
  await demoImport(page, "mailbox");
  await hold(page);
  await show(page, "What was kept and skipped", 2200);
  await open(page, "/people?q=Priya%20Nair");
  await hold(page);
  await page.locator("main li.app-card").filter({ hasText: "Priya Nair" }).getByRole("link", { name: "Priya Nair" }).click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  await settled(page);
  await hold(page, 2500);
  // The Stitch_Board: one source node per source (the card, the chat, the mail), each traced back to its raw line.
  const board = page.getByRole("region", { name: "Click or hover any fact to trace it back to its source" });
  await board.scrollIntoViewIfNeeded();
  await hold(page, 2000);
  for (const kind of ["Card read", "WhatsApp export", "Mailbox thread"]) {
    const node = board.locator(".source-node").filter({ has: page.locator(".source-kind", { hasText: kind }) }).first();
    if (await node.count()) {
      await node.click();
      await hold(page, 2200);
    }
  }
  const timeline = page.locator("main ol.app-list > li");
  if (await timeline.count()) {
    await timeline.first().scrollIntoViewIfNeeded();
    await timeline.first().locator("details > summary", { hasText: "Evidence" }).click().catch(() => undefined);
    await hold(page, 2500);
  }
  await finish(page, "shot-3-one-person");
});

test("shot 4: a quiet deal, its autopsy, a respectful draft and the Approval desk (1:10 to 1:40)", async ({ page }) => {
  await persona(page, "Owner");
  // Time travel: the copy's clock moves 30 days, so the deal has gone quiet (CR-02 W2-K4).
  await open(page, "/demo");
  const pills = page.getByRole("region", { name: "Time travel" });
  if (await pills.count()) {
    await pills.scrollIntoViewIfNeeded();
    await hold(page);
    await pills.getByRole("button", { name: "+30 days", exact: true }).click();
    await page.waitForURL((u) => u.searchParams.has("clock"));
    await settled(page);
    await hold(page);
  }
  await open(page, "/revival");
  await hold(page, 2000);
  const deal = page.locator("li.autopsy-card").filter({ hasText: "Kabir Mehta" }).first();
  await deal.scrollIntoViewIfNeeded();
  await hold(page, 2500);
  await deal.locator("input[name=reasonNow]").fill("Our new term prices start next month.");
  await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  await hold(page, 2500);
  const draft = page.locator("main li.desk-card, main li.app-card").filter({ hasText: "Our new term prices start next month." }).first();
  await draft.scrollIntoViewIfNeeded();
  await draft.getByRole("button", { name: "Approve" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  const approved = page.locator("main li.desk-card, main li.app-card").filter({ hasText: "Our new term prices start next month." }).first();
  await approved.scrollIntoViewIfNeeded();
  await approved.getByRole("button", { name: /^Open in / }).first().hover();
  await hold(page, 3000);
  await finish(page, "shot-4-revival-desk");
});

test("shot 6: the receipt, a withdrawal, the blocked draft and the tamper check (2:10 to 2:35)", async ({ page }) => {
  await persona(page, "Owner");
  await demoAction(page, "Simulate a visitor consenting at the booth");
  await page.waitForURL(/\/c\/r\/[A-Za-z0-9_-]+/);
  await settled(page);
  await hold(page, 3000);
  await page.mouse.wheel(0, 500);
  await hold(page, 2000);
  await demoAction(page, "Withdraw as a visitor");
  await page.waitForURL(/withdrawn=/);
  await hold(page, 1500);
  await open(page, "/approvals");
  const blocked = page.locator("main li.desk-card, main li.app-card").filter({ hasText: "Blocked" }).first();
  await blocked.scrollIntoViewIfNeeded();
  await hold(page, 3000);
  await demoAction(page, "Tamper with the ledger");
  await page.waitForURL(/\/consent\?check=break/);
  await settled(page);
  await page.getByRole("alert", { name: "Check of the uploaded file" }).scrollIntoViewIfNeeded();
  await hold(page, 3500);
  await finish(page, "shot-6-trust");
});

test("shot 7: the Kiro Lab page, the build evidence on the site (2:35 to 2:55, with the Kiro screen recording)", async ({ page }) => {
  await open(page, "/lab");
  await hold(page, 2000);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 600);
    await hold(page, 1300);
  }
  await finish(page, "shot-7-lab");
});

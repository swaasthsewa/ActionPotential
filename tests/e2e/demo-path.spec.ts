// The golden demo path (task 28.1): AC-R23.3, AC-R46.1 to AC-R46.10, in order, as a judge runs it, with axe on the main
// pages. One Demo_Copy per run (owner persona). Needs DEMO_ENABLED=true and the Worker (playwright.config.ts).
// The path test runs the steps in order; the separate tests below assert the exact words of AC-R46.4, AC-R46.5 and AC-R46.7
// each in a fresh copy. CR-01 task 48.2 (CR1-R16.2) adds the clicks the path lacked: Edit on the revival draft (saved and shown,
// then handed over) and on a Review_Queue proposal, Evidence on each of Priya Nair's three sources, and "Open in WhatsApp"
// (a wa.me link; the wa.me page is stubbed, as nothing may leave the test).
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";
import { captureCard, demoAction, demoImport, handOverLink, open, persona, settled } from "./demo-helpers.ts";
import { SIMULATED_CARDS } from "../../src/platform/simulators/cards.ts";
import type { Page } from "@playwright/test";

test.describe.configure({ timeout: 300_000 });

/** The revival draft after Edit (AC-R46.4 edit, CR1-R16.2). No digits, so the number check has nothing to ground. */
const EDITED_DRAFT = "Hello Kabir. Our new term prices start next month. Shall I send you the new price list?";

async function a11y(page: Page): Promise<void> {
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
}

test("the golden demo path, AC-R46.1 to AC-R46.10 in order", async ({ page, context }) => {
  await test.step("AC-R46.1 sign in as the owner persona: a private copy of Sharma Educational Supplies", async () => {
    await persona(page, "Owner");
    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Demo actions" })).toContainText("This is a demo copy with sample data.");
    await a11y(page);
    await open(page, "/admin?tab=workspace");
    await expect(page.locator("input[name=name]")).toHaveValue("Sharma Educational Supplies");
  });

  await test.step("AC-R46.2 the sample WhatsApp chat: 600 Hinglish messages, 4 people, 2 organisations, 3 prices, 2 promises (1 overdue), each quoted", async () => {
    await demoImport(page, "chat");
    await expect(page.getByText("600 messages", { exact: false }).first()).toBeVisible();
    const people = page.getByRole("region", { name: "People" });
    for (const name of ["Meera Kapoor", "Sunita Verma", "Rajiv Menon", "Priya Nair"]) await expect(people.getByRole("paragraph").filter({ hasText: new RegExp(`^${name}$`) })).toBeVisible();
    await expect(people.locator("li.app-card")).toHaveCount(4);
    await expect(page.getByRole("region", { name: "Organisations" }).locator("li.app-card")).toHaveCount(2);
    await expect(page.getByRole("region", { name: "Prices quoted" }).locator("li.app-card")).toHaveCount(3);
    const promises = page.getByRole("region", { name: "Promises" }).locator("li.app-card");
    await expect(promises).toHaveCount(2);
    await expect(promises.filter({ hasText: "Overdue" })).toHaveCount(1);
    for (const region of ["Prices quoted", "Promises"]) {
      for (const card of await page.getByRole("region", { name: region }).locator("li.app-card").all()) {
        await card.locator("details summary").click();
        await expect(card.locator("details")).toContainText(/\S{3,}/);
      }
    }
    // Scoped to the page: in a demo copy the top bar also shows a "Simulated demo" tag.
    await expect(page.locator("main").getByText("Simulated").first()).toBeVisible();
    await a11y(page);
  });

  await test.step("AC-R46.3 the sample mailbox: 140 mails, 96 skipped as newsletters with the reason, 9 threads, one owes a reply", async () => {
    await demoImport(page, "mailbox");
    const filter = page.getByRole("region", { name: "What was kept and skipped" });
    await expect(filter).toContainText("44 mails kept, in 9 threads.");
    await expect(filter).toContainText("Newsletters and mailing lists: 96 skipped");
    const owe = page.getByRole("region", { name: "You owe a reply" });
    await expect(owe.locator("li")).toHaveCount(1);
    await expect(owe).toContainText("revised quote for lab notebooks");
  });

  await test.step("AC-R46.4 the Review_Queue after the imports (what the demo copy holds: accept all per import)", async () => {
    await open(page, "/review");
    const accept = page.getByRole("region", { name: "Accept at once" }).locator("li.app-card");
    await expect(accept).toHaveCount(2);
    await expect(accept.filter({ hasText: "WhatsApp chat" })).toHaveCount(1);
    await expect(accept.filter({ hasText: "Mailbox file" })).toHaveCount(1);
    await a11y(page);
  });

  await test.step("AC-R46.5 a person's Timeline across sources with Evidence (a mail thread person; Priya Nair's three sources are tested below)", async () => {
    await open(page, "/people?q=Sunita");
    await page.locator("main li.app-card").getByRole("link", { name: "Sunita Verma" }).first().click();
    await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
    await settled(page);
    const items = page.locator("main ol.app-list > li");
    await expect(items.first()).toBeVisible();
    await items.first().getByText("Evidence", { exact: true }).click();
    await expect(items.first().locator("details blockquote")).not.toBeEmpty();
  });

  await test.step("AC-R46.6 the Pipeline_Board: deals by column, each with a next action and its reason", async () => {
    await open(page, "/pipeline");
    // CR-01 task 22.2: the board's columns follow OD-R, so Kabir's stalled negotiating deal is in Quiet or Revival.
    await expect(page.getByRole("region", { name: /^Quiet or Revival/ }).locator("li.deal-card").filter({ hasText: "Kabir Mehta" })).toHaveCount(1);
    const cards = page.locator("main li.deal-card");
    expect(await cards.count()).toBeGreaterThan(1);
    for (const c of await cards.all()) await expect(c).toContainText(/Next: [^.]+\. \S+/);
    await a11y(page);
  });

  await test.step("AC-R46.7 Revival lists the stalled deal at score 82; Revive, edit, approve and hand over (by email; WhatsApp is tested below)", async () => {
    await open(page, "/revival");
    // CR-01 task 28.3: the Deal_Autopsy card (h2 name and organisation, score and days quiet in a pill, the finding).
    const deal = page.locator("li.autopsy-card").filter({ hasText: "Kabir Mehta" });
    await expect(deal.getByRole("heading", { level: 2, name: "Kabir Mehta · Mehta Stationers" })).toBeVisible();
    await expect(deal.locator(".autopsy-finding-text")).toHaveText("They went quiet after the price");
    await expect(deal.locator(".autopsy-pill").first()).toHaveText(/^Score 82 · 1[12]\d days quiet$/);
    await a11y(page);
    await deal.locator("select[name=channel]").selectOption("email");
    await deal.locator("input[name=reasonNow]").fill("Our new term prices start next month.");
    await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
    await page.waitForURL((u) => u.pathname === "/approvals");
    await settled(page);
    const draft = page.locator("main li.app-card").filter({ hasText: "Our new term prices start next month." });
    // CR1-R16.2 (AC-R46.4 edit): Edit opens the draft's text; the saved words are what the desk then shows and approves.
    await draft.getByText("Edit", { exact: true }).click();
    await draft.locator("textarea[name=body]").fill(EDITED_DRAFT);
    await draft.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL((u) => u.pathname === "/approvals" && !u.searchParams.has("error"));
    await settled(page);
    await expect(draft.locator("pre.app-draft")).toHaveText(EDITED_DRAFT);
    await expect(draft.locator(".app-status")).toHaveText("Waiting for you");
    await draft.getByRole("button", { name: "Approve" }).click();
    await page.waitForURL((u) => u.pathname === "/approvals");
    await settled(page);
    const approved = page.locator("main li.app-card").filter({ hasText: "Our new term prices start next month." });
    await expect(approved).toContainText("Nothing is sent by ActionPotential.");
    await a11y(page);
    const mailto = await handOverLink(page, approved.getByRole("button", { name: "Open in email" }));
    expect(mailto).toMatch(/^mailto:kabir@mehta-stationers\.example\.com\?/);
    // The hand-over carries the edited words.
    expect(decodeURIComponent(mailto)).toContain(EDITED_DRAFT);
  });

  await test.step("AC-R46.8 Expo_Mode with the network off: two cards wait, then each syncs once and shows its fields", async () => {
    await open(page, "/events");
    await page.getByRole("link", { name: "Delhi Stationery Expo" }).click();
    await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
    const eventPath = new URL(page.url()).pathname;
    await page.getByRole("link", { name: "Open Expo Mode" }).click();
    await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await expect(page.locator(".expo-status")).toHaveText(/^Offline\. 0 waiting to sync\./);
    await captureCard(page, { tag: "Hot", card: 1, agreement: "They gave me their card for a follow-up" });
    await captureCard(page, { tag: "Warm", card: 2 });
    await expect(page.locator(".expo-status")).toHaveText(/^Offline\. 2 waiting to sync\./);
    await context.setOffline(false);
    await expect(page.locator(".expo-status")).toHaveText(/^Online\. Nothing waiting to sync\. 2 sent from this phone\.$/, { timeout: 20_000 });
    await open(page, eventPath);
    await expect(async () => {
      await page.reload();
      await settled(page);
      await expect(page.getByText("7 cards captured", { exact: false })).toBeVisible({ timeout: 1_000 });
      await expect(page.getByText("Waiting to be read", { exact: false })).toHaveCount(0, { timeout: 1_000 });
    }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
    const cards = page.getByRole("region", { name: "Captured cards" }).locator("li.app-card");
    for (const i of [1, 2]) {
      const [name, title, org] = SIMULATED_CARDS[i]!;
      const card = cards.filter({ hasText: name! });
      await expect(card, `${name} is stored once`).toHaveCount(1);
      await expect(card).toContainText(org!);
      await expect(card).toContainText(title!);
    }
  });

  await test.step("AC-R46.9 a simulated visitor consents and gets a receipt; after withdrawal the waiting draft is blocked with the reason", async () => {
    await demoAction(page, "Simulate a visitor consenting at the booth");
    await page.waitForURL(/\/c\/r\/[A-Za-z0-9_-]+/);
    await expect(page.getByRole("heading", { level: 1, name: "Your receipt" })).toBeVisible();
    await expect(page.getByText("You agreed", { exact: true })).toHaveCount(1);
    await a11y(page);
    await demoAction(page, "Withdraw as a visitor");
    await page.waitForURL(/withdrawn=/);
    await open(page, "/approvals");
    const blocked = page.locator("main li.app-card").filter({ has: page.locator(".app-status", { hasText: /^Blocked$/ }) });
    await expect(blocked).toHaveCount(1);
    await expect(blocked.getByRole("alert")).not.toBeEmpty();
  });

  await test.step("AC-R46.10 tamper with the exported ledger: the check names the first broken event; the stored ledger still passes", async () => {
    await demoAction(page, "Tamper with the ledger");
    await page.waitForURL(/\/consent\?check=break/);
    await settled(page);
    await expect(page.getByRole("alert", { name: "Check of the uploaded file" })).toContainText(/Failed: Break found in the file at event \d+/);
    await expect(page.getByRole("status", { name: "Check of the stored ledger" })).toContainText("Passed: No break found");
    await a11y(page);
  });
});

// ---- The words of AC-R46.4, AC-R46.5 and AC-R46.7 ----

test("AC-R46.4 words: after the imports the Review_Queue shows proposals with Evidence and confirm, edit, reject and merge; Edit saves", async ({ page }) => {
  await persona(page, "Owner");
  await demoImport(page, "chat");
  await demoImport(page, "mailbox");
  await open(page, "/review");
  const rows = page.getByRole("region", { name: "Details to check" }).locator("li.app-card");
  await expect(rows.first()).toBeVisible({ timeout: 5_000 });
  await expect(rows.first().locator("blockquote")).not.toBeEmpty();
  for (const name of ["Confirm", "Reject"]) await expect(rows.first().getByRole("button", { name })).toBeVisible();
  await expect(page.getByRole("region", { name: "Possible duplicates" }).getByRole("button", { name: "Merge into one person" }).first()).toBeVisible();

  // Edit (CR1-R16.2): a proposal's value is corrected, saved and confirmed, and it leaves the queue.
  const editable = rows.filter({ has: page.locator("details > summary", { hasText: /^Edit$/ }) });
  const before = await rows.count();
  const row = editable.first();
  await row.getByText("Edit", { exact: true }).click();
  const value = row.locator("input[name=value]");
  await expect(value).not.toHaveValue("");
  const edited = `${(await value.inputValue()).trim()} (checked)`;
  await value.fill(edited);
  await row.getByRole("button", { name: "Save and confirm" }).click();
  await page.waitForURL(/\/review\?done=edited$/);
  await settled(page);
  await expect(page.locator("main").getByRole("status").filter({ hasText: "Saved and confirmed." })).toBeVisible();
  await expect(rows).toHaveCount(before - 1);
});

test("AC-R46.5 words: the merged Person Priya Nair has the expo capture, the WhatsApp chat and the mail thread, each with its Evidence", async ({ page }) => {
  await persona(page, "Owner");
  await demoImport(page, "chat");
  await demoImport(page, "mailbox");
  await open(page, "/people?q=Priya%20Nair");
  const card = page.locator("main li.app-card").filter({ hasText: "Priya Nair" });
  await expect(card).toHaveCount(1, { timeout: 5_000 });
  await card.getByRole("link", { name: "Priya Nair" }).click();
  await settled(page);
  const items = page.locator("main ol.app-list > li");
  for (const kind of [/Event capture|Business card/, /WhatsApp/, /Email/]) await expect(items.filter({ hasText: kind }).first()).toBeVisible({ timeout: 5_000 });

  // Evidence on each of her three sources (CR1-R16.2). The Stitch_Board has one source node per source, each with its raw line.
  const board = page.getByRole("region", { name: "Click or hover any fact to trace it back to its source" });
  const nodes = board.locator(".source-node");
  for (const [kind, line] of [
    ["Card read", /Priya Nair/],
    ["WhatsApp export", /Priya Nair/],
    ["Mailbox thread", /\S/],
  ] as const) {
    const node = nodes.filter({ has: page.locator(".source-kind", { hasText: kind }) });
    await expect(node, `${kind} node`).toHaveCount(1);
    await expect(node.locator(".source-raw")).toHaveText(line);
    await node.click();
    await expect(node).toHaveAttribute("aria-pressed", "true");
  }
  // On the Timeline, the item from each source opens its Evidence: where it came from and the words.
  for (const [title, source] of [
    [/: (Event capture|Business card)/, /^(Event capture|Business card)/],
    [/: WhatsApp/, /^WhatsApp chat/],
    [/: Email/, /^Mail thread/],
  ] as const) {
    const item = items.filter({ has: page.locator("h2", { hasText: title }) }).first();
    await item.locator("details > summary", { hasText: "Evidence" }).click();
    await expect(item.locator("details > p").first()).toHaveText(source);
    await expect(item.locator("details blockquote")).not.toBeEmpty();
  }
});

test("AC-R46.7 words: the Revival sentence, a WhatsApp revive, a hand-over shown as simulated, and Open in WhatsApp", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/revival");
  await expect(page.locator("main")).toContainText("Went quiet after the price, 4 months ago, score 82.", { timeout: 5_000 });
  const deal = page.locator("li.autopsy-card").filter({ hasText: "Kabir Mehta" });
  await deal.locator("select[name=channel]").selectOption("whatsapp");
  await deal.locator("input[name=reasonNow]").fill("Our new term prices start next month.");
  await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals", { timeout: 5_000 });
  await settled(page);
  // Kabir's revival draft, not the sample campaign's draft the owner copy starts with (CR2-R31.3).
  const kabir = page.locator("main li.app-card").filter({ hasText: "Kabir Mehta" });
  await kabir.getByRole("button", { name: "Approve" }).click();
  await settled(page);
  await expect(kabir.locator(".sim-tag").first()).toBeVisible({ timeout: 5_000 });

  // "Open in WhatsApp" (CR1-R16.2): the hand-over is a wa.me link to Kabir's number with the approved words, for the user's
  // own WhatsApp; nothing is sent by the App. The browser then follows the link out of the App (as approvals.spec.ts checks).
  const approved = page.locator("main li.app-card").filter({ hasText: "Kabir Mehta" });
  await expect(approved.getByRole("heading", { level: 2 })).toHaveText("Kabir Mehta: Follow-up by WhatsApp");
  await expect(approved).toContainText("This opens your own WhatsApp with the message filled in, for you to send. Once you have sent it, choose I sent it below. Nothing is sent by ActionPotential.");
  const link = await handOverLink(page, approved.getByRole("button", { name: "Open in WhatsApp" }));
  expect(link).toMatch(/^https:\/\/wa\.me\/919999901040\?text=/);
  expect(decodeURIComponent(link)).toContain("Our new term prices start next month.");
  // Leaving the App is the point; WhatsApp's own page may never finish loading, so the wait ends when the navigation commits.
  await page.waitForURL((u) => u.hostname !== new URL(process.env.E2E_BASE_URL ?? "http://localhost").hostname, { timeout: 15_000, waitUntil: "commit" });
});

// Upload and import (tasks 18.3, 19.3, 20.2): AC-R5.3b, AC-R5.4, AC-R5.5, AC-R5.10, AC-R6.4b, AC-R6.6, AC-R6.7, AC-R29.7, AC-R32.10, AC-R35.1
// CR-02: CR2-R14.2 (W1-G2, the number of a saved-name chat asked inline), CR2-R14.3 (W1-G3, the page refreshes itself every
// 3 seconds while in progress, with a meta refresh when JavaScript is off, and keeps "Check again").
// W2-G5 (CR2-R26.1, CR2-R26.2, AC-P3): "Paste a chat" runs the normal pipeline, each fact quotes its matched line, the result
// links to the person it joined; the same text again is the earlier import; long or nameless text is refused with fixed words.
// W2-G6 (CR2-R32.3): the pages are on AppPage, so each h1 is "Imports: <title>".
// W3-G7 (CR2-R44.1, CR2-R44.2, CR1-R50.9): a group chat asks who you are and which are buyers (also with JavaScript off), the
// business's own numbers and addresses are never offered, and a mail thread with two outside senders gives two people.
// Needs the Worker (second webServer in playwright.config.ts) to run the pipeline. Files are the synthetic seed (reserved names and domains).
import type { Page } from "@playwright/test";
import { buildSeed } from "../../seed/index.ts";
import { OWNER } from "../../seed/whatsapp.ts";
import { OWNER_ADDRESS } from "../../seed/mailbox.ts";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newOwner, test } from "./fixtures.ts";

const seed = buildSeed(new Date());

// One Worker serves every parallel test, so a full pipeline run can take tens of seconds.
test.describe.configure({ timeout: 120_000 });

async function ownerWithGrievance(page: Page): Promise<void> {
  await newOwner(page);
  await page.goto("/admin?tab=workspace");
  await page.locator("input[name=grievanceContact]").fill("grievance@example.com");
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.waitForURL(/\/admin\?tab=workspace&saved=1/);
}

async function send(page: Page, kind: "whatsapp" | "mbox", name: string, body: string): Promise<void> {
  await page.goto("/imports/new");
  await page.locator(`input[name=kind][value=${kind}]`).check();
  await page.locator("input[name=file]").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(body) });
  await page.getByRole("button", { name: "Send the file" }).click();
  await page.waitForURL(/\/imports\/[0-9a-f-]{36}/);
}

/**
 * Waits until the Worker has finished. The page checks again by itself every 3 seconds (CR2-R14.3); nothing is clicked. While
 * it is in progress, "Check again" is still offered.
 */
async function waitFinished(page: Page): Promise<void> {
  await expect(async () => {
    if ((await page.locator(".app-status").innerText()) === "In progress") await expect(page.getByRole("button", { name: "Check again" })).toBeVisible({ timeout: 1_000 });
    await expect(page.locator(".app-status")).toHaveText("Finished", { timeout: 1_000 });
  }).toPass({ timeout: 90_000, intervals: [500, 1_000, 2_000] });
  await expect(page.getByRole("button", { name: "Check again" })).toHaveCount(0);
}

test("a WhatsApp chat asks who you are, then shows people, prices and promises with their quotes", async ({ page }) => {
  await ownerWithGrievance(page);
  await send(page, "whatsapp", "WhatsApp Chat with Meera Kapoor.txt", seed.chat.text);
  await expect(page.locator(".app-status")).toHaveText("Needs your answer");
  await expect(page.getByText("600 messages", { exact: false })).toBeVisible();
  await expect(page.getByRole("group", { name: "Which of these is you?" })).toBeVisible();
  await page.getByLabel(new RegExp(`^${OWNER} \\(`)).check();
  await page.getByRole("button", { name: "This is me" }).click();
  await waitFinished(page);

  const people = page.getByRole("region", { name: "People" });
  for (const name of ["Meera Kapoor", "Sunita Verma", "Rajiv Menon", "Priya Nair"]) await expect(people.getByRole("paragraph").filter({ hasText: new RegExp(`^${name}$`) })).toBeVisible();
  await expect(people.getByRole("paragraph").filter({ hasText: new RegExp(`^${OWNER}$`) })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Prices quoted" }).locator("li.app-card")).toHaveCount(3);
  await expect(page.getByRole("region", { name: "Promises" }).locator("li.app-card")).toHaveCount(2);
  await expect(page.getByRole("region", { name: "Organisations" }).getByRole("paragraph").filter({ hasText: /^Kapoor Public School$/ })).toBeVisible();
  // Scoped to the page: in a demo copy the top bar also shows a "Simulated demo" tag.
  await expect(page.locator("main").getByText("Simulated").first()).toBeVisible();
  // Every fact shows the words it came from.
  const first = page.getByRole("region", { name: "Prices quoted" }).locator("details").first();
  await first.locator("summary").click();
  await expect(first).toContainText("Rs 48,500");

  // The same file again is the same import (AC-R29.7).
  await send(page, "whatsapp", "again.txt", seed.chat.text);
  await expect(page.getByText("This file was imported before")).toBeVisible();
  await expect(page.locator(".app-status")).toHaveText("Finished");

  await page.goto("/imports");
  await expect(page.getByText("1 import finished", { exact: true })).toBeVisible();
});

test("a chat with a contact saved by name asks for their number inline, and the number records the basis (CR2-R14.2)", async ({ page }) => {
  await ownerWithGrievance(page);
  const chat = [
    "13/03/2024, 10:00 - Asha Saved: Namaste, we need 20 chairs for Sunrise School",
    "13/03/2024, 10:05 - Ravi: 40,000 for 20 chairs. I will send the revised quote by Friday",
    "14/03/2024, 09:00 - Asha Saved: Okay, waiting",
  ].join("\n");
  await send(page, "whatsapp", "WhatsApp Chat with Asha Saved.txt", chat);
  await page.getByLabel(/^Ravi \(/).check();
  await page.getByRole("button", { name: "This is me" }).click();
  await waitFinished(page);
  const ask = page.getByRole("region", { name: "Add Asha Saved's WhatsApp number" });
  await expect(ask).toContainText("Asha Saved is saved by name in your phone, so the chat has no number for them.");
  await expect(page.getByRole("region", { name: "Basis to follow up" })).toContainText("no phone number in the chat");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  // A wrong number is refused with the reason, next to the field.
  await ask.getByLabel("Their WhatsApp number").fill("12345");
  await ask.getByRole("button", { name: "Save the number" }).click();
  await page.waitForURL(/error=contact_invalid/);
  await expect(page.getByRole("region", { name: "Add Asha Saved's WhatsApp number" }).getByRole("alert")).toContainText("That does not look like a phone number.");

  // The right one is saved; the page checks again by itself until the basis is recorded.
  await page.getByLabel("Their WhatsApp number").fill("+91 99999 04321");
  await page.getByRole("button", { name: "Save the number" }).click();
  await page.waitForURL(/done=contact/);
  await expect(page.getByRole("region", { name: "Basis to follow up" })).toContainText("A basis to follow up was recorded for 1 person", { timeout: 90_000 });
  await expect(page.getByRole("region", { name: /WhatsApp number/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save the number" })).toHaveCount(0);
});

test("with JavaScript off the import page refreshes itself with a meta refresh until it is finished (CR2-R14.3)", async ({ page, browser, clientIp }) => {
  await ownerWithGrievance(page);
  const off = await browser.newContext({ storageState: await page.context().storageState(), javaScriptEnabled: false, extraHTTPHeaders: { "x-forwarded-for": clientIp } });
  try {
    // The upload page streams behind its loading state, so the file is sent with script on; /imports/[id] has no loading
    // state and works with script off from here on.
    await send(page, "whatsapp", "WhatsApp Chat with Meera Kapoor.txt", seed.chat.text);
    const p = await off.newPage();
    await p.goto(page.url());
    await expect(p.locator(".app-status")).toHaveText("Needs your answer");
    await expect(p.locator('meta[http-equiv="refresh"]'), "no refresh while a question waits for the user").toHaveCount(0);
    await p.getByLabel(new RegExp(`^${OWNER} \\(`)).check();
    await p.getByRole("button", { name: "This is me" }).click();
    await p.waitForURL(/\/imports\/[0-9a-f-]{36}$/);
    // Nothing is clicked: only the <noscript> meta refresh can bring the finished state.
    const status = p.locator(".app-status");
    if ((await status.innerText()) === "In progress") {
      await expect(p.locator('meta[http-equiv="refresh"][content="3"]')).toHaveCount(1);
      await expect(p.getByRole("button", { name: "Check again" })).toBeVisible();
    }
    await expect(status).toHaveText("Finished", { timeout: 90_000 });
    await expect(p.locator('meta[http-equiv="refresh"]')).toHaveCount(0);
    await expect(p.getByRole("button", { name: "Check again" })).toHaveCount(0);
  } finally {
    await off.close();
  }
});

test("a mailbox reports what was skipped and the thread that owes a reply", async ({ page }) => {
  await ownerWithGrievance(page);
  await send(page, "mbox", "sales.mbox", seed.mailbox.mbox);
  await expect(page.getByRole("group", { name: /Which of these addresses are yours\?/ })).toBeVisible();
  await page.getByLabel(new RegExp(`^${OWNER_ADDRESS.replace(/[.]/g, "\\.")} \\(`)).check();
  await page.getByRole("button", { name: "Read the mails" }).click();
  await waitFinished(page);
  const filter = page.getByRole("region", { name: "What was kept and skipped" });
  await expect(filter).toContainText(`${seed.mailbox.mailCount - seed.mailbox.newsletters} mails kept, in ${seed.mailbox.threads} threads.`);
  await expect(filter).toContainText(`Newsletters and mailing lists: ${seed.mailbox.newsletters} skipped`);
  const owe = page.getByRole("region", { name: "You owe a reply" });
  await expect(owe.locator("li")).toHaveCount(1);
  await expect(owe).toContainText("revised quote for lab notebooks");
});

async function addOwn(page: Page, kind: "phone" | "email", label: string, value: string): Promise<void> {
  await page.goto("/admin?tab=business");
  const section = page.locator(`section[data-own-kind="${kind}"]`);
  await section.getByLabel(label).fill(value);
  await section.getByRole("button", { name: /^Add/ }).click();
  await page.waitForURL(/tab=business&saved=added$/);
}

test("a group chat asks who you are and which are buyers, and imports one person per buyer with no basis (CR2-R44.1)", async ({ page }) => {
  await ownerWithGrievance(page);
  // The business's second number is in Own_Identifiers, so it is never offered as a buyer.
  await addOwn(page, "phone", "Add a phone number", "99999 00001");
  const chat = [
    "13/03/2024, 10:00 - Ravi: Namaste everyone, the new catalogue is out",
    "13/03/2024, 10:02 - +91 99999 01111: We need 20 chairs for Sunrise School",
    "13/03/2024, 10:03 - Kiran Saved: Price for 50 desks please",
    "13/03/2024, 10:04 - Dev: Thanks for sharing",
    "13/03/2024, 10:05 - +91 99999 00001: Rs 40,000 for 20 chairs",
    "14/03/2024, 09:00 - Kiran Saved: Rs 85,000 for 50 desks works for us",
  ].join("\n");
  await send(page, "whatsapp", "WhatsApp Chat with Desk buyers.txt", chat);
  await expect(page.locator(".app-status")).toHaveText("Needs your answer");
  await expect(page.getByText("This is a group chat: 6 messages from 5 people", { exact: false })).toBeVisible();
  const who = () => page.getByRole("group", { name: "Which of these is you?" });
  const buyers = () => page.getByRole("group", { name: "Which of these are buyers?" });
  await expect(buyers()).toContainText("Your business's own numbers and names are not offered as buyers.");
  await expect(buyers().getByLabel(/^\+91 99999 00001 \(/)).toHaveCount(0);
  await expect(who().getByLabel(/^\+91 99999 00001 \(/)).toHaveCount(1);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  // Who you are without a buyer: the question stays, with the reason.
  await who().getByLabel(/^Ravi \(/).check();
  await page.getByRole("button", { name: "Import the buyers" }).click();
  await page.waitForURL(/error=question/);
  await expect(page.locator("main [role=alert]")).toContainText("tick at least one buyer");

  await who().getByLabel(/^Ravi \(/).check();
  await buyers().getByLabel(/^\+91 99999 01111 \(/).check();
  await buyers().getByLabel(/^Kiran Saved \(/).check();
  await page.getByRole("button", { name: "Import the buyers" }).click();
  await waitFinished(page);

  await expect(page.getByText("Group chat: 2 buyers chosen out of 5 people who wrote.", { exact: false })).toBeVisible();
  const joined = page.getByRole("region", { name: "Who this joined" });
  await expect(joined).toContainText("This import joined 2 people.");
  await expect(joined.getByRole("link", { name: "Kiran Saved", exact: true })).toBeVisible();
  await expect(joined.getByRole("link", { name: "+91 99999 01111", exact: true })).toBeVisible();
  await expect(joined.getByText("Dev", { exact: true })).toHaveCount(0);
  // Nothing from people not chosen or from the business's own number is read.
  await expect(page.getByRole("region", { name: "Prices quoted" }).locator("li.app-card")).toHaveCount(1);
  await expect(page.getByRole("region", { name: "Prices quoted" })).toContainText("Rs 85,000");
  // No basis is assumed from a group, and a saved-name buyer's number is not asked here.
  await expect(page.getByRole("region", { name: "Basis to follow up" })).toContainText("Not recorded for 2 people: no basis is assumed from a group chat");
  await expect(page.getByRole("region", { name: /WhatsApp number/ })).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

test("a group chat closed without buyers imports nobody, with JavaScript off (CR2-R44.1)", async ({ page, browser, clientIp }) => {
  await ownerWithGrievance(page);
  const chat = ["13/03/2024, 10:00 - Asha: Hi all", "13/03/2024, 10:01 - Ravi: Hello", "13/03/2024, 10:02 - Kiran: Hey"].join("\n");
  await send(page, "whatsapp", "group.txt", chat);
  const off = await browser.newContext({ storageState: await page.context().storageState(), javaScriptEnabled: false, extraHTTPHeaders: { "x-forwarded-for": clientIp } });
  try {
    const p = await off.newPage();
    await p.goto(page.url());
    await expect(p.getByRole("group", { name: "Which of these are buyers?" })).toBeVisible();
    await p.getByRole("button", { name: "Import nobody and close" }).click();
    await p.waitForURL(/\/imports\/[0-9a-f-]{36}$/);
    await expect(p.locator(".app-status")).toHaveText("Not imported");
    await expect(p.getByText("No buyers were chosen, so nobody was imported from this group chat and nothing was recorded.").first()).toBeVisible();
  } finally {
    await off.close();
  }
});

test("a mail thread with two outside senders gives each sender their own person (CR2-R44.2, CR1-R50.9)", async ({ page }) => {
  await ownerWithGrievance(page);
  // The office address is the business's own (Own_Identifiers): its mails count as yours and it is never a person.
  await addOwn(page, "email", "Add an email address", "office@shop.example.com");
  const mail = (h: Record<string, string>, body: string) => ["From x@example.com Mon Mar 25 10:00:00 2024", ...Object.entries(h).map(([k, v]) => `${k}: ${v}`), "", body, ""].join("\n");
  const box = [
    mail({ From: "Asha Rao <asha@school.example.com>", To: "me@shop.example.com", Subject: "Desks and chairs", "Message-ID": "<e1@x.example.com>", Date: "Mon, 18 Mar 2024 10:00:00 +0000" }, "We need 20 chairs. What is the price?"),
    mail({ From: "Kiran Rao <kiran@school.example.com>", To: "me@shop.example.com", Subject: "Re: Desks and chairs", "Message-ID": "<e2@x.example.com>", "In-Reply-To": "<e1@x.example.com>", References: "<e1@x.example.com>", Date: "Mon, 18 Mar 2024 11:00:00 +0000" }, "We also need 50 desks for the library."),
    mail({ From: "Ravi <me@shop.example.com>", To: "asha@school.example.com", Subject: "Re: Desks and chairs", "Message-ID": "<e3@x.example.com>", "In-Reply-To": "<e2@x.example.com>", References: "<e1@x.example.com> <e2@x.example.com>", Date: "Tue, 19 Mar 2024 10:00:00 +0000" }, "Rs 40,000 for 20 chairs and Rs 90,000 for 50 desks."),
    mail({ From: "Office <office@shop.example.com>", To: "asha@school.example.com", Subject: "Re: Desks and chairs", "Message-ID": "<e4@x.example.com>", "In-Reply-To": "<e3@x.example.com>", References: "<e3@x.example.com>", Date: "Tue, 19 Mar 2024 12:00:00 +0000" }, "Delivery takes one week from the order."),
  ].join("\n");
  await send(page, "mbox", "desks.mbox", box);
  await expect(page.getByText("These are your business's own addresses, so their mails always count as yours: office@shop.example.com.")).toBeVisible();
  await expect(page.getByLabel(/^office@shop\.example\.com \(/)).toHaveCount(0);
  await page.getByLabel(/^me@shop\.example\.com \(/).check();
  await page.getByRole("button", { name: "Read the mails" }).click();
  await waitFinished(page);
  await expect(page.getByRole("region", { name: "What was kept and skipped" })).toContainText("1 thread had more than one sender outside your business, so each sender was read as their own person.");
  const joined = page.getByRole("region", { name: "Who this joined" });
  await expect(joined).toContainText("This import joined 2 people.");
  await expect(joined.getByRole("link", { name: "Asha Rao", exact: true })).toBeVisible();
  await expect(joined.getByRole("link", { name: "Kiran Rao", exact: true })).toBeVisible();
  await expect(joined.getByText("Office", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Basis to follow up" })).toContainText("A basis to follow up was recorded for 2 people");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

test("a file of the wrong kind is refused with the reason, and imports need a grievance contact first", async ({ page }) => {
  await newOwner(page);
  await page.goto("/imports/new");
  await expect(page.locator("main [role=alert]")).toContainText("Add a grievance contact in Admin, on the Workspace tab");
  await expect(page.getByRole("button", { name: "Send the file" })).toHaveCount(0);

  await page.goto("/admin?tab=workspace");
  await page.locator("input[name=grievanceContact]").fill("grievance@example.com");
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.waitForURL(/saved=1/);
  await page.goto("/imports/new");
  await page.locator("input[name=kind][value=mbox]").check();
  await page.locator("input[name=file]").setInputFiles({ name: "photo.mbox", mimeType: "application/mbox", buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]) });
  await page.getByRole("button", { name: "Send the file" }).click();
  await page.waitForURL(/\/imports\/new\?error=type_mismatch/);
  await expect(page.locator("main [role=alert]")).toContainText("does not look like the kind you chose");
  await page.goto("/imports");
  await expect(page.getByText("You have not imported anything yet", { exact: true })).toBeVisible();
});

async function paste(page: Page, text: string): Promise<void> {
  await page.goto("/imports/new");
  await page.getByRole("region", { name: "Paste a chat" }).getByLabel("Chat text").fill(text);
  await page.getByRole("button", { name: "Import the text" }).click();
}

test("a pasted chat runs the pipeline, quotes the matched line and links to the person it joined (W2-G5)", async ({ page }) => {
  await ownerWithGrievance(page);
  const chat = [
    "25/03/2024, 10:00 - Neha Joshi: Namaste, we need 200 notebooks for Sunrise School",
    "25/03/2024, 10:05 - You: Rs 48,500 for 200 notebooks. I will send the sample set by Friday",
    "25/03/2024, 10:07 - Neha Joshi: Okay, waiting",
  ].join("\n");
  await paste(page, chat);
  await page.waitForURL(/\/imports\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Imports: Pasted chat" })).toBeVisible();
  await waitFinished(page);

  // The price quotes its own line, not the whole chat (CR2-R26.1).
  const price = page.getByRole("region", { name: "Prices quoted" }).locator("details").first();
  await price.locator("summary").click();
  await expect(price).toContainText("You: Rs 48,500 for 200 notebooks. I will send the sample set by Friday");
  await expect(price).not.toContainText("Okay, waiting");

  // The result links to the person the chat joined, and asks for their number as an export does (CR2-R26.2, CR2-R14.2).
  const joined = page.getByRole("region", { name: "Who this joined" });
  await expect(joined).toContainText("This import joined 1 person.");
  await expect(page.getByRole("region", { name: "Add Neha Joshi's WhatsApp number" })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  const importUrl = page.url();
  await joined.getByRole("link", { name: "Neha Joshi" }).click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);

  // The same text again is the earlier import (AC-P3).
  await paste(page, chat);
  await page.waitForURL(/duplicate=1/);
  expect(page.url().split("?")[0]).toBe(importUrl);
  await expect(page.getByText("This text was pasted before, so nothing new was added.")).toBeVisible();

  await page.goto("/imports");
  await expect(page.getByRole("link", { name: "Pasted chat" })).toHaveCount(1);
});

test("one pasted message is read as from the person it names; nameless or over-long text is refused with the reason (W2-G5)", async ({ page }) => {
  await ownerWithGrievance(page);
  await paste(page, "Please send the price list.");
  await page.waitForURL(/\/imports\/new\?error=paste_no_sender/);
  await expect(page.locator("main [role=alert]")).toContainText("Start the text with the name of the person who wrote it");

  // Under the form's character limit, over 20 kB once encoded as UTF-8.
  await paste(page, `Neha Joshi: ${"क".repeat(7000)}`);
  await page.waitForURL(/\/imports\/new\?error=paste_too_large/);
  await expect(page.locator("main [role=alert]")).toContainText("That text is longer than 20 kB.");

  await paste(page, "Neha Joshi: Please send the price list for 200 notebooks.\nYou: I will give a 50% discount on every order.");
  await page.waitForURL(/\/imports\/[0-9a-f-]{36}$/);
  await waitFinished(page);
  await expect(page.getByText("Chat with Neha Joshi: 1 message,", { exact: false })).toBeVisible();
  // The contact's line that starts "You:" is escaped, so it never shows as the user's promise.
  await expect(page.getByRole("region", { name: "Promises" }).getByText(/^You: /)).toHaveCount(0);

  await page.goto("/imports");
  await expect(page.getByText("You have not imported anything yet")).toHaveCount(0);
  expect(await page.locator("li.app-card").count()).toBe(1);
});

test("the import pages fit the viewport and pass axe in every theme", async ({ page }) => {
  await ownerWithGrievance(page);
  await page.goto("/imports/new");
  await expect(page.getByRole("heading", { level: 1, name: "Imports: Add an import" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Paste a chat" })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await send(page, "whatsapp", "chat.txt", seed.chat.text);
  await expect(page.getByRole("heading", { level: 1, name: "Imports: WhatsApp chat" })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await page.getByLabel(new RegExp(`^${OWNER} \\(`)).check();
  await page.getByRole("button", { name: "This is me" }).click();
  await waitFinished(page);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await page.goto("/imports");
  await expect(page.getByRole("heading", { level: 1, name: "Imports: 1 import finished" })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

// The Approval_Desk (task 16.5): AC-R11.1, AC-R11.2b, AC-R11.3, AC-R11.5, AC-R11.6, AC-R11.7, AC-R11.8, AC-R12.4b, AC-R35.1.
// Drafts come from a Demo_Copy: "Simulate a visitor consenting at the booth" drafts an email follow-up, and an Expo_Mode card
// with a phone and no email (the Simulator's "Suresh Pillai") drafts a WhatsApp follow-up. Nothing is ever sent: the hand-over
// answers with a wa.me or mailto: link for the user's own app.
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { captureAndRead, demoAction, handOverLink, open, openExpoEvent, persona, settled } from "./demo-helpers.ts";

test.describe.configure({ timeout: 150_000 });

const BOOTH_LINE = "thanks for stopping by our stall";

async function boothDraft(page: Page): Promise<Locator> {
  await persona(page, "Owner");
  await demoAction(page, "Simulate a visitor consenting at the booth");
  await page.waitForURL(/\/c\/r\//);
  await open(page, "/approvals");
  const draft = page.locator("main li.app-card");
  await expect(draft).toHaveCount(1);
  return draft;
}

test("a waiting draft shows the person, purpose, channel, gate result, evidence and text; approve then hand over by email", async ({ page }) => {
  // The stalled deal's revival draft carries the Evidence it was written from.
  await persona(page, "Owner");
  await open(page, "/revival");
  const deal = page.locator("li.autopsy-card").filter({ hasText: "Kabir Mehta" });
  await deal.locator("select[name=channel]").selectOption("email");
  await deal.locator("input[name=reasonNow]").fill("Our new term prices start next month.");
  await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  const draft = page.locator("main li.app-card").filter({ hasText: "Kabir Mehta" });
  await expect(draft.getByRole("heading", { level: 2 })).toHaveText("Kabir Mehta: Follow-up by Email");
  await expect(draft.locator(".app-status")).toHaveText("Waiting for you");
  await expect(draft).toContainText("Allowed: they agreed to this kind of message on this channel");
  await expect(draft.locator("pre.app-draft")).toContainText("Our new term prices start next month.");
  await draft.getByText("Evidence used").click();
  await expect(draft.locator(".app-factors li").first()).toBeVisible();
  // No hand-over before approval (AC-R11.1), and no WhatsApp reminder on an email draft.
  await expect(draft.getByRole("button", { name: "Open in email" })).toHaveCount(0);
  await expect(draft).not.toContainText("WhatsApp's own policy");

  await draft.getByRole("button", { name: "Approve" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  const approved = page.locator("main li.app-card").filter({ hasText: "Kabir Mehta" });
  await expect(approved.locator(".app-status")).toHaveText("Approved");
  await expect(page.locator(".app-lede")).toHaveText("1 is approved and ready to open");
  await expect(approved).toContainText("This opens your own email app with the message filled in, for you to send. Once you have sent it, choose I sent it below. Nothing is sent by ActionPotential.");

  const location = await handOverLink(page, approved.getByRole("button", { name: "Open in email" }));
  expect(location).toMatch(/^mailto:kabir@mehta-stationers\.example\.com\?subject=/);
  expect(decodeURIComponent(location)).toContain("Our new term prices start next month.");
  // Handed over: the draft leaves the desk (AC-R11.5).
  await open(page, "/approvals");
  await expect(page.locator(".app-lede")).toHaveText("No drafts are waiting for you");
});

test("edit changes the text the person will get, and skip takes the draft off the desk", async ({ page }) => {
  const draft = await boothDraft(page);
  await draft.getByText("Edit", { exact: true }).click();
  await draft.locator("textarea[name=body]").fill("Hello, here is the price list you asked for at the booth.");
  await draft.getByRole("button", { name: "Save changes" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  await expect(page.locator("main li.app-card pre.app-draft")).toHaveText("Hello, here is the price list you asked for at the booth.");
  await expect(page.locator("main li.app-card .app-status")).toHaveText("Waiting for you");

  // An empty message is refused with fixed words.
  await page.locator("main li.app-card").getByText("Edit", { exact: true }).click();
  await page.locator("main li.app-card textarea[name=body]").evaluate((t: HTMLTextAreaElement) => {
    t.required = false;
    t.value = "   ";
  });
  await page.locator("main li.app-card").getByRole("button", { name: "Save changes" }).click();
  await page.waitForURL(/\/approvals\?error=emptyText/);
  await settled(page);
  await expect(page.locator("main [role=alert]").first()).toHaveText("The message needs some text.");

  await page.locator("main li.app-card").getByRole("button", { name: "Skip" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  await expect(page.locator("main li.app-card")).toHaveCount(0);
  await expect(page.locator(".app-lede")).toHaveText("No drafts are waiting for you");
});

test("a WhatsApp draft carries the policy reminder and hands over as a wa.me link", async ({ page }) => {
  const csp: string[] = [];
  page.on("console", (m) => {
    // Only a refusal by the App's own policy counts; the WhatsApp pages the browser lands on log notices about their own policy.
    const own = new URL(m.location().url || page.url()).hostname === "localhost";
    if (own && m.text().includes("Content Security Policy") && /Refused|violates/.test(m.text())) csp.push(m.text());
  });
  await persona(page, "Owner");
  const eventPath = await openExpoEvent(page);
  await captureAndRead(page, eventPath, { card: 5 });
  await expect(page.getByText("Follow-up drafted: waiting on the Approval desk.").first()).toBeVisible();

  await open(page, "/approvals");
  const draft = page.locator("main li.app-card").filter({ hasText: "Suresh Pillai" });
  await expect(draft.getByRole("heading", { level: 2 })).toHaveText("Suresh Pillai: Follow-up by WhatsApp");
  await expect(draft).toContainText("WhatsApp's own policy expects people to have agreed to be contacted.");
  await draft.getByRole("button", { name: "Approve" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  const approved = page.locator("main li.app-card").filter({ hasText: "Suresh Pillai" });
  await expect(approved).toContainText("This opens your own WhatsApp with the message filled in, for you to send. Once you have sent it, choose I sent it below. Nothing is sent by ActionPotential.");

  expect(await handOverLink(page, approved.getByRole("button", { name: "Open in WhatsApp" }))).toMatch(/^https:\/\/wa\.me\/919999901106\?text=/);
  // The browser follows the link out of the App (wa.me, then api.whatsapp.com; an error page when there is no network). The
  // page's CSP must allow it: form-action covers the redirect of the hand-over form.
  await page.waitForURL((u) => u.hostname !== "localhost", { timeout: 15_000 });
  expect(csp).toEqual([]);
});

test("after the visitor withdraws, the waiting draft is blocked with the reason and cannot be approved", async ({ page }) => {
  const draft = await boothDraft(page);
  await expect(draft).toContainText(BOOTH_LINE, { ignoreCase: true });
  await demoAction(page, "Withdraw as a visitor");
  await page.waitForURL(/withdrawn=/);
  await open(page, "/approvals");
  const blocked = page.locator("main li.app-card");
  await expect(blocked.locator(".app-status")).toHaveText("Blocked");
  await expect(blocked).toContainText("Blocked: this message cannot go out");
  await expect(blocked.getByRole("alert")).not.toBeEmpty();
  // The withdrawn person's name and text are hidden, and no action is offered.
  await expect(blocked.getByRole("heading", { level: 2 })).toHaveText(/^A person who withdrew: /);
  await expect(blocked.locator("pre.app-draft")).toHaveCount(0);
  for (const name of ["Approve", "Skip", "Open in email"]) await expect(blocked.getByRole("button", { name })).toHaveCount(0);
  await expect(page.locator(".app-lede")).toHaveText("1 is blocked");
});

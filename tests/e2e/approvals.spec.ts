// The Approval_Desk (task 16.5): AC-R11.1, AC-R11.2b, AC-R11.3, AC-R11.5, AC-R11.6, AC-R11.7, AC-R11.8, AC-R12.4b, AC-R35.1.
// Drafts come from a Demo_Copy: "Simulate a visitor consenting at the booth" drafts an email follow-up, and an Expo_Mode card
// with a phone and no email (the Simulator's "Suresh Pillai") drafts a WhatsApp follow-up. Nothing is ever sent: the hand-over
// answers with a wa.me or mailto: link for the user's own app.
// CR-02 Wave 2 (zone ZB), WRITTEN, NOT RUN (owner rule: local e2e only at the end of the wave, by Z0):
//   - W2-B6 (CR2-R19.3, CR2-R32.6): the desk is on AppPage, so the h1 is "Approvals: <sentence>" and the sentence is read from
//     .ap-page-sentence; J and K move between drafts, A approves, E edits, S skips, with the hint and a "Keyboard shortcuts"
//     list; the keys do nothing while typing in a box or with a modifier held.
//   - W2-B4 (CR2-R19.1): a manually composed draft (the composer page, /approvals/compose?person=<id>) waits on the desk: only
//     the purposes with a basis are enabled, the disabled ones say why, numbers are checked as the user types.
import type { Locator, Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";
import { captureAndRead, demoAction, draftsWaiting, handOverLink, notSampleCampaign, open, openExpoEvent, persona, SAMPLE_CAMPAIGN_DRAFTS, settled } from "./demo-helpers.ts";
import { COMPOSE_NOTICES } from "../../src/modules/drafts/compose-form.ts";
import { DESK_KEYS_HINT, DESK_KEY_WORDS, DESK_SHORTCUTS } from "../../components/approvals/desk-keys-model.ts";

test.describe.configure({ timeout: 150_000 });

const BOOTH_LINE = "thanks for stopping by our stall";
const KABIR = "Kabir Mehta";
// CR2-R31.3 (W5-04): an owner copy starts with the sample campaign's draft waiting on the desk, so the desk never reads empty.
const SAMPLE_WAITING = draftsWaiting(SAMPLE_CAMPAIGN_DRAFTS);

/** The desk's status sentence: the title inside AppPage's h1. */
const sentence = (page: Page) => page.locator("main h1 .ap-page-sentence");

/** Kabir's revival draft, by email, on the desk. */
async function kabirDraft(page: Page): Promise<void> {
  await open(page, "/revival");
  const deal = page.locator("li.autopsy-card").filter({ hasText: KABIR });
  await deal.locator("select[name=channel]").selectOption("email");
  await deal.locator("input[name=reasonNow]").fill("Our new term prices start next month.");
  await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
}

/** Kabir's person id, from his page under /people. */
async function kabirId(page: Page): Promise<string> {
  await open(page, "/people");
  await page.locator("main").getByRole("link", { name: KABIR }).first().click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  return new URL(page.url()).pathname.split("/").pop() ?? "";
}

async function boothDraft(page: Page): Promise<Locator> {
  await persona(page, "Owner");
  await demoAction(page, "Simulate a visitor consenting at the booth");
  await page.waitForURL(/\/c\/r\//);
  await open(page, "/approvals");
  const draft = notSampleCampaign(page.locator("main li.app-card"));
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
  await expect(sentence(page)).toHaveText(`${SAMPLE_WAITING}; 1 is approved and ready to open`);
  await expect(approved).toContainText("This opens your own email app with the message filled in, for you to send. Once you have sent it, choose I sent it below. Nothing is sent by ActionPotential.");

  const location = await handOverLink(page, approved.getByRole("button", { name: "Open in email" }));
  expect(location).toMatch(/^mailto:kabir@mehta-stationers\.example\.com\?subject=/);
  expect(decodeURIComponent(location)).toContain("Our new term prices start next month.");
  // Handed over: the draft leaves the desk (AC-R11.5).
  await open(page, "/approvals");
  await expect(sentence(page)).toHaveText(SAMPLE_WAITING);
});

test("edit changes the text the person will get, and skip takes the draft off the desk", async ({ page }) => {
  const draft = await boothDraft(page);
  await draft.getByText("Edit", { exact: true }).click();
  await draft.locator("textarea[name=body]").fill("Hello, here is the price list you asked for at the booth.");
  await draft.getByRole("button", { name: "Save changes" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  await expect(draft.locator("pre.app-draft")).toHaveText("Hello, here is the price list you asked for at the booth.");
  await expect(draft.locator(".app-status")).toHaveText("Waiting for you");

  // An empty message is refused with fixed words.
  await draft.getByText("Edit", { exact: true }).click();
  await draft.locator("textarea[name=body]").evaluate((t: HTMLTextAreaElement) => {
    t.required = false;
    t.value = "   ";
  });
  await draft.getByRole("button", { name: "Save changes" }).click();
  await page.waitForURL(/\/approvals\?error=emptyText/);
  await settled(page);
  await expect(page.locator("main [role=alert]").first()).toHaveText("The message needs some text.");

  await draft.getByRole("button", { name: "Skip" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  await expect(draft).toHaveCount(0);
  await expect(sentence(page)).toHaveText(SAMPLE_WAITING);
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
  // Leaving the App is the point; WhatsApp's own page may never finish loading, so the wait ends when the navigation commits.
  await page.waitForURL((u) => u.hostname !== new URL(process.env.E2E_BASE_URL ?? "http://localhost").hostname, { timeout: 15_000, waitUntil: "commit" });
  expect(csp).toEqual([]);
});

test("after the visitor withdraws, the waiting draft is blocked with the reason and cannot be approved", async ({ page }) => {
  const draft = await boothDraft(page);
  await expect(draft).toContainText(BOOTH_LINE, { ignoreCase: true });
  await demoAction(page, "Withdraw as a visitor");
  await page.waitForURL(/withdrawn=/);
  await open(page, "/approvals");
  const blocked = notSampleCampaign(page.locator("main li.desk-card"));
  await expect(blocked.locator(".app-status")).toHaveText("Blocked");
  await expect(blocked).toContainText("Blocked: this message cannot go out");
  await expect(blocked.getByRole("alert")).not.toBeEmpty();
  // The withdrawn person's name and text are hidden, and no action is offered.
  await expect(blocked.getByRole("heading", { level: 2 })).toHaveText(/^A person who withdrew: /);
  await expect(blocked.locator("pre.app-draft")).toHaveCount(0);
  for (const name of ["Approve", "Skip", "Open in email"]) await expect(blocked.getByRole("button", { name })).toHaveCount(0);
  await expect(sentence(page)).toHaveText(`${SAMPLE_WAITING}; 1 is blocked`);
});

test("the desk is on the V1 shell: the h1 names the page, then where things stand", async ({ page }) => {
  await boothDraft(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(new RegExp(`^Approvals:\\s?${draftsWaiting(1 + SAMPLE_CAMPAIGN_DRAFTS)}$`));
  await expect(page.locator("main.ap-wrap.app-page")).toHaveCount(1);
  await expect(page.locator("main .ap-page-lede")).toContainText("nothing is sent by ActionPotential");
  await expectNoHorizontalScroll(page);
});

test("keyboard shortcuts: J and K move, E edits, A approves, S skips, with a hint and a list; never while typing or with a modifier", async ({ page }) => {
  await boothDraft(page);
  await kabirDraft(page);
  const cards = page.locator("main li.desk-card");
  // The two drafts made here, newest first, then the sample campaign's (CR2-R31.3), made with the copy.
  const n = 2 + SAMPLE_CAMPAIGN_DRAFTS;
  await expect(cards).toHaveCount(n);

  // The hint and the "Keyboard shortcuts" disclosure (shown once the page runs script).
  await expect(page.getByText(DESK_KEYS_HINT)).toBeVisible();
  const list = page.locator("details.desk-keys-list");
  await list.getByText("Keyboard shortcuts", { exact: true }).click();
  for (const s of DESK_SHORTCUTS) await expect(list.locator("dl")).toContainText(s.words);
  await expectNoAxeViolationsInAllThemes(page);
  // The buttons name their keys for screen readers.
  const kabir = cards.filter({ hasText: KABIR });
  await expect(kabir.getByRole("button", { name: "Approve" })).toHaveAttribute("aria-keyshortcuts", "A");
  await expect(kabir.getByRole("button", { name: "Skip" })).toHaveAttribute("aria-keyshortcuts", "S");

  // J and K move focus between the drafts and stop at the ends, saying so.
  await cards.nth(n - 2).getByRole("button", { name: "Skip" }).focus();
  await page.keyboard.press("j");
  await expect(cards.nth(n - 1)).toBeFocused();
  await page.keyboard.press("j");
  await expect(cards.nth(n - 1)).toBeFocused();
  await expect(page.locator(".desk-keys > p[aria-live=polite]")).toHaveText(DESK_KEY_WORDS.last);
  await page.keyboard.press("k");
  await expect(cards.nth(n - 2)).toBeFocused();

  // E opens the draft's edit box and puts focus in it; letters typed there stay text (no move, no approve).
  await page.keyboard.press("e");
  const box = cards.nth(n - 2).locator("textarea[name=body]");
  await expect(box).toBeFocused();
  await page.keyboard.type(" ajks");
  await expect(box).toHaveValue(/ ajks$/);
  await expect(box).toBeFocused();
  await expect(cards).toHaveCount(n);
  await open(page, "/approvals");

  // With a modifier held nothing happens; A on Kabir's draft approves it.
  await kabir.focus();
  await page.keyboard.press("Shift+A");
  await page.keyboard.press("Alt+s");
  await expect(cards).toHaveCount(n);
  await expect(kabir.locator(".app-status")).toHaveText("Waiting for you");
  await page.keyboard.press("a");
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  await expect(cards.filter({ hasText: KABIR }).locator(".app-status")).toHaveText("Approved");

  // S on the booth draft skips it: it leaves the desk.
  await cards.filter({ hasText: BOOTH_LINE }).focus();
  await page.keyboard.press("s");
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  await expect(cards).toHaveCount(n - 1);
  await expect(cards.first()).toContainText(KABIR);
});

test("a manually composed draft: only consented purposes open, numbers checked as you type, saved to wait on the desk", async ({ page }) => {
  await persona(page, "Owner");
  const id = await kabirId(page);
  await open(page, `/approvals/compose?person=${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Approvals:\s?New draft$/);
  const composer = page.getByRole("region", { name: `Write a message to ${KABIR}` });
  await expect(composer).toBeVisible();

  // Purposes: follow-up is open (Kabir agreed on WhatsApp and email); a closed one is disabled and says why.
  const purposes = composer.getByRole("group", { name: "What is it for?" });
  await expect(purposes.getByRole("radio", { name: "Follow-up" })).toBeEnabled();
  await expect(purposes.getByRole("radio", { name: "Follow-up" })).toBeChecked();
  const closed = purposes.getByRole("radio", { name: "Admissions updates" });
  await expect(closed).toBeDisabled();
  await expect(closed).toHaveAccessibleDescription(/They have not agreed/);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  // Email: the subject box appears. A number no source holds blocks Save, with the reason; without it Save is open.
  await composer.getByRole("group", { name: "Channel" }).getByRole("radio", { name: "Email" }).check();
  await composer.getByLabel("Subject").fill("Your new term order");
  const body = composer.getByLabel("Message");
  const save = composer.getByRole("button", { name: "Save draft" });
  await body.fill("Hello Kabir, we can do 999 lab kits by Friday.");
  await expect(composer.locator(".desk-numbers")).toHaveText(/^Blocked: these numbers are not in any source: 999\./);
  await expect(save).toBeDisabled();
  await body.fill("Hello Kabir, the new term price list is ready. Shall I send it over?");
  await expect(composer.locator(".desk-numbers")).toHaveText("This message states no numbers, so there is nothing to check.");
  await expect(save).toBeEnabled();
  await save.click();

  // The desk: the notice, and the draft waiting with the text and channel chosen.
  await page.waitForURL((u) => u.pathname === "/approvals" && u.searchParams.get("done") === "composed");
  await settled(page);
  await expect(page.getByRole("status").filter({ hasText: COMPOSE_NOTICES.composed })).toBeVisible();
  const draft = page.locator("main li.app-card").filter({ hasText: "the new term price list is ready" });
  await expect(draft.getByRole("heading", { level: 2 })).toHaveText(`${KABIR}: Follow-up by Email`);
  await expect(draft.locator(".app-status")).toHaveText("Waiting for you");
  await expect(draft).toContainText("Subject: Your new term order");
  await expect(draft.getByRole("button", { name: "Approve" })).toBeEnabled();
});

test("the composer without a person points to People", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/approvals/compose");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Approvals:\s?New draft$/);
  await expect(page.locator("main").getByRole("link", { name: "Open People" })).toHaveAttribute("href", "/people");
});

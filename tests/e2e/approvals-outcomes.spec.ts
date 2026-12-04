// The Approval Desk after hand-over (CR-01 task 20.3) and Today's reminders: CR1-R32.2 (the outcome strip of D4), CR1-R32.4
// (the outcome log card in plain words), CR1-R32.5 (Today reads the reminder a "sent" Outcome sets; a clear no blocks
// revival, CR1-P2), AC-R34.12 (status pills), and axe in every theme with the strip and a dialog open.
// CR-02 W1-B1 (CR2-R9.1, CR2-R9.2, CR2-P7; D6 = A): opening in WhatsApp or mail only hands the draft over ("Handed over · not
// marked as sent", no reminder on Today); "I sent it" is its own step (POST /api/drafts/[id]/sent) and is what sets the
// reminder. WRITTEN FOR W1-B1, NOT RUN (owner rule: local e2e only at the end of the wave, by Z0).
// CR-02 W2-B5 (CR2-R19.2): "I sent it · remind me on …" offers 1, 3 or 7 days (3 chosen to start with) or a date; the pill and
// the log name the Reminder's day; a day before today is refused with fixed words. W2-B6: the desk's h1 is AppPage's
// ("Approvals: <sentence>"), so the sentence is read from .ap-page-sentence. WRITTEN FOR W2-B5 AND W2-B6, NOT RUN.
// Each test signs in as the Owner Demo_Persona, so it has its own Demo_Copy with the seed's stalled deal (Kabir Mehta,
// negotiating, a valid basis on WhatsApp and email). The forms are clicked as a user would; the dialogs are the Modal.
// WRITTEN, NOT RUN YET (the lead runs Playwright at the phase gate).
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";
import { draftsWaiting, handOverLink, open, persona, SAMPLE_CAMPAIGN_DRAFTS, SAMPLE_REMINDERS, settled } from "./demo-helpers.ts";
import { I_SENT_IT_LABEL, OUTCOME_NOTICES, OUTCOME_REFUSALS, REMIND_LEGEND } from "../../src/modules/outcomes/index.ts";
import { STRIP_EXPLAINER, STRIP_TITLE } from "../../src/views/approval-outcomes.ts";
import { dayLabel } from "../../src/views/day-label.ts";

test.describe.configure({ timeout: 180_000 });

const KABIR = "Kabir Mehta";
const REASON_NOW = "Our new term prices start next month.";
const REPLY = "Thank you, please share the new price list for 200 lab kits.";
/**
 * CR2-R31.4 (W5-04): an owner copy starts with the sample campaign's draft on the desk and the sample Reminders on Today (for
 * other people than Kabir), so a check that Today has no reminder for Kabir looks at his items only.
 */
const kabirReminders = (page: Page) => page.getByRole("region", { name: "Reminders due" }).locator("li[data-reminder]").filter({ hasText: KABIR });

/** Revives Kabir from /revival on the channel, approves the draft and hands it over. Returns the draft id. */
async function handedOver(page: Page, channel: "whatsapp" | "email"): Promise<string> {
  await open(page, "/revival");
  const deal = page.locator("li.autopsy-card").filter({ hasText: KABIR });
  await deal.locator("select[name=channel]").selectOption(channel);
  await deal.locator("input[name=reasonNow]").fill(REASON_NOW);
  await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  const waiting = page.locator("main li.app-card").filter({ hasText: KABIR });
  const draftId = await waiting.locator("input[name=draftId]").first().inputValue();
  await waiting.getByRole("button", { name: "Approve" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  const approved = page.locator("main li.app-card").filter({ hasText: KABIR });
  const button = approved.getByRole("button", { name: channel === "whatsapp" ? "Open in WhatsApp" : "Open in email" });
  // The hand-over is a form post answered with a 303 to wa.me or mailto:; the browser then leaves the App (wa.me is stubbed).
  expect(await handOverLink(page, button)).toMatch(channel === "whatsapp" ? /^https:\/\/wa\.me\/\d+\?text=/ : /^mailto:/);
  await open(page, "/approvals");
  return draftId;
}

/** The desk's status sentence: the title inside AppPage's h1 (CR-02 W2-B6). */
const sentence = (page: Page) => page.locator("main h1 .ap-page-sentence");

/** YYYY-MM-DD plus whole days (the date input's value format). */
const plusDays = (ymd: string, n: number): string => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The desk's card for the draft, in the "After hand-over" section. */
const closedCard = (page: Page, draftId: string) => page.locator(`main li.desk-closed-card[data-draft="${draftId}"]`);

test("after hand-over: not sent yet, I sent it sets a reminder on Today, then They replied through the dialog adds to the Timeline", async ({ page }) => {
  await page.route("https://wa.me/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<title>stub</title>" }));
  await persona(page, "Owner");
  const draftId = await handedOver(page, "whatsapp");

  // The draft left the open desk (AC-R11.5) and waits in "After hand-over" with the leaf pill and the strip.
  await expect(sentence(page)).toHaveText(draftsWaiting(SAMPLE_CAMPAIGN_DRAFTS));
  const card = closedCard(page, draftId);
  await expect(card.getByRole("heading", { level: 3 })).toHaveText(`${KABIR}: Follow-up by WhatsApp`);
  // CR2-P7: opening WhatsApp is not sending, so the pill says so and Today has no reminder yet.
  await expect(card.locator(".app-status .status-badge")).toHaveText("Handed over · not marked as sent");
  await expect(card.locator(".app-status .status-badge")).toHaveClass(/\bleaf\b/);
  const strip = card.getByRole("region", { name: STRIP_TITLE });
  await expect(strip).toHaveClass(/\btint-leaf\b/);
  await expect(strip).toContainText(STRIP_EXPLAINER);
  for (const name of [I_SENT_IT_LABEL, "They replied · add a note", /^Won deal \(₹[\d,]+\)$/, "Said a clear no", "Lost"]) {
    await expect(strip.getByRole("button", { name })).toBeVisible();
  }
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await open(page, "/");
  await expect(kabirReminders(page)).toHaveCount(0);
  await open(page, "/approvals");

  // I sent it · remind me on …: its own route, with a radio group (3 days chosen to start with) and a date input (CR2-R19.2).
  const sentForm = strip.locator("form").filter({ has: page.getByRole("button", { name: I_SENT_IT_LABEL, exact: true }) });
  await expect(sentForm).toHaveAttribute("action", `/api/drafts/${draftId}/sent`);
  const remind = sentForm.getByRole("group", { name: REMIND_LEGEND });
  for (const name of ["In 1 day", "In 3 days", "In 7 days", "On a date"]) await expect(remind.getByRole("radio", { name, exact: true })).toBeVisible();
  await expect(remind.getByRole("radio", { name: "In 3 days" })).toBeChecked();
  const date = remind.getByLabel("Reminder date");
  await expect(date).toHaveAttribute("type", "date");
  const today = (await date.getAttribute("min")) ?? "";
  expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await expect(date).toHaveAttribute("max", plusDays(today, 731));
  // In 1 day: the notice at the top of the log card, the pill and the log name the day, and the reminder is on Today.
  await remind.getByRole("radio", { name: "In 1 day" }).check();
  await sentForm.getByRole("button", { name: I_SENT_IT_LABEL, exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/approvals" && u.searchParams.get("outcome") === "sent" && u.searchParams.get("draft") === draftId);
  await settled(page);
  const sentLog = card.getByRole("region", { name: "What changed" });
  await expect(sentLog.getByRole("status")).toHaveText(OUTCOME_NOTICES.sent);
  const due = dayLabel(plusDays(today, 1));
  await expect(sentLog).toContainText(`You marked it as sent. Today will remind you on ${due} to check whether they replied.`);
  await expect(card.locator(".app-status .status-badge")).toHaveText(`Sent · reminder on ${due}`);
  await open(page, "/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`${1 + SAMPLE_REMINDERS.length} reminders are due this week`);
  const reminders = page.getByRole("region", { name: "Reminders due" });
  await expect(reminders.getByRole("link", { name: KABIR, exact: true })).toHaveAttribute("href", /^\/people\/[0-9a-f-]{36}$/);
  // The one reminder shows once (the user reminder I sent it made), so its words are the reminder list's.
  await expect(kabirReminders(page)).toHaveCount(1);
  await expect(kabirReminders(page)).toContainText(/Due (today|tomorrow|on \d{1,2} [A-Z][a-z]{2} \d{4})/);

  // After I sent it the strip offers only what may replace it.
  await open(page, "/approvals");
  const next = card.getByRole("region", { name: STRIP_TITLE });
  await expect(next.getByRole("button", { name: I_SENT_IT_LABEL, exact: true })).toHaveCount(0);
  await expect(next.getByRole("group", { name: REMIND_LEGEND })).toHaveCount(0);
  await expect(next.getByRole("button", { name: "Said a clear no" })).toHaveCount(0);

  // They replied: the dialog asks for the reply (required, counted), and axe passes with it open.
  const opener = next.getByRole("button", { name: "They replied · add a note" });
  await expect(opener).toHaveAttribute("aria-haspopup", "dialog");
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Add their reply" });
  await expect(dialog).toBeVisible();
  const box = dialog.getByRole("textbox", { name: "Their reply" });
  await expect(box).toHaveAttribute("required", "");
  await expect(box).toHaveAttribute("maxlength", "2000");
  await expect(dialog).toContainText("0 of 2000 characters");
  await box.fill(REPLY);
  await expect(dialog).toContainText(`${REPLY.length} of 2000 characters`);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  // Esc closes it and gives focus back to the button; then record the reply for real.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  await opener.click();
  await dialog.getByRole("textbox", { name: "Their reply" }).fill(REPLY);
  await dialog.getByRole("button", { name: "Save their reply" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals" && u.searchParams.get("outcome") === "replied" && u.searchParams.get("draft") === draftId);
  await settled(page);

  // The log card says what changed; the strip is gone.
  const log = card.getByRole("region", { name: "What changed" });
  await expect(log.getByRole("status")).toHaveText(OUTCOME_NOTICES.replied);
  await expect(log).toContainText("Added their reply to their timeline. The deal stays at Negotiating.");
  await expect(card.locator(".app-status .status-badge")).toHaveText("Reply recorded");
  await expect(card.getByRole("region", { name: STRIP_TITLE })).toHaveCount(0);

  // The reply is on Kabir's Timeline as a message from them, with the pasted words as its Evidence.
  await card.getByRole("link", { name: "Open their timeline" }).click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  await settled(page);
  const item = page.locator("main ol.app-list > li").filter({ hasText: REPLY }).first();
  await expect(item).toBeVisible();
  await expect(item.getByRole("heading", { level: 2 })).toContainText("WhatsApp, from them");

  // The reply answered the reminder, so Today no longer lists it.
  await open(page, "/");
  await expect(kabirReminders(page)).toHaveCount(0);
});

test("Said a clear no: the log card and pill say so, and /revival no longer offers Revive for Kabir (CR1-P2)", async ({ page }) => {
  await persona(page, "Owner");
  const draftId = await handedOver(page, "email");
  const card = closedCard(page, draftId);
  await expect(card.getByRole("heading", { level: 3 })).toHaveText(`${KABIR}: Follow-up by Email`);
  await card.getByRole("region", { name: STRIP_TITLE }).getByRole("button", { name: "Said a clear no" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals" && u.searchParams.get("outcome") === "clear_no");
  await settled(page);

  const log = card.getByRole("region", { name: "What changed" });
  await expect(log.getByRole("status")).toHaveText(OUTCOME_NOTICES.clear_no);
  await expect(log).toContainText("Added their clear no to their timeline. They left the revival queue and will not be offered for revival.");
  await expect(card.locator(".app-status .status-badge")).toHaveText("Clear no · revival blocked");
  await expect(card.locator(".app-status .status-badge")).toHaveClass(/\bcoral\b/);
  await expect(card.getByRole("region", { name: STRIP_TITLE })).toHaveCount(0);
  await expectNoAxeViolationsInAllThemes(page);

  await open(page, "/revival");
  // Kabir's card, and with it his Revive button, is gone from the revival list.
  await expect(page.locator("main li.autopsy-card").filter({ hasText: KABIR })).toHaveCount(0);
});

test("I sent it on a chosen date: the pill names it and Today has no reminder this week; a day before today is refused (CR2-R19.2)", async ({ page }) => {
  await page.route("https://wa.me/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<title>stub</title>" }));
  await persona(page, "Owner");
  const draftId = await handedOver(page, "whatsapp");
  const card = closedCard(page, draftId);
  const sentForm = card.locator(`form[action="/api/drafts/${draftId}/sent"]`);
  const date = sentForm.getByLabel("Reminder date");
  const today = (await date.getAttribute("min")) ?? "";
  expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  // Without script the server checks the day: a day before today is refused with fixed words and nothing is recorded.
  const origin = new URL(page.url()).origin;
  const res = await page.request.post(`/api/drafts/${draftId}/sent`, { form: { remind: "date", remindOn: plusDays(today, -1) }, headers: { origin }, maxRedirects: 0 });
  expect(res.status()).toBe(303);
  expect(res.headers()["location"]).toBe("/approvals?error=remind_date_past");
  await open(page, "/approvals?error=remind_date_past");
  await expect(page.getByRole("alert").filter({ hasText: OUTCOME_REFUSALS.remind_date_past })).toBeVisible();
  await expect(card.locator(".app-status .status-badge")).toHaveText("Handed over · not marked as sent");

  // On a date, 30 days ahead: the date input is all it takes (a filled date wins over the ticked 3 days).
  const later = plusDays(today, 30);
  await sentForm.getByRole("radio", { name: "On a date" }).check();
  await date.fill(later);
  await expectNoHorizontalScroll(page);
  await sentForm.getByRole("button", { name: I_SENT_IT_LABEL, exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/approvals" && u.searchParams.get("outcome") === "sent");
  await settled(page);
  await expect(card.locator(".app-status .status-badge")).toHaveText(`Sent · reminder on ${dayLabel(later)}`);
  await expect(card.getByRole("region", { name: "What changed" })).toContainText(`Today will remind you on ${dayLabel(later)}`);
  await expectNoAxeViolationsInAllThemes(page);
  // A month away is past this week, so Today lists no reminder for it yet.
  await open(page, "/");
  await expect(kabirReminders(page)).toHaveCount(0);
});

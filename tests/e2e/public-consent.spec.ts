// The Visitor_Form and the Receipt_Page (tasks 15.2, 15.3). CR-02 W1-F1 (CR2-R13.1): a submit makes one waiting draft per
// ticked purpose (origin visitor_qr, follow_up first) through composeDraft, a repeat submit adds none, and nothing is sent.
// The W1-F1 tests are WRITTEN, NOT RUN (owner rule: local e2e only at the end of the wave, by Z0).
import type { Page } from "@playwright/test";
import { readOnly } from "./db.ts";
import { VISITOR_DRAFTS } from "../../src/views/public-consent.ts";
import { createBoothEvent, createBoothEventAsOwner, expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newEmail, signIn, submitVisitorForm, test } from "./fixtures.ts";

test("the Visitor_Form opens without sign-in, starts with every box unticked, and shows the notice", async ({ page }) => {
  const formPath = await createBoothEvent(page);
  await page.context().clearCookies();
  await page.goto(formPath);
  await expect(page.getByRole("heading", { level: 1, name: "E2E trade show" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Consent notice" })).toBeVisible();
  const boxes = page.locator("input[type=checkbox][name=ticked]");
  expect(await boxes.count()).toBeGreaterThanOrEqual(4);
  for (const box of await boxes.all()) await expect(box).not.toBeChecked();
  await expect(page.getByText("Grievance contact: grievance@example.com")).toBeVisible();
});

test("a visitor submits the form, lands on a Receipt_Page, and withdraws", async ({ page }) => {
  const formPath = await createBoothEvent(page);
  await page.context().clearCookies();
  const receiptPath = await submitVisitorForm(page, formPath);
  expect(receiptPath).toMatch(/^\/c\/r\//);

  await expect(page.getByRole("heading", { level: 1, name: "Your receipt" })).toBeVisible();
  await expect(page.locator("main [role=status]").first()).toContainText("Thank you");
  await expect(page.getByText("You agreed", { exact: true })).toHaveCount(1);

  // Opening the receipt link again, with no query string, still shows it.
  await page.goto(receiptPath);
  await expect(page.getByText("You agreed", { exact: true })).toHaveCount(1);

  await page.locator("form:has(input[name=which][value=follow_up]) button[type=submit]").click();
  await page.waitForURL(/withdrawn=/);
  await expect(page.getByText("You withdrew", { exact: true })).toHaveCount(1);
  await expect(page.getByText("You agreed", { exact: true })).toHaveCount(0);
});

test("the form refuses a submit with no box ticked", async ({ page }) => {
  const formPath = await createBoothEvent(page);
  await page.context().clearCookies();
  await page.goto(formPath);
  await page.locator("input[name=name]").fill("Asha Visitor");
  await page.locator("input[name=email]").fill("visitor@example.com");
  const send = page.getByRole("button", { name: "Send" });
  await expect(send).toBeEnabled({ timeout: 30_000 });
  await send.click();
  await expect(page).toHaveURL(/\/c\/e\/.*error=tick/);
  await expect(page.locator("main [role=alert]")).toContainText("Tick at least one box");
});

test("an unknown token shows the same invalid-link page for the form and the receipt", async ({ page }) => {
  for (const path of ["/c/e/not-a-real-token", "/c/r/not-a-real-token"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: "This link is not valid" })).toBeVisible();
    await expect(page.locator("main [role=alert]")).toBeVisible();
    await expectNoHorizontalScroll(page);
  }
});

test("Visitor_Form and Receipt_Page fit the viewport and pass axe in every theme", async ({ page }) => {
  const formPath = await createBoothEvent(page);
  await page.context().clearCookies();
  await page.goto(formPath);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  const receiptPath = await submitVisitorForm(page, formPath);
  await page.goto(receiptPath);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

test("the booth poster fits the viewport (no horizontal scroll)", async ({ page }) => {
  await createBoothEvent(page);
  await expectNoHorizontalScroll(page);
});

/** Fills the form with both contacts and the given boxes, sends it, and returns the receipt token from the landing URL. */
async function submitTicked(page: Page, formPath: string, email: string, ticked: string[]): Promise<string> {
  await page.goto(formPath);
  await page.locator("input[name=name]").fill("Asha Visitor");
  await page.locator("input[name=email]").fill(email);
  await page.locator("input[name=phone]").fill("+91 99999 01071");
  for (const id of ticked) await page.locator(`input[name=ticked][value=${id}]`).check();
  const send = page.getByRole("button", { name: "Send" });
  await expect(send).toBeEnabled({ timeout: 30_000 });
  await send.click();
  await page.waitForURL(/\/c\/r\/[A-Za-z0-9_-]+/);
  return new URL(page.url()).pathname.split("/").at(-1) ?? "";
}

/** The drafts of the person a receipt token belongs to, oldest first (read-only, as the e2e admin role). */
const draftsOf = (receiptToken: string) =>
  readOnly(
    "SELECT d.purpose, d.channel, d.status, d.origin, d.handed_over_at, d.sent_confirmed_at FROM public_tokens t " +
      "JOIN consent_receipts r ON r.id = t.target_id JOIN drafts d ON d.person_id = r.person_id " +
      "WHERE t.kind = 'receipt' AND t.token_hash = sha256(convert_to($1, 'UTF8')) ORDER BY d.created_at, d.id",
    [receiptToken],
  );

test("a visitor's ticked purposes each make one waiting draft on the Approval desk, follow_up first, and a repeat adds none (CR2-R13.1)", async ({ page }) => {
  const owner = await createBoothEventAsOwner(page);
  await page.context().clearCookies();
  const email = newEmail();
  const first = await submitTicked(page, owner.formPath, email, ["follow_up", "marketing_email"]);
  await expect(page.getByRole("heading", { level: 1, name: "Your receipt" })).toBeVisible();

  const made = await draftsOf(first);
  expect(made).toEqual([
    { purpose: "follow_up", channel: "whatsapp", status: "waiting", origin: "visitor_qr", handed_over_at: null, sent_confirmed_at: null },
    { purpose: "marketing_email", channel: "email", status: "waiting", origin: "visitor_qr", handed_over_at: null, sent_confirmed_at: null },
  ]);

  // The same visitor sends the form again: their receipts are recorded, the waiting drafts stay one per purpose.
  const second = await submitTicked(page, owner.formPath, email, ["follow_up", "marketing_email"]);
  expect(await draftsOf(second)).toEqual(made);

  // The owner sees them waiting on the desk. Nothing was sent: no draft is handed over or marked as sent.
  await signIn(page, owner.email, owner.password);
  await page.goto("/approvals");
  for (const purpose of ["follow_up", "marketing_email"] as const) {
    await expect(page.locator("main pre.app-draft").filter({ hasText: VISITOR_DRAFTS[purpose].body })).toHaveCount(1);
  }
});

test("an unticked purpose makes no draft (CR2-R13.1)", async ({ page }) => {
  const formPath = await createBoothEvent(page);
  await page.context().clearCookies();
  const token = await submitTicked(page, formPath, newEmail(), ["event_updates"]);
  const rows = await draftsOf(token);
  expect(rows.map((r) => r.purpose)).toEqual(["event_updates"]);
});

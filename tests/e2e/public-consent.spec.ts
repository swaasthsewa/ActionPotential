// The Visitor_Form and the Receipt_Page (tasks 15.2, 15.3). CR-02 W1-F1 (CR2-R13.1): a submit makes one waiting draft per
// ticked purpose (origin visitor_qr, follow_up first) through composeDraft, a repeat submit adds none, and nothing is sent.
// The W1-F1 tests are WRITTEN, NOT RUN (owner rule: local e2e only at the end of the wave, by Z0).
// CR-02 W2-F4 (CR2-R23.2, CR2-R23.3, CR2-P6): the booth form opened from the rep's handshake code records the visitor's own basis
// on that capture's person, issues the receipt, uses the token up and composes the visitor_qr draft; a used or expired token
// gives the plain form with nothing said, and the page names no one. W2-F5 (CR2-R32.2): the V1 public style of /trust, axe clean
// and no horizontal scroll at every width. WRITTEN, NOT RUN.
// CR-02 W3-C8 (CR2-R34.1, CR2-P8): the same visitor's second form is never joined to the first person on its own. It is a new
// person with no matching details and no draft, waiting on /review as a booth form match; "Same person" merges it. WRITTEN, NOT
// RUN (owner rule: local e2e only at the end of the wave, by Z0).
import type { Page } from "@playwright/test";
import { readOnly, seedHandshakeCapture } from "./db.ts";
import { open, settled } from "./demo-helpers.ts";
import { HANDSHAKE_LINE, VISITOR_DRAFTS } from "../../src/views/public-consent.ts";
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

test("a visitor's ticked purposes each make one waiting draft on the Approval desk, follow_up first, and a repeat waits on Review (CR2-R13.1, CR2-R34.1)", async ({ page }) => {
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

  // The same email and phone again (CR2-R34.1): a new person whose details stay with the first one, so no draft is made for
  // it, and the first person's drafts are as they were.
  const second = await submitTicked(page, owner.formPath, email, ["follow_up", "marketing_email"]);
  expect(await draftsOf(second)).toEqual([]);
  expect(await draftsOf(first)).toEqual(made);

  // The owner sees them waiting on the desk. Nothing was sent: no draft is handed over or marked as sent.
  await signIn(page, owner.email, owner.password);
  await page.goto("/approvals");
  for (const purpose of ["follow_up", "marketing_email"] as const) {
    await expect(page.locator("main pre.app-draft").filter({ hasText: VISITOR_DRAFTS[purpose].body })).toHaveCount(1);
  }

  // /review asks whether the second form is the same person; nothing was merged on its own.
  await open(page, "/review");
  const item = page.getByRole("region", { name: "Possible matches" }).locator("li.app-card").filter({ hasText: "Booth form: this may be someone you already have" });
  await expect(item).toHaveCount(1);
  await expect(item).toContainText("Asha Visitor sent the booth form with the same email address and the same phone number as Asha Visitor. They were not merged.");
  await expect(item).toContainText("What they ticked is recorded on the new person only.");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await item.getByRole("button", { name: "Same person: merge into the one you had" }).click();
  await page.waitForURL(/\/review\?done=match_merged$/);
  await settled(page);
  await expect(page.locator("main p[role=status]")).toHaveText(/^Merged into the person you already had\./);
  await expect(page.getByRole("region", { name: "Possible matches" })).toHaveCount(0);
});

test("an unticked purpose makes no draft (CR2-R13.1)", async ({ page }) => {
  const formPath = await createBoothEvent(page);
  await page.context().clearCookies();
  const token = await submitTicked(page, formPath, newEmail(), ["event_updates"]);
  const rows = await draftsOf(token);
  expect(rows.map((r) => r.purpose)).toEqual(["event_updates"]);
});

test("the handshake code links the booth form to the capture: the visitor's own basis on that person, the receipt and a draft (CR2-R23.2, CR2-R23.3)", async ({ page }) => {
  const owner = await createBoothEventAsOwner(page);
  await page.context().clearCookies();
  const formToken = owner.formPath.split("/").at(-1) ?? "";
  const seeded = await seedHandshakeCapture(formToken, { person: { name: "Ravi Card Holder", email: newEmail() } });
  const linked = `${owner.formPath}?capture=${seeded.token}`;
  await page.goto(linked);
  await expect(page.getByRole("heading", { level: 1, name: "E2E trade show" })).toBeVisible();
  await expect(page.getByText(HANDSHAKE_LINE)).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Ravi Card Holder");
  await expect(page.locator("input[type=hidden][name=capture]")).toHaveValue(seeded.token);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  const email = newEmail();
  await page.locator("input[name=name]").fill("Ravi Visitor");
  await page.locator("input[name=email]").fill(email);
  await page.locator("input[value=follow_up]").check();
  const send = page.getByRole("button", { name: "Send" });
  await expect(send).toBeEnabled({ timeout: 30_000 });
  await send.click();
  await page.waitForURL(/\/c\/r\/[A-Za-z0-9_-]+/);
  await expect(page.getByRole("heading", { level: 1, name: "Your receipt" })).toBeVisible();

  const receipts = await readOnly("SELECT person_id::text AS person, method, purpose, evidence_ref FROM consent_receipts WHERE person_id = $1::uuid", [seeded.personId]);
  expect(receipts.map((r) => [r.method, r.purpose])).toEqual([["self_qr", "follow_up"]]);
  expect(String(receipts[0]?.evidence_ref)).toMatch(new RegExp(`;capture:${seeded.captureId}$`));
  expect(await readOnly("SELECT used_at IS NOT NULL AS used FROM capture_handshake_tokens WHERE capture_id = $1::uuid", [seeded.captureId])).toEqual([{ used: true }]);
  expect(await readOnly("SELECT purpose, origin, status FROM drafts WHERE person_id = $1::uuid", [seeded.personId])).toEqual([{ purpose: "follow_up", origin: "visitor_qr", status: "waiting" }]);

  // The same code again: the plain booth form, with nothing that says why.
  await page.goto(linked);
  await expect(page.getByRole("heading", { level: 1, name: "E2E trade show" })).toBeVisible();
  await expect(page.getByText(HANDSHAKE_LINE)).toHaveCount(0);
  await expect(page.locator("input[name=capture]")).toHaveCount(0);
  await expect(page.locator("main [role=alert]")).toHaveCount(0);
});

test("an expired or unknown handshake code gives the plain booth form, and its submit links nothing (CR2-R23.2)", async ({ page }) => {
  const formPath = await createBoothEvent(page);
  await page.context().clearCookies();
  const formToken = formPath.split("/").at(-1) ?? "";
  const expired = await seedHandshakeCapture(formToken, { ageMinutes: 31 });
  for (const capture of [expired.token, "A".repeat(43), "not-a-token"]) {
    await page.goto(`${formPath}?capture=${capture}`);
    await expect(page.getByRole("heading", { level: 1, name: "E2E trade show" })).toBeVisible();
    await expect(page.getByText(HANDSHAKE_LINE)).toHaveCount(0);
    await expect(page.locator("input[name=capture]")).toHaveCount(0);
    await expect(page.locator("main [role=alert]")).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  }
  const receiptPath = await submitVisitorForm(page, `${formPath}?capture=${expired.token}`);
  expect(receiptPath).toMatch(/^\/c\/r\//);
  expect(await readOnly("SELECT used_at, (SELECT person_id FROM captures WHERE id = $1::uuid) AS person FROM capture_handshake_tokens WHERE capture_id = $1::uuid", [expired.captureId])).toEqual([{ used_at: null, person: null }]);
});

// /consent (task 24): AC-R12.6a, AC-R12.6b, AC-R12.6c, AC-R35.1, AC-R39.5, AC-R41.4; the Passport wallet (CR-02 W1-I1): CR2-R15.1;
// the Trust panel and /verify inside the workspace (CR-02 W2-I2): CR2-R29.1, CR2-R29.2, CR2-R29.3, decision D2; on the V1 shell
// (W2-I3): CR2-R32.4, CR2-R32.6. AppPage puts the status sentence in the h1 ("Consent ledger: <sentence>"), read from
// .ap-page-sentence. W2-I2 AND W2-I3 PARTS WRITTEN, NOT RUN (Z0 runs e2e at the end of the wave).
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { createBoothEventAsOwner, expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newOwner, signIn, submitVisitorForm, test } from "./fixtures.ts";
import { settled } from "./demo-helpers.ts";

const sentence = (page: Page) => page.locator("main h1 .ap-page-sentence");
const trustPanel = (page: Page) => page.getByRole("region", { name: "Trust", exact: true });

/** Downloads the ledger export from the link on the current page and returns its text. */
async function downloadExport(page: Page): Promise<string> {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download the ledger export" }).click()]);
  return readFile(await download.path(), "utf8");
}

/** Chooses a file on /verify and submits it; waits for the result. */
async function verifyFile(page: Page, text: string, check: RegExp): Promise<void> {
  await page.locator("#verify-export-file").setInputFiles({ name: "ledger.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await page.getByRole("button", { name: "Verify the export" }).click();
  await page.waitForURL(check);
}

test("the owner sees the ledger, downloads the export, and a changed event in the file is found", async ({ page, browser, clientIp }) => {
  const owner = await createBoothEventAsOwner(page);

  // A visitor signs up at the booth in their own browser.
  const visitor = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `${clientIp.split(".").slice(0, 3).join(".")}.9` } });
  await submitVisitorForm(await visitor.newPage(), owner.formPath);
  await visitor.close();

  await page.goto("/consent");
  await settled(page);
  await expect(page.getByRole("heading", { level: 1, name: /^Consent ledger: / })).toBeVisible();
  await expect(sentence(page)).toHaveText("Your ledger holds 1 consent event for 1 receipt. The check on this page found no break.");
  await expect(page.getByRole("status", { name: "Check of the stored ledger" })).toContainText("Passed: No break found");
  await expect(page.getByRole("heading", { level: 3, name: "Event 1: Agreed" })).toBeVisible();
  await expect(page.getByLabel("Public signing key in PEM format")).toContainText("BEGIN PUBLIC KEY");
  await expect(page.getByText("Not legal advice.", { exact: false })).toBeVisible();
  await expect(page.getByText("not a registered consent manager", { exact: false })).toBeVisible();

  // CR2-R15.1: the Passport wallet counts the receipt by purpose and lists it with the person's name for the owner, with no
  // withdraw or erase button (those are on the person's own receipt link).
  const wallet = page.getByRole("region", { name: "Passport wallet" });
  await expect(wallet).toHaveAttribute("id", "passport-wallet");
  await expect(wallet).toContainText("1 receipt for 1 person: 1 with consent valid, 0 withdrawn, 0 erased.");
  await expect(wallet).toContainText("Chain verified, withdrawals and erasures included");
  await expect(wallet.locator('dd[data-purpose="follow_up"]')).toHaveText("1 with consent valid, 0 withdrawn, 0 erased");
  await expect(wallet.getByRole("link", { name: "Asha Visitor" })).toHaveAttribute("href", /^\/people\/[0-9a-f-]{36}$/);
  await expect(wallet.getByText("Consent valid", { exact: true })).toBeVisible();
  await expect(wallet.getByText("Ticked the box on the sign-up form")).toBeVisible();
  await expect(wallet.locator("form")).toHaveCount(0);
  await expect(wallet.getByRole("link", { name: "See what a receipt link shows" })).toHaveAttribute("href", "/trust#sample-passport");

  // CR2-R29.2: the Trust panel names the chain head and links /verify; a real workspace has no Judge Mode highlight.
  const trust = trustPanel(page);
  await expect(trust).toHaveAttribute("id", "trust-panel");
  await expect(trust).toContainText("The chain head is event 1");
  await expect(trust).toContainText(/Event 1, hash [0-9a-f]{16}/);
  await expect(trust.getByRole("link", { name: "Verify an export" })).toHaveAttribute("href", "/verify");
  await expect(trust).not.toHaveClass(/\bjudge-spot\b/);
  await expect(trust).not.toContainText("Judge Mode");

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download the ledger export" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^ledger-export-\d{4}-\d{2}-\d{2}\.json$/);
  const text = await readFile(await download.path(), "utf8");
  const data = JSON.parse(text);
  expect(data.version).toBe(1);
  expect(data.events).toHaveLength(1);
  expect(text).not.toContain("@example.com");

  // The untouched file passes against this workspace's keys.
  await page.locator("input[name=export]").setInputFiles({ name: "ledger.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await page.getByRole("button", { name: "Check the file" }).click();
  await page.waitForURL(/check=ok/);
  await expect(page.getByRole("status", { name: "Check of the uploaded file" })).toContainText("Passed: No break found in the file");

  // Change one event in the file: the check names that event.
  data.events[0].at = "2020-01-01T00:00:00.000Z";
  await page.locator("input[name=export]").setInputFiles({ name: "ledger.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  await page.getByRole("button", { name: "Check the file" }).click();
  await page.waitForURL(/check=break/);
  await expect(page.getByRole("alert", { name: "Check of the uploaded file" })).toContainText("Failed: Break found in the file at event 1");
  await expect(page.getByRole("alert", { name: "Check of the uploaded file" })).toContainText("An event was changed after it was recorded.");

  // The stored ledger is unchanged by the check.
  await expect(page.getByRole("status", { name: "Check of the stored ledger" })).toContainText("Passed: No break found");

  // A file that is not an export is refused with the reason.
  await page.locator("input[name=export]").setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from("not json") });
  await page.getByRole("button", { name: "Check the file" }).click();
  await page.waitForURL(/check=not_json/);
  await expect(page.getByRole("alert", { name: "Check of the uploaded file" })).toContainText("That file is not a ledger export.");

  // Sign in again: the page is the same for the owner on a new session.
  await page.context().clearCookies();
  await signIn(page, owner.email, owner.password);
  await page.waitForURL((u) => u.pathname === "/");
  await page.goto("/consent");
  await settled(page);
  await expect(page.getByRole("heading", { level: 3, name: "Event 1: Agreed" })).toBeVisible();
});

test("a new workspace shows the empty state with one next step and its public key", async ({ page }) => {
  await newOwner(page);
  await page.goto("/consent");
  await settled(page);
  await expect(page.getByRole("heading", { name: "No consent events yet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add an event" })).toHaveAttribute("href", "/events/new");
  await expect(page.getByLabel("Public signing key in PEM format")).toContainText("BEGIN PUBLIC KEY");
  // CR2-R15.1: the wallet is there with no receipts, so the tour's #passport-wallet still lands on it.
  const wallet = page.locator("#passport-wallet");
  await expect(wallet.getByRole("heading", { level: 2, name: "Passport wallet" })).toBeVisible();
  await expect(wallet).toContainText("No receipts yet. Each person who agrees at your booth gets a receipt link, and their receipt appears here.");
});

test("/consent and /verify need a session; the verify route reads nothing without one (CR2-R29.3)", async ({ page }) => {
  await page.goto("/consent");
  await settled(page);
  await expect(page).toHaveURL(/\/signin/);
  const r = await page.request.get("/api/consent/export", { maxRedirects: 0 });
  expect(r.status()).toBe(303);
  await page.goto("/verify");
  await settled(page);
  await expect(page).toHaveURL(/\/signin/);
  await expect(page.getByText("signing key", { exact: false })).toHaveCount(0);
  const posted = await page.request.post("/api/consent/verify?to=verify", { multipart: { pasted: "{}" }, maxRedirects: 0 });
  expect(posted.status()).toBe(303);
  expect(posted.headers()["location"]).toMatch(/\/signin/);
  expect(posted.headers()["location"]).not.toContain("check=");
});

test("a member verifies an export of their own workspace on /verify, and a changed line is named (CR2-R29.1)", async ({ page, browser, clientIp }) => {
  const owner = await createBoothEventAsOwner(page);
  const visitor = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `${clientIp.split(".").slice(0, 3).join(".")}.9` } });
  await submitVisitorForm(await visitor.newPage(), owner.formPath);
  await visitor.close();

  await page.goto("/consent");
  await settled(page);
  const head = await trustPanel(page).locator("dd").first().innerText();
  await trustPanel(page).getByRole("link", { name: "Verify an export" }).click();
  await page.waitForURL((u) => u.pathname === "/verify");
  await expect(page.getByRole("heading", { level: 1, name: /^Verify an export: / })).toBeVisible();
  await expect(page.getByText("The export is read once to check it and is not kept. Nothing in the ledger changes.")).toBeVisible();
  const key = page.getByRole("region", { name: "This workspace's signing key and checkpoints" });
  await expect(key.getByLabel("Ed25519 public key in base64url")).toHaveText(/^[A-Za-z0-9_-]{43}$/);
  await expect(key).toContainText("shown only to members of this workspace");

  const text = await downloadExport(page);
  await verifyFile(page, text, /check=ok/);
  const passed = page.getByRole("status", { name: "Result of the export check" });
  await expect(passed).toContainText("Passed: No break found in the export");
  await expect(passed).toContainText("Every hash link and signature in the export's 1 event checks out against this workspace's signing key");

  // Change one line of the file: the check names that event.
  const data = JSON.parse(text);
  data.events[0].at = "2020-01-01T00:00:00.000Z";
  await verifyFile(page, JSON.stringify(data), /check=break/);
  const failed = page.getByRole("alert", { name: "Result of the export check" });
  await expect(failed).toContainText("Failed: Break found at event 1");
  await expect(failed).toContainText("The first line of the ledger that breaks the chain is event 1. An event was changed after it was recorded.");
  // Only fixed words and numbers: nothing from the file is echoed.
  await expect(failed).not.toContainText("2020-01-01");

  // Pasted text works the same way when no file is chosen.
  await page.locator("#verify-export-text").fill(JSON.stringify(data));
  await page.getByRole("button", { name: "Verify the export" }).click();
  await page.waitForURL(/check=break&seq=1/);

  // Another workspace's export is refused with fixed words.
  data.workspaceId = "00000000-0000-4000-8000-000000000000";
  await verifyFile(page, JSON.stringify(data), /check=other_workspace/);
  await expect(page.getByRole("alert", { name: "Result of the export check" })).toContainText("That export is from another workspace, so it was not checked.");
  await verifyFile(page, "not json", /check=not_json/);
  await expect(page.getByRole("alert", { name: "Result of the export check" })).toContainText("That text is not valid JSON");

  // CR2-P6: the checks wrote nothing; the stored ledger and its head are the same.
  await page.goto("/consent");
  await settled(page);
  await expect(page.getByRole("status", { name: "Check of the stored ledger" })).toContainText("Passed: No break found");
  await expect(sentence(page)).toHaveText("Your ledger holds 1 consent event for 1 receipt. The check on this page found no break.");
  await expect(trustPanel(page).locator("dd").first()).toHaveText(head);
});

test("/verify fits the viewport and passes axe in every theme, with a result shown", async ({ page }) => {
  await newOwner(page);
  await page.goto("/verify?check=break&seq=2&reason=bundle_mismatch&to=4");
  await expect(page.getByRole("alert", { name: "Result of the export check" })).toContainText("the change is in events 2 to 4");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await expectNoHorizontalScroll(page);
});

test("/consent fits the viewport and passes axe in every theme", async ({ page, browser, clientIp }) => {
  const owner = await createBoothEventAsOwner(page);
  const visitor = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `${clientIp.split(".").slice(0, 3).join(".")}.9` } });
  await submitVisitorForm(await visitor.newPage(), owner.formPath);
  await visitor.close();
  await page.goto("/consent?check=break&scope=this&seq=1&reason=hash");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

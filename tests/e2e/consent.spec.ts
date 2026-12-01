// /consent (task 24): AC-R12.6a, AC-R12.6b, AC-R12.6c, AC-R35.1, AC-R39.5, AC-R41.4
import { readFile } from "node:fs/promises";
import { createBoothEventAsOwner, expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newOwner, signIn, submitVisitorForm, test } from "./fixtures.ts";

test("the owner sees the ledger, downloads the export, and a changed event in the file is found", async ({ page, browser, clientIp }) => {
  const owner = await createBoothEventAsOwner(page);

  // A visitor signs up at the booth in their own browser.
  const visitor = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `${clientIp.split(".").slice(0, 3).join(".")}.9` } });
  await submitVisitorForm(await visitor.newPage(), owner.formPath);
  await visitor.close();

  await page.goto("/consent");
  await expect(page.getByRole("heading", { level: 1, name: "Consent ledger" })).toBeVisible();
  await expect(page.locator(".app-lede")).toHaveText("Your ledger holds 1 consent event for 1 receipt. The check on this page found no break.");
  await expect(page.getByRole("status", { name: "Check of the stored ledger" })).toContainText("Passed: No break found");
  await expect(page.getByRole("heading", { level: 3, name: "Event 1: Agreed" })).toBeVisible();
  await expect(page.getByLabel("Public signing key in PEM format")).toContainText("BEGIN PUBLIC KEY");
  await expect(page.getByText("Not legal advice.", { exact: false })).toBeVisible();
  await expect(page.getByText("not a registered consent manager", { exact: false })).toBeVisible();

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
  await expect(page.getByRole("heading", { level: 3, name: "Event 1: Agreed" })).toBeVisible();
});

test("a new workspace shows the empty state with one next step and its public key", async ({ page }) => {
  await newOwner(page);
  await page.goto("/consent");
  await expect(page.getByRole("heading", { name: "No consent events yet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add an event" })).toHaveAttribute("href", "/events/new");
  await expect(page.getByLabel("Public signing key in PEM format")).toContainText("BEGIN PUBLIC KEY");
});

test("/consent needs a session", async ({ page }) => {
  await page.goto("/consent");
  await expect(page).toHaveURL(/\/signin/);
  const r = await page.request.get("/api/consent/export", { maxRedirects: 0 });
  expect(r.status()).toBe(303);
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

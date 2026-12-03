// The trust pages (CR-01 tasks 31.2, 32.1, 33.2 and 34.1): CR1-R39.1 to CR1-R39.5, CR1-R40.1, CR1-R40.2, CR1-R41.1 to CR1-R41.5,
// CR1-R42.2 to CR1-R42.4, CR1-P4, CR1-P6, CR1-P7, CR1-P8, AC-R12.3, AC-R12.11, AC-R37.10, OD-B = A, OD-K = A, page spec D5;
// CR2-R15.1 (CR-02 W1-I1): the Passport wallet on /consent, where Judge_Tour step 8 (/consent#passport-wallet) lands.
//   /consent as the owner of a demo copy: the Tamper_Lab passes, breaks by purpose and by deletion, resets, and never changes
//   the stored ledger; no animation at off; axe in every theme; 320 px.
//   /trust signed out: the same flow on the sample ledger, the sample passport, the public upload check; /verify is signed in (D2).
//   CR-02 W2-I2 (CR2-R29.1 to CR2-R29.3): in a demo copy the Trust panel on /consent carries the Judge Mode highlight, and the
//   judge verifies the copy's own export on /verify, where a changed line is named. WRITTEN, NOT RUN (Z0 runs e2e).
//   /c/r/[token] in a demo copy: withdraw one purpose, download the scoped JSON, erase at once with the chain still valid.
//   /c/r/[token] in a real workspace: erase records a request; the owner completes it from Today.
import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { createBoothEventAsOwner, expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, submitVisitorForm, test } from "./fixtures.ts";
import { demoAction, open, persona, settled } from "./demo-helpers.ts";

// Demo copies, demo actions and a full verify sweep take longer than the default 30 s.
test.describe.configure({ timeout: 150_000 });

const lab = (page: Page): Locator => page.getByRole("region", { name: "Hash-chain tamper lab" });
const banner = (page: Page): Locator => lab(page).getByRole("status", { name: "Tamper lab result" });

/** Waits for the lab's verify request to answer, then for the banner to leave the checking state. */
async function verified(page: Page, endpoint: string, act: () => Promise<void>): Promise<void> {
  const answered = page.waitForResponse((r) => r.url().endsWith(endpoint) && r.request().method() === "POST");
  await act();
  expect((await answered).status()).toBe(200);
  await expect(banner(page)).not.toContainText("Checking the copy");
}

async function storeMotion(page: Page, level: "full" | "calm" | "off"): Promise<void> {
  await page.evaluate((l) => localStorage.setItem("ap-motion", l), level);
  await page.reload();
  await settled(page);
}

/** The lab flow both pages share: pass, purpose break at the select's seq, reset, deletion break, reset. */
async function tamperFlow(page: Page, endpoint: string, expectCheckpointNote: boolean): Promise<void> {
  await verified(page, endpoint, () => lab(page).getByRole("button", { name: "Verify exported copy" }).click());
  await expect(banner(page)).toContainText("Passed:");

  const select = lab(page).getByLabel(/^Purpose recorded for seq #\d+ in the copy$/);
  const purposeSeq = Number(/#(\d+)/.exec((await lab(page).locator("label", { hasText: "Purpose recorded for seq" }).innerText()) ?? "")?.[1]);
  expect(purposeSeq).toBeGreaterThan(0);
  await verified(page, endpoint, async () => {
    await select.selectOption("marketing_blast");
  });
  await expect(banner(page)).toContainText(`Verification failed at seq #${purposeSeq}`);
  await expect(banner(page)).toContainText(`The payload digest changed on seq ${purposeSeq}`);
  await expect(lab(page).locator(`li.chain-block[data-seq="${purposeSeq}"][data-kind="event"]`)).toHaveClass(/\bbroken\b/);
  await expect(lab(page).locator(`li.chain-block[data-seq="${purposeSeq}"][data-kind="event"]`)).toContainText("Hash mismatch");
  await expect(lab(page).locator(`li.chain-block[data-seq="${purposeSeq}"][data-kind="event"]`)).toContainText("marketing_blast");
  await expect(lab(page).locator(`li.chain-block[data-seq="${purposeSeq}"][data-kind="event"]`)).toContainText("Changed in this copy");

  await verified(page, endpoint, () => lab(page).getByRole("button", { name: "Reset clean copy" }).first().click());
  await expect(banner(page)).toContainText("Passed:");
  await expect(select).toHaveValue(/^(?!marketing_blast$)/);

  const del = lab(page).getByRole("button", { name: /^Delete seq #\d+ from the copy \(checkpoint check\)$/ });
  const deleteSeq = Number(/#(\d+)/.exec(await del.innerText())?.[1]);
  await verified(page, endpoint, () => del.click());
  await expect(banner(page)).toContainText(`Verification failed at seq #${deleteSeq}`);
  await expect(banner(page)).toContainText(`seq ${deleteSeq} was removed`);
  if (expectCheckpointNote) await expect(banner(page)).toContainText("The signed checkpoint at seq");
  await expect(lab(page).getByRole("button", { name: `Put seq #${deleteSeq} back in the copy` })).toBeVisible();

  await verified(page, endpoint, () => lab(page).getByRole("button", { name: "Reset clean copy" }).last().click());
  await expect(banner(page)).toContainText("Passed:");
  await expect(lab(page).locator("li.chain-block.broken")).toHaveCount(0);
}

test.describe("/consent Tamper_Lab in a demo copy", () => {
  test("verify passes, a changed purpose and a deleted event fail with the reason, reset passes, the ledger is unchanged", async ({ page }) => {
    await persona(page, "Owner");
    await demoAction(page, "Simulate a visitor consenting at the booth");
    await page.waitForURL(/\/c\/r\//);
    await open(page, "/consent");
    const events = page.getByRole("heading", { level: 3, name: /^Event \d+: / });
    const before = await events.count();
    expect(before).toBeGreaterThanOrEqual(1);
    await expect(lab(page)).toBeVisible();
    await expect(lab(page).getByText("The stored ledger is append-only and protected by a trigger. Changes here touch only the exported copy.")).toBeVisible();
    await expect(page.getByRole("region", { name: "Latest signed checkpoint" })).toBeVisible();
    // The checkpoint note is part of the deletion reason only when a signed checkpoint covers the deleted seq.
    // A fresh demo copy may have no checkpoint yet (one is signed hourly): read the seq only when the card lists one.
    const cpDd = page.getByRole("region", { name: "Latest signed checkpoint" }).locator("dd");
    const covers = (await cpDd.count()) > 0 ? await cpDd.first().innerText() : "";
    const cpSeq = Number(/to (\d+)/.exec(covers)?.[1] ?? "0");
    const deleteSeq = Number(/#(\d+)/.exec(await lab(page).getByRole("button", { name: /^Delete seq #\d+/ }).innerText())?.[1]);
    await tamperFlow(page, "/api/consent/verify", cpSeq >= deleteSeq);

    // CR1-P8: the stored ledger has the same events, and still verifies.
    await page.reload();
    await settled(page);
    await expect(events).toHaveCount(before);
    await expect(page.getByRole("status", { name: "Check of the stored ledger" })).toContainText("Passed: No break found");
  });

  test("at motion off the result shows at once with no animation; the page passes axe in every theme", async ({ page }) => {
    await persona(page, "Owner");
    await demoAction(page, "Simulate a visitor consenting at the booth");
    await page.waitForURL(/\/c\/r\//);
    await open(page, "/consent");
    await storeMotion(page, "off");
    await lab(page).getByRole("button", { name: "Verify exported copy" }).click();
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    await expect(lab(page).locator("li.chain-block.scanning")).toHaveCount(0);
    await expect(banner(page)).toContainText("Passed:");
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);
  });

  test("at full the sweep marks one block at a time", async ({ page }) => {
    await persona(page, "Owner");
    await demoAction(page, "Simulate a visitor consenting at the booth");
    await page.waitForURL(/\/c\/r\//);
    await open(page, "/consent");
    await storeMotion(page, "full");
    await lab(page).getByRole("button", { name: "Verify exported copy" }).click();
    await expect(lab(page).locator("li.chain-block.scanning")).toHaveCount(1);
    await expect(banner(page)).toContainText("Passed:", { timeout: 15_000 });
    await expect(lab(page).locator("li.chain-block.scanning")).toHaveCount(0);
  });
});

test.describe("/consent Passport wallet in a demo copy (CR2-R15.1)", () => {
  test("Judge_Tour step 8 lands on the wallet, which lists the newest receipts and no withdraw or erase button", async ({ page }) => {
    await persona(page, "Owner");
    await demoAction(page, "Simulate a visitor consenting at the booth");
    await page.waitForURL(/\/c\/r\//);
    await open(page, "/consent#passport-wallet");
    const wallet = page.locator("#passport-wallet");
    await expect(wallet).toBeInViewport();
    await expect(wallet.getByRole("heading", { level: 2, name: "Passport wallet" })).toBeVisible();
    await expect(wallet.getByText("Consent passport")).toBeVisible();
    await expect(wallet).toContainText(/\d[\d,]* receipts? for \d[\d,]* (person|people): /);
    await expect(wallet).toContainText("Chain verified, withdrawals and erasures included");
    await expect(wallet.getByRole("heading", { level: 3, name: "Newest receipts" })).toBeVisible();
    await expect(wallet.locator("li.passport-purpose").first()).toBeVisible();
    const listed = await wallet.locator("li.passport-purpose").count();
    expect(listed >= 1 && listed <= 5).toBe(true);
    await expect(wallet.locator("form")).toHaveCount(0);
    await expect(wallet.getByRole("button")).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });

  test("after the visitor erases on their receipt link, the wallet counts an erasure and the chain still verifies", async ({ page }) => {
    await persona(page, "Owner");
    await demoAction(page, "Simulate a visitor consenting at the booth");
    await page.waitForURL(/\/c\/r\/[A-Za-z0-9_-]+/);
    await page.getByText("Erase my personal details", { exact: true }).click();
    await page.getByRole("button", { name: "Yes, erase my personal details" }).click();
    await page.waitForURL(/\?erased=1$/);
    await open(page, "/consent#passport-wallet");
    const wallet = page.locator("#passport-wallet");
    await expect(wallet).toContainText(/[1-9][\d,]* erased\./);
    await expect(wallet).toContainText("Chain verified, withdrawals and erasures included");
    await expect(wallet).not.toContainText("Rohan Bhatt");
    await expectNoAxeViolationsInAllThemes(page);
  });
});

test.describe("/consent Trust panel and /verify in a demo copy (CR2-R29.1, CR2-R29.2)", () => {
  test("the panel carries the Judge Mode highlight, and the judge verifies the copy's own export with a changed line named", async ({ page }) => {
    await persona(page, "Owner");
    await demoAction(page, "Simulate a visitor consenting at the booth");
    await page.waitForURL(/\/c\/r\//);
    await open(page, "/consent");
    await expect(page.getByRole("heading", { level: 1, name: /^Consent ledger: Your ledger holds / })).toBeVisible();
    const panel = page.locator("#trust-panel");
    await expect(panel).toHaveClass(/\bjudge-spot\b/);
    await expect(panel).toHaveAttribute("data-judge-spot", "true");
    await expect(panel.getByText("Judge Mode: verify this demo copy's own export. Change one line in the file and the check names it.")).toBeVisible();
    await expect(panel.getByRole("heading", { level: 2, name: "Trust" })).toBeVisible();
    await expect(panel).toContainText(/The chain head is event \d+/);
    // The wallet from W1-I1 is still on the page.
    await expect(page.locator("#passport-wallet")).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);

    await panel.getByRole("link", { name: "Verify an export" }).click();
    await page.waitForURL((u) => u.pathname === "/verify");
    await settled(page);
    await expect(page.getByRole("heading", { level: 1, name: /^Verify an export: / })).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download the ledger export" }).click()]);
    const text = await readFile(await download.path(), "utf8");
    const data = JSON.parse(text) as { events: { at: string }[] };
    expect(data.events.length).toBeGreaterThanOrEqual(2);

    await page.locator("#verify-export-file").setInputFiles({ name: "ledger.json", mimeType: "application/json", buffer: Buffer.from(text) });
    await page.getByRole("button", { name: "Verify the export" }).click();
    await page.waitForURL(/check=ok/);
    await expect(page.getByRole("status", { name: "Result of the export check" })).toContainText("Passed: No break found in the export");

    data.events[1].at = "2020-01-01T00:00:00.000Z";
    await page.locator("#verify-export-file").setInputFiles({ name: "ledger.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
    await page.getByRole("button", { name: "Verify the export" }).click();
    await page.waitForURL(/check=break&seq=2/);
    await expect(page.getByRole("alert", { name: "Result of the export check" })).toContainText("Failed: Break found at event 2");
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);

    // CR1-P8, CR2-P6: the stored ledger still verifies.
    await open(page, "/consent");
    await expect(page.getByRole("status", { name: "Check of the stored ledger" })).toContainText("Passed: No break found");
  });
});

test.describe("/consent at 320 px", () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test("the chain track is one column and nothing scrolls sideways", async ({ page }) => {
    await persona(page, "Owner");
    await demoAction(page, "Simulate a visitor consenting at the booth");
    await page.waitForURL(/\/c\/r\//);
    await open(page, "/consent");
    await expectNoHorizontalScroll(page);
    // CR2-R15.1: the wallet's lists stack to one column and stay inside the viewport.
    const box = await page.locator("#passport-wallet").boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 320).toBe(true);
    const widths = await lab(page).locator("li.chain-block").evaluateAll((els) => els.slice(0, 2).map((e) => Math.round(e.getBoundingClientRect().left)));
    if (widths.length === 2) expect(widths[0]).toBe(widths[1]);
  });
});

test.describe("/trust signed out", () => {
  test("the sample ledger passes, breaks by purpose at seq 2 and by deletion at seq 3 with the checkpoint, and resets", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/trust");
    await expect(page.getByRole("heading", { level: 1, name: "Hash-chain tamper lab" })).toBeVisible();
    await expect(banner(page)).toContainText("Passed: 4 chained events and the checkpoint verified");
    await expect(lab(page).locator("li.chain-block")).toHaveCount(5);
    await expect(lab(page).locator('li.chain-block[data-kind="checkpoint"]')).toContainText("Checkpoint at seq #4");
    await tamperFlow(page, "/api/trust/verify", true);
  });

  test("the sample passport is labelled sample data and its buttons are disabled with the reason", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/trust");
    const passport = page.getByRole("region", { name: "What a visitor sees on their receipt link" });
    await expect(passport.getByText("Sample data").first()).toBeVisible();
    await expect(passport.getByText("Holder: Asha Verma · asha.verma@example.com · +91 99999 01001")).toBeVisible();
    await expect(passport.getByText("Consent passport")).toBeVisible();
    await expect(passport.getByRole("button", { name: "Withdraw this purpose" })).toBeDisabled();
    await expect(passport.getByText("Sample data: these buttons work on a real receipt link.")).toBeVisible();
    await expect(page.getByText("Not legal advice.", { exact: false })).toBeVisible();
  });

  test("the public check on /trust#verify reports a workspace's own export as not signed with the sample key; /verify is not public", async ({ page, browser, clientIp }) => {
    const owner = await createBoothEventAsOwner(page);
    const visitor = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `${clientIp.split(".").slice(0, 3).join(".")}.9` } });
    await submitVisitorForm(await visitor.newPage(), owner.formPath);
    await visitor.close();
    await page.goto("/consent");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download the ledger export" }).click()]);
    const text = await readFile(await download.path(), "utf8");

    await page.context().clearCookies();
    // D2 (CR2-R29.3): /verify is the signed-in check of a workspace's own exports, so a visitor is sent to sign in.
    await page.goto("/verify");
    await expect(page).toHaveURL(/\/signin/);
    await page.goto("/trust#verify");
    await page.locator("#verify-file").setInputFiles({ name: "ledger.json", mimeType: "application/json", buffer: Buffer.from(text) });
    const answered = page.waitForResponse((r) => r.url().endsWith("/api/trust/verify"));
    await page.getByRole("button", { name: "Check this file" }).click();
    expect((await answered).status()).toBe(200);
    const result = page.getByRole("status", { name: "Uploaded file result" });
    await expect(result).toContainText("Verification failed at seq #1");
    await expect(result).toContainText("signed with a key other than the sample key");
    await expect(result).toContainText("File SHA-256");
    await expect(result).toContainText("1 event, 1 receipt");
    // Only hashes and the result: no event content, purpose or receipt id from the file is echoed.
    const data = JSON.parse(text) as { events: { receiptId: string; at: string }[] };
    await expect(result).not.toContainText(data.events[0].receiptId);
    await expect(result).not.toContainText(data.events[0].at);
  });

  test("/trust fits 320 px and passes axe in every theme", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.context().clearCookies();
    await page.goto("/trust");
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);
  });
});

test.describe("the receipt passport", () => {
  test("in a demo copy: withdraw one purpose, download the scoped JSON, erase at once and the chain still verifies", async ({ page }) => {
    await persona(page, "Owner");
    await demoAction(page, "Simulate a visitor consenting at the booth");
    await page.waitForURL(/\/c\/r\/[A-Za-z0-9_-]+/);
    const receiptPath = new URL(page.url()).pathname;
    await expect(page.getByRole("heading", { level: 1, name: "Your receipt" })).toBeVisible();
    await expect(page.getByText("Consent passport")).toBeVisible();
    await expect(page.locator(".passport-holder")).toContainText("rohan@bhatt-learning.example.com");
    await expect(page.getByText("You agreed", { exact: true })).toHaveCount(1);
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);

    // Withdraw this purpose (OD-B = A): only this receipt's purpose, recorded at once, shown as a new event.
    const card = page.locator('li.passport-purpose[data-purpose="follow_up"]');
    await card.getByRole("button", { name: "Withdraw this purpose" }).click();
    await page.waitForURL(/withdrawn=follow_up/);
    await expect(page.locator('li.passport-purpose[data-purpose="follow_up"]')).toContainText("Withdrawn just now");
    await expect(page.getByText("You withdrew", { exact: true })).toHaveCount(1);
    await expect(page.getByText("New event")).toBeVisible();
    await expect(page.getByLabel("Current state of this receipt as JSON")).toContainText('"follow_up": "withdrawn"');

    // Download my data (JSON): an attachment, scoped to what the link's receipts hold.
    const href = await page.getByRole("link", { name: "Download my data (JSON)" }).getAttribute("href");
    expect(href).toBe(`/api/${receiptPath.slice(1)}/export`);
    const res = await page.request.get(href ?? "");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toMatch(/^application\/json/);
    expect(res.headers()["content-disposition"]).toMatch(/^attachment; filename="my-data-\d{4}-\d{2}-\d{2}\.json"$/);
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body)).not.toContain("facts");
    expect(Object.keys(body)).not.toContain("interactions");
    expect(body.fullCopy).toMatch(/^For a full copy of everything held about you, ask the business/);

    // Erase my personal details: in a demo copy it runs the owner erasure at once (CR1-R42.3).
    await page.getByText("Erase my personal details", { exact: true }).click();
    await page.getByRole("button", { name: "Yes, erase my personal details" }).click();
    await page.waitForURL(/\?erased=1$/);
    await expect(page.getByText("Holder: [erased]")).toBeVisible();
    await expect(page.getByText("Personal fields erased (chain valid)")).toBeVisible();
    await expect(page.getByText("Ledger check: every hash link, signature and checkpoint of the business's ledger verifies.")).toBeVisible();
    await expect(page.getByLabel("Current state of this receipt as JSON")).toContainText('"chain": "verified"');
    await expect(page.getByLabel("Current state of this receipt as JSON")).not.toContainText("Rohan");
    await expectNoAxeViolationsInAllThemes(page);
  });

  test("in a real workspace: erase records a request with its due date, and the owner completes it from Today", async ({ page, browser, clientIp }) => {
    const owner = await createBoothEventAsOwner(page);
    const visitorContext = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `${clientIp.split(".").slice(0, 3).join(".")}.9` } });
    const visitor = await visitorContext.newPage();
    const receiptPath = await submitVisitorForm(visitor, owner.formPath);
    await visitor.getByText("Erase my personal details", { exact: true }).click();
    await expect(visitor.getByText("We record your request, and the business must complete it within 30 days.")).toBeVisible();
    await visitor.getByRole("button", { name: "Yes, erase my personal details" }).click();
    await visitor.waitForURL(/\?erasure_requested=1&due=\d{4}-\d{2}-\d{2}$/);
    await expect(visitor.locator("main [role=status]").first()).toContainText("We recorded your request to erase your personal details. The business must complete it by");
    await expect(visitor.getByText(/^Holder: Asha Visitor/)).toBeVisible();

    // The owner sees it on Today with its due date and completes it there (CR1-R42.4).
    await page.goto("/");
    await settled(page);
    const requests = page.getByRole("region", { name: "Erasure requests" });
    await expect(requests).toContainText("Asha Visitor");
    await expect(requests).toContainText(/Due \d{1,2} \w{3}/);
    await requests.getByRole("button", { name: /^Complete erasure for Asha Visitor$/ }).click();
    await page.waitForURL(/\/\?erasure=completed$/);
    await expect(page.locator("main [role=status]").first()).toContainText("The erasure is complete.");
    await expect(page.getByRole("region", { name: "Erasure requests" })).toHaveCount(0);

    await visitor.goto(receiptPath);
    await expect(visitor.getByText("Holder: [erased]")).toBeVisible();
    await expect(visitor.getByText("Personal fields erased (chain valid)")).toBeVisible();
    await visitorContext.close();
  });
});

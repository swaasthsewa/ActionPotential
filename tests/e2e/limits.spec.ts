// Plan limits in the browser (CR-01 tasks 63.2 and 63.3): CR1-R56.3 to CR1-R56.6, CR1-R56.8, CR1-P10; Addendum 16.5, 16.12.
//   * A hard limit refuses with why, when it resets and what to do (members at the limit: the invite is refused).
//   * A soft limit lets the action through and records the overage (visitor forms past the capture limit).
//   * With every limit at 0 and hard, every never-limited action works: the visitor form, the receipt page, withdrawal, the
//     person's export, the erasure request and its completion, the ledger export and its check (/api/consent/verify).
//   * The 80% notice on Today and /admin for an owner, and none on a demo copy (which has the Demo plan).
// Plans are set through the database (tests/e2e/limits-db.ts, ADMIN_DATABASE_URL), as an operator would assign them.
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { createBoothEventAsOwner, expect, newEmail, newOwner, submitVisitorForm, test } from "./fixtures.ts";
import { persona, settled } from "./demo-helpers.ts";
import { holdWhilePublishing } from "./catalogue-lock.ts";
import { assignTestPlan, currentPlanCode, everyLimitZeroHard, nextMonthName, removeTestPlan, rowsIn, setUsage, usageOf, workspaceOfEmail, workspaceOfSession } from "./limits-db.ts";

test.describe.configure({ timeout: 180_000 });

const plans: string[] = [];
// The test plans are published while a test runs; /pricing's "nothing published" check waits for them (catalogue-lock.ts).
let release: (() => Promise<void>) | null = null;
test.beforeEach(async () => {
  release = await holdWhilePublishing();
});
test.afterEach(async () => {
  try {
    for (const code of plans.splice(0)) await removeTestPlan(code);
  } finally {
    await release?.();
    release = null;
  }
});

const notices = (page: Page) => page.getByRole("region", { name: "Plan limits" });
const sessionCookie = async (page: Page): Promise<string> => {
  const c = (await page.context().cookies()).find((x) => x.name === "ap_session")?.value;
  if (!c) throw new Error("no session cookie");
  return c;
};

test("a hard limit refuses the action and says why, when it resets and what to do: an invite past the members limit", async ({ page }) => {
  const owner = await newOwner(page);
  const ws = await workspaceOfEmail(owner.email);
  plans.push(await assignTestPlan(ws, { members: { value: 1, mode: "hard" } }));
  await page.goto("/admin?tab=members");
  await settled(page);
  await page.locator("#admin-invite-email").fill(newEmail());
  await page.getByRole("button", { name: "Create invite link" }).click();
  await page.waitForURL(/\/admin\?tab=members&error=limit_members$/);
  await settled(page);
  const refusal = page.locator('[role=alert][data-limit="members"]');
  await expect(refusal).toHaveText(
    "This workspace has 1 member, counting open invites, and its plan allows 1. This limit counts what the workspace holds now, so it does not reset by itself. Remove a member or revoke an open invite, or ask for a plan change on Admin.",
  );
  expect(await rowsIn("invites", ws), "nothing was written").toBe(0);
  // The code in the URL only picks the words: a made-up code shows nothing.
  await page.goto("/admin?tab=members&error=limit_everything");
  await settled(page);
  await expect(page.locator("[role=alert][data-limit]")).toHaveCount(0);
});

test("a soft limit lets the action through and records the overage: visitor forms past the capture limit are saved", async ({ page, browser, clientIp }) => {
  const owner = await createBoothEventAsOwner(page);
  const ws = await workspaceOfEmail(owner.email);
  plans.push(await assignTestPlan(ws, { captures_month: { value: 1, mode: "soft" } }));
  const visitor = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `${clientIp.split(".").slice(0, 3).join(".")}.9` } });
  try {
    const v = await visitor.newPage();
    for (let i = 0; i < 2; i++) {
      expect(await submitVisitorForm(v, owner.formPath)).toMatch(/^\/c\/r\//);
      await expect(v.getByRole("heading", { level: 1, name: "Your receipt" })).toBeVisible();
    }
  } finally {
    await visitor.close();
  }
  expect(await usageOf(ws, "captures_month")).toEqual({ value: 2, overage: 1 });
  // Both people are in the ledger.
  await page.goto("/consent");
  await settled(page);
  await expect(page.locator("main h1 .ap-page-sentence")).toContainText("for 2 receipts");
});

test("with every limit at 0 and hard, the never-limited actions all work (CR1-P10)", async ({ page, browser, clientIp }) => {
  const owner = await createBoothEventAsOwner(page);
  const ws = await workspaceOfEmail(owner.email);
  plans.push(await assignTestPlan(ws, everyLimitZeroHard()));
  // The API limiter reads the plan at most once a minute per workspace, so wait until it refuses an ordinary action: from
  // then on the hard API limit of 0 is in force, and every never-limited action below still has to pass.
  await expect(async () => {
    const r = await page.request.post("/api/settings", { form: { name: "Renamed" }, maxRedirects: 0 });
    expect(r.status()).toBe(303);
    expect(r.headers().location).toBe("/?error=limit_api_calls_minute");
  }).toPass({ timeout: 90_000, intervals: [5_000] });

  const visitorContext = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `${clientIp.split(".").slice(0, 3).join(".")}.9` } });
  try {
    const visitor = await visitorContext.newPage();
    // The visitor consent form: stored and counted past a hard 0.
    const receiptPath = await submitVisitorForm(visitor, owner.formPath);
    await expect(visitor.getByRole("heading", { level: 1, name: "Your receipt" })).toBeVisible();
    expect((await usageOf(ws, "captures_month")).value).toBe(1);
    // The receipt page opens again, and withdrawal works.
    await visitor.goto(receiptPath);
    await expect(visitor.getByText("You agreed", { exact: true })).toHaveCount(1);
    await visitor.locator("form:has(input[name=which][value=follow_up]) button[type=submit]").click();
    await visitor.waitForURL(/withdrawn=follow_up/);
    await expect(visitor.getByText("You withdrew", { exact: true })).toHaveCount(1);
    // The person's export downloads.
    const href = await visitor.getByRole("link", { name: "Download my data (JSON)" }).getAttribute("href");
    const res = await visitor.request.get(href ?? "");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-disposition"]).toMatch(/^attachment; filename="my-data-\d{4}-\d{2}-\d{2}\.json"$/);
    // The erasure request.
    await visitor.getByText("Erase my personal details", { exact: true }).click();
    await visitor.getByRole("button", { name: "Yes, erase my personal details" }).click();
    await visitor.waitForURL(/\?erasure_requested=1&due=\d{4}-\d{2}-\d{2}$/);
  } finally {
    await visitorContext.close();
  }

  // The ledger export downloads, and the check answers (both are never limited, also past a hard API limit of 0).
  await page.goto("/consent");
  await settled(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download the ledger export" }).click()]);
  const text = await readFile(await download.path(), "utf8");
  await page.locator("input[name=export]").setInputFiles({ name: "ledger.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await page.getByRole("button", { name: "Check the file" }).click();
  await page.waitForURL(/check=ok/);
  await expect(page.getByRole("status", { name: "Check of the uploaded file" })).toContainText("Passed: No break found in the file");
  const verify = await page.request.post("/api/consent/verify", { headers: { "Content-Type": "application/json", Accept: "application/json" }, data: text });
  expect(verify.status()).toBe(200);
  expect(((await verify.json()) as { ok: boolean }).ok).toBe(true);

  // The owner completes the erasure from Today.
  await page.goto("/");
  await settled(page);
  const requests = page.getByRole("region", { name: "Erasure requests" });
  await requests.getByRole("button", { name: /^Complete erasure for Asha Visitor$/ }).click();
  await page.waitForURL(/\/\?erasure=completed$/);

  // The ordinary action is still refused, and Today gives the words for the code from the plan's values.
  const refused = await page.request.post("/api/settings", { form: { name: "Renamed" }, maxRedirects: 0 });
  expect(refused.headers().location).toBe("/?error=limit_api_calls_minute");
  await page.goto("/?error=limit_api_calls_minute");
  await settled(page);
  await expect(page.locator('[role=alert][data-limit="api_calls_minute"]')).toContainText("This workspace has made 0 requests in the last minute, the most its plan allows. The count resets within a minute.");
});

test("the 80% notice shows on Today and /admin for an owner, and never on a demo copy (CR1-R56.4, CR1-R56.8)", async ({ page }) => {
  const owner = await newOwner(page);
  const ws = await workspaceOfEmail(owner.email);
  plans.push(await assignTestPlan(ws, { captures_month: { value: 50, mode: "soft" }, imports_month: { value: 5, mode: "hard" } }));
  await setUsage(ws, "captures_month", 41);
  const words = `You have used 41 of 50 captures this month. The count resets on 1 ${nextMonthName()}.`;
  for (const path of ["/", "/admin"]) {
    await page.goto(path);
    await settled(page);
    await expect(notices(page)).toBeVisible();
    await expect(notices(page).locator('[data-limit="captures_month"]')).toHaveText(words);
    await expect(notices(page).locator('[data-limit="captures_month"]')).toHaveClass(/tint-sun/);
    // Imports are at 0 of 5: no notice for them.
    await expect(notices(page).locator('[data-limit="imports_month"]')).toHaveCount(0);
  }

  // A demo copy has the Demo plan, and at 90% of its captures it still shows no notice.
  await page.context().clearCookies();
  await persona(page, "Owner");
  const copy = await workspaceOfSession(await sessionCookie(page));
  expect(await currentPlanCode(copy)).toBe("demo");
  await setUsage(copy, "captures_month", 4500);
  for (const path of ["/", "/admin"]) {
    await page.goto(path);
    await settled(page);
    await expect(page.locator("main")).toBeVisible();
    await expect(notices(page)).toHaveCount(0);
  }
});

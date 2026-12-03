// Password reset (CR-02 task W2-A6; CR2-R18.1 to CR2-R18.4; decision D1). The e2e server runs with SANDBOX_MODE=true, so the
// account mail sender is the Simulator: the spec reads the mailed link from account_mail_outbox through ADMIN_DATABASE_URL
// (tests/e2e/reset-db.ts).
//   * "Forgot password" on /signin opens /reset/request; an account and an unknown address get the same words; the mail
//     carries a /reset/<token> link that sets a new password once, ends every session of the account and signs the browser
//     out; the old password stops working; the used link says so; an expired link says so. Each step is audited.
//   * The placeholder's "not set up" words (the live sender until the owner arranges one) are checked through their fixed code.
//   * An owner's "Make a reset link" for a member on /admin Members, and an Operator's for a workspace owner on /ops Workspaces,
//     show the link once; the member's and the owner's links then work. These two mount zone ZJ's buttons (requested in the
//     W2-A6 report): until they are applied, these two tests fail at the gate.
// Needs SIGNUP_OPEN=true (accounts are made through /signup), ADMIN_DATABASE_URL, and for the /ops test the operator email
// ops-e2e-reset-<project>@example.com on OPS_ALLOWED_EMAILS. axe in every theme; no sideways scroll at 320 px.
// WRITTEN, NOT YET RUN: Z0 runs Playwright at the end of the wave.
import type { Browser, Page } from "@playwright/test";
import { TEST_PASSWORD, expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newEmail, newOwner, signIn, signUp, test } from "./fixtures.ts";
import { addStaffMember, expireResetLinks, homeWorkspace, newestResetPath, outboxFor, resetAudit, sessionCount } from "./reset-db.ts";
import { signInOperator } from "./ops-session.ts";

test.describe.configure({ timeout: 120_000 });
test.skip(process.env.SIGNUP_OPEN !== "true", "the reset spec makes its accounts through /signup");

const SENT_SIMULATED = "If that address has an account, a reset link is on its way. This site runs in sandbox mode, so the mail is kept in a Simulated outbox and is not delivered.";
const NOT_SET_UP = "Email is not set up for this site yet. Ask your workspace owner for a reset link.";
const RESET_NOTICE = "Your password was changed and this account was signed out on every device. Sign in with the new password.";
const NEW_PASSWORD = "e2e-throwaway-new-phrase";

/** axe in every theme, then 320 px wide with nothing scrolling sideways, then back. */
async function a11yAndNarrow(page: Page): Promise<void> {
  await expectNoAxeViolationsInAllThemes(page);
  const size = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 640 });
  await expectNoHorizontalScroll(page);
  if (size) await page.setViewportSize(size);
}

async function askForReset(page: Page, email: string): Promise<void> {
  await page.goto("/signin");
  await page.getByRole("link", { name: "Forgot password" }).click();
  await page.waitForURL((u) => u.pathname === "/reset/request");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send the reset link" }).click();
  await page.waitForURL(/\/reset\/request\?done=/);
}

async function setNewPassword(page: Page, path: string, password: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: "Choose a new password" })).toBeVisible();
  await page.getByLabel("New password").fill(password);
  await page.getByRole("button", { name: "Save the new password" }).click();
}

async function otherBrowser(browser: Browser, clientIp: string) {
  const context = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `${clientIp.split(".").slice(0, 3).join(".")}.88` } });
  return { context, page: await context.newPage() };
}

test("CR2-R18.1: Forgot password answers the same for an account and an unknown address, and the pages pass axe", async ({ page }) => {
  const { email } = await signUp(page);
  await askForReset(page, email);
  const known = await page.locator("main [role=status]").innerText();
  expect(known).toContain(SENT_SIMULATED);
  expect(page.url()).toMatch(/\/reset\/request\?done=sent_simulated$/);
  await a11yAndNarrow(page);

  const stranger = newEmail();
  await askForReset(page, stranger);
  expect(await page.locator("main [role=status]").innerText()).toBe(known);
  expect(await outboxFor(stranger)).toEqual([]);
  await newestResetPath(email);

  await page.goto("/reset/request?error=email");
  await expect(page.locator("main [role=alert]")).toContainText("Enter an email address like name@example.com.");
  await page.goto("/reset/request?done=not_set_up");
  await expect(page.locator("main [role=status]")).toHaveText(NOT_SET_UP);
  await page.goto("/reset/request?done=<b>x</b>");
  await expect(page.locator("main [role=status]")).toHaveCount(0);
});

test("CR2-R18.3, CR2-R18.4: the mailed link sets a new password once, ends every session, and each step is audited", async ({ page, browser, clientIp, baseURL }) => {
  const { email, password } = await signUp(page);
  // A second browser stays signed in, to see its session end.
  const other = await otherBrowser(browser, clientIp);
  await signIn(other.page, email, password);
  await other.page.waitForURL((u) => u.pathname === "/");
  expect(await sessionCount(email)).toBeGreaterThanOrEqual(1);

  await askForReset(page, email);
  const path = await newestResetPath(email);
  const mails = await outboxFor(email);
  expect(mails).toHaveLength(1);
  expect(mails[0].kind).toBe("password_reset");
  expect(mails[0].subject).toBe("Reset your ActionPotential password");
  expect(mails[0].body).toContain("within 30 minutes");

  await page.goto(path);
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await a11yAndNarrow(page);
  // The browser's own minlength check stops a short password in the form: post it as the form would without that check.
  const short = await page.request.post("/api/auth/reset/use", {
    form: { token: path.split("/").pop() ?? "", password: "short" },
    headers: { Origin: new URL(baseURL ?? "http://localhost:3000").origin },
    maxRedirects: 0,
  });
  expect(short.status()).toBe(303);
  expect(short.headers()["location"]).toBe(`${path}?error=password_short`);
  await page.goto(`${path}?error=password_short`);
  await expect(page.locator("main .auth-error")).toContainText("Use at least 10 characters.");

  await setNewPassword(page, path, NEW_PASSWORD);
  await page.waitForURL(/\/signin\?notice=password_reset$/);
  await expect(page.locator("main [role=status]")).toHaveText(RESET_NOTICE);
  expect(await sessionCount(email)).toBe(0);

  // The other browser was signed out.
  await other.page.goto("/admin");
  await expect(other.page).toHaveURL(/\/signin/);
  await other.context.close();

  // Once: the link now says why it does not work.
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: "This reset link does not work" })).toBeVisible();
  await expect(page.locator("main [role=alert]").first()).toContainText("already used");
  await expect(page.getByRole("link", { name: "Ask for a new reset link" })).toHaveAttribute("href", "/reset/request");

  // The old password is refused; the new one works.
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/signin\?error=credentials/);
  await signIn(page, email, NEW_PASSWORD);
  await page.waitForURL((u) => u.pathname === "/");

  const actions = (await resetAudit(email)).map((r) => r.action);
  expect(actions).toEqual(["password.reset_requested", "password.reset_mailed", "password.reset"]);
  for (const r of await resetAudit(email)) expect(r.after).not.toContain(email);
});

test("CR2-R18.3: a link older than 30 minutes says it has expired", async ({ page }) => {
  const { email } = await signUp(page);
  await askForReset(page, email);
  const path = await newestResetPath(email);
  expect(await expireResetLinks(email)).toBe(1);
  await page.goto(path);
  await expect(page.locator("main [role=alert]").first()).toContainText("more than 30 minutes old");
  await expect(page.locator("input[name=password]")).toHaveCount(0);
  await a11yAndNarrow(page);
  await page.goto(`/reset/${"A".repeat(43)}`);
  await expect(page.locator("main [role=alert]").first()).toContainText("not right or no longer works");
});

test("CR2-R18.2: an owner makes a reset link for a member in Admin, shown once; the member sets a new password with it", async ({ page, browser, clientIp }) => {
  const owner = await newOwner(page);
  const member = newEmail();
  await addStaffMember(owner.email, member, TEST_PASSWORD);
  await page.goto("/admin?tab=members");
  const row = page.locator("[data-list=members] > li").filter({ hasText: member });
  await row.locator("summary", { hasText: "Make a reset link" }).click();
  await row.getByRole("button", { name: /^Yes, make a reset link/ }).click();
  // The copy island then drops the #reset= fragment from the address bar.
  await page.waitForURL(/\/admin\?tab=members&done=reset_link/);
  const box = page.getByLabel("Reset link to send");
  await expect(box).toHaveValue(/\/reset\/[A-Za-z0-9_-]{43}$/);
  const path = new URL(await box.inputValue()).pathname;
  await a11yAndNarrow(page);
  // Shown once: a reload has no link.
  await page.reload();
  await expect(page.getByLabel("Reset link to send")).toHaveCount(0);
  // Not for yourself: the owner's own row has no such button.
  await expect(page.locator("[data-list=members] > li").filter({ hasText: owner.email }).locator("summary", { hasText: "Make a reset link" })).toHaveCount(0);

  const other = await otherBrowser(browser, clientIp);
  await setNewPassword(other.page, path, NEW_PASSWORD);
  await other.page.waitForURL(/\/signin\?notice=password_reset$/);
  await signIn(other.page, member, NEW_PASSWORD);
  await other.page.waitForURL((u) => u.pathname === "/");
  await other.context.close();
  expect((await resetAudit(owner.email)).map((r) => r.action)).toEqual(["member.reset_link", "password.reset"]);
});

test("CR2-R18.2: an Operator makes a reset link for a workspace owner in /ops, shown once; the owner sets a new password with it", async ({ page, browser, clientIp }, info) => {
  const name = `Reset ${newEmail().slice(4, 16)}`;
  const owner = await signUp(page, newEmail(), name);
  const ws = await homeWorkspace(owner.email);
  await signInOperator(page, "reset", info);
  await page.goto(`/ops/workspaces?q=${encodeURIComponent(name)}`);
  const row = page.locator(`tr[data-workspace="${ws}"]`);
  await row.locator("summary", { hasText: "Make a reset link" }).click();
  await row.getByLabel(/Owner's email/).fill(owner.email);
  await row.getByRole("button", { name: "Make the link" }).click();
  await page.waitForURL(/\/ops\/workspaces\?(?:q=[^&]*&)?notice=reset_link/);
  const box = page.getByLabel("Reset link to send");
  const path = new URL(await box.inputValue()).pathname;
  expect(path).toMatch(/^\/reset\/[A-Za-z0-9_-]{43}$/);

  const other = await otherBrowser(browser, clientIp);
  await setNewPassword(other.page, path, NEW_PASSWORD);
  await other.page.waitForURL(/\/signin\?notice=password_reset$/);
  await other.context.close();
  const used = await resetAudit(owner.email);
  expect(used.map((r) => r.action)).toEqual(["password.reset"]);
  expect(used[0].after).toContain('"issuedBy": "operator"');
});

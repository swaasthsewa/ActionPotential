// CR-01 task 56.2 (CR1-R53.1, CR1-R53.2, CR1-R53.4, CR1-R53.7): operator sign-in at /ops/signin. Covers a sign-in and
// sign-out, a wrong code, an address not on OPS_ALLOWED_CIDRS, the 30-minute idle limit, a workspace session refused in
// /ops, and an operator session not opening a workspace page. Operators are made through the ops:add-operator code
// (tests/e2e/ops-db.ts) and the codes are computed with src/ops/totp.ts. Each test and viewport has its own operator
// email (all on OPS_ALLOWED_EMAILS in the e2e job), so parallel tests never share a code step or a rate-limit count.
// The e2e job sets OPS_ALLOWED_CIDRS=10.0.0.0/8: the fixtures' addresses are 10.x, and the refused one is 198.51.100.x.
import type { Page, TestInfo } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newOwner, test } from "./fixtures.ts";
import { ageSessions, ensureOperator, sessionAudit } from "./ops-db.ts";
import { totpAt } from "../../src/ops/totp.ts";
import { OPS_ADDRESS_REFUSAL, OPS_ERROR_MESSAGES, OPS_NOTICE_MESSAGES } from "../../src/ops/signin.ts";
import { OPS_TABS } from "../../src/ops/tabs.ts";

const emailFor = (name: string, info: TestInfo): string => `ops-e2e-${name}-${info.project.name}@example.com`;

async function opsSignIn(page: Page, email: string, password: string, code: string): Promise<void> {
  await page.goto("/ops/signin");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByLabel("Code from your authenticator app").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("an operator signs in with email, password and code, sees the console without workspace chrome, and signs out", async ({ page }, info) => {
  const op = await ensureOperator(emailFor("signin", info));
  const before = (await sessionAudit(op.email)).length;
  const signInPage = await page.goto("/ops/signin");
  expect(signInPage?.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  expect(signInPage?.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.locator("header#ap-topbar")).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  await opsSignIn(page, op.email, op.password, totpAt(op.secret, Date.now()));
  await page.waitForURL((u) => u.pathname === "/ops");
  await expect(page.getByRole("heading", { level: 1, name: "Operator console" })).toBeVisible();
  await expect(page.locator("main")).toContainText(`Signed in as ${op.email}`);
  for (const t of OPS_TABS) {
    await expect(page.locator("main").getByRole("link", { name: t.label, exact: true })).toHaveAttribute("href", `/ops/${t.slug}`);
    await expect(page.getByRole("navigation", { name: "Operator console tabs" }).getByRole("link", { name: t.label, exact: true })).toBeVisible();
  }
  // No workspace chrome: no top bar, no legal strip, no Judge Mode panel.
  await expect(page.locator("header#ap-topbar")).toHaveCount(0);
  await expect(page.locator("footer.ap-legal")).toHaveCount(0);
  await expect(page.locator("aside.ap-hud")).toHaveCount(0);
  const cookies = (await page.context().cookies()).filter((c) => c.name === "ap_ops");
  expect(cookies.map((c) => c.path).sort()).toEqual(["/api/ops", "/ops"]);
  for (const c of cookies) {
    expect(c.httpOnly).toBe(true);
    expect(c.secure).toBe(true);
    expect(c.sameSite).toBe("Strict");
  }
  const home = await page.reload();
  expect(home?.headers()["cache-control"]).toContain("no-store");
  expect(home?.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL((u) => u.pathname === "/ops/signin" && u.searchParams.get("notice") === "signed_out");
  await expect(page.locator("main [role=status]")).toHaveText(OPS_NOTICE_MESSAGES.signed_out);
  expect((await page.context().cookies()).filter((c) => c.name === "ap_ops")).toEqual([]);
  await page.goto("/ops");
  await expect(page).toHaveURL((u) => u.pathname === "/ops/signin");
  // One ops_audit row for the sign-in and one for the sign-out (CR1-R53.5).
  expect((await sessionAudit(op.email)).slice(before)).toEqual(["signed_in", "signed_out"]);
});

test("a wrong code is refused with the one message that does not say which part was wrong", async ({ page }, info) => {
  const op = await ensureOperator(emailFor("code", info));
  const right = totpAt(op.secret, Date.now());
  const wrong = totpAt(op.secret, Date.now() + 10 * 60_000) === right ? "000000" : totpAt(op.secret, Date.now() + 10 * 60_000);
  await opsSignIn(page, op.email, op.password, wrong);
  await expect(page).toHaveURL((u) => u.pathname === "/ops/signin" && u.searchParams.get("error") === "failed");
  await expect(page.locator("main [role=alert]")).toHaveText(OPS_ERROR_MESSAGES.failed);
  expect((await page.context().cookies()).filter((c) => c.name === "ap_ops")).toEqual([]);
  // A wrong password with the right code gets the same text.
  await opsSignIn(page, op.email, "not-the-operator-phrase", right);
  await expect(page.locator("main [role=alert]")).toHaveText(OPS_ERROR_MESSAGES.failed);
  await expectNoHorizontalScroll(page);
});

test("an address not on OPS_ALLOWED_CIDRS gets the plain refusal on every operator path", async ({ page, context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": "198.51.100.23" });
  for (const path of ["/ops/signin", "/ops", "/ops/health"]) {
    const r = await page.goto(path);
    expect(r?.status(), path).toBe(403);
    await expect(page.locator("body")).toHaveText(OPS_ADDRESS_REFUSAL);
  }
  const post = await page.request.post("/api/ops/signin", { form: { email: "ops@example.com", password: "x", code: "123456" }, maxRedirects: 0 });
  expect(post.status()).toBe(403);
  expect(await post.text()).toBe(OPS_ADDRESS_REFUSAL);
  // The workspace zone does not use the list.
  expect((await page.goto("/signin"))?.status()).toBe(200);
});

test("a session unused for 30 minutes is closed: the next page asks for a new sign-in", async ({ page }, info) => {
  const op = await ensureOperator(emailFor("idle", info));
  await opsSignIn(page, op.email, op.password, totpAt(op.secret, Date.now()));
  await page.waitForURL((u) => u.pathname === "/ops");
  expect(await ageSessions(op.email, 31)).toBe(1);
  await page.reload();
  await expect(page).toHaveURL((u) => u.pathname === "/ops/signin" && u.searchParams.get("notice") === "session_ended");
  await expect(page.locator("main [role=status]")).toHaveText(OPS_NOTICE_MESSAGES.session_ended);
  // The closed session stays closed: going back to /ops asks for sign-in again.
  await page.goto("/ops");
  await expect(page).toHaveURL((u) => u.pathname === "/ops/signin");
});

test("a workspace session does not open /ops: the member gets the operator sign-in", async ({ page }) => {
  await newOwner(page);
  for (const path of ["/ops", "/ops/health"]) {
    await page.goto(path);
    await expect(page).toHaveURL((u) => u.pathname === "/ops/signin", { timeout: 10_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Operator sign-in" })).toBeVisible();
    await expect(page.locator("header#ap-topbar")).toHaveCount(0);
  }
  // The member is still signed in to the workspace.
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
});

test("an operator session does not open a workspace page: the operator gets the workspace sign-in", async ({ page }, info) => {
  const op = await ensureOperator(emailFor("zone", info));
  await opsSignIn(page, op.email, op.password, totpAt(op.secret, Date.now()));
  await page.waitForURL((u) => u.pathname === "/ops");
  for (const path of ["/people", "/admin"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL((u) => u.pathname === "/signin");
  }
  // The operator session itself is untouched.
  await page.goto("/ops");
  await expect(page.locator("main")).toContainText(`Signed in as ${op.email}`);
});

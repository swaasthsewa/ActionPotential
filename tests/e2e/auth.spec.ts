// Sign-in and sign-up (task 11.3; AC-R1.1) and the one sign-up rule (CR2-R8.2, D5; W1-A2). The server's SIGNUP_OPEN decides
// which half runs: the runner starts the app with its own environment (playwright.config.ts), so process.env.SIGNUP_OPEN here is
// the server's. Open: /signup shows the form, the API makes the account and /signin offers "Create an account". Closed (unset,
// the default): /signup shows the invite notice, the API refuses with ?error=signup_closed and /signin offers no sign-up.
// Against E2E_BASE_URL set SIGNUP_OPEN to the deployed site's value. The other half is covered by tests/unit/auth-cr2.test.ts.
// CR2-R18.1 (W2-A6): /signin offers "Forgot password", the only email path; the full reset flow is tests/e2e/password-reset.spec.ts.
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newEmail, signIn, signUp, test, TEST_PASSWORD } from "./fixtures.ts";

const SIGNUP_OPEN = process.env.SIGNUP_OPEN === "true";

test("a page that needs a session sends a signed-out visitor to sign-in", async ({ page }) => {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/signin/);
});

test("the sign-in and sign-up pages have no email-link option", async ({ page }) => {
  for (const path of ["/signin", "/signup"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("input[type=password]")).toHaveCount(path === "/signup" && !SIGNUP_OPEN ? 0 : 1);
    await expect(page.getByText(/magic link|one-time code/i)).toHaveCount(0);
  }
});

test("CR2-R18.1: /signin offers Forgot password, which opens the reset request page", async ({ page }) => {
  await page.goto("/signin");
  const link = page.getByRole("link", { name: "Forgot password" });
  await expect(link).toHaveAttribute("href", "/reset/request");
  await link.click();
  await page.waitForURL((u) => u.pathname === "/reset/request");
  await expect(page.getByRole("heading", { level: 1, name: "Reset your password" })).toBeVisible();
  await expect(page.locator("input[type=password]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send the reset link" })).toBeVisible();
});

test("sign-in and sign-up fit the viewport and pass axe in every theme", async ({ page }) => {
  for (const path of ["/signin", "/signup", "/signup?error=signup_closed", "/reset/request", "/signin?notice=password_reset"]) {
    await page.goto(path);
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);
  }
  await page.goto("/signin?error=credentials");
  await expect(page.locator("main [role=alert]")).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test.describe("sign-up open (SIGNUP_OPEN=true)", () => {
  test.skip(!SIGNUP_OPEN, "the server runs with sign-up closed; the closed half below runs instead");

  test("sign up, then sign in, lands on Today", async ({ page }) => {
    const { email, password } = await signUp(page);
    await expect(page.locator("main [role=status]")).toContainText("the account is ready");
    await signIn(page, email, password);
    await page.waitForURL((u) => u.pathname === "/");
    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  });

  test("a wrong password stays on the sign-in page with an error", async ({ page }) => {
    const { email } = await signUp(page);
    await signIn(page, email, "not-the-right-passphrase");
    await expect(page).toHaveURL(/\/signin\?error=/);
    await expect(page.locator("main [role=alert]")).toContainText("The email or password is not right");
  });

  test("CR2-R8.2: /signin offers Create an account and /signup shows the form", async ({ page }) => {
    await page.goto("/signin");
    await expect(page.getByRole("link", { name: "Create an account" })).toHaveAttribute("href", "/signup");
    await page.goto("/signup");
    await expect(page.getByRole("heading", { level: 1, name: "Create your account" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();
  });
});

test.describe("sign-up closed (SIGNUP_OPEN unset or false)", () => {
  test.skip(SIGNUP_OPEN, "the server runs with sign-up open; the open half above runs instead");

  test("CR2-R8.2: /signup is a notice that says how to ask for an invite, with no form", async ({ page }) => {
    await page.goto("/signup");
    await expect(page.getByRole("heading", { level: 1, name: "Sign-up is closed for now" })).toBeVisible();
    await expect(page.getByText("If a workspace owner invited you, open the invite link they gave you.")).toBeVisible();
    await expect(page.getByText(/To ask for a workspace of your own/)).toBeVisible();
    await expect(page.locator("main form")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Try the demo" })).toHaveAttribute("href", "/demo");
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");
  });

  test("CR2-R8.2: /signin offers no Create an account, only the way to ask for an invite", async ({ page }) => {
    await page.goto("/signin");
    await expect(page.getByText("Create an account")).toHaveCount(0);
    await page.getByRole("link", { name: "Ask for an invite" }).click();
    await page.waitForURL((u) => u.pathname === "/signup");
    await expect(page.getByRole("heading", { level: 1, name: "Sign-up is closed for now" })).toBeVisible();
  });

  test("CR2-R8.2: the sign-up API refuses with the fixed code, and the page says why", async ({ page, baseURL }) => {
    const res = await page.request.post("/api/auth/signup", {
      form: { email: newEmail(), password: TEST_PASSWORD, workspaceName: "Closed workspace" },
      headers: { Origin: new URL(baseURL ?? "http://localhost:3000").origin },
      maxRedirects: 0,
    });
    expect(res.status()).toBe(303);
    expect(res.headers()["location"]).toMatch(/\/signup\?error=signup_closed$/);
    await page.goto("/signup?error=signup_closed");
    await expect(page.locator("main [role=alert]")).toContainText("Sign-up is closed for now, so no account was made.");
  });
});

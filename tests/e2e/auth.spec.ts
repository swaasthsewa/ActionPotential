import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, signIn, signUp, test } from "./fixtures.ts";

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

test("a page that needs a session sends a signed-out visitor to sign-in", async ({ page }) => {
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/signin/);
});

test("the sign-in and sign-up pages have no email-link option", async ({ page }) => {
  for (const path of ["/signin", "/signup"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("input[type=password]")).toHaveCount(1);
    await expect(page.getByText(/magic link|one-time code/i)).toHaveCount(0);
  }
});

test("sign-in and sign-up fit the viewport and pass axe in every theme", async ({ page }) => {
  for (const path of ["/signin", "/signup"]) {
    await page.goto(path);
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);
  }
  await page.goto("/signin?error=credentials");
  await expect(page.locator("main [role=alert]")).toBeVisible();
  await expectNoHorizontalScroll(page);
});

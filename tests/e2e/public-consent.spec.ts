import { createBoothEvent, expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, submitVisitorForm, test } from "./fixtures.ts";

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

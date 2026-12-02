// Task 16.2: a staff member who opens an owner page sees the refusal on that page, not a redirect with a hidden error
// (CR1-R13.1, AC-R35.2); an unknown path shows the not-found page (CR1-R13.2). Needs DEMO_ENABLED=true for the staff persona.
import { randomBytes } from "node:crypto";
import { expect, test } from "./fixtures.ts";
import { open, persona } from "./demo-helpers.ts";

const REFUSAL = "Only the owner can open this page. Ask the owner if you need it.";

test("as booth staff, every owner page shows the owner-only refusal with a way back to Today", async ({ page }) => {
  await persona(page, "Booth staff");
  for (const path of ["/consent", "/admin", "/events/new"]) {
    await open(page, path);
    await expect(page, `${path} is not redirected`).toHaveURL((u) => u.pathname === path && !u.search.includes("error"));
    await expect(page.locator("main [role=alert]")).toHaveText(REFUSAL);
    await expect(page.locator("main form")).toHaveCount(0);
  }
  // /settings moved to /admin (CR1-R51.1): it redirects there, and staff see the same refusal.
  await open(page, "/settings");
  await expect(page).toHaveURL((u) => u.pathname === "/admin" && u.searchParams.get("tab") === "workspace");
  await expect(page.locator("main [role=alert]")).toHaveText(REFUSAL);
  await expect(page.locator("main form")).toHaveCount(0);
  // Nothing from the owner page leaks: no ledger, no settings fields.
  await open(page, "/consent");
  await expect(page.getByLabel("Public signing key in PEM format")).toHaveCount(0);
  await page.locator("main").getByRole("link", { name: "Go to Today" }).click();
  await page.waitForURL((u) => u.pathname === "/");
});

test("as booth staff, a direct post to an owner action comes back to the page with the refusal", async ({ page }) => {
  await persona(page, "Booth staff");
  const origin = new URL(page.url()).origin;
  const res = await page.request.post("/api/settings", { form: { name: "Sneaky" }, headers: { origin }, maxRedirects: 0 });
  expect(res.status()).toBe(303);
  expect(res.headers()["location"]).toBe("/admin");
  const ev = await page.request.post("/api/events", { form: { name: "Sneaky event", kind: "trade_show" }, headers: { origin }, maxRedirects: 0 });
  expect(ev.status()).toBe(303);
  expect(ev.headers()["location"]).toBe("/events/new");
  await open(page, "/events/new");
  await expect(page.locator("main [role=alert]")).toHaveText(REFUSAL);
});

test("the owner still opens the owner pages", async ({ page }) => {
  await persona(page, "Owner");
  for (const path of ["/consent", "/admin", "/events/new"]) {
    await open(page, path);
    await expect(page.getByText(REFUSAL)).toHaveCount(0);
  }
});

test("an unknown path shows the not-found page with links to Today and the demo", async ({ page }) => {
  // Signed out, every path that is not public goes to sign-in first (the edge guard does not reveal which routes exist).
  await persona(page, "Owner");
  const res = await page.goto(`/no-such-page-${randomBytes(4).toString("hex")}`);
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  await expect(page.locator("main")).toContainText("This page does not exist.");
  await expect(page.locator("main").getByRole("link", { name: "Go to Today" })).toHaveAttribute("href", "/");
  await expect(page.locator("main").getByRole("link", { name: "Try the demo" })).toHaveAttribute("href", "/demo");
});

test("public pages never show the signed-in loading text", async ({ page }) => {
  for (const path of ["/demo", "/docs", "/c/e/not-a-real-token", "/c/r/not-a-real-token"]) {
    await page.goto(path);
    await expect(page.getByText("Loading Today")).toHaveCount(0);
  }
});

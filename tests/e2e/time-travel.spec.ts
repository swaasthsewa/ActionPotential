// Time travel in a demo copy (CR-02 W2-K4): CR2-R31.1, CR2-R31.2, CR2-P11 (the Postgres half is
// tests/unit/demo-clock-pg.test.ts). The pills "+14 days", "+30 days" and "Reset" are on /demo inside a copy (and, once Z0
// mounts them, in the Judge Mode panel). A reminder due in 10 days is overdue on Today after +14 days; Suresh Kulkarni's deal is
// on Revival after +30 days; Reset brings both back. CR2-R31.3 (W5-02): Today's "Review revival queue (n)" and /revival list the
// same n, before and after +30 days. A real workspace's post is refused with fixed words and changes nothing.
// Runs in each viewport project (desktop-1440, mobile-360, narrow-320) with axe in every theme. Needs DEMO_ENABLED=true.
// Written in Wave 2 and not run by the zone (owner rule: local e2e runs only at the end of a wave, by Z0).
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newOwner, test } from "./fixtures.ts";
import { open, persona, settled } from "./demo-helpers.ts";

test.describe.configure({ timeout: 120_000 });

const pills = (page: Page) => page.getByRole("region", { name: "Time travel" }).getByRole("group", { name: "Time travel" });

async function press(page: Page, label: "+14 days" | "+30 days" | "Reset"): Promise<void> {
  await open(page, "/demo");
  await pills(page).getByRole("button", { name: label, exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/demo" && u.searchParams.has("clock"));
  await settled(page);
}

/** Adds a reminder for Priya Nair through the reminder route, due `days` after the copy's today; returns its note. */
async function reminderInDays(page: Page, days: number): Promise<string> {
  await open(page, "/people");
  await page.getByRole("link", { name: "Priya Nair" }).first().click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  const personId = new URL(page.url()).pathname.split("/").pop() ?? "";
  const today = (await page.getByRole("region", { name: /^Add a reminder/ }).getByLabel("Due on").getAttribute("min")) ?? "";
  expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const due = new Date(`${today}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + days);
  const note = `Time travel check ${Math.random().toString(36).slice(2, 8)}`;
  const res = await page.request.post("/api/reminders", {
    form: { personId, dueOn: due.toISOString().slice(0, 10), kind: "call", note, back: `/people/${personId}` },
    headers: { Origin: new URL(page.url()).origin },
    maxRedirects: 0,
  });
  expect(res.status()).toBe(303);
  return note;
}

test("the pills move the copy's clock: a reminder due in 10 days is overdue after +14, and Reset brings it back", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/demo");
  const group = pills(page);
  for (const label of ["+14 days", "+30 days", "Reset"]) await expect(group.getByRole("button", { name: label, exact: true })).toBeVisible();
  await expect(group.getByRole("status")).toHaveText("The demo clock is at today.");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  const note = await reminderInDays(page, 10);
  await open(page, "/");
  await expect(page.locator("li[data-reminder]").filter({ hasText: note })).toHaveCount(0);

  await press(page, "+14 days");
  await expect(pills(page).getByRole("status")).toHaveText("The demo clock is 14 days ahead.");
  await open(page, "/");
  const item = page.locator("li[data-reminder]").filter({ hasText: note });
  await expect(item).toContainText("Overdue since");

  await press(page, "Reset");
  await expect(pills(page).getByRole("status")).toHaveText("The demo clock is at today.");
  await open(page, "/");
  await expect(page.locator("li[data-reminder]").filter({ hasText: note })).toHaveCount(0);
});

test("after +30 days Suresh Kulkarni's quoted deal has gone quiet and is on Revival", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/revival");
  await expect(page.locator("li.autopsy-card").filter({ hasText: "Kabir Mehta" })).toHaveCount(1);
  await expect(page.locator("li.autopsy-card").filter({ hasText: "Suresh Kulkarni" })).toHaveCount(0);
  await press(page, "+30 days");
  await expect(pills(page).getByRole("status")).toHaveText("The demo clock is 30 days ahead.");
  await open(page, "/revival");
  await expect(page.locator("li.autopsy-card").filter({ hasText: "Suresh Kulkarni" })).toHaveCount(1);
  await expectNoHorizontalScroll(page);
  await press(page, "Reset");
});

/** Reads n from Today's "Review revival queue (n)", checks the h1 sentence says the same n, and that /revival lists n deals. */
async function todayMatchesRevival(page: Page): Promise<number> {
  await open(page, "/");
  const button = page.getByRole("link", { name: /^Review revival queue \(\d+\)$/ });
  await expect(button).toHaveAttribute("href", "/revival");
  const n = Number(/\((\d+)\)$/.exec((await button.textContent()) ?? "")?.[1] ?? NaN);
  expect(Number.isInteger(n)).toBe(true);
  const sentence = page.locator(".today-title .today-sentence");
  if (n > 0) await expect(sentence).toContainText(`${n} stalled ${n === 1 ? "deal is" : "deals are"} worth reviving`);
  else await expect(sentence).not.toContainText("worth reviving");
  await button.click();
  await page.waitForURL((u) => u.pathname === "/revival");
  await settled(page);
  await expect(page.locator("li.autopsy-card")).toHaveCount(n);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(n === 0 ? "No stalled deals are worth reviving right now" : `${n} stalled ${n === 1 ? "deal is" : "deals are"} worth reviving`);
  return n;
}

test("CR2-R31.3 (W5-02): Today's revival queue count is the number of deals /revival lists, before and after +30 days", async ({ page }) => {
  await persona(page, "Owner");
  const before = await todayMatchesRevival(page);
  expect(before).toBeGreaterThan(0);
  await press(page, "+30 days");
  await expect(pills(page).getByRole("status")).toHaveText("The demo clock is 30 days ahead.");
  const after = await todayMatchesRevival(page);
  expect(after).toBeGreaterThan(before);
  await press(page, "Reset");
});

test("the clock stops at 120 days ahead with fixed words, and works with the App's scripts blocked", async ({ page, context }) => {
  await persona(page, "Owner");
  for (let i = 0; i < 4; i++) await press(page, "+30 days");
  await expect(pills(page).getByRole("status")).toHaveText("The demo clock is 120 days ahead.");
  await open(page, "/demo");
  await pills(page).getByRole("button", { name: "+14 days", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/demo" && u.searchParams.get("clock_error") === "too_far");
  await expect(pills(page).getByRole("status")).toHaveText("The demo clock can run at most 120 days ahead. Nothing was changed. Press Reset to start again from today.");
  await context.route(/\/_next\/static\/.*\.js$/, (r) => r.abort());
  await page.reload();
  await pills(page).getByRole("button", { name: "Reset", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/demo" && u.searchParams.get("clock") === "0");
  await expect(pills(page).getByRole("status")).toHaveText("The demo clock is at today.");
});

test("CR2-P11: outside a demo copy the pills are not offered and a direct post is refused with fixed words", async ({ page }) => {
  await newOwner(page);
  await open(page, "/demo");
  await expect(page.getByRole("region", { name: "Time travel" })).toHaveCount(0);
  const res = await page.request.post("/api/demo/clock", { form: { move: "plus_30", back: "/" }, headers: { Origin: new URL(page.url()).origin }, maxRedirects: 0 });
  expect(res.status()).toBe(403);
  expect(await res.text()).toBe("Time travel works only in a demo copy. Nothing was changed. Open the demo and pick a role to try it.");
  // A post from another site is refused before anything is read.
  const cross = await page.request.post("/api/demo/clock", { form: { move: "plus_30" }, headers: { Origin: "https://evil.example.com" }, maxRedirects: 0 });
  expect(cross.status()).toBe(403);
});

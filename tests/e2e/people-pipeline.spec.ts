// People, Person and Pipeline_Board (task 23.3): AC-R9.1, AC-R9.3, AC-R9.4a, AC-R46.5, AC-R46.6, AC-R35.1.
// A Demo_Copy (owner persona) holds the stalled deal (Kabir Mehta, negotiating) and Priya Nair, saved from her card at an earlier
// expo; the sample mailbox adds more people with their mail threads (Kabir's and Priya's join them), so the Timeline has imported
// items with Evidence.
import { expect, test } from "./fixtures.ts";
import { demoImport, open, persona, settled } from "./demo-helpers.ts";

test.describe.configure({ timeout: 150_000 });

const cards = (page: import("@playwright/test").Page) => page.locator("main li.app-card");

test("the people list shows each person with organisation, stage, next action and consent, and search narrows it", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/people");
  await expect(page.locator(".app-lede")).toHaveText("2 people in your pipeline");
  const kabir = cards(page).filter({ hasText: "Kabir Mehta" });
  await expect(kabir.getByRole("link", { name: "Kabir Mehta" })).toHaveAttribute("href", /^\/people\/[0-9a-f-]{36}$/);
  await expect(kabir).toContainText("Mehta Stationers");
  await expect(kabir).toContainText("Stage: Negotiating");
  await expect(kabir).toContainText(/Last contact: \d{4}-\d{2}-\d{2}/);
  await expect(kabir).toContainText(/Next: .+\. .+/);
  await expect(kabir.locator(".app-status")).toHaveText("Agreed to follow-ups");

  await demoImport(page, "mailbox");
  await open(page, "/people");
  await expect(page.locator(".app-lede")).toHaveText(/^\d+ people in your pipeline$/);
  const search = page.getByRole("search");
  await search.getByLabel("Search by name, organisation, event or tag").fill("Sunita");
  await search.getByRole("button", { name: "Search" }).click();
  await page.waitForURL(/\/people\?q=Sunita/);
  await settled(page);
  await expect(page.locator(".app-lede")).toHaveText("1 match");
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toContainText("Sunita Verma");

  await open(page, "/people?q=Mehta%20Stationers");
  await expect(cards(page).filter({ hasText: "Kabir Mehta" }).first()).toBeVisible();

  await open(page, "/people?q=nobody-by-this-name");
  await expect(page.locator(".app-lede")).toHaveText("No one matches that search");
  await expect(page.getByRole("link", { name: "See everyone" })).toHaveAttribute("href", "/people");
});

test("a person's Timeline lists every item newest first, each with its Evidence", async ({ page }) => {
  await persona(page, "Owner");
  await demoImport(page, "mailbox");
  await open(page, "/people?q=Sunita");
  await cards(page).getByRole("link", { name: "Sunita Verma" }).click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  await settled(page);
  await expect(page.getByRole("heading", { level: 1, name: "Sunita Verma" })).toBeVisible();
  // The seed thread has six mails, alternating: three from her and three from the owner.
  await expect(page.locator(".app-lede")).toHaveText("6 items across your sources");
  const items = page.locator("main ol.app-list > li");
  await expect(items).toHaveCount(6);
  await expect(items.filter({ hasText: "Email, from them" })).toHaveCount(3);
  await expect(items.filter({ hasText: "Email, from you" })).toHaveCount(3);
  const dates = await items.getByRole("heading", { level: 2 }).allInnerTexts();
  expect([...dates].sort().reverse()).toEqual(dates);

  for (const it of await items.all()) {
    await it.getByText("Evidence", { exact: true }).click();
    await expect(it.locator("details")).toContainText("Mail thread");
    await expect(it.locator("details blockquote")).toContainText("Subject:");
  }
  await expect(page.getByRole("link", { name: "Back to your people" })).toHaveAttribute("href", "/people");

  // An unknown person is a not-found page, not someone else's data.
  await page.goto("/people/00000000-0000-4000-8000-000000000000");
  await expect(page.getByText("This page could not be found.")).toBeVisible();
});

test("the Pipeline_Board groups people by stage, each with a next action and its reason", async ({ page }) => {
  await persona(page, "Owner");
  await demoImport(page, "mailbox");
  await open(page, "/pipeline");
  const stages = page.locator("main section h2");
  await expect(stages).toHaveText([/^New \(\d+\)$/, /^Contacted \(\d+\)$/, /^Quoted \(\d+\)$/, /^Negotiating \(\d+\)$/, /^No open deal \(\d+\)$/]);
  const negotiating = page.getByRole("region", { name: /^Negotiating/ });
  await expect(negotiating.getByRole("heading", { level: 2 })).toHaveText("Negotiating (1)");
  await expect(negotiating.locator("li.app-card")).toHaveCount(1);
  await expect(negotiating.locator("li.app-card")).toContainText("Kabir Mehta");
  const noDeal = page.getByRole("region", { name: /^No open deal/ });
  await expect(noDeal.locator("li.app-card").filter({ hasText: "Sunita Verma" })).toHaveCount(1);
  // Every card names its next action and the reason (AC-R9.3, AC-R46.6).
  for (const c of await page.locator("main li.app-card").all()) await expect(c).toContainText(/Next: [^.]+\. \S+/);
  // The counts add up to the people list.
  const total = (await stages.allInnerTexts()).reduce((n, t) => n + Number(/\((\d+)\)$/.exec(t)?.[1] ?? 0), 0);
  await open(page, "/people");
  await expect(page.locator(".app-lede")).toHaveText(`${total} people in your pipeline`);
});

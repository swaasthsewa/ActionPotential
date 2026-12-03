// People, Person and Pipeline_Board (task 23.3): AC-R9.1, AC-R9.3, AC-R9.4a, AC-R46.5, AC-R46.6, AC-R35.1; CR2-R10.1 (W1-C1).
// A Demo_Copy (owner persona) holds the stalled deal (Kabir Mehta, negotiating) and Priya Nair, saved from her card at an earlier
// expo; the sample mailbox adds more people with their mail threads (Kabir's and Priya's join them), so the Timeline has imported
// items with Evidence.
import { expect, test } from "./fixtures.ts";
import { captureAndRead, demoImport, open, openExpoEvent, persona, settled } from "./demo-helpers.ts";

test.describe.configure({ timeout: 150_000 });

const cards = (page: import("@playwright/test").Page) => page.locator("main li.app-card");

test("the people list shows each person with organisation, stage, next action and consent, and search narrows it", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/people");
  // Kabir Mehta and Priya Nair, plus the five dashboard cases (CR1-R49.1; tests/unit/demo-seed-cases-pg.test.ts).
  await expect(page.locator(".app-lede")).toHaveText("7 people in your pipeline");
  const kabir = cards(page).filter({ hasText: "Kabir Mehta" });
  await expect(kabir.getByRole("link", { name: "Kabir Mehta" })).toHaveAttribute("href", /^\/people\/[0-9a-f-]{36}$/);
  await expect(kabir).toContainText("Mehta Stationers");
  await expect(kabir).toContainText("Stage: Negotiating");
  await expect(kabir).toContainText(/Last contact: \d{4}-\d{2}-\d{2}/);
  await expect(kabir).toContainText(/Next: .+\. .+/);
  await expect(kabir.locator(".app-status")).toHaveText("Agreed to follow-ups");
  // CR2-R10.1: /people names stages with the board's words (Rohan Mehta's deal is new, the board's New or Expo capture).
  await expect(cards(page).filter({ hasText: "Rohan Mehta" })).toContainText("Stage: New or Expo capture");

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
  await expect(page.getByText("This page does not exist.")).toBeVisible();
});

// CR-01 task 22.2 replaced the per-stage list with the Kanban board of D2 (OD-R = A): one card per deal in the columns New or
// Expo capture, Talked, Quoted (quoted and negotiating), Quiet or Revival (stalled open deals) and Won (CR2-R10.1). So Kabir's
// stalled negotiating deal is now in Quiet or Revival, and people with no deal (Sunita Verma from the mailbox) are on /people
// only. The full board is tested in tests/e2e/pipeline-board.spec.ts.
test("the Pipeline_Board groups deals into the D2 columns, each card with a next action and its reason", async ({ page }) => {
  await persona(page, "Owner");
  await demoImport(page, "mailbox");
  await open(page, "/pipeline");
  const board = page.locator("[data-board]");
  const stages = board.getByRole("heading", { level: 2 });
  await expect(stages).toHaveText([/^New or Expo capture \(\d+\)$/, /^Talked \(\d+\)$/, /^Quoted \(\d+\)$/, /^Quiet or Revival \(\d+\)$/, /^Won \(\d+\)$/]);
  const quiet = board.getByRole("region", { name: /^Quiet or Revival/ });
  await expect(quiet.locator("li.deal-card").filter({ hasText: "Kabir Mehta" })).toHaveCount(1);
  // Negotiating shows as its own label on the board too (CR2-R10.1), as it does on /people.
  await expect(quiet.locator("li.deal-card").filter({ hasText: "Kabir Mehta" }).locator("[data-stage-badge]")).toHaveText("Stage: Negotiating");
  await expect(board.locator("li.deal-card").filter({ hasText: "Sunita Verma" })).toHaveCount(0);
  // Every card names its next action and the reason (AC-R9.3, AC-R46.6).
  for (const c of await board.locator("li.deal-card").all()) await expect(c).toContainText(/Next: [^.]+\. \S+/);
  // The column counts add up to the cards on the board.
  const total = (await stages.allInnerTexts()).reduce((n, t) => n + Number(/\((\d+)\)$/.exec(t)?.[1] ?? 0), 0);
  await expect(board.locator("li.deal-card")).toHaveCount(total);
});

// CR1-R7.1 (parked from phase A): a captured or imported person shows their organisation on /people and on /people/<id>.
test("a person captured from a card, at a booth or in an import shows their organisation on /people and their own page", async ({ page }) => {
  await persona(page, "Owner");
  /** Finds the person on /people by name, checks the organisation on the card, then on their page. */
  async function showsOrganisation(name: string, organisation: string): Promise<void> {
    await open(page, `/people?q=${encodeURIComponent(name)}`);
    const card = cards(page).filter({ hasText: name });
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(organisation);
    await card.getByRole("link", { name }).click();
    await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
    await settled(page);
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(page.locator("main")).toContainText(organisation);
  }
  // Captured in Expo Mode: the Vision Simulator reads card 0 as Kavya Reddy of Reddy International School (card-review.spec.ts).
  const eventPath = await openExpoEvent(page);
  await captureAndRead(page, eventPath, { card: 0 });
  await showsOrganisation("Kavya Reddy", "Reddy International School");
  // Signed up on the booth's Visitor_Form (a seed case, written through the PersonWriter).
  await showsOrganisation("Rohan Mehta", "Apex Engineering");
  // Imported: the sample chat's counterpart names her school in her own message.
  await demoImport(page, "chat");
  await showsOrganisation("Meera Kapoor", "Kapoor Public School");
});

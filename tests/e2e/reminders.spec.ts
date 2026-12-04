// Reminders on Today, the person page form, calendar files and the morning brief settings (CR-02 W2-D2, W2-D3, W2-D4;
// CR2-R21.1 to CR2-R21.3). Runs in each viewport project (desktop-1440, mobile-360, narrow-320) with axe in every theme.
// Needs DEMO_ENABLED=true (playwright.config.ts). Depends on two mounts made by other zones from ZD's requests: the
// ReminderForm on /people/[id] (ZC) and MorningBriefSettings in the /admin Integrations tab (ZJ).
// Written in Wave 2 and not run by the zone (owner rule: local e2e runs only at the end of a wave, by Z0).
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test, withoutAppScript } from "./fixtures.ts";
import { open, persona, SAMPLE_REMINDERS, settled } from "./demo-helpers.ts";

const KABIR = "Kabir Mehta";

/** Opens Kabir's person page from /people and returns his id. */
async function kabirPage(page: Page): Promise<string> {
  await open(page, "/people");
  await page.getByRole("link", { name: KABIR }).first().click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  await settled(page);
  return new URL(page.url()).pathname.split("/").pop() ?? "";
}

/** Adds a reminder through the route the form posts to (same origin), due on the workspace's today unless `dueOn` is given. */
async function addReminder(page: Page, personId: string, fields: { kind: string; note?: string; dueOn?: string }): Promise<void> {
  const origin = new URL(page.url()).origin;
  let dueOn = fields.dueOn;
  if (!dueOn) {
    await open(page, `/people/${personId}`);
    dueOn = (await page.getByLabel("Due on").getAttribute("min")) ?? "";
  }
  const res = await page.request.post("/api/reminders", {
    form: { personId, dueOn, kind: fields.kind, note: fields.note ?? "", back: `/people/${personId}` },
    headers: { Origin: origin },
    maxRedirects: 0,
  });
  expect(res.status()).toBe(303);
  expect(res.headers().location).toContain("done=reminder_added");
}

const remindersCard = (page: Page) => page.getByRole("region", { name: "Reminders due" });

test("a fresh owner copy shows the sample reminders on Today, the overdue one first, with nothing made by the judge (CR2-R31.4)", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/");
  const [overdue, tomorrow] = SAMPLE_REMINDERS;
  if (!overdue || !tomorrow) throw new Error("the seed holds two sample reminders");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`${SAMPLE_REMINDERS.length} reminders are due this week`);
  const card = remindersCard(page);
  await expect(card).toContainText("1 reminder is due, 1 overdue.");
  await expect(card.locator("li[data-reminder]")).toHaveCount(SAMPLE_REMINDERS.length);

  // Overdue by 2 days: Suresh Kulkarni, who agreed to a follow-up by email, with Done and Snooze.
  const late = card.locator("li[data-reminder][data-overdue=true]");
  await expect(late).toHaveCount(1);
  await expect(late.getByRole("link", { name: overdue.person, exact: true })).toHaveAttribute("href", /^\/people\/[0-9a-f-]{36}$/);
  await expect(late).toContainText("Follow up");
  await expect(late).toContainText(/Overdue since \d{1,2} [A-Z][a-z]{2} \d{4}/);
  await expect(late).toContainText(overdue.note);
  for (const name of [`Done: Follow up with ${overdue.person}`, `Snooze 1 day: Follow up with ${overdue.person}`]) await expect(late.getByRole("button", { name })).toBeVisible();

  // Due tomorrow: coming up this week, with its calendar file.
  const next = card.locator("li[data-reminder]").filter({ has: page.getByRole("link", { name: tomorrow.person, exact: true }) });
  await expect(next).toContainText("Call");
  await expect(next).toContainText("Due tomorrow");
  await expect(next.getByRole("link", { name: `Add to calendar: Call ${tomorrow.person}` })).toHaveAttribute("href", /^\/api\/reminders\/[0-9a-f-]{36}\/ics$/);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

test("the person page form adds a reminder; Today lists it with Done and Snooze; Snooze 1 day hides it", async ({ page }) => {
  await persona(page, "Owner");
  const id = await kabirPage(page);
  const form = page.getByRole("region", { name: /^Add a reminder/ });
  await expect(form).toBeVisible();
  const due = form.getByLabel("Due on");
  const today = (await due.getAttribute("min")) ?? "";
  expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await due.fill(today);
  await form.getByLabel("Kind").selectOption("call");
  await form.getByLabel("Note (optional)").fill("Ask about the Diwali order");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await form.getByRole("button", { name: "Add reminder" }).click();
  await page.waitForURL((u) => u.pathname === `/people/${id}` && u.searchParams.get("done") === "reminder_added");
  await settled(page);
  await expect(page.getByRole("region", { name: /^Add a reminder/ }).getByRole("status")).toHaveText("Reminder added. It shows on Today on its day.");

  await open(page, "/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/\d+ reminders? (is|are) due this week/);
  const card = remindersCard(page);
  const item = card.locator("li[data-reminder]").filter({ hasText: "Ask about the Diwali order" });
  await expect(item.getByRole("link", { name: KABIR, exact: true })).toHaveAttribute("href", `/people/${id}`);
  await expect(item).toContainText("Call");
  await expect(item).toContainText("Due today");
  for (const name of [`Done: Call ${KABIR}`, `Snooze 1 day: Call ${KABIR}`, `Snooze 3 days: Call ${KABIR}`]) await expect(item.getByRole("button", { name })).toBeVisible();
  await expect(item.getByText(`Pick a date: Call ${KABIR}`)).toBeVisible();
  await expect(item.getByRole("link", { name: `Add to calendar: Call ${KABIR}` })).toHaveAttribute("href", /^\/api\/reminders\/[0-9a-f-]{36}\/ics$/);
  await expect(card.getByRole("link", { name: "Download the next 7 days as a calendar file" })).toHaveAttribute("href", "/api/reminders/week.ics");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  await item.getByRole("button", { name: `Snooze 1 day: Call ${KABIR}` }).click();
  await page.waitForURL((u) => u.pathname === "/" && u.searchParams.get("done") === "reminder_snoozed");
  await settled(page);
  await expect(page.getByRole("status").filter({ hasText: "Reminder snoozed." })).toBeVisible();
  await expect(page.locator("li[data-reminder]").filter({ hasText: "Ask about the Diwali order" })).toHaveCount(0);
});

test("Snooze to a chosen date and Done, with the App's scripts blocked (plain form posts)", async ({ page, context }) => {
  await persona(page, "Owner");
  const id = await kabirPage(page);
  await addReminder(page, id, { kind: "meeting", note: "Bring the catalogue" });
  await addReminder(page, id, { kind: "follow_up", note: "Send the revised quote" });
  await withoutAppScript(context);
  await open(page, "/");
  const card = remindersCard(page);

  const meeting = card.locator("li[data-reminder]").filter({ hasText: "Bring the catalogue" });
  await meeting.getByText(`Pick a date: Meeting with ${KABIR}`).click();
  const until = meeting.getByLabel("Snooze until");
  await expect(until).toBeVisible();
  const min = (await until.getAttribute("min")) ?? "";
  await until.fill(min);
  await expectNoAxeViolationsInAllThemes(page);
  await meeting.getByRole("button", { name: `Snooze: Meeting with ${KABIR}` }).click();
  await page.waitForURL((u) => u.searchParams.get("done") === "reminder_snoozed");
  await expect(page.locator("li[data-reminder]").filter({ hasText: "Bring the catalogue" })).toHaveCount(0);

  const follow = remindersCard(page).locator("li[data-reminder]").filter({ hasText: "Send the revised quote" });
  await follow.getByRole("button", { name: `Done: Follow up with ${KABIR}` }).click();
  await page.waitForURL((u) => u.searchParams.get("done") === "reminder_done");
  await expect(page.getByRole("status").filter({ hasText: "Reminder marked done." })).toBeVisible();
  await expect(page.locator("li[data-reminder]").filter({ hasText: "Send the revised quote" })).toHaveCount(0);
  await expectNoHorizontalScroll(page);
});

test("a refused reminder says why in fixed words, and a post from another site is refused", async ({ page }) => {
  await persona(page, "Owner");
  const id = await kabirPage(page);
  const origin = new URL(page.url()).origin;
  const past = await page.request.post("/api/reminders", { form: { personId: id, dueOn: "2020-01-01", kind: "call", back: `/people/${id}` }, headers: { Origin: origin }, maxRedirects: 0 });
  expect(past.status()).toBe(303);
  expect(past.headers().location).toBe(`/people/${id}?error=reminder_date_past#add-reminder`);
  await page.goto(past.headers().location ?? "/");
  await settled(page);
  await expect(page.getByRole("region", { name: /^Add a reminder/ }).getByRole("alert")).toHaveText("Choose today or a later date.");
  const foreign = await page.request.post("/api/reminders", { form: { personId: id, dueOn: "2030-01-01", kind: "call" }, headers: { Origin: "https://evil.example.com" }, maxRedirects: 0 });
  expect(foreign.status()).toBe(403);
});

test("calendar files: valid RFC 5545 for one reminder and the week, first names and notes only, signed in only (CR2-R21.2)", async ({ page, browser }) => {
  await persona(page, "Owner");
  const id = await kabirPage(page);
  await addReminder(page, id, { kind: "call", note: "Ring +91 99999 01234 or write to kabir.e2e@example.com; bring samples, 40 boxes" });
  await open(page, "/");
  const item = remindersCard(page).locator("li[data-reminder]").filter({ hasText: "bring samples" });
  const href = (await item.getByRole("link", { name: `Add to calendar: Call ${KABIR}` }).getAttribute("href")) ?? "";

  for (const path of [href, "/api/reminders/week.ics"]) {
    const res = await page.request.get(path);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("text/calendar");
    expect(res.headers()["content-disposition"]).toMatch(/^attachment; filename="[a-z-]+\.ics"$/);
    const body = await res.text();
    expect(body.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(body.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(/\r(?!\n)|(?<!\r)\n/.test(body)).toBe(false);
    for (const line of body.slice(0, -2).split("\r\n")) expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    const unfolded = body.replace(/\r\n[ \t]/g, "");
    expect(unfolded).toContain("SUMMARY:Call Kabir\r\n");
    expect(unfolded).toMatch(/DTSTART;VALUE=DATE:\d{8}\r\n/);
    expect(unfolded).toMatch(/UID:[0-9a-f-]{36}@[^\r]+\r\n/);
    expect(unfolded).toContain("[removed]");
    expect(unfolded).toContain("bring samples\\, 40 boxes");
    expect(body).not.toContain("Mehta");
    expect(body).not.toContain("99999");
    expect(body).not.toContain("kabir.e2e");
  }
  // Signed out: no file, the sign-in page instead.
  const anon = await browser.newContext();
  const res = await anon.request.get("/api/reminders/week.ics", { maxRedirects: 0 });
  expect(res.status()).toBe(303);
  expect(res.headers().location).toMatch(/\/signin/);
  await anon.close();
});

test("morning brief settings on /admin: off by default, refuses private and non-https addresses, shows the host only (CR2-R21.3)", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/admin?tab=integrations");
  const brief = page.getByRole("region", { name: "Morning brief" });
  await expect(brief).toContainText("Off. Nothing is posted.");
  await expect(brief).toContainText("No webhook saved yet");
  await expect(brief).toContainText("never includes a phone number, an email, a note or a deal");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  const save = async (url: string, on: boolean) => {
    const b = page.getByRole("region", { name: "Morning brief" });
    await b.getByLabel("Webhook address").fill(url);
    const box = b.getByLabel("Post a morning brief every day");
    if (on) await box.check();
    else await box.uncheck();
    await b.getByLabel("Slack").check();
    await b.getByLabel(/^Time/).fill("08:30");
    await b.getByRole("button", { name: "Save morning brief" }).click();
    await page.waitForURL((u) => u.pathname === "/admin" && (u.searchParams.has("brief") || u.searchParams.has("brief_error")));
    await settled(page);
  };
  await save("http://hooks.example.com/services/e2e", true);
  await expect(page.getByRole("region", { name: "Morning brief" }).getByRole("alert")).toHaveText("The webhook address must start with https://.");
  await save("https://127.0.0.1/hook", true);
  await expect(page.getByRole("region", { name: "Morning brief" }).getByRole("alert")).toContainText("private, local or reserved network");
  await save("https://localhost/hook", true);
  await expect(page.getByRole("region", { name: "Morning brief" }).getByRole("alert")).toContainText("local or private name");
  await save("", true);
  await expect(page.getByRole("region", { name: "Morning brief" }).getByRole("alert")).toHaveText("Add a webhook address to turn the morning brief on.");

  // Saved while off (so nothing is ever posted from the test): the page names the host and never shows the address again.
  await save("https://203.0.114.10/hooks/e2e-only-path?token=e2e", false);
  const saved = page.getByRole("region", { name: "Morning brief" });
  await expect(saved.getByRole("status")).toHaveText("Morning brief saved. It is off, so nothing is posted.");
  await expect(saved).toContainText("Posting to 203.0.114.10");
  await expect(saved.getByLabel("Webhook address")).toHaveValue("");
  expect(await page.content()).not.toContain("e2e-only-path");
  await saved.getByRole("button", { name: "Remove the webhook" }).click();
  await page.waitForURL((u) => u.searchParams.get("brief") === "removed");
  await settled(page);
  await expect(page.getByRole("region", { name: "Morning brief" })).toContainText("No webhook saved yet");
});

test("a staff member cannot change the morning brief", async ({ page }) => {
  await persona(page, "Booth staff");
  const res = await page.request.post("/api/reminders/brief", {
    form: { enabled: "on", url: "https://203.0.114.10/hooks/e2e", format: "slack", time: "08:30" },
    headers: { Origin: new URL(page.url()).origin },
    maxRedirects: 0,
  });
  expect(res.status()).toBe(303);
  expect(res.headers().location).toBe("/admin?tab=integrations&brief_error=owner_only#morning-brief");
});

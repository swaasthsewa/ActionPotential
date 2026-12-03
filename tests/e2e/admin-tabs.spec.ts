// The /admin Integrations, AI usage, Data and privacy and Audit log tabs (CR-01 tasks 52.3 and 52.4): CR1-R51.2, CR1-R51.3,
// CR-U07, original task 34 (AC-R14.4a, AC-R14.4b), CR1-R42.4, AC-R33.9.
//   As the owner of a demo copy: open each tab; create an MCP key (shown once, copyable) and revoke it, and see the revoked
//   status; the audit log shows rows and the action filter narrows them; the privacy tab lists the retention table; axe in every
//   theme; no horizontal scroll at 320 px.
//   As the owner of a real workspace: find a visitor in "Export a person", and complete their erasure request from the tab.
//   CR-02 W2-J6 (CR2-R30.3, CR2-R30.4): the Business details tab adds and removes the business's own phones, emails, GSTIN and
//   product codes, with fixed words for a bad value and audit rows; the MCP key is shown only inside the Integrations tab: a
//   post without the island makes no key and lands on the tab with fixed words, never on a bare page.
// WRITTEN, NOT YET RUN: the lead runs Playwright at the phase gate (the CR-02 additions: Z0, at the end of Wave 2).
import type { Page } from "@playwright/test";
import { createBoothEventAsOwner, expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, submitVisitorForm, test } from "./fixtures.ts";
import { open, persona, settled } from "./demo-helpers.ts";

// A demo copy and four tabs in four themes take longer than the default 30 s.
test.describe.configure({ timeout: 150_000 });

const TABS = [
  { id: "business", heading: "Business details" },
  { id: "integrations", heading: "MCP keys" },
  { id: "ai", heading: "Tokens per day" },
  { id: "privacy", heading: "How long data is kept" },
  { id: "audit", heading: "Every change, masked" },
] as const;

const panel = (page: Page) => page.locator(".admin-panel");

async function openTab(page: Page, id: string, query = ""): Promise<void> {
  await open(page, `/admin?tab=${id}${query}`);
  await expect(panel(page)).toHaveAttribute("data-tab", id);
}

test.describe("/admin tabs as the owner of a demo copy", () => {
  test("each tab opens with its heading, passes axe in every theme and does not scroll sideways at 320 px", async ({ page }) => {
    await persona(page, "Owner");
    for (const t of TABS) {
      await openTab(page, t.id);
      await expect(panel(page).getByRole("heading", { level: 2, name: t.heading })).toBeVisible();
      await expectNoAxeViolationsInAllThemes(page);
      await page.setViewportSize({ width: 320, height: 640 });
      await settled(page);
      await expectNoHorizontalScroll(page);
      await page.setViewportSize({ width: 1280, height: 900 });
    }
  });

  test("Integrations: create a key, see it once in a copyable box, revoke it and see the revoked status", async ({ page, context, baseURL }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(baseURL ?? "http://localhost:3000").origin });
    await persona(page, "Owner");
    await openTab(page, "integrations");
    await expect(panel(page).getByText("How Kiro connects")).toBeVisible();
    await expect(panel(page).getByRole("figure", { name: "Server entry for mcp.json" })).toContainText('"MCP_KEY": "${AP_MCP_KEY}"');
    await expect(panel(page).getByRole("link", { name: "Read the guide to the MCP server and the Kiro Power" })).toHaveAttribute("href", "/docs/mcp-and-power");

    const answered = page.waitForResponse((r) => r.url().endsWith("/api/settings/mcp-key") && r.request().method() === "POST");
    await panel(page).getByRole("button", { name: /^Create (a new )?key$/ }).click();
    expect((await answered).status()).toBe(200);
    const box = panel(page).getByLabel("Key", { exact: true });
    await expect(box).toHaveValue(/^apmcp_[A-Za-z0-9_-]{16,}$/);
    const key = await box.inputValue();
    await panel(page).getByRole("button", { name: "Copy key" }).click();
    await expect(page.locator(".ap-toast-region")).toHaveText("Copied the MCP key");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(key);
    // The key is never in the URL, and a reload shows it no more.
    expect(page.url()).not.toContain(key);

    const active = panel(page).locator('li[data-key-status="active"]');
    await expect(active).toHaveCount(1);
    await expect(active).toContainText("Active");
    await page.reload();
    await settled(page);
    await expect(page.getByText(key)).toHaveCount(0);
    await expect(panel(page).getByLabel("Key", { exact: true })).toHaveCount(0);

    await active.getByRole("button", { name: /^Revoke key [0-9a-f]{8}$/ }).click();
    await page.waitForURL(/\/admin\?tab=integrations&saved=key-revoked$/);
    await expect(panel(page).locator("[role=status]").first()).toContainText("The key is revoked.");
    await expect(panel(page).locator('li[data-key-status="active"]')).toHaveCount(0);
    const revoked = panel(page).locator('li[data-key-status="revoked"]').first();
    await expect(revoked).toContainText("Revoked");
    await expect(revoked.getByRole("button", { name: /Revoke/ })).toHaveCount(0);
  });

  test("CR2-R30.4: a post without the island makes no key and answers on the Integrations tab, never with a page of its own", async ({ page, baseURL }) => {
    await persona(page, "Owner");
    await openTab(page, "integrations");
    const before = await panel(page).locator("li[data-key-status]").count();
    const origin = new URL(baseURL ?? "http://localhost:3000").origin;
    const r = await page.request.post("/api/settings/mcp-key", { headers: { Origin: origin }, maxRedirects: 0 });
    expect(r.status()).toBe(303);
    expect(r.headers()["location"]).toBe("/admin?tab=integrations&error=key-needs-script");
    expect(r.headers()["content-type"] ?? "").not.toContain("text/html");
    await open(page, "/admin?tab=integrations&error=key-needs-script");
    await expect(panel(page).locator("[role=alert]").first()).toContainText("No key was made.");
    await expect(panel(page).locator("li[data-key-status]")).toHaveCount(before);
  });

  test("CR2-R30.3: Business details adds a phone, email, GSTIN and product code, refuses a bad GSTIN, and removes one, each audited", async ({ page }) => {
    await persona(page, "Owner");
    await openTab(page, "business");
    const section = (kind: string) => panel(page).locator(`section[data-own-kind="${kind}"]`);
    const add = async (kind: string, label: string, value: string, saved: RegExp): Promise<void> => {
      await section(kind).getByLabel(label).fill(value);
      await section(kind).getByRole("button", { name: /^Add/ }).click();
      await page.waitForURL(saved);
      await settled(page);
    };
    await add("phone", "Add a phone number", "99999 01007", /tab=business&saved=added$/);
    await expect(section("phone").getByRole("list")).toContainText("+91 99999 01007");
    await add("email", "Add an email address", "Sales.Desk@Example.com", /tab=business&saved=added$/);
    await expect(section("email").getByRole("list")).toContainText("sales.desk@example.com");
    await add("gstin", "Add a GSTIN", "27aaaaa0000a1z5", /tab=business&saved=added$/);
    await expect(section("gstin").getByRole("list")).toContainText("27AAAAA0000A1Z5");
    await add("sku", "Add a product code", "KIT-500", /tab=business&saved=added$/);
    await expect(section("sku").getByRole("list")).toContainText("KIT-500");
    await expect(panel(page).locator("[role=status]").first()).toContainText("Added.");

    // A bad GSTIN and a repeat are refused with fixed words; nothing is added.
    await add("gstin", "Add a GSTIN", "27AAAAA0000", /tab=business&error=bad_gstin$/);
    await expect(panel(page).locator("[role=alert]").first()).toContainText("A GSTIN has 15 characters");
    await add("sku", "Add a product code", "KIT-500", /tab=business&error=duplicate$/);
    await expect(section("sku").getByRole("listitem")).toHaveCount(1);

    await section("phone").getByRole("button", { name: "Remove +91 99999 01007" }).click();
    await page.waitForURL(/tab=business&saved=removed$/);
    await settled(page);
    await expect(section("phone").getByText("No phone number yet.")).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);

    // Each change is in the audit log, without the value.
    await openTab(page, "audit", "&action=own_identifier.");
    const rows = panel(page).locator('table.audit-table tbody tr[data-action^="own_identifier."]');
    await expect(rows).toHaveCount(5);
    await expect(rows.first()).toContainText("Business detail removed");
    await expect(panel(page).locator("table.audit-table")).not.toContainText("01007");
  });

  test("CR2-R30.2: the Workspace tab shows the Go live status of a demo copy, read-only", async ({ page }) => {
    await persona(page, "Owner");
    await openTab(page, "workspace");
    const status = panel(page).locator("section.admin-go-live");
    await expect(status.getByRole("heading", { name: "Go live status" })).toBeVisible();
    await expect(status).toHaveAttribute("data-go-live", "sandbox");
    await expect(status).toContainText("This is a demo copy. It stays in Sandbox mode");
    await expect(status.locator('[data-check="owner_mfa"]')).toContainText("Not available yet");
    await expect(status.locator("form, button, input, textarea, select")).toHaveCount(0);
  });

  test("Audit log: rows are shown, and the action filter narrows them", async ({ page }) => {
    await persona(page, "Owner");
    // Make two known rows first: a key created and revoked.
    await openTab(page, "integrations");
    await panel(page).getByRole("button", { name: /^Create (a new )?key$/ }).click();
    await expect(panel(page).getByLabel("Key", { exact: true })).toHaveValue(/^apmcp_/);
    await page.reload();
    await settled(page);
    await panel(page).locator('li[data-key-status="active"]').getByRole("button", { name: /^Revoke key / }).click();
    await page.waitForURL(/saved=key-revoked/);

    await openTab(page, "audit");
    const rows = panel(page).locator("table.audit-table tbody tr");
    await expect(rows.first()).toBeVisible();
    const all = await rows.count();
    expect(all).toBeGreaterThanOrEqual(2);
    await expect(rows.first()).toHaveAttribute("data-action", "mcp_key.revoke");
    await expect(rows.first()).toContainText("MCP key revoked");
    await expect(rows.first()).toContainText("(owner)");
    await expect(panel(page).getByText(/^Times are in /)).toBeVisible();

    await panel(page).getByLabel("Action").selectOption({ label: "MCP keys" });
    await panel(page).getByRole("button", { name: "Filter" }).click();
    await page.waitForURL(/tab=audit.*action=mcp_key\./);
    await settled(page);
    const filtered = panel(page).locator("table.audit-table tbody tr");
    await expect(filtered).toHaveCount(2);
    for (const code of await filtered.evaluateAll((trs) => trs.map((tr) => tr.getAttribute("data-action")))) expect(code).toMatch(/^mcp_key\./);
    expect(all).toBeGreaterThan(2);
    await expect(panel(page).getByText(/, filtered\./)).toBeVisible();

    // A date range with nothing in it says so, and Clear filters brings every row back.
    await open(page, "/admin?tab=audit&from=2001-01-01&to=2001-01-02");
    await expect(panel(page).getByText("No rows match these filters.")).toBeVisible();
    await panel(page).getByRole("link", { name: "Clear filters" }).click();
    await page.waitForURL(/\/admin\?tab=audit$/);
    await expect(panel(page).locator("table.audit-table tbody tr")).toHaveCount(all);

    // Below 720 px each row stacks as a card, with no sideways scroll.
    await page.setViewportSize({ width: 320, height: 640 });
    await settled(page);
    await expectNoHorizontalScroll(page);
  });

  test("AI usage: 14 days against the budget, and the Simulated note", async ({ page }) => {
    await persona(page, "Owner");
    await openTab(page, "ai");
    await expect(panel(page).getByRole("list", { name: /^Tokens per day, last 14 days/ }).getByRole("listitem")).toHaveCount(14);
    await expect(panel(page).getByText("Daily budget").first()).toBeVisible();
    await expect(panel(page).getByText("Simulated: the Simulators use no paid tokens")).toBeVisible();
    await expect(panel(page).getByRole("heading", { name: "Items made" })).toBeVisible();
  });

  test("Data and privacy: the retention table, the checkpoint, the signing key id and the link to /consent", async ({ page }) => {
    await persona(page, "Owner");
    await openTab(page, "privacy");
    const table = panel(page).locator("table.atab-retention");
    await expect(table.locator("tbody tr")).toHaveCount(6);
    await expect(table.locator('tr[data-retention="audit_log"]')).toContainText("2 years");
    await expect(table.locator('tr[data-retention="consent"]')).toContainText("7 years");
    await expect(panel(page).getByRole("heading", { name: "Ledger checkpoint and signing key" })).toBeVisible();
    await expect(panel(page).getByText("Signing key id")).toBeVisible();
    // CR-02 W3-L8: rotation is built; its note and button are on the tab (the spec does not press it, so the copy keeps its key).
    await expect(panel(page).getByText(/Rotating gives the workspace a new signing key/)).toBeVisible();
    await expect(panel(page).getByRole("button", { name: "Rotate the signing key", exact: true })).toBeVisible();
    await expect(panel(page).getByRole("link", { name: "Open the full consent ledger and the tamper lab" })).toHaveAttribute("href", "/consent");
    await expect(panel(page).getByRole("region", { name: "Erasure requests" })).toBeVisible();
  });
});

test.describe("/admin Data and privacy in a real workspace", () => {
  test("Export a person finds the visitor, and Complete erasure from the tab answers on the tab", async ({ page, browser, clientIp }) => {
    const owner = await createBoothEventAsOwner(page);
    const visitorContext = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `${clientIp.split(".").slice(0, 3).join(".")}.9` } });
    const visitor = await visitorContext.newPage();
    await submitVisitorForm(visitor, owner.formPath);
    await visitor.getByText("Erase my personal details", { exact: true }).click();
    await visitor.getByRole("button", { name: "Yes, erase my personal details" }).click();
    await visitor.waitForURL(/\?erasure_requested=1&due=\d{4}-\d{2}-\d{2}$/);
    await visitorContext.close();

    await openTab(page, "privacy");
    await panel(page).getByLabel("Name").fill("asha");
    await panel(page).getByRole("button", { name: "Find" }).click();
    await page.waitForURL(/tab=privacy&find=asha/);
    const found = panel(page).getByRole("list", { name: "People found" });
    await expect(found).toContainText("Asha Visitor");
    await expect(found.getByRole("link", { name: "Export Asha Visitor" })).toHaveAttribute("href", /^\/api\/people\/[0-9a-f-]{36}\/export$/);

    const requests = panel(page).getByRole("region", { name: "Erasure requests" });
    await expect(requests).toContainText("Asha Visitor");
    await requests.getByRole("button", { name: /^Complete erasure for Asha Visitor$/ }).click();
    await page.waitForURL(/\/admin\?tab=privacy&erasure=completed$/);
    await expect(panel(page).locator("[role=status]").first()).toContainText("The erasure is complete.");
    await expect(panel(page).getByRole("region", { name: "Erasure requests" })).not.toContainText("Asha Visitor");

    // The erasure and the request's completion are in the audit log.
    await openTab(page, "audit", "&action=erasure_request.");
    await expect(panel(page).locator('table.audit-table tbody tr[data-action="erasure_request.complete"]')).toHaveCount(1);
  });
});

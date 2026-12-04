// The workspace settings (task 11.3), now the Workspace tab of /admin (CR-01 task 52.1): AC-R14.1a, AC-R14.2, AC-R14.5, AC-R26.5,
// AC-R35.1, CR1-R51.1 (/settings redirects to /admin?tab=workspace), CR1-R13.1. A fresh owner (sign-up) per test, so the
// grievance contact starts empty. Each change is checked through the page; the Audit_Log row is read with a read-only query.
import type { Page } from "@playwright/test";
import { expect, newOwner, test } from "./fixtures.ts";
import { open } from "./demo-helpers.ts";
import { readOnly } from "./db.ts";

const WORKSPACE = "/admin?tab=workspace";
const GRIEVANCE = "Add a grievance contact in Admin, on the Workspace tab, before you add your first event or import.";
const field = (page: Page, name: string) => page.locator(`[name=${name}]`);
const onWorkspaceTab = (u: URL) => u.pathname === "/admin" && u.searchParams.get("tab") === "workspace";

async function save(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.waitForURL((u) => onWorkspaceTab(u) && (u.searchParams.has("saved") || u.searchParams.has("error")));
}

test("/settings redirects to the Workspace tab of /admin, keeping a saved notice", async ({ page }) => {
  await newOwner(page);
  await open(page, "/settings");
  await expect(page).toHaveURL(onWorkspaceTab);
  await expect(page.getByRole("navigation", { name: "Admin sections" }).getByRole("link", { name: "Workspace" })).toHaveAttribute("aria-current", "page");
  await expect(field(page, "name")).toBeVisible();
  await open(page, "/settings?saved=1");
  await expect(page).toHaveURL(/\/admin\?tab=workspace&saved=1$/);
  await expect(page.locator("main [role=status]").filter({ hasText: /^Saved\.$/ })).toBeVisible();
});

test("events and imports are refused until a grievance contact is set, and the pages say where to set it", async ({ page }) => {
  await newOwner(page);
  await open(page, WORKSPACE);
  await expect(page.locator("main [role=status]").filter({ hasText: GRIEVANCE })).toBeVisible();

  for (const path of ["/events/new", "/imports/new"]) {
    await open(page, path);
    const alert = page.locator("main [role=alert]");
    await expect(alert).toContainText(GRIEVANCE);
    await expect(page.locator("main form")).toHaveCount(0);
    await alert.getByRole("link", { name: "Open workspace settings" }).click();
    await page.waitForURL(onWorkspaceTab);
  }

  // A direct post is refused too, and sends the owner to the Workspace tab.
  const origin = new URL(page.url()).origin;
  const res = await page.request.post("/api/events", { form: { name: "Sneaky event", kind: "trade_show" }, headers: { origin }, maxRedirects: 0 });
  expect(res.status()).toBe(303);
  expect(res.headers()["location"]).toBe(WORKSPACE);
  await open(page, "/events");
  await expect(page.getByRole("link", { name: "Sneaky event" })).toHaveCount(0);

  await open(page, WORKSPACE);
  await field(page, "grievanceContact").fill("grievance@example.com");
  await save(page);
  await open(page, "/events/new");
  await expect(page.getByRole("button", { name: "Create event" })).toBeVisible();
  await open(page, "/imports/new");
  await expect(page.getByRole("button", { name: "Send the file" })).toBeVisible();
});

test("every field saves, shows again on reload, and the change is in the Audit_Log without the contact or notice text", async ({ page }) => {
  await newOwner(page);
  await open(page, WORKSPACE);
  await expect(field(page, "timezone")).toHaveValue("Asia/Kolkata");
  await expect(field(page, "stallWindowDays")).toHaveValue("45");
  const name = `Settings E2E ${Math.random().toString(36).slice(2, 8)}`;
  await field(page, "name").fill(name);
  await field(page, "grievanceContact").fill("+91 99999 01999");
  await field(page, "consentNoticeDefault").fill("We keep your card to follow up about this event only. Ask us to delete it at any time.");
  await field(page, "stallWindowDays").fill("60");
  await field(page, "timezone").fill("Asia/Dubai");
  await save(page);
  await expect(page).toHaveURL(/\/admin\?tab=workspace&saved=1$/);
  await expect(page.locator("main [role=status]").filter({ hasText: /^Saved\.$/ })).toBeVisible();
  await expect(page.locator("main [role=status]").filter({ hasText: "Add a grievance contact" })).toHaveCount(0);

  await open(page, WORKSPACE);
  await expect(field(page, "name")).toHaveValue(name);
  await expect(field(page, "grievanceContact")).toHaveValue("+91 99999 01999");
  await expect(field(page, "consentNoticeDefault")).toHaveValue("We keep your card to follow up about this event only. Ask us to delete it at any time.");
  await expect(field(page, "stallWindowDays")).toHaveValue("60");
  await expect(field(page, "timezone")).toHaveValue("Asia/Dubai");

  // The new default notice is what visitors are told on a new event (AC-R14.2).
  await open(page, "/events/new");
  await expect(page.locator("main")).toContainText("We keep your card to follow up about this event only.");

  const rows = await readOnly(
    "SELECT a.after::text AS after FROM audit_log a JOIN workspaces w ON w.id = a.workspace_id WHERE w.name = $1 AND a.action = 'settings.update'",
    [name],
  );
  expect(rows.length).toBe(1);
  const after = String(rows[0].after);
  expect(after).not.toContain("99999 01999");
  expect(after).not.toContain("follow up about this event");
});

test("invalid values are refused with fixed words and nothing is saved", async ({ page }) => {
  await newOwner(page);
  await open(page, WORKSPACE);
  await field(page, "grievanceContact").fill("grievance@example.com");
  await save(page);

  const cases: { name: string; value: string; error: string; code: string }[] = [
    { name: "stallWindowDays", value: "0", code: "stall", error: "Enter a stall window from 1 to" },
    { name: "timezone", value: "Mars/Olympus_Mons", code: "timezone", error: "Enter a timezone such as Asia/Kolkata." },
    { name: "grievanceContact", value: "   ", code: "contact", error: "Enter a grievance contact." },
    { name: "name", value: "", code: "name", error: "Enter a workspace name of up to" },
  ];
  for (const c of cases) {
    await open(page, WORKSPACE);
    // The browser's own checks (required, number) are switched off so the server's checks are the ones tested.
    await page.locator("main form.admin-workspace-form").evaluate((f: HTMLFormElement) => (f.noValidate = true));
    await field(page, c.name).fill(c.value);
    await save(page);
    await expect(page).toHaveURL(new RegExp(`/admin\\?tab=workspace&error=${c.code}$`));
    await expect(page.locator("main [role=alert]")).toContainText(c.error);
  }
  await open(page, WORKSPACE);
  await expect(field(page, "grievanceContact")).toHaveValue("grievance@example.com");
  await expect(field(page, "stallWindowDays")).toHaveValue("45");
  await expect(field(page, "timezone")).toHaveValue("Asia/Kolkata");

  // Text in the URL is never shown: an unknown code shows nothing.
  await open(page, `${WORKSPACE}&error=Your%20account%20is%20locked`);
  await expect(page.locator("main [role=alert]")).toHaveCount(0);
});

test("staff cannot open the workspace settings: /admin says why, with no fields (CR1-R13.1)", async ({ page }) => {
  await page.goto("/demo");
  await page.getByRole("button", { name: "Sign in as booth staff" }).click();
  // W6-04 (CR2-R32.9): the booth staff copy opens in Expo Mode.
  await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
  for (const path of ["/settings", WORKSPACE]) {
    await open(page, path);
    await expect(page).toHaveURL((u) => u.pathname === "/admin");
    await expect(page.locator("main [role=alert]")).toHaveText("Only the owner can open this page. Ask the owner if you need it.");
    await expect(page.locator("main form")).toHaveCount(0);
  }
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Admin" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Settings" })).toHaveCount(0);
});

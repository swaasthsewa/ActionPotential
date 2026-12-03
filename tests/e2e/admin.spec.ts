// /admin shell, Workspace and Members and roles tabs, and the invite flow (CR-01 tasks 52.1 and 52.2, original task 38):
// CR1-R51.1, CR1-R51.2, CR1-R51.3, CR1-R13.1, AC-R1.4a, AC-R1.4b, AC-R1.5, AC-R34.5, AC-R34.10.
//   As the owner of a demo copy: open /admin and edit a workspace field; invite a staff email, copy the link (shown once), accept
//   it in a second browser through sign-up, and see the new member with the staff role; demote yourself while you are the only
//   owner and see the refusal. As that new staff member, /admin shows the owner-only refusal. axe in every theme, and no
//   horizontal scroll at 320 px. Needs DEMO_ENABLED=true and ADMIN_DATABASE_URL (the read-only audit check).
// WRITTEN, NOT YET RUN: the lead runs Playwright at the phase gate.
import type { Browser, Page } from "@playwright/test";
import { TEST_PASSWORD, expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newEmail, test } from "./fixtures.ts";
import { open, persona, settled } from "./demo-helpers.ts";
import { readOnly } from "./db.ts";

// A demo copy, two browsers and axe in four themes on several pages take longer than the default 30 s.
test.describe.configure({ timeout: 180_000 });

const REFUSAL = "Only the owner can open this page. Ask the owner if you need it.";
const LAST_OWNER = "A workspace needs at least one owner. Make someone else owner first.";
const DEMO_NOTE = "This is a demo copy: invited people join this copy, which is deleted after 24 hours.";

const tabs = (page: Page) => page.getByRole("navigation", { name: "Admin sections" });
const memberRows = (page: Page) => page.locator("[data-list=members] > li");

/** axe in every theme, then the page at 320 px wide with nothing scrolling sideways, then back. */
async function a11yAndNarrow(page: Page): Promise<void> {
  await expectNoAxeViolationsInAllThemes(page);
  const size = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 640 });
  await settled(page);
  await expectNoHorizontalScroll(page);
  if (size) await page.setViewportSize(size);
}

async function secondBrowser(browser: Browser, clientIp: string) {
  // Its own address, so the per-address limits of the invite and sign-up routes do not count the owner's requests.
  const context = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `${clientIp.split(".").slice(0, 3).join(".")}.77` } });
  return { context, page: await context.newPage() };
}

test("the owner opens /admin, edits a workspace field, and the tabs are links with one current tab", async ({ page }) => {
  await persona(page, "Owner");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Admin" }).click();
  await page.waitForURL((u) => u.pathname === "/admin");
  await settled(page);
  const h1 = page.getByRole("heading", { level: 1 });
  await expect(h1).toContainText("Admin");
  await expect(h1).toContainText(/\d+ members?|No members/);
  await expect(h1).toContainText(/MCP key/);
  await expect(h1).toContainText(/open erasure request/);
  for (const label of ["Workspace", "Business details", "Members and roles", "Integrations", "AI usage", "Data and privacy", "Audit log", "Plan and usage"]) {
    await expect(tabs(page).getByRole("link", { name: label })).toBeVisible();
  }
  await expect(tabs(page).getByRole("link", { name: "Workspace" })).toHaveAttribute("aria-current", "page");
  await expect(tabs(page).locator("[aria-current=page]")).toHaveCount(1);

  await page.locator("input[name=stallWindowDays]").fill("52");
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.waitForURL(/\/admin\?tab=workspace&saved=1$/);
  await expect(page.locator("main [role=status]").filter({ hasText: /^Saved\.$/ })).toBeVisible();
  await open(page, "/admin?tab=workspace");
  await expect(page.locator("input[name=stallWindowDays]")).toHaveValue("52");
  await a11yAndNarrow(page);

  await tabs(page).getByRole("link", { name: "Plan and usage" }).click();
  await page.waitForURL(/tab=plan$/);
  // CR-01 task 65.2: a demo copy is on the Demo plan, with the statement estimate and no plan change request.
  await settled(page);
  await expect(page.locator('.admin-panel[data-tab="plan"]').getByRole("heading", { level: 2, name: "Demo" })).toBeVisible();
  await expect(page.locator("main.admin-page")).toContainText("Estimate. You will receive an invoice separately.");
  await expect(page.locator("main.admin-page")).toContainText("A demo copy cannot request a plan change.");
  // CR2-R16.2: the copy follows the server's SIGNUP_OPEN (the e2e env sets it to true; the product default is false).
  if (process.env.SIGNUP_OPEN === "true") {
    await expect(page.locator("main.admin-page")).toContainText("Sign up for your own workspace to choose a plan.");
  } else {
    await expect(page.locator("main.admin-page")).toContainText("To use ActionPotential for your own business, ask us through the pricing page.");
    await expect(page.locator('.admin-panel[data-tab="plan"]')).not.toContainText(/sign[ -]?up/i);
  }
  await expect(tabs(page).getByRole("link", { name: "Plan and usage" })).toHaveAttribute("aria-current", "page");
});

test("invite a staff email, copy the link once, accept it through sign-up in a second browser, and see the new staff member", async ({ page, browser, context, baseURL, clientIp }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(baseURL ?? "http://localhost:3000").origin });
  await persona(page, "Owner");
  await open(page, "/admin?tab=members");
  await expect(page.locator("main.admin-page")).toContainText(DEMO_NOTE);
  await expect(memberRows(page)).toHaveCount(1);
  await expect(memberRows(page).first()).toContainText("You");
  await expect(memberRows(page).first()).toContainText("Owner");
  await expect(page.getByRole("table")).toContainText("See the consent ledger");

  const invitee = newEmail();
  await page.locator("#admin-invite-email").fill(invitee);
  await page.locator("#admin-invite-role").selectOption("staff");
  await page.getByRole("button", { name: "Create invite link" }).click();
  await page.waitForURL(/\/admin\?tab=members&done=invited/);
  const linkBox = page.getByLabel("Link to send");
  await expect(linkBox).toBeVisible();
  const link = await linkBox.inputValue();
  expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]{22}$/);
  // The token travelled in the fragment, and the island removed it from the address bar.
  await expect.poll(() => new URL(page.url()).hash).toBe("");
  await page.getByRole("button", { name: "Copy invite link" }).click();
  await expect(page.locator(".ap-toast-region")).toHaveText("Copied the invite link");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  const openInvites = page.locator("[data-list=invites] > li");
  await expect(openInvites).toHaveCount(1);
  await expect(openInvites.first()).toContainText(invitee);
  await a11yAndNarrow(page);

  // Shown once: a reload shows the invite in the list but not its link.
  await page.reload();
  await settled(page);
  await expect(page.getByLabel("Link to send")).toHaveCount(0);

  // The invitee, signed out, in another browser.
  const second = await secondBrowser(browser, clientIp);
  try {
    const guest = second.page;
    await guest.goto(link);
    await settled(guest);
    await expect(guest.getByRole("heading", { level: 1 })).toHaveText(/^Join /);
    await expect(guest.locator("main")).toContainText(`invited ${invitee} to join as staff`);
    await expect(guest.locator("main")).toContainText(DEMO_NOTE);
    await a11yAndNarrow(guest);
    await guest.getByLabel("Choose a password").fill(TEST_PASSWORD);
    await guest.getByRole("button", { name: "Create account and join" }).click();
    await guest.waitForURL((u) => u.pathname === "/");
    await settled(guest);
    await expect(guest.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Admin" })).toHaveCount(0);

    // As staff, /admin shows the owner-only refusal and nothing of the workspace (CR1-R13.1).
    await open(guest, "/admin?tab=members");
    await expect(guest).toHaveURL((u) => u.pathname === "/admin");
    await expect(guest.locator("main [role=alert]")).toHaveText(REFUSAL);
    await expect(guest.locator("main form")).toHaveCount(0);
    await expect(guest.getByText(invitee)).toHaveCount(0);

    // The link worked once: opening it again says it was used.
    const used = await secondBrowser(browser, clientIp);
    try {
      await used.page.goto(link);
      await settled(used.page);
      await expect(used.page.getByRole("heading", { level: 1 })).toHaveText("This invite was already used");
    } finally {
      await used.context.close();
    }
  } finally {
    await second.context.close();
  }

  await open(page, "/admin?tab=members");
  await expect(memberRows(page)).toHaveCount(2);
  const joined = memberRows(page).filter({ hasText: invitee });
  await expect(joined).toContainText("Staff");
  await expect(joined.locator("summary").filter({ hasText: "Make owner" })).toBeVisible();
  await expect(page.locator("[data-list=invites] > li")).toHaveCount(0);

  // One masked audit row per change: the invite (without the email) and the join.
  const rows = await readOnly(
    "SELECT a.action, a.after::text AS after FROM audit_log a JOIN users u ON u.home_workspace_id = a.workspace_id WHERE u.email = $1 AND a.action IN ('member.invite', 'member.join') ORDER BY a.created_at",
    [invitee],
  );
  expect(rows.map((r) => r.action)).toEqual(["member.invite", "member.join"]);
  expect(String(rows[0].after)).not.toContain(invitee);
});

test("the only owner cannot demote or remove themselves: the tab says why and nothing changes", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/admin?tab=members");
  const me = memberRows(page).filter({ has: page.locator(".pill", { hasText: /^You$/ }) });
  await expect(me).toHaveCount(1);

  await me.locator("summary").filter({ hasText: "Make staff" }).click();
  await me.getByRole("button", { name: /^Yes, make staff/ }).click();
  await page.waitForURL(/\/admin\?tab=members&error=last_owner$/);
  await expect(page.locator("main [role=alert]")).toHaveText(LAST_OWNER);
  await expect(memberRows(page).filter({ has: page.locator(".pill", { hasText: /^You$/ }) })).toContainText("Owner");

  const again = memberRows(page).filter({ has: page.locator(".pill", { hasText: /^You$/ }) });
  await again.locator("summary").filter({ hasText: "Remove" }).click();
  await again.getByRole("button", { name: /^Yes, remove/ }).click();
  await page.waitForURL(/\/admin\?tab=members&error=last_owner$/);
  await expect(page.locator("main [role=alert]")).toHaveText(LAST_OWNER);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Admin");
});

test("booth staff get the owner-only refusal on /admin and on every tab", async ({ page }) => {
  await persona(page, "Booth staff");
  for (const path of ["/admin", "/admin?tab=members", "/admin?tab=workspace", "/settings"]) {
    await open(page, path);
    await expect(page).toHaveURL((u) => u.pathname === "/admin");
    await expect(page.locator("main [role=alert]")).toHaveText(REFUSAL);
    await expect(page.locator("main form")).toHaveCount(0);
  }
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Admin" })).toHaveCount(0);
  await a11yAndNarrow(page);
  // A direct post is refused too and lands on the refusal.
  const origin = new URL(page.url()).origin;
  for (const [path, form] of [
    ["/api/admin/invites", { action: "create", email: "sneaky@example.com", role: "owner" }],
    ["/api/admin/members", { action: "remove", memberId: "00000000-0000-7000-8000-000000000001" }],
  ] as const) {
    const res = await page.request.post(path, { form: { ...form }, headers: { origin }, maxRedirects: 0 });
    expect(res.status()).toBe(303);
    expect(res.headers()["location"]).toBe("/admin");
  }
});

test("an unknown invite link is refused with the reason", async ({ page }) => {
  await page.goto("/invite/AAAAAAAAAAAAAAAAAAAAAA");
  await settled(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This invite link does not work");
  await expect(page.locator("main form")).toHaveCount(0);
  await expectNoHorizontalScroll(page);
});

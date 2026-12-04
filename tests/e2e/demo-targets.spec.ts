// The demo targets (task 28.2): AC-R46.12, with AC-R3.4a, AC-R8.1, AC-R12.4b, AC-R31.5, AC-R36.10. Each test runs in its own
// Demo_Copy (owner persona). Database checks are read-only (tests/e2e/db.ts) and look at that copy's rows only.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { captureAndRead, captureCard, demoAction, demoImport, open, openExpoEvent, persona, settled } from "./demo-helpers.ts";
import { readOnly } from "./db.ts";

test.describe.configure({ timeout: 240_000 });

const workspaceOfImport = async (importPath: string): Promise<string> =>
  String((await readOnly("SELECT workspace_id FROM imports WHERE id = $1::uuid", [importPath.split("/")[2]]))[0]!.workspace_id);

/** Waiting or approved drafts whose person has no live receipt for the draft's purpose and channel (the Consent_Gate rule). */
const DRAFTS_WITHOUT_BASIS = `
  SELECT d.id, d.status, d.purpose, d.channel, p.status AS person_status
  FROM drafts d JOIN people p ON p.id = d.person_id
  WHERE d.workspace_id = $1::uuid AND d.status IN ('waiting', 'approved')
    AND (p.status <> 'active' OR NOT EXISTS (
      SELECT 1 FROM consent_receipts r JOIN consent_events e ON e.receipt_id = r.id AND e.kind = 'granted'
      WHERE r.workspace_id = d.workspace_id AND r.person_id = d.person_id AND r.purpose = d.purpose AND r.channel = d.channel
        AND e.seq > COALESCE((
          SELECT max(w.seq) FROM consent_events w JOIN consent_receipts wr ON wr.id = w.receipt_id
          WHERE w.kind = 'withdrawn' AND wr.workspace_id = d.workspace_id AND wr.person_id = d.person_id AND wr.purpose = d.purpose), 0)))`;

async function boothFormPath(page: Page): Promise<string> {
  await openExpoEvent(page);
  return new URL((await page.locator(".poster-url").innerText()).trim()).pathname;
}

test("one Capture takes under 10 seconds from opening Expo Mode to Saved, and reaches the server", async ({ page }) => {
  await persona(page, "Owner");
  await openExpoEvent(page);
  const start = Date.now();
  await page.getByRole("link", { name: "Open Expo Mode" }).click();
  await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
  await captureCard(page, { tag: "Hot", agreement: "They gave me their card for a follow-up" });
  const ms = Date.now() - start;
  expect(ms, `capture took ${ms} ms`).toBeLessThan(10_000);
  await expect(page.locator(".expo-status")).toHaveText(/^Online\. Nothing waiting to sync\. 1 sent from this phone\.$/, { timeout: 15_000 });
});

test("0 Drafts for a Person without a valid Basis, and withdrawal blocks in the same request", async ({ page }) => {
  await persona(page, "Owner");
  const chat = await demoImport(page, "chat");
  const ws = await workspaceOfImport(chat);
  await demoImport(page, "mailbox");
  // Drafts from three paths: a card given for a follow-up, a revived deal, and a visitor at the booth.
  const eventPath = await openExpoEvent(page);
  await captureAndRead(page, eventPath, { card: 3 });
  await open(page, "/revival");
  const deal = page.locator("li.autopsy-card").filter({ hasText: "Kabir Mehta" });
  await deal.locator("select[name=channel]").selectOption("email");
  await deal.locator("input[name=reasonNow]").fill("Our new term prices start next month.");
  await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  // A second revival right after the first is refused (AC-R10.5: revived in the last 90 days), so no second draft is made.
  // The preflight strip disables the button (CR1-R36.5); a forced post is refused by the server.
  await open(page, "/revival");
  const again = page.locator("li.autopsy-card").filter({ hasText: "Kabir Mehta" });
  await again.locator("input[name=reasonNow]").fill("A second try by WhatsApp.");
  await expect(again.getByRole("button", { name: "Update draft on the Approval Desk" })).toBeDisabled();
  await again.locator("form.autopsy-form").evaluate((f: HTMLFormElement) => f.submit());
  await page.waitForURL(/\/revival\?error=/);
  await demoAction(page, "Simulate a visitor consenting at the booth");
  await page.waitForURL(/\/c\/r\//);

  const drafts = await readOnly("SELECT status, count(*)::int AS n FROM drafts WHERE workspace_id = $1::uuid GROUP BY status", [ws]);
  const waiting = drafts.find((d) => d.status === "waiting")?.n ?? 0;
  expect(Number(waiting), JSON.stringify(drafts)).toBeGreaterThanOrEqual(3);
  expect(await readOnly(DRAFTS_WITHOUT_BASIS, [ws])).toEqual([]);
  expect(await readOnly("SELECT id FROM drafts WHERE workspace_id = $1::uuid AND channel = 'whatsapp' AND body LIKE '%A second try by WhatsApp.%'", [ws])).toEqual([]);

  // Withdrawal: by the time the withdraw request has answered, the visitor's draft is already blocked.
  const answered = page.waitForResponse((r) => r.url().endsWith("/api/demo/action") && r.status() === 303);
  await demoAction(page, "Withdraw as a visitor");
  await answered;
  const after = await readOnly("SELECT d.status, d.blocked_reason FROM drafts d JOIN people p ON p.id = d.person_id WHERE d.workspace_id = $1::uuid AND p.status = 'withdrawn'", [ws]);
  expect(after.length).toBe(1);
  expect(after[0]!.status).toBe("blocked");
  expect(String(after[0]!.blocked_reason ?? "")).not.toBe("");
  expect(await readOnly(DRAFTS_WITHOUT_BASIS, [ws])).toEqual([]);
});

test("Evidence on every extracted Fact: each imported fact quotes words found in its own source item", async ({ page }) => {
  await persona(page, "Owner");
  const chat = await demoImport(page, "chat");
  const mail = await demoImport(page, "mailbox");
  const ids = [chat, mail].map((p) => p.split("/")[2]!);
  const facts = await readOnly(
    `SELECT f.kind, count(*)::int AS n,
            count(*) FILTER (WHERE f.quote IS NULL OR f.quote = '' OR s.id IS NULL OR strpos(s.text, f.quote) = 0)::int AS bad
     FROM facts f LEFT JOIN source_items s ON replace(s.id::text, '-', '') = f.source_ref AND s.workspace_id = f.workspace_id
     WHERE f.import_ref = ANY($1::text[]) AND f.kind NOT IN ('identity_person', 'identity_proposal', 'promise_due')
     GROUP BY f.kind ORDER BY f.kind`,
    [ids],
  );
  expect(facts.length).toBeGreaterThan(0);
  expect(facts.reduce((n, r) => n + Number(r.n), 0)).toBeGreaterThan(10);
  expect(facts.filter((r) => Number(r.bad) > 0), JSON.stringify(facts)).toEqual([]);
});

// CR-02 W3-C8 (CR2-R34.1, CR2-P8): a booth form with an email someone already has is never joined on its own. It waits on
// /review as a booth form match, and "Same person" makes it one person. WRITTEN, NOT RUN (Z0 runs e2e at the gate).
test("the same email from the mailbox and then the booth waits on Review, and Same person makes it one person", async ({ page }) => {
  await persona(page, "Owner");
  await demoImport(page, "mailbox");
  const form = await boothFormPath(page);
  await page.goto(form);
  await page.locator("input[name=name]").fill("Divya Rao");
  await page.locator("input[name=email]").fill("divya@rao-traders.example.com");
  await page.locator("input[value=follow_up]").check();
  const send = page.getByRole("button", { name: "Send" });
  await expect(send).toBeEnabled({ timeout: 30_000 });
  await send.click();
  await page.waitForURL(/\/c\/r\//);
  await open(page, "/people?q=Divya");
  await expect(page.locator("main li.app-card").filter({ hasText: "Divya Rao" })).toHaveCount(2);
  await open(page, "/review");
  const item = page.getByRole("region", { name: "Possible matches" }).locator("li.app-card").filter({ hasText: "Divya Rao sent the booth form" });
  await expect(item).toHaveCount(1);
  await item.getByRole("button", { name: "Same person: merge into the one you had" }).click();
  await page.waitForURL(/\/review\?done=match_merged$/);
  await open(page, "/people?q=Divya");
  await expect(page.locator("main li.app-card").filter({ hasText: "Divya Rao" })).toHaveCount(1);
});

test("0 duplicate people after importing the same person from chat, mailbox and booth", async ({ page }) => {
  await persona(page, "Owner");
  // Booth first: Meera Kapoor consents at the stall with the address she uses in the mailbox.
  const form = await boothFormPath(page);
  await page.goto(form);
  await page.locator("input[name=name]").fill("Meera Kapoor");
  await page.locator("input[name=email]").fill("meera.kapoor@kapoor-school.example.com");
  await page.locator("input[value=follow_up]").check();
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled({ timeout: 30_000 });
  await page.getByRole("button", { name: "Send" }).click();
  await page.waitForURL(/\/c\/r\//);
  await demoImport(page, "chat");
  await demoImport(page, "mailbox");
  await open(page, "/people");
  for (const name of ["Meera Kapoor", "Sunita Verma", "Rajiv Menon", "Tanvir Ali", "Kabir Mehta"]) {
    await expect(page.locator("main li.app-card h3").filter({ hasText: new RegExp(`^${name}$`) }), `${name} once`).toHaveCount(1, { timeout: 2_000 });
  }
});


// CR-02 W5-05 (CR2-R33.2, CR1-R24.3): the Judge_Tour's capture steps open in the visitor's own copy. Step 9 opens Expo Mode for
// that copy's booth event (the Delhi Stationery Expo; its id exists only in the copy, so the link goes through the read-only
// /api/demo/open?to=expo), step 10 the paste box on /demo and step 11 the quick lead page. WRITTEN, NOT RUN (Z0 runs e2e).
const judgeTour = (page: Page) => page.getByRole("complementary", { name: "Judge Mode tour" });

async function tourStep(page: Page, n: number): Promise<void> {
  const head = judgeTour(page).getByRole("button", { name: /^Judge Mode \(3-minute tour · \d+\/11\)$/ });
  await expect(head).toBeVisible();
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  await judgeTour(page).getByRole("link", { name: new RegExp(`^${n}\\. `) }).click();
}

async function expectCurrentStep(page: Page, n: number): Promise<void> {
  const head = judgeTour(page).getByRole("button", { name: /^Judge Mode/ });
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  await expect(judgeTour(page).getByRole("link", { name: new RegExp(`^${n}\\. `) })).toHaveAttribute("aria-current", "step");
}

test("Judge_Tour steps 9 to 11 in a copy: Expo Mode on the copy's booth event, the paste box, the quick lead (CR2-R33.2)", async ({ page }) => {
  await persona(page, "Owner");
  const booth = (await openExpoEvent(page)).split("/")[2]!;
  // The panel starts folded off /demo and Today (CR2-R32.7), so open it to read the link.
  const head = judgeTour(page).getByRole("button", { name: /^Judge Mode/ });
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  await expect(judgeTour(page).getByRole("link", { name: /^9\. / })).toHaveAttribute("href", "/api/demo/open?to=expo");
  // W6-01 (CR2-R5.4): step 9's words "Kiro Lab" are a link of their own to /lab, beside the row's link to Expo Mode.
  await expect(judgeTour(page).getByRole("link", { name: "Kiro Lab", exact: true })).toHaveAttribute("href", "/lab");
  await tourStep(page, 9);
  await page.waitForURL((u) => u.pathname === `/capture/${booth}`);
  await settled(page);
  await expect(page.locator(".expo-status")).toBeVisible();
  await expectCurrentStep(page, 9);

  await tourStep(page, 10);
  await page.waitForURL((u) => u.pathname === "/demo" && u.hash === "#paste");
  await settled(page);
  await expect(page.getByRole("region", { name: "Paste a chat and watch it stitch" }).getByRole("button", { name: "Paste and stitch" })).toBeVisible();
  await expectCurrentStep(page, 10);

  await tourStep(page, 11);
  await page.waitForURL((u) => u.pathname === "/people/new");
  await settled(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^People:\s?Add a person$/);
  await expectCurrentStep(page, 11);
});

test("signed out, the Judge_Tour's links for steps 9 to 11 start an owner copy and open the step there (CR1-R24.3, CR2-R33.2)", async ({ page }) => {
  const cases: { next: string; at: (u: URL) => boolean }[] = [
    { next: "expo", at: (u) => /^\/capture\/[0-9a-f-]{36}$/.test(u.pathname) },
    { next: "/demo#paste", at: (u) => u.pathname === "/demo" && u.hash === "#paste" },
    { next: "/people/new", at: (u) => u.pathname === "/people/new" },
  ];
  for (const c of cases) {
    await page.context().clearCookies();
    await page.goto(`/demo?next=${encodeURIComponent(c.next)}`);
    await page.getByRole("button", { name: "Sign in as owner" }).click();
    await page.waitForURL(c.at);
    await settled(page);
    expect((await page.context().cookies()).some((k) => k.name === "ap_session"), c.next).toBe(true);
  }
});

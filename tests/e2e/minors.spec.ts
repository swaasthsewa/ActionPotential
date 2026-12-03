// College fairs, minors and guardian requests (CR-01 tasks 44.1 and 44.2; original task 42): CR1-R46.1, CR1-R46.2, CR1-R25.4,
// AC-R2.3, AC-R2.4b, AC-R12.9, AC-R38.1 to AC-R38.9. The Visitor_Form asks the age at a college fair and a "no" leads to the
// guardian link; the guardian confirms on their own page; an expired link is refused; Expo Mode asks the same question; the
// Pipeline's "Minor protected" chip and the admissions persona show the minor. Every page passes axe in all themes and has no
// horizontal scroll (the narrow-320 project runs each test at 320 px). CR-02 W1-F2 (CR2-R13.2): the student's link page also
// offers "Share on WhatsApp" (wa.me/?text=, no number) and a QR of the link; WRITTEN, NOT RUN (local e2e runs only at the end
// of the wave, by Z0).
import type { Page } from "@playwright/test";
import { readOnly, expireGuardianRequest } from "./db.ts";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, newOwner, test } from "./fixtures.ts";
import { cardPhoto, open, persona, settled } from "./demo-helpers.ts";

test.describe.configure({ timeout: 240_000 });

const checkPage = async (page: Page) => {
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
};

/** A new owner with the grievance contact set adds a college fair (the template's kind) and returns its public form path. */
async function collegeFairForm(page: Page): Promise<string> {
  await newOwner(page);
  await page.goto("/admin?tab=workspace");
  await page.locator("input[name=grievanceContact]").fill("grievance@example.com");
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.waitForURL(/\/admin\?tab=workspace&saved=1/);
  await page.goto("/events/new");
  await expect(page.getByText(/At a college fair the form first asks "Are you 18 or older\?"/)).toBeVisible();
  await page.locator("input[name=name]").fill("E2E College Fair");
  await page.locator("select[name=kind]").selectOption("college_fair");
  await page.getByRole("button", { name: "Create event" }).click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
  const url = (await page.locator(".poster-url").innerText()).trim();
  await page.context().clearCookies();
  return new URL(url).pathname;
}

/** Answers "no" on the college fair form and returns the guardian link path the student lands on. */
async function minorSignUp(page: Page, formPath: string, guardian = "kavita.patel@patel-family.example.com"): Promise<string> {
  await page.goto(formPath);
  await page.getByRole("button", { name: "No, I am under 18" }).click();
  await page.locator("input[name=name]").fill("Aarav Student");
  await page.locator("input[name=guardian_contact]").fill(guardian);
  const send = page.getByRole("button", { name: "Send" });
  await expect(send).toBeEnabled({ timeout: 30_000 });
  await send.click();
  await page.waitForURL(/\/c\/g\/[A-Za-z0-9_-]{22}\?new=1$/);
  return new URL(page.url()).pathname;
}

test("at a college fair the form asks the age first, and 'no' records only the name and leads to the guardian link", async ({ page }) => {
  const formPath = await collegeFairForm(page);
  await page.goto(formPath);
  await expect(page.getByRole("group", { name: "Are you 18 or older?" })).toBeVisible();
  await expect(page.locator("input[name=ticked]")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Consent notice" })).toContainText("If you are under 18");
  await checkPage(page);

  // Yes: the template's purposes only, each unticked.
  await page.getByRole("button", { name: "Yes, I am 18 or older" }).click();
  await expect(page.locator("input[name=ticked]")).toHaveCount(2);
  await expect(page.locator("input[value=follow_up]")).not.toBeChecked();
  await expect(page.locator("input[value=admissions_updates]")).not.toBeChecked();
  await page.getByRole("link", { name: "Change my answer" }).click();

  // No: the guardian form, then the link to forward.
  await page.getByRole("button", { name: "No, I am under 18" }).click();
  await expect(page.locator("input[name=email], input[name=phone], input[name=ticked]")).toHaveCount(0);
  await checkPage(page);
  const link = await minorSignUp(page, formPath);
  await expect(page.getByRole("heading", { level: 1, name: "Ask your parent or guardian" })).toBeVisible();
  const shown = page.getByRole("region", { name: "The link for your parent or guardian" });
  await expect(shown.locator("code")).toHaveText(new RegExp(`${link.replace(/[/]/g, "\\/")}$`));
  await expect(shown.getByRole("button", { name: "Copy guardian link" })).toBeVisible();
  // CR2-R13.2 (W1-F2): beside Copy, a WhatsApp share link with the prefilled text and no number, and a QR of the link.
  const fullLink = (await shown.locator("code").innerText()).trim();
  const share = shown.getByRole("link", { name: "Share on WhatsApp" });
  await expect(share).toBeVisible();
  await expect(share).toHaveAttribute("rel", /noreferrer/);
  const shareUrl = new URL((await share.getAttribute("href")) ?? "");
  expect([shareUrl.origin, shareUrl.pathname, [...shareUrl.searchParams.keys()]]).toEqual(["https://wa.me", "/", ["text"]]);
  expect(shareUrl.searchParams.get("text")).toContain(fullLink);
  await expect(shown.getByRole("img", { name: /QR code of the guardian link/ })).toBeVisible();
  // The App sends nothing: the share is a plain link that opens the student's own WhatsApp.
  await expect(page.locator("form[action^='/api/c/g/']")).toHaveCount(0);
  await checkPage(page);

  const token = link.split("/").at(-1) ?? "";
  const rows = await readOnly(
    "SELECT p.minor_flag, p.display_name, g.status, g.guardian_contact, (SELECT count(*)::int FROM identities i WHERE i.person_id = p.id) AS identities, " +
      "(SELECT count(*)::int FROM consent_receipts r WHERE r.person_id = p.id) AS receipts FROM public_tokens t JOIN guardian_requests g ON g.id = t.target_id " +
      "JOIN people p ON p.id = g.person_id WHERE t.kind = 'guardian' AND t.token_hash = sha256(convert_to($1, 'UTF8'))",
    [token],
  );
  expect(rows).toEqual([{ minor_flag: true, display_name: "Aarav Student", status: "pending", guardian_contact: "kavita.patel@patel-family.example.com", identities: 0, receipts: 0 }]);
});

test("the guardian page explains the request and the guardian's confirmation creates a guardian_link receipt", async ({ page }) => {
  const formPath = await collegeFairForm(page);
  const link = await minorSignUp(page, formPath);
  await page.goto(link);
  await expect(page.getByRole("heading", { level: 1, name: /asks for your agreement$/ })).toBeVisible();
  // The guardian's own view has no share row: only the student forwards the link.
  await expect(page.getByRole("link", { name: "Share on WhatsApp" })).toHaveCount(0);
  const what = page.getByRole("region", { name: "What happened" });
  await expect(what).toContainText("Aarav Student told us they are under 18");
  await expect(what).toContainText("may follow up about admissions for Aarav Student");
  await expect(what).toContainText("No news, offers or other marketing.");
  await checkPage(page);

  // A missing answer is refused with the reason.
  await page.locator("input[name=guardian_name]").fill("Kavita Patel");
  await page.locator("select[name=relation]").selectOption("parent");
  await page.evaluate(() => document.querySelector("input[name=agree]")?.removeAttribute("required"));
  await page.getByRole("button", { name: "I agree" }).click();
  await page.waitForURL(/\?error=agree$/);
  await expect(page.locator("main [role=alert]")).toHaveText("Tick the box to confirm that you are their parent or guardian and that you agree.");

  await page.locator("input[name=guardian_name]").fill("Kavita Patel");
  await page.locator("select[name=relation]").selectOption("parent");
  await page.locator("input[name=agree]").check();
  await page.getByRole("button", { name: "I agree" }).click();
  await page.waitForURL(/\?receipt=[A-Za-z0-9_-]{22}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Confirmed" })).toBeVisible();
  const receipt = page.getByRole("region", { name: "Your consent receipt" });
  await expect(receipt).toContainText("Kavita Patel, parent");
  await expect(receipt).toContainText("may follow up about admissions for Aarav Student, and nothing else");
  await checkPage(page);

  const token = link.split("/").at(-1) ?? "";
  const rows = await readOnly(
    "SELECT g.status, g.guardian_relation, r.method, r.purpose, r.channel FROM public_tokens t JOIN guardian_requests g ON g.id = t.target_id " +
      "JOIN consent_receipts r ON r.id = g.receipt_id WHERE t.kind = 'guardian' AND t.token_hash = sha256(convert_to($1, 'UTF8'))",
    [token],
  );
  expect(rows).toEqual([{ status: "confirmed", guardian_relation: "parent", method: "guardian_link", purpose: "follow_up", channel: "email" }]);

  await receipt.getByRole("link", { name: "Open my receipt" }).click();
  await page.waitForURL(/\/c\/r\/[A-Za-z0-9_-]+$/);
  await expect(page.getByRole("heading", { level: 1, name: "Your receipt" })).toBeVisible();
});

test("an expired guardian link is refused with the reason and the request is marked expired", async ({ page }) => {
  const formPath = await collegeFairForm(page);
  const link = await minorSignUp(page, formPath, "+91 99999 01061");
  const token = link.split("/").at(-1) ?? "";
  const id = await expireGuardianRequest(token);
  await page.goto(link);
  await expect(page.getByRole("heading", { level: 1, name: "This link has expired" })).toBeVisible();
  await expect(page.locator("main [role=alert]")).toContainText("This link was valid for 14 days and expired on");
  await expect(page.locator("form[action^='/api/c/g/']")).toHaveCount(0);
  expect(await readOnly("SELECT status, receipt_id FROM guardian_requests WHERE id = $1::uuid", [id])).toEqual([{ status: "expired", receipt_id: null }]);
  await checkPage(page);
});

test("Expo Mode at a college fair asks the age as one of three taps, and a minor gets no agreement and no voice note", async ({ page }) => {
  await persona(page, "Admissions officer");
  await page.getByRole("link", { name: "BrightFuture College Fair" }).click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: "Open Expo Mode" }).click();
  await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
  const age = page.getByRole("group", { name: "Ask: Are you 18 or older?" });
  await expect(age).toBeVisible();
  await expect(page.getByText(/The third tap saves\./)).toBeVisible();
  await checkPage(page);

  // Tap 1: the tag. Tap 2: under 18. Tap 3: the photo, which saves.
  await page.getByRole("button", { name: "Warm", exact: true }).click();
  await age.getByRole("button", { name: "Under 18" }).click();
  await expect(age.getByRole("button", { name: "Under 18" })).toHaveAttribute("aria-pressed", "true");
  // AC-R38.8 (CR-01 task 50.3): the chip is disabled, and the reason is shown and linked to it.
  await expect(page.getByRole("button", { name: /Voice note/ })).toBeDisabled();
  await expect(page.getByRole("button", { name: /Voice note/ })).toHaveAccessibleDescription("Voice notes are not offered for under-18 visitors.");
  await expect(page.getByText("Voice notes are not offered for under-18 visitors.")).toBeVisible();
  await expect(page.getByRole("group", { name: "How did they agree?" })).toHaveCount(0);
  await page.getByLabel("Step 3: guardian's phone or email (optional)").fill("+91 99999 01062");
  await checkPage(page);
  await page.locator(".expo-shutter input[type=file]").setInputFiles(cardPhoto(1));
  await expect(page.locator(".expo-saved")).toContainText("Saved: Warm.");
  await expect(page.locator(".expo-item").first()).toContainText("Under 18");

  // The next visitor is asked again: an adult capture also takes three taps.
  await expect(age.getByRole("button", { name: "Under 18" })).toHaveAttribute("aria-pressed", "false");
  await page.locator(".expo-shutter input[type=file]").setInputFiles(cardPhoto(2));
  await page.getByRole("button", { name: "Cold", exact: true }).click();
  await expect(page.locator(".expo-saved")).toHaveText("");
  await expect(page.getByText(/Now tap 18 or older or Under 18 and it saves at once\./)).toBeVisible();
  await age.getByRole("button", { name: "18 or older" }).click();
  await expect(page.locator(".expo-saved")).toContainText("Saved: Cold.");
  await expect(page.locator(".expo-status")).toContainText("2 sent from this phone", { timeout: 20_000 });
});

test("the Pipeline's 'Minor protected' chip lists the minor with the guardian request's status", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/pipeline");
  await page.getByRole("button", { name: "Minor protected" }).click();
  await page.waitForURL(/chip=minor/);
  await settled(page);
  const minors = page.getByRole("region", { name: "People marked as under 18" });
  await expect(minors).toContainText("Aarav Patel");
  await expect(minors).toContainText("Minor · guardian request · pending");
  await checkPage(page);
  await minors.getByRole("link", { name: "Aarav Patel" }).click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}#guardian$/);
  await expect(page.getByRole("region", { name: "Guardian consent" })).toContainText("Minor · guardian request · pending");
});

test("the admissions persona lands on Aarav Patel's guardian request, with the link to copy and hand over", async ({ page }) => {
  await page.goto("/");
  await settled(page);
  await page.getByRole("button", { name: "Admissions and minors rule" }).click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}#guardian$/);
  await settled(page);
  await expect(page.getByRole("heading", { level: 1, name: "Aarav Patel" })).toBeVisible();
  const card = page.getByRole("region", { name: "Guardian consent" });
  await expect(card).toContainText("Minor · guardian request · pending");
  await expect(card).toContainText("The App sends nothing");
  await expect(card.locator("code")).toHaveText(/\/c\/g\/[A-Za-z0-9_-]{22}$/);
  await expect(card.getByRole("button", { name: "Copy guardian link" })).toBeVisible();
  await expect(card).toContainText("kavita.patel@patel-family.example.com");
  await checkPage(page);
});

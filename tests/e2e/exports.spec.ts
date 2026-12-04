// Exports and print pages (CR-02 W2-H3, W2-H4): CR2-R28.1 and CR2-P10 (people, pipeline and an audience download as CSV with a
// UTF-8 byte order mark, RFC 4180 records and no cell that starts with =, +, -, @, a tab or a carriage return unescaped; owner
// only) and CR2-R28.2 (the printable receipt with its hashes, signature status and a verify QR to the signed-in /verify page;
// the event packet with the recap and the pipeline; print media hides everything but the sheet, checked with a print-media
// screenshot and the browser's own PDF). axe in four themes and no horizontal scroll in each Playwright project (1440, 360 and
// 320 px). Data: a Demo_Copy (owner persona). WRITTEN FOR WAVE 2, NOT RUN (Z0 runs e2e at the gate).
import { readFileSync } from "node:fs";
import type { Download, Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";
import { open, persona, settled } from "./demo-helpers.ts";
import { readOnly } from "./db.ts";

test.describe.configure({ timeout: 150_000 });

const FORMULA = ["=", "+", "-", "@", "\t", "\r"];

/** The cells of an RFC 4180 file (fields may be quoted, with doubled quotes, commas and line breaks inside). */
function cells(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\r" && text[i + 1] === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else field += c;
  }
  return rows;
}

async function download(page: Page, button: string): Promise<{ name: string; text: string }> {
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: button }).first().click()]);
  const file = await (d as Download).path();
  return { name: d.suggestedFilename(), text: readFileSync(file, "utf8") };
}

function expectSafeCsv(text: string, header: string[]): string[][] {
  expect(text.startsWith("\uFEFF"), "UTF-8 byte order mark").toBe(true);
  expect(text.endsWith("\r\n"), "records end with CRLF").toBe(true);
  const rows = cells(text.slice(1));
  expect(rows[0]).toEqual(header);
  for (const r of rows) {
    expect(r.length).toBe(header.length);
    for (const c of r) expect(c.length > 0 && FORMULA.includes(c[0] ?? ""), `cell ${JSON.stringify(c)} starts unescaped`).toBe(false);
  }
  return rows;
}

test("people, pipeline and an audience download as safe CSV (CR2-R28.1, CR2-P10)", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/campaigns");
  const people = await download(page, "Download people (CSV)");
  expect(people.name).toMatch(/^people-\d{4}-\d{2}-\d{2}\.csv$/);
  const rows = expectSafeCsv(people.text, ["Name", "Organisation", "Phone", "Email", "Status", "Deal stage", "Last message", "Added on"]);
  // Phones in +91 form are kept as text with the single-quote prefix.
  expect(rows.some((r) => (r[2] ?? "").startsWith("'+91"))).toBe(true);
  const pipeline = await download(page, "Download pipeline (CSV)");
  expectSafeCsv(pipeline.text, ["Person", "Organisation", "Stage", "Deal value", "Value stated in a quote", "Won value", "Last activity", "Person status"]);
  await open(page, "/campaigns/new?purpose=follow_up&channel=whatsapp");
  const audience = await download(page, "Download this audience (CSV)");
  expect(audience.name).toMatch(/^audience-\d{4}-\d{2}-\d{2}\.csv$/);
  expectSafeCsv(audience.text, ["Name", "Status", "Eligible", "Why not"]);
  await expectNoHorizontalScroll(page);
});

test("the printable receipt: hashes, signature, the verify QR for signed-in use only; print media shows only the sheet (CR2-R28.2, D2)", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/people");
  // A seeded person with a receipt from an earlier conversation.
  await page.locator("main a[href^='/people/']").filter({ hasText: "Vikram Desai" }).first().click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  const personId = new URL(page.url()).pathname.split("/").pop() ?? "";
  const [receipt] = await readOnly("SELECT id FROM consent_receipts WHERE person_id = $1::uuid ORDER BY captured_at DESC, id DESC LIMIT 1", [personId]);
  expect(receipt, "the seeded person holds a receipt").toBeTruthy();
  await open(page, `/exports/receipt/${String(receipt?.id)}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Print a receipt:\s?Consent receipt: /);
  const sheet = page.locator("article.export-sheet");
  await expect(sheet).toContainText("Payload digest (SHA-256)");
  await expect(sheet.locator(".export-signature")).toHaveText(/Signature valid$/);
  await expect(sheet.getByRole("img", { name: "QR code of the Verify page, for someone signed in to this workspace" })).toBeVisible();
  await expect(sheet.locator(".export-verify .export-hash")).toHaveText(/^https?:\/\/[^/]+\/verify$/);
  await expect(sheet).toContainText("It works only for someone signed in to this workspace: nothing about this receipt is public.");
  await expect(page.getByRole("button", { name: "Print or save as PDF" })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  // Print media: the sheet stays, the app chrome and the print button are hidden.
  await page.emulateMedia({ media: "print" });
  await expect(sheet).toBeVisible();
  await expect(page.getByRole("button", { name: "Print or save as PDF" })).toBeHidden();
  await expect(page.locator("header.ap-page-head")).toBeHidden();
  const shot = await page.screenshot({ fullPage: true });
  expect(shot.byteLength).toBeGreaterThan(10_000);
  await test.info().attach("receipt-print.png", { body: shot, contentType: "image/png" });
  // The browser's own Save as PDF (Chromium); no PDF library is involved.
  const pdf = await page.pdf({ format: "A4" });
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  await page.emulateMedia({ media: "screen" });
});

test("the event packet: the recap, the staff table and the event's pipeline, print-styled (CR2-R28.2)", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/events");
  await page.locator("main a[href^='/events/']").filter({ hasText: "Delhi Stationery Expo" }).first().click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
  const id = new URL(page.url()).pathname.split("/").pop() ?? "";
  await open(page, `/exports/event/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Print an event packet:\s?Delhi Stationery Expo$/);
  const sheet = page.locator("article.export-sheet");
  await expect(sheet.getByRole("heading", { name: "At the booth" })).toBeVisible();
  await expect(sheet).toContainText(/Cards? captured in Expo Mode/);
  await expect(sheet.getByRole("heading", { name: "Staff and quoted pipeline" })).toBeVisible();
  await expect(sheet).toContainText(/Quoted value ₹[\d,]+/);
  await expect(sheet.getByRole("heading", { name: "Pipeline from this event" })).toBeVisible();
  await expect(sheet).toContainText(/(\d+ deals? with the people met at this event|No deal yet with the people met at this event\.)/);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await page.emulateMedia({ media: "print" });
  await expect(sheet).toBeVisible();
  await expect(page.locator("header.ap-page-head")).toBeHidden();
  const shot = await page.screenshot({ fullPage: true });
  expect(shot.byteLength).toBeGreaterThan(10_000);
  await test.info().attach("event-packet-print.png", { body: shot, contentType: "image/png" });
  await page.emulateMedia({ media: "screen" });
  await settled(page);
});

test("the owner's person export lists the person's reminders, without reminder or member ids (CR2-R11.3, W5-06)", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/people");
  await page.locator("main a[href^='/people/']").filter({ hasText: "Kabir Mehta" }).first().click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  await settled(page);
  const personId = new URL(page.url()).pathname.split("/").pop() ?? "";
  const origin = new URL(page.url()).origin;
  const dueOn = (await page.getByRole("region", { name: /^Add a reminder/ }).getByLabel("Due on").getAttribute("min")) ?? "";
  for (const r of [{ kind: "call", note: "Ask about the export test order" }, { kind: "follow_up", note: "" }]) {
    const res = await page.request.post("/api/reminders", { form: { personId, dueOn, ...r, back: `/people/${personId}` }, headers: { Origin: origin }, maxRedirects: 0 });
    expect(res.status()).toBe(303);
  }
  const res = await page.request.get(`/api/people/${personId}/export`, { maxRedirects: 0 });
  expect(res.status()).toBe(200);
  expect(res.headers()["content-disposition"]).toMatch(/^attachment; filename="person-export-[0-9a-f]{8}-\d{4}-\d{2}-\d{2}\.json"$/);
  const text = await res.text();
  const data = JSON.parse(text) as { reminders: { title: string; kind: string; note: string | null; dueOn: string; state: string; createdAt: string; doneAt: string | null }[] };
  const call = data.reminders.find((x) => x.note === "Ask about the export test order");
  expect(call).toMatchObject({ title: "Call Kabir Mehta", kind: "call", dueOn, state: "open", doneAt: null });
  expect(data.reminders.some((x) => x.kind === "follow_up" && x.title === "Follow up with Kabir Mehta" && x.note === null)).toBe(true);
  for (const x of data.reminders) expect(Object.keys(x).sort()).toEqual(["createdAt", "doneAt", "dueOn", "kind", "note", "snoozedUntil", "state", "title"]);
  const ids = await readOnly("SELECT id::text AS id, assignee_id::text AS assignee, created_by FROM reminders WHERE person_id = $1::uuid", [personId]);
  // No id in the reminders. The member's id is elsewhere in the export by design: the signed receipts' capturedBy and the
  // ledger events' actor, which the export copies as stored.
  const reminders = JSON.stringify(data.reminders);
  for (const row of ids) for (const v of [row.id, row.assignee, row.created_by]) if (v && /^[0-9a-f-]{36}$/.test(String(v))) expect(reminders.includes(String(v)), `the reminders hold ${String(v)}`).toBe(false);
});

test("as booth staff, the print pages are refused", async ({ page }) => {
  await persona(page, "Booth staff");
  for (const path of ["/exports/receipt/00000000-0000-4000-8000-000000000000", "/exports/event/00000000-0000-4000-8000-000000000000"]) {
    await open(page, path);
    await expect(page.locator("main [role=alert]")).toHaveText("Only the owner can open this page. Ask the owner if you need it.");
  }
});

// Stage moves and Outcomes through their routes (tasks 19.3 and 20.2): CR1-R31.4, CR1-R32.3, CR1-R32.5, CR1-P2.
// Each test signs in as the Owner Demo_Persona, so it has a private Demo_Copy with the seed's stalled deal (Kabir Mehta,
// negotiating, a valid basis on email and WhatsApp). The forms are posted with the browser's own session, as the board and
// the outcome strip will post them, and the results are read on /pipeline, /revival and /approvals by their text.
// WRITTEN, NOT RUN YET: the board (task 22.2) and the outcome strip (task 20.3) render the notices and errors read here
// (movedNotice, moveErrorMessage, outcomeNoticeMessage and outcomeErrorMessage); the UI agent extends this spec with the clicks.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { handOverLink, open, persona, settled } from "./demo-helpers.ts";
import { MOVE_ERRORS } from "../../src/views/stage-move.ts";
import { OUTCOME_ERRORS } from "../../src/views/outcome.ts";
import { OUTCOME_NOTICES } from "../../src/modules/outcomes/index.ts";

test.describe.configure({ timeout: 150_000 });

const DEAL_PERSON = "Kabir Mehta";

/** Posts a form as the signed-in browser (same origin) and returns the 303 Location. */
async function post(page: Page, path: string, form: Record<string, string>): Promise<string> {
  const origin = new URL(page.url()).origin;
  const res = await page.request.post(path, { form, headers: { origin }, maxRedirects: 0 });
  expect(res.status()).toBe(303);
  return res.headers()["location"] ?? "";
}

/** The stalled deal's opportunity id, read from its Revive form on /revival. */
async function stalledDealId(page: Page): Promise<string> {
  await open(page, "/revival");
  const id = await page.locator("li.autopsy-card").filter({ hasText: DEAL_PERSON }).locator("input[name=opportunityId]").inputValue();
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  return id;
}

/** Revives the stalled deal by email, approves it and hands it over. Returns the draft id. */
async function handedOverDraft(page: Page): Promise<string> {
  await open(page, "/revival");
  const deal = page.locator("li.autopsy-card").filter({ hasText: DEAL_PERSON });
  await deal.locator("select[name=channel]").selectOption("email");
  await deal.locator("input[name=reasonNow]").fill("Our new term prices start next month.");
  await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  const draft = page.locator("main li.app-card").filter({ hasText: DEAL_PERSON });
  const draftId = await draft.locator("input[name=draftId]").first().inputValue();
  await draft.getByRole("button", { name: "Approve" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  const approved = page.locator("main li.app-card").filter({ hasText: DEAL_PERSON });
  expect(await handOverLink(page, approved.getByRole("button", { name: "Open in email" }))).toMatch(/^mailto:/);
  return draftId;
}

test("a move goes to the allowed stage with its confirmation; a refused move shows its reason", async ({ page }) => {
  await persona(page, "Owner");
  const id = await stalledDealId(page);

  // Back, with the board's filters kept.
  const moved = await post(page, `/api/opportunities/${id}/move`, { to: "contacted", back: "/pipeline?chip=consent_valid" });
  expect(moved).toBe(`/pipeline?chip=consent_valid&moved=contacted&deal=${id}`);
  await open(page, moved);
  await expect(page.getByText(`Moved ${DEAL_PERSON} to Talked`)).toBeVisible();

  // Fixed codes, each shown with its fixed text.
  const quiet = await post(page, `/api/opportunities/${id}/move`, { to: "quiet" });
  expect(quiet).toBe("/pipeline?error=quiet");
  await open(page, quiet);
  await expect(page.getByRole("alert").filter({ hasText: MOVE_ERRORS.quiet })).toBeVisible();
  expect(await post(page, `/api/opportunities/${id}/move`, { to: "contacted" })).toBe("/pipeline?error=same_stage");
  // An unknown back path falls back to /pipeline.
  expect(await post(page, `/api/opportunities/${id}/move`, { to: "contacted", back: "https://example.com/" })).toBe("/pipeline?error=same_stage");

  // Closing the deal takes it off the revival list (CR1-R32.5).
  expect(await post(page, `/api/opportunities/${id}/move`, { to: "won", back: "/pipeline" })).toBe(`/pipeline?moved=won&deal=${id}`);
  expect(await post(page, `/api/opportunities/${id}/move`, { to: "lost" })).toBe("/pipeline?error=reopen_first");
  await open(page, "/revival");
  await expect(page.locator("li.autopsy-card").filter({ hasText: DEAL_PERSON })).toHaveCount(0);

  // Another site cannot post a move.
  const cross = await page.request.post(`/api/opportunities/${id}/move`, { form: { to: "quoted" }, headers: { origin: "https://evil.example.com" }, maxRedirects: 0 });
  expect(cross.status()).toBe(403);
});

test("a deal of another workspace is not found", async ({ page, browser, clientIp, baseURL }) => {
  await persona(page, "Owner");
  const id = await stalledDealId(page);
  // A second Demo_Copy in its own browser context (the guard needs an X-Forwarded-For entry, as in fixtures.ts).
  const context = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": clientIp.replace(/\.\d+$/, ".250") } });
  try {
    const other = await context.newPage();
    await persona(other, "Owner");
    expect(await post(other, `/api/opportunities/${id}/move`, { to: "contacted" })).toBe("/pipeline?error=not_found");
  } finally {
    await context.close();
  }
});

test("outcomes after a hand-over: sent, then won with the confirmed value; a third is refused", async ({ page }) => {
  await persona(page, "Owner");
  const draftId = await handedOverDraft(page);

  const sent = await post(page, `/api/drafts/${draftId}/outcome`, { outcome: "sent" });
  expect(sent).toBe(`/approvals?outcome=sent&draft=${draftId}`);
  await open(page, sent);
  await expect(page.getByText(OUTCOME_NOTICES.sent)).toBeVisible();

  expect(await post(page, `/api/drafts/${draftId}/outcome`, { outcome: "won" })).toBe("/approvals?error=value_needed");
  const won = await post(page, `/api/drafts/${draftId}/outcome`, { outcome: "won", value: "45000" });
  expect(won).toBe(`/approvals?outcome=won&draft=${draftId}`);
  await open(page, won);
  await expect(page.getByText(OUTCOME_NOTICES.won)).toBeVisible();

  const again = await post(page, `/api/drafts/${draftId}/outcome`, { outcome: "lost", reason: "Changed their mind" });
  expect(again).toBe("/approvals?error=already_recorded");
  await open(page, again);
  await expect(page.getByRole("alert").filter({ hasText: OUTCOME_ERRORS.already_recorded })).toBeVisible();

  // The won deal is in the board's Handed over or Won column and off the revival list.
  await open(page, "/pipeline");
  await expect(page.locator("section").filter({ has: page.getByRole("heading", { name: /Handed over or Won/ }) })).toContainText(DEAL_PERSON);
  await open(page, "/revival");
  await expect(page.locator("li.autopsy-card").filter({ hasText: DEAL_PERSON })).toHaveCount(0);
});

test("a clear no blocks revival; an outcome before hand-over is refused", async ({ page }) => {
  await persona(page, "Owner");
  // A waiting draft first: the revival draft before approval.
  await open(page, "/revival");
  const deal = page.locator("li.autopsy-card").filter({ hasText: DEAL_PERSON });
  await deal.locator("select[name=channel]").selectOption("email");
  await deal.locator("input[name=reasonNow]").fill("Our new term prices start next month.");
  await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  const waiting = page.locator("main li.app-card").filter({ hasText: DEAL_PERSON });
  const waitingId = await waiting.locator("input[name=draftId]").first().inputValue();
  const early = await post(page, `/api/drafts/${waitingId}/outcome`, { outcome: "sent" });
  expect(early).toBe("/approvals?error=not_handed_over");
  await open(page, early);
  await expect(page.getByRole("alert").filter({ hasText: "Hand the draft over first." })).toBeVisible();

  await waiting.getByRole("button", { name: "Approve" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await settled(page);
  const approved = page.locator("main li.app-card").filter({ hasText: DEAL_PERSON });
  await handOverLink(page, approved.getByRole("button", { name: "Open in email" }));

  const no = await post(page, `/api/drafts/${waitingId}/outcome`, { outcome: "clear_no", note: "Please do not contact us again." });
  expect(no).toBe(`/approvals?outcome=clear_no&draft=${waitingId}`);
  await open(page, no);
  await expect(page.getByText(OUTCOME_NOTICES.clear_no)).toBeVisible();
  // CR1-P2: the deal is no longer a revival candidate (its last message is a clear no).
  await open(page, "/revival");
  await expect(page.locator("li.autopsy-card").filter({ hasText: DEAL_PERSON })).toHaveCount(0);
});

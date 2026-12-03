// Expo Mode capture modes (CR-01 tasks 50.1 to 50.3; original tasks 47 and 48): CR1-R44.1, CR1-R44.2, AC-R3.3c, AC-R3.6,
// AC-R28.6b, AC-R38.8. Badge QR: a badge photo with a vCard QR (drawn in the test with qrcode-generator) is decoded on the
// phone, sent without the photo, and its details reach the card review marked "From the badge QR", not Simulated; a QR with
// only a link keeps the photo path and says so. Voice note: Chromium's fake microphone records 2 seconds, the capture syncs,
// and the Simulated transcript becomes the note while no recording remains; a blocked microphone gets the plain refusal.
// A minor at a college fair sees the Voice note chip disabled with its reason. Every screen passes axe and fits 320 to 360 px.
// CR-02 W1-E1 (CR2-R12.1): a capture saved in any mode with no answer shows "No follow-up will be drafted. Ask now" with the
// visitor QR one tap away; a minor's capture never does (a guardian is asked instead); the tap count is unchanged. W1-E5
// (CR2-R12.5): a badge with a phone and an email records a receipt per channel. Written in Wave 1, not run in it (owner rule).
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";
import { cardPhoto, open, openExpoEvent, persona, settled, waitCardsRead } from "./demo-helpers.ts";
import { badgePhoto } from "./qr-photo.ts";
import { readOnly } from "./db.ts";
import { SIMULATED_TRANSCRIPTS, simulateVoiceNote } from "../../src/platform/simulators/speech.ts";

test.describe.configure({ timeout: 180_000 });
// Chromium's fake microphone and an auto-accepted permission prompt, for the voice note tests. A launch option forces its own
// worker, so Playwright allows it only at the top of a file; the badge tests do not use the microphone.
test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

const modes = (page: Page) => page.getByRole("group", { name: "Step 1: choose capture mode" });
const chip = (page: Page, name: string) => modes(page).getByRole("button", { name, exact: true });
const shutter = (page: Page) => page.locator(".expo-shutter input[type=file]");
const checkPage = async (page: Page) => {
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
};

/** Opens Expo Mode for the persona's copy of the expo event. Returns the event page's path and how many cards it listed. */
async function openExpo(page: Page): Promise<{ eventPath: string; before: number }> {
  await persona(page, "Owner");
  const eventPath = await openExpoEvent(page);
  const before = await page.getByRole("region", { name: "Captured cards" }).locator("li.app-card").count();
  await page.getByRole("link", { name: "Open Expo Mode" }).click();
  await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: /^Expo Mode/ })).toBeVisible();
  return { eventPath, before };
}

/** The server id of the newest synced capture on this phone, from its "Edit the note" or "Add a note" link. */
async function newestServerId(page: Page): Promise<string> {
  const link = page.locator(".expo-item").first().getByRole("link");
  await expect(link).toHaveAttribute("href", /^\/captures\/[0-9a-f-]{36}#capture-note$/, { timeout: 20_000 });
  return /\/captures\/([0-9a-f-]{36})/.exec((await link.getAttribute("href")) ?? "")?.[1] ?? "";
}

test("Badge QR: a vCard badge is read on the phone, sent without a photo, and reviewed as 'From the badge QR' (AC-R3.6)", async ({ page }) => {
  const { eventPath, before } = await openExpo(page);
  const tag = Math.random().toString(36).slice(2, 8);
  const vcard = ["BEGIN:VCARD", "VERSION:3.0", "N:Badgeholder;Meera;;;", "FN:Meera Badgeholder", "ORG:Iyer Learning Labs", "TITLE:Head of Training", "TEL;TYPE=work:+91 99999 01501", `EMAIL:meera.${tag}@iyer-labs.example.com`, "END:VCARD"].join("\r\n");

  await chip(page, "Badge QR").click();
  await expect(chip(page, "Badge QR")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".expo-shutter")).toHaveText("Photograph the badge QR");
  await shutter(page).setInputFiles(badgePhoto(vcard));
  await expect(page.locator("#expo-photo-hint")).toHaveText("Badge QR read. Tap Hot, Warm or Cold to save it.", { timeout: 15_000 });
  const read = page.locator(".expo-badge");
  await expect(read).toContainText("From the badge QR");
  await expect(read).toContainText("Meera Badgeholder · Iyer Learning Labs");
  await checkPage(page);

  await page.getByRole("button", { name: "Hot", exact: true }).click();
  await expect(page.locator(".expo-saved")).toContainText("Saved: Hot.");
  // CR2-R12.1: no answer was chosen, so the save says so and the visitor QR is one tap away.
  await expect(page.locator(".expo-ask-line")).toHaveText("No follow-up will be drafted. Ask now");
  await page.getByRole("button", { name: "Show the visitor QR" }).click();
  await expect(page.getByRole("img", { name: "Visitor QR code that opens the booth form for this event" })).toBeVisible();
  await checkPage(page);
  const item = page.locator(".expo-item").first();
  await expect(item).toContainText("Badge QR · Hot");
  await expect(item.locator(".pill")).toHaveText("Synced once", { timeout: 20_000 });
  const id = await newestServerId(page);
  // No photo was sent or kept: the details came from the code.
  expect(await readOnly("SELECT source, image IS NULL AS no_photo, agreement FROM captures WHERE id = $1::uuid", [id])).toEqual([{ source: "badge_qr", no_photo: true, agreement: "not_asked" }]);

  await waitCardsRead(page, eventPath, before + 1);
  const card = page.getByRole("region", { name: "Captured cards" }).locator("li.app-card").filter({ hasText: "Meera Badgeholder" });
  await expect(card).toContainText("From the badge QR");
  await expect(card.getByText("Simulated")).toHaveCount(0);
  await checkPage(page);
  await card.getByRole("link", { name: "Review this card" }).click();
  await page.waitForURL(/\/captures\/[0-9a-f-]{36}$/);
  await settled(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Card review: Review this card");
  await expect(page.locator(".ap-page-lede")).toContainText("read from the badge QR code, not from a photo");
  await expect(page.locator("img.cr-img")).toHaveCount(0);
  await expect(page.locator("input[name='name:0']")).toHaveValue("Meera Badgeholder");
  await expect(page.locator("input[name='organisation:0']")).toHaveValue("Iyer Learning Labs");
  await expect(page.locator("input[name='title:0']")).toHaveValue("Head of Training");
  await expect(page.locator("input[name='phone:0']")).toHaveValue("+91 99999 01501");
  await expect(page.locator("input[name='email:0']")).toHaveValue(`meera.${tag}@iyer-labs.example.com`);
  await expect(page.locator("label.cr-field").filter({ hasText: "Name" })).toContainText("From the badge QR.");
  await expect(page.getByRole("heading", { level: 1 }).getByText("Simulated")).toHaveCount(0);
  await expect(page.locator(".xray-tags")).toHaveCount(0);
  await checkPage(page);
  await page.getByRole("button", { name: "Confirm card", exact: true }).click();
  await settled(page);
  await expect(page.locator(".ap-page-lede")).toHaveText("This card is confirmed. Its details came from the badge QR, so no photo was kept.");
});

test("CR2-R12.5: a badge with a phone and an email, given for a follow-up, records a receipt per channel; no 'Ask now'", async ({ page }) => {
  const { eventPath, before } = await openExpo(page);
  const tag = Math.random().toString(36).slice(2, 8);
  const vcard = ["BEGIN:VCARD", "VERSION:3.0", "FN:Farah Twochannel", "ORG:Twochannel Paper Co", "TEL;TYPE=work:+91 99999 01977", `EMAIL:farah.${tag}@twochannel.example.com`, "END:VCARD"].join("\r\n");
  await page.getByRole("radio", { name: "They gave me their card for a follow-up" }).check();
  await chip(page, "Badge QR").click();
  await shutter(page).setInputFiles(badgePhoto(vcard));
  await expect(page.locator("#expo-photo-hint")).toHaveText("Badge QR read. Tap Hot, Warm or Cold to save it.", { timeout: 15_000 });
  await page.getByRole("button", { name: "Warm", exact: true }).click();
  await expect(page.locator(".expo-saved")).toContainText("Saved: Warm.");
  await expect(page.locator(".expo-ask")).toHaveCount(0);
  await expect(page.locator(".expo-item").first().locator(".pill")).toHaveText("Synced once", { timeout: 20_000 });
  const id = await newestServerId(page);
  await waitCardsRead(page, eventPath, before + 1);
  const [cap] = await readOnly("SELECT person_id FROM captures WHERE id = $1::uuid", [id]);
  expect(cap?.person_id).toBeTruthy();
  // One card_given receipt per channel (a rerun in the same copy may match the same person, so channels are compared as a set).
  const receipts = await readOnly("SELECT DISTINCT channel FROM consent_receipts WHERE person_id = $1::uuid AND method = 'card_given' ORDER BY channel", [cap?.person_id]);
  expect(receipts.map((r) => r.channel)).toEqual(["email", "whatsapp"]);
});

test("Badge QR: a code with only a link keeps the photo path and says so", async ({ page }) => {
  await openExpo(page);
  await chip(page, "Badge QR").click();
  await shutter(page).setInputFiles(badgePhoto("https://expo.example.com/badges/40711"));
  await expect(page.locator(".expo-notice")).toHaveText("This QR has no contact card, so the photo is read instead.", { timeout: 15_000 });
  await expect(page.locator("#expo-photo-hint")).toHaveText("Photo ready. Tap Hot, Warm or Cold to save it.");
  await expect(page.locator(".expo-badge")).toHaveCount(0);
  await page.getByRole("button", { name: "Warm", exact: true }).click();
  await expect(page.locator(".expo-saved")).toContainText("Saved: Warm.");
  await expect(page.locator(".expo-item").first()).toContainText("Card photo · Warm");
  // A photo with no code at all says that instead.
  await shutter(page).setInputFiles(cardPhoto(1));
  await expect(page.locator(".expo-notice")).toHaveText("No QR code was found in this photo, so the photo is read instead.", { timeout: 15_000 });
});

test.describe("Voice note with Chromium's fake microphone", () => {
  test("record 2 seconds, sync, and the Simulated transcript becomes the note; no recording remains (AC-R3.3c, AC-R28.6b)", async ({ page }) => {
    const { eventPath } = await openExpo(page);
    await chip(page, "Voice note").click();
    await expect(chip(page, "Voice note")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Step 3: optional quick note")).toHaveCount(0);
    // The recording screen first, for axe and the 320 px fit; its recording is replaced below.
    await page.getByRole("button", { name: "Record a voice note" }).click();
    const status = page.locator(".expo-rec-status");
    await expect(status).toHaveText("Recording");
    await expect(page.getByRole("timer")).toHaveText(/^(1:00|0:5\d) left$/);
    // While recording, the tags and the camera wait.
    await expect(page.getByRole("button", { name: "Hot", exact: true })).toBeDisabled();
    await checkPage(page);
    await page.getByRole("button", { name: "Stop recording" }).click();
    await expect(status).toHaveText(/^Voice note ready: \d+ seconds?\./);
    await checkPage(page);

    // Then the note that is sent: 2 seconds.
    await page.getByRole("button", { name: "Record again" }).click();
    await expect(status).toHaveText("Recording");
    await page.waitForTimeout(2_100);
    await expect(page.getByRole("timer")).toHaveText(/^0:5[6-8] left$/);
    await page.getByRole("button", { name: "Stop recording" }).click();
    await expect(status).toHaveText(/^Voice note ready: [23] seconds\./);

    await shutter(page).setInputFiles(cardPhoto(2));
    await page.getByRole("button", { name: "Hot", exact: true }).click();
    await expect(page.locator(".expo-saved")).toContainText("Saved: Hot, with a voice note.");
    await expect(page.locator(".expo-ask-line")).toHaveText("No follow-up will be drafted. Ask now");
    const item = page.locator(".expo-item").first();
    await expect(item).toContainText("Voice note · Hot");
    await expect(item.locator(".pill")).toHaveText("Synced once", { timeout: 20_000 });
    const id = await newestServerId(page);

    // The capture_voice job turns it into the note and deletes the recording.
    const notes = SIMULATED_TRANSCRIPTS.map((t) => simulateVoiceNote(`[source transcript]\n${t}`).text);
    await expect
      .poll(async () => (await readOnly("SELECT voice_status FROM captures WHERE id = $1::uuid", [id]))[0]?.voice_status, { timeout: 60_000, intervals: [1_000, 2_000] })
      .toBe("done");
    const [row] = await readOnly("SELECT note, note_simulated, audio IS NULL AS no_audio, audio_type FROM captures WHERE id = $1::uuid", [id]);
    expect(notes).toContain(row?.note);
    expect([row?.note_simulated, row?.no_audio, row?.audio_type]).toEqual([true, true, null]);

    await open(page, eventPath);
    const card = page.getByRole("region", { name: "Captured cards" }).locator("li.app-card").filter({ hasText: String(row?.note) });
    await expect(card).toHaveCount(1);
    await expect(card.locator("p").filter({ hasText: `Note: ${String(row?.note)}` }).getByText("Simulated")).toBeVisible();
    await page.goto(`/captures/${id}`);
    await settled(page);
    await expect(page.locator("#capture-note-text")).toHaveValue(String(row?.note));
    await expect(page.getByRole("heading", { name: /^Booth note/ }).getByText("Simulated")).toBeVisible();
    await expect(page.getByText("The voice note was turned into this text, and the recording was deleted.")).toBeVisible();
    await checkPage(page);
  });

  test("a minor at a college fair gets no voice note: the chip is disabled with its reason, and a recording is dropped (AC-R38.8)", async ({ page }) => {
    await persona(page, "Admissions officer");
    await page.getByRole("link", { name: "BrightFuture College Fair" }).click();
    await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
    await page.getByRole("link", { name: "Open Expo Mode" }).click();
    await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
    const age = page.getByRole("group", { name: "Ask: Are you 18 or older?" });
    // A voice note recorded first is thrown away when the visitor is under 18.
    await chip(page, "Voice note").click();
    await page.getByRole("button", { name: "Record a voice note" }).click();
    await expect(page.locator(".expo-rec-status")).toHaveText("Recording");
    await page.getByRole("button", { name: "Stop recording" }).click();
    await expect(page.locator(".expo-rec-status")).toHaveText(/^Voice note ready/);
    await age.getByRole("button", { name: "Under 18" }).click();
    const voice = modes(page).getByRole("button", { name: /^Voice note/ });
    await expect(voice).toBeDisabled();
    await expect(voice).toContainText("Not offered");
    await expect(voice).toHaveAccessibleDescription("Voice notes are not offered for under-18 visitors.");
    await expect(page.getByText("Voice notes are not offered for under-18 visitors.")).toBeVisible();
    await expect(chip(page, "Card photo")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Record a voice note" })).toHaveCount(0);
    await checkPage(page);
    await page.getByRole("button", { name: "Warm", exact: true }).click();
    await shutter(page).setInputFiles(cardPhoto(1));
    await expect(page.locator(".expo-saved")).toHaveText(/^Saved: Warm\. /);
    await expect(page.locator(".expo-item").first()).not.toContainText("Voice note");
    // CR2-R12.1: a minor is not "not asked": a guardian is asked instead, so no "Ask now" and no visitor QR.
    await expect(page.locator(".expo-ask")).toHaveCount(0);
    // The next visitor is an adult: the chip is offered again.
    await age.getByRole("button", { name: "18 or older" }).click();
    await expect(chip(page, "Voice note")).toBeEnabled();
  });
});

test("a blocked microphone gets a plain refusal, asked only when Record is tapped", async ({ page }) => {
  let asked = 0;
  await page.exposeFunction("apMicAsked", () => void (asked += 1));
  await page.addInitScript(() => {
    const md = navigator.mediaDevices;
    if (!md) return;
    md.getUserMedia = async () => {
      await (window as unknown as { apMicAsked: () => Promise<void> }).apMicAsked();
      throw new DOMException("Permission denied", "NotAllowedError");
    };
  });
  await openExpo(page);
  await chip(page, "Voice note").click();
  expect(asked, "no permission request before the tap").toBe(0);
  await page.getByRole("button", { name: "Record a voice note" }).click();
  await expect(page.locator(".expo-voice [role=alert]")).toHaveText(
    "The microphone is blocked for this site, so no voice note can be recorded. Allow the microphone for this site in the browser's settings, or type a note instead.",
  );
  expect(asked).toBe(1);
  await expect(page.locator(".expo-rec-status")).toHaveText("");
  await checkPage(page);
});

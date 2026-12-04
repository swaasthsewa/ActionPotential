// Expo_Mode (tasks 21.2 to 21.6): AC-R3.1, AC-R3.2a, AC-R3.3a, AC-R3.4a, AC-R3.5, AC-R3.7a, AC-R3.9, AC-R3.10, AC-R46.8, AC-R34.10.
// The D6 layout of CR-01 task 40.1: CR1-R43.1, CR1-R43.2, CR1-R15.1, AC-R29.6, OD-T = A. The two-tap capture is unchanged.
// Since CR-01 phase J (CR1-R44.2) the Badge QR and Voice note chips are offered; tests/e2e/capture-modes.spec.ts covers them.
// Signs in as the booth staff Demo_Persona (a staff member), whose copy holds the "Delhi Stationery Expo" Event with five seed cards.
// CR-02 Wave 1 (ZE): W1-E1 CR2-R12.1 (no silent "Not asked": nothing preselected, "No follow-up will be drafted. Ask now" with
// the visitor QR one tap away, the event page's "Ask via QR"; still two taps), W1-E2 CR2-R12.2 (an offline launch at /events
// shows the list and opens a cached capture screen), W1-E3 CR2-R12.3 ("Sign in again to sync N cards" on 401, "Will retry" on
// 503, nothing lost). Written in Wave 1 and not run in it (owner rule): Z0 runs it at the end of the wave.
// CR-02 Wave 2 (ZE): W2-E7 CR2-R23.1 (after a not-asked capture, "Show a QR linked to this card" opens a full-screen dialog
// with a single-use QR for /c/e/<event>?capture=<token> and its expiry in words, the booth QR one tap away; the visitor's own
// browser opens it, answers, and the card then shows their receipt and draft; offline the dialog shows the booth QR and makes
// the linked QR once the card syncs). Two browser contexts: the rep's phone and the visitor's. Written in Wave 2, not run in it.
// W6-03 (CR2-R32.8): below 768 px the folded Judge Mode panel is a pill clear of the agreement answers and the Capture button.
import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";
import { HANDSHAKE_LINE } from "../../src/views/public-consent.ts";

test.describe.configure({ timeout: 120_000 });

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const photo = () => ({ name: "card.png", mimeType: "image/png", buffer: Buffer.concat([PNG, randomBytes(256)]) });

async function openExpo(page: Page): Promise<string> {
  await page.goto("/demo");
  await page.getByRole("button", { name: "Sign in as booth staff" }).click();
  // W6-04 (CR2-R32.9): the booth staff copy opens in Expo Mode.
  await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
  await page.goto("/events");
  await page.getByRole("link", { name: "Delhi Stationery Expo" }).click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
  const eventPath = new URL(page.url()).pathname;
  await page.getByRole("link", { name: "Open Expo Mode" }).click();
  await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Expo Mode" })).toBeVisible();
  await expect(page.locator(".expo[data-ready=true]")).toBeVisible();
  return eventPath;
}

async function capture(page: Page, tag: "Hot" | "Warm" | "Cold"): Promise<number> {
  await page.locator(".expo-shutter input[type=file]").setInputFiles(photo());
  await expect(page.getByRole("button", { name: tag, exact: true })).toBeEnabled();
  const t0 = Date.now();
  await page.getByRole("button", { name: tag, exact: true }).click();
  await expect(page.locator(".expo-saved")).toContainText(`Saved: ${tag}.`);
  return Date.now() - t0;
}

const status = (page: Page) => page.locator(".expo-status");

test("a card is captured in two taps, saved within a second, and synced", async ({ page }) => {
  await openExpo(page);
  const start = Date.now();
  // "Not asked" is first (AC-R3.7a) but no longer preselected (CR2-R12.1): nothing is chosen on a new event, and the line
  // under the answers says what that means.
  const answers = page.getByRole("group", { name: "How did they agree?" });
  await expect(answers.getByRole("radio").first()).toHaveAccessibleName("Not asked");
  for (const r of await answers.getByRole("radio").all()) await expect(r).not.toBeChecked();
  await expect(answers).toHaveAccessibleDescription("Nothing chosen: the card is saved as not asked, and no follow-up is drafted.");
  await page.getByRole("radio", { name: "They gave me their card for a follow-up" }).check();
  const savedMs = await capture(page, "Hot");
  expect(savedMs, "Saved shows within one second of the tag").toBeLessThan(1_000);
  expect(Date.now() - start, "a capture takes under 10 seconds").toBeLessThan(10_000);
  await expect(status(page)).toHaveText(/^Online\. Nothing waiting to sync\. 1 sent from this phone\.$/, { timeout: 15_000 });

  // A card given for a follow-up is not a not-asked save: no "Ask now".
  await expect(page.locator(".expo-ask")).toHaveCount(0);

  // CR2-R12.6 (W5-01) replaces AC-R3.3b: the answer does not stay selected for the next card, also after a reload; each
  // visitor gives their own (this test asserted the old carry-over before).
  await page.reload();
  await expect(page.getByRole("radio", { name: "They gave me their card for a follow-up" })).not.toBeChecked();
});

test("CR2-R12.1: a save with no answer is never silent: 'Ask now' with the visitor QR one tap away, still in two taps", async ({ page }) => {
  const eventPath = await openExpo(page);
  // Two taps from the camera to Saved: the shutter and the tag (AC-R3.7a). The answer is not one of them (AC-R3.7b).
  const t0 = Date.now();
  await capture(page, "Warm");
  expect(Date.now() - t0).toBeLessThan(10_000);
  const ask = page.locator(".expo-ask");
  await expect(ask).toBeVisible();
  await expect(ask.locator(".expo-ask-line")).toHaveText("No follow-up will be drafted. Ask now");
  const show = ask.getByRole("button", { name: "Show the visitor QR" });
  await expect(show).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("img", { name: "Visitor QR code that opens the booth form for this event" })).toBeHidden();
  // One tap away: the booth QR, black on white, with the booth form address under it.
  await show.click();
  await expect(ask.getByRole("button", { name: "Hide the visitor QR" })).toHaveAttribute("aria-expanded", "true");
  const qr = page.getByRole("img", { name: "Visitor QR code that opens the booth form for this event" });
  await expect(qr).toBeVisible();
  await expect(ask.locator(".standee-path")).toHaveText(/\/c\/e\/[A-Za-z0-9_-]+$/);
  const box = await qr.boundingBox();
  expect(box?.width ?? 0, "large enough to scan across the booth table, also at 320 px").toBeGreaterThanOrEqual(160);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  // The queue item says how it was saved.
  await expect(page.locator(".expo-item").first()).toContainText("Not asked");
  // The address is the event's own booth form, the one under the standee QR on the event page.
  const shown = await ask.locator(".standee-path").textContent();
  await page.goto(eventPath);
  await expect(page.locator("#visitor-qr .standee-path")).toContainText(String(shown));

  // The event page counts the not-asked captures and offers "Ask via QR", which goes to the visitor QR.
  const line = page.locator(".event-not-asked");
  await expect(line).toContainText(/\d+ cards? (was|were) saved as not asked, so no follow-up will be drafted/);
  await line.getByRole("link", { name: "Ask via QR" }).click();
  await expect(page).toHaveURL(/#visitor-qr$/);
  await expect(page.locator("#visitor-qr")).toBeInViewport();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

test("with the network off, two captures wait on the phone, survive a reload, and each syncs once", async ({ page, context }) => {
  const eventPath = await openExpo(page);
  // The service worker must control the page before the network goes away.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });

  await context.setOffline(true);
  await expect(status(page)).toHaveText(/^Offline\. 0 waiting to sync\./);
  await expect(page.locator(".expo-net")).toHaveText("Offline: saving on this phone");
  await capture(page, "Hot");
  await expect(page.locator(".ap-toast-region")).toHaveText("Saved offline on this phone");
  await capture(page, "Warm");
  await expect(status(page)).toHaveText(/^Offline\. 2 waiting to sync\./);
  await expect(page.locator(".expo-item .pill")).toHaveText(["Queued offline", "Queued offline"]);

  // A reload with no network: the page comes from the service worker and the queue from IndexedDB.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Expo Mode" })).toBeVisible();
  await expect(status(page)).toHaveText(/^Offline\. 2 waiting to sync\./);

  await context.setOffline(false);
  await expect(status(page)).toHaveText(/^Online\. Nothing waiting to sync\. 2 sent from this phone\.$/, { timeout: 20_000 });
  await expect(page.locator(".expo-net")).toHaveText("Online");
  await expect(page.locator(".expo-item .pill")).toHaveText(["Synced once", "Synced once"]);

  // The seed has five cards at this Event; the two new ones are stored once each and then read (Simulated).
  await page.goto(eventPath);
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("7 cards captured", { exact: false })).toBeVisible({ timeout: 1_000 });
    await expect(page.getByText("Waiting to be read", { exact: false })).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const cards = page.getByRole("region", { name: "Captured cards" }).locator("li.app-card");
  await expect(cards).toHaveCount(7);
  await expect(cards.first().getByText("Simulated")).toBeVisible();
  await expect(cards.first().getByText("Not asked", { exact: true })).toBeVisible();
});

test("CR2-R12.2: the installed app opens offline at /events, shows the list, and opens a cached capture screen", async ({ page, context }) => {
  await openExpo(page);
  // Online once: the list asks the service worker to keep itself and the capture screens it links to.
  await page.goto("/events");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const keys = await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname)));
          const all = keys.flat();
          return all.includes("/events") && all.some((p) => p.startsWith("/capture/"));
        }),
      { timeout: 20_000 },
    )
    .toBe(true);
  const manifest = await (await page.request.get("/manifest.webmanifest")).json();
  expect(manifest.start_url).toBe("/events");

  await context.setOffline(true);
  // A launch from the home screen opens start_url with no network.
  await page.goto("/events");
  await expect(page.getByRole("heading", { level: 1, name: "Events" })).toBeVisible();
  const item = page.locator("li.app-card").filter({ hasText: "Delhi Stationery Expo" });
  await expect(item).toBeVisible();
  await item.getByRole("link", { name: "Open Expo Mode" }).click();
  await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Expo Mode" })).toBeVisible();
  await expect(status(page)).toHaveText(/^Offline\./);
  // And it captures offline as usual.
  await capture(page, "Hot");
  await expect(page.locator(".expo-item .pill").first()).toHaveText("Queued offline");
  await context.setOffline(false);
  await expect(status(page)).toHaveText(/Nothing waiting to sync/, { timeout: 20_000 });
});

test.describe("sync answers (the service worker is blocked so the test can answer for the server)", () => {
  test.use({ serviceWorkers: "block" });

  test("CR2-R12.3: 401 shows 'Sign in again to sync N cards' with a link back here; 503 shows 'Will retry'; nothing is lost", async ({ page }) => {
    await openExpo(page);
    const capturePath = new URL(page.url()).pathname;
    await page.route("**/api/captures", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ ok: false, code: "signed_out", message: "You are signed out." }) }));
    await capture(page, "Hot");
    await capture(page, "Cold");
    const banner = page.locator(".expo-sync-banner");
    await expect(banner).toHaveText(/^Sign in again to sync 2 cards\. They stay saved on this phone until then\. Sign in again$/, { timeout: 20_000 });
    await expect(banner.getByRole("link", { name: "Sign in again" })).toHaveAttribute("href", `/signin?next=${encodeURIComponent(capturePath)}`);
    await expect(page.locator(".expo-item .pill")).toHaveText(["Queued offline", "Queued offline"]);
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);

    // The server is busy: "Will retry", and the cards still wait.
    await page.unroute("**/api/captures");
    await page.route("**/api/captures", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ ok: false, code: "unavailable", message: "Busy." }) }));
    await page.getByRole("button", { name: "Sync now" }).click();
    await expect(banner).toHaveText("The server is busy, so 2 cards wait on this phone. Will retry in 15 seconds.");
    await expect(page.locator(".expo-item .pill")).toHaveText(["Queued offline", "Queued offline"]);

    // Back to normal: both sync once and the banner goes.
    await page.unroute("**/api/captures");
    await page.getByRole("button", { name: "Sync now" }).click();
    await expect(status(page)).toHaveText(/^Online\. Nothing waiting to sync\. 2 sent from this phone\.$/, { timeout: 20_000 });
    await expect(banner).toHaveCount(0);
    await expect(page.locator(".expo-item .pill")).toHaveText(["Synced once", "Synced once"]);
  });
});

// CR1-R15.1: the phone first tries to decode the HEIC photo and export a JPEG; only when it cannot does it ask for a JPEG photo.
// Headless Chromium usually cannot decode HEIC (and this fixture is a header only), so the request is the usual outcome here;
// either outcome passes as long as it is honest: a JPEG queued and saved, or the request with nothing queued.
test("a HEIC photo is converted to JPEG on the phone, or refused with a request for a JPEG photo", async ({ page }) => {
  await openExpo(page);
  for (const brand of ["heic", "msf1"]) {
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Expo Mode" })).toBeVisible();
    // The file input works only once the island has hydrated; a file set before that is never read.
    await expect(page.locator(".expo[data-ready=true]")).toBeVisible();
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from(`ftyp${brand}`), randomBytes(64)]);
    await page.locator(".expo-shutter input[type=file]").setInputFiles({ name: "IMG_0001.HEIC", mimeType: "image/heic", buffer: heic });
    const refused = page.locator("main [role=alert]").filter({ hasText: "Use a JPEG photo" });
    const ready = page.locator("#expo-photo-hint").filter({ hasText: "Photo ready" });
    await expect(refused.or(ready)).toBeVisible();
    if (await refused.isVisible()) {
      await expect(page.locator(".expo-preview")).toHaveCount(0);
      await expect(page.locator(".expo-item")).toHaveCount(0);
      // A tag tapped now only chooses the tag: there is no photo to save.
      await page.getByRole("button", { name: "Hot", exact: true }).click();
      await expect(page.locator(".expo-saved")).toHaveText("");
    } else {
      await page.getByRole("button", { name: "Hot", exact: true }).click();
      await expect(page.locator(".expo-saved")).toContainText("Saved: Hot.");
      // What was queued is a JPEG; once synced the photo leaves the phone, and the server refuses HEIC, so a sync proves it too.
      const kept = await page.evaluate(
        () =>
          new Promise<string[]>((resolve) => {
            const r = indexedDB.open("ap-expo", 1);
            r.onsuccess = () => {
              const all = r.result.transaction("captures").objectStore("captures").getAll();
              all.onsuccess = () => resolve((all.result as { image?: Blob; syncedAt?: string }[]).map((q) => (q.syncedAt ? "synced" : String(q.image?.type))));
            };
          }),
      );
      expect(kept.every((t) => t === "image/jpeg" || t === "synced"), kept.join(", ")).toBe(true);
    }
  }
});

test("the D6 layout at phone width: pill, mode chips, 48 px tags, note, capture button and queue card; tag first works too", async ({ page }) => {
  await openExpo(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Expo Mode: Delhi Stationery Expo");
  await expect(page.locator(".expo-net")).toHaveText("Online");
  // CR1-R44.2 (CR-01 phase J): Badge QR and Voice note work, so all three chips are offered; Card photo is chosen first.
  const modes = page.getByRole("group", { name: "Step 1: choose capture mode" });
  await expect(modes.getByRole("button", { name: "Card photo" })).toHaveAttribute("aria-pressed", "true");
  for (const name of ["Badge QR", "Voice note"]) {
    const chip = modes.getByRole("button", { name, exact: true });
    await expect(chip).toBeEnabled();
    await expect(chip).toHaveAttribute("aria-pressed", "false");
    await expect(chip).not.toContainText("Coming soon");
  }
  const tags = page.getByRole("group", { name: "Step 2: tag the visitor" }).getByRole("button");
  await expect(tags).toHaveText(["Hot", "Warm", "Cold"]);
  const boxes = await Promise.all((await tags.all()).map((t) => t.boundingBox()));
  for (const b of boxes) expect(b?.height ?? 0).toBeGreaterThanOrEqual(48);
  expect(new Set(boxes.map((b) => Math.round(b?.y ?? -1))).size, "the three tags share one row").toBe(1);
  await expect(page.getByLabel("Step 3: optional quick note")).toBeVisible();
  // CR1-R43.2: nothing is measured in a new demo copy, so the button does not promise 10 seconds yet.
  await expect(page.locator(".expo-shutter")).toHaveText("Capture");
  const queue = page.getByRole("region", { name: "Offline queue (each capture syncs once)" });
  await expect(queue.getByRole("button", { name: "Sync now" })).toBeVisible();
  await expect(queue).toContainText("Nothing on this phone yet.");

  // Tag first, then the photo: the photo is the second tap and saves at once.
  await page.getByRole("button", { name: "Cold", exact: true }).click();
  await expect(page.getByRole("button", { name: "Cold", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Step 3: optional quick note").fill("Wants the price list");
  await page.locator(".expo-shutter input[type=file]").setInputFiles(photo());
  await expect(page.locator(".expo-saved")).toContainText("Saved: Cold.");
  await expect(page.getByRole("button", { name: "Cold", exact: true })).toHaveAttribute("aria-pressed", "false");
  const item = queue.locator(".expo-item").first();
  await expect(item).toContainText("Card photo · Cold");
  await expect(item.locator(".pill")).toHaveText("Synced once", { timeout: 15_000 });
  await expect(item).toContainText("Note: Wants the price list");
  // This phone has now measured one capture well under 10 seconds.
  await expect(page.locator(".expo-shutter")).toHaveText("Capture in under 10 seconds");
  await page.reload();
  await expect(page.locator(".expo-shutter")).toHaveText("Capture in under 10 seconds");
  await expectNoHorizontalScroll(page);
});

test("Expo Mode and the event summary fit the viewport and pass axe in every theme", async ({ page }) => {
  const eventPath = await openExpo(page);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  await page.goto(eventPath);
  await expect(page.getByRole("heading", { name: "Event summary" })).toBeVisible();
  await expect(page.getByText("5 people agreed only to a follow-up; ask before adding them to updates.")).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

// W6-03 (CR2-R32.8): booth staff work in a demo copy, so the Judge Mode panel is on the capture screen. On a phone its folded
// full-width bar sat over the agreement answers and the Capture button; below 768 px it is now a pill at the bottom right and a
// control scrolled into view stops above it. At 1440 px the panel is unchanged.
const tour = (page: Page) => page.getByRole("complementary", { name: "Judge Mode tour" });
const tourHead = (page: Page) => tour(page).getByRole("button", { name: /^Judge Mode \(3-minute tour · \d+\/\d+\)$/ });
type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test("CR2-R32.8: on a phone the folded Judge Mode panel is a pill clear of the agreement answers and the Capture button, and still opens", async ({ page }) => {
  await openExpo(page);
  const viewport = page.viewportSize() ?? { width: 1440, height: 900 };
  const head = tourHead(page);
  await expect(head).toBeVisible();
  await expect(head).toHaveAttribute("aria-expanded", "false");
  const bodyId = await head.getAttribute("aria-controls");
  expect(bodyId, "the header button still names the body it opens").toBeTruthy();
  const fullWidth = Math.min(330, viewport.width * 0.92);

  if (viewport.width >= 768) {
    // Desktop: nothing changes. The pill styles apply below 768 px only, so the folded panel keeps its full width.
    await expect(tour(page)).toHaveAttribute("data-compact", "");
    expect(Math.abs(((await tour(page).boundingBox())?.width ?? 0) - fullWidth)).toBeLessThan(1.5);
    return;
  }

  // The pill: at most 48 px tall and 160 px wide, at the bottom right.
  await expect(tour(page)).toHaveAttribute("data-compact", "");
  const pill = await tour(page).boundingBox();
  expect(pill, "the pill is drawn").not.toBeNull();
  if (!pill) return;
  expect(pill.height).toBeLessThanOrEqual(48);
  expect(pill.width).toBeLessThanOrEqual(160);
  expect(pill.x, "on the right").toBeGreaterThan(viewport.width / 2);
  expect(viewport.width - (pill.x + pill.width), "at the right edge").toBeLessThanOrEqual(24);
  expect(viewport.height - (pill.y + pill.height), "at the bottom edge").toBeLessThanOrEqual(24);

  // Each agreement answer and the Capture button, scrolled until it just comes into view at the bottom of the screen, stops
  // above the panel and is the element under its own centre.
  const answers = page.getByRole("group", { name: "How did they agree?" });
  const controls = [...(await answers.locator("label").all()), page.locator(".expo-shutter")];
  expect(controls.length, "four answers and the Capture button").toBeGreaterThanOrEqual(3);
  for (const c of controls) {
    await c.evaluate((el) => el.scrollIntoView({ block: "end", behavior: "instant" }));
    const box = await c.boundingBox();
    const panel = await tour(page).boundingBox();
    expect(box && panel, "both are drawn").toBeTruthy();
    if (!box || !panel) continue;
    expect(box.y + box.height, `${await c.innerText()} is on screen`).toBeLessThanOrEqual(viewport.height);
    expect(overlaps(box, panel), `the Judge Mode panel is clear of "${await c.innerText()}"`).toBe(false);
    const hit = await c.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const under = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return under !== null && el.contains(under);
    });
    expect(hit, `"${await c.innerText()}" is not covered`).toBe(true);
  }

  // Opening still works: the full panel with its steps, then Escape folds it back to the pill.
  await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(`[id="${bodyId}"]`)).toBeVisible();
  await expect(tour(page)).not.toHaveAttribute("data-compact");
  expect(Math.abs(((await tour(page).boundingBox())?.width ?? 0) - fullWidth)).toBeLessThan(1.5);
  await page.keyboard.press("Escape");
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await expect(head).toBeFocused();
  await expect(tour(page)).toHaveAttribute("data-compact", "");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
});

test("a card given for a follow-up gets a follow-up draft on the Approval desk (task 21.5)", async ({ page }) => {
  const eventPath = await openExpo(page);
  await page.getByRole("radio", { name: "They gave me their card for a follow-up" }).check();
  await capture(page, "Hot");
  await expect(status(page)).toHaveText(/Nothing waiting to sync/, { timeout: 15_000 });
  await page.goto(eventPath);
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("Follow-up drafted: waiting on the Approval desk.")).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await page.goto("/approvals");
  await expect(page.locator("li.app-card").filter({ hasText: "thank you for stopping by our stall at Delhi Stationery Expo" }).locator(".app-status")).toHaveText("Waiting for you");
});

// ---------- CR-02 W2-E7: the booth handshake QR ----------

const handshakeDialog = (page: Page) => page.getByRole("dialog", { name: "Ask the visitor to scan this" });

test("CR2-R23.1: after a not-asked capture the rep shows a QR linked to the card; the visitor answers on their own phone and the card gains their receipt and draft", async ({ page, browser, clientIp }, info) => {
  await openExpo(page);
  await capture(page, "Warm");
  await expect(status(page)).toHaveText(/Nothing waiting to sync/, { timeout: 15_000 });
  const ask = page.locator(".expo-ask");
  const open = ask.getByRole("button", { name: "Show a QR linked to this card" });
  await expect(open).toHaveAttribute("aria-haspopup", "dialog");
  // The booth QR stays one tap away beside it (CR2-R12.1).
  await expect(ask.getByRole("button", { name: "Show the visitor QR" })).toBeVisible();
  await open.click();

  // Full screen, with the QR as large as the phone allows, its expiry in words and a Close button.
  const dialog = handshakeDialog(page);
  await expect(dialog).toBeVisible();
  const qr = dialog.getByRole("img", { name: "QR code that opens the booth form for this visitor" });
  await expect(qr).toBeVisible({ timeout: 15_000 });
  await expect(dialog.locator(".expo-hs-expiry")).toHaveText(/^Works once, until .+ \((29|30) minutes left\)\.$/);
  const address = String(await dialog.locator(".expo-hs-path").textContent());
  expect(address).toMatch(/\/c\/e\/[A-Za-z0-9_-]+\?capture=[A-Za-z0-9_-]{43}$/);
  const viewport = page.viewportSize() ?? { width: 360, height: 740 };
  const dialogBox = await dialog.boundingBox();
  expect(dialogBox?.width ?? 0, "the dialog fills the screen").toBeGreaterThanOrEqual(viewport.width - 1);
  const box = await qr.boundingBox();
  expect(box?.width ?? 0, "large enough to scan from a phone at arm's length").toBeGreaterThanOrEqual(Math.min(viewport.width, 576) * 0.75);
  await expect(dialog.getByRole("button", { name: "Close" })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);

  // For a visitor whose phone cannot read it: the booth QR, and back.
  await dialog.getByRole("button", { name: "Show the booth QR instead" }).click();
  await expect(dialog.getByRole("img", { name: "Visitor QR code that opens the booth form for this event" })).toBeVisible();
  await expect(dialog).toContainText("their answer is not linked to this card");
  await dialog.getByRole("button", { name: "Show this visitor's QR again" }).click();
  await expect(qr).toBeVisible();

  // Esc closes it and gives focus back; opening it again shows the same QR (one token per card).
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
  await open.click();
  await expect(dialog.locator(".expo-hs-path")).toHaveText(address);

  // The visitor's own phone: a second browser context with no session.
  const visitor = await browser.newContext({
    viewport: { width: 360, height: 740 },
    hasTouch: true,
    extraHTTPHeaders: { "x-forwarded-for": `${clientIp.split(".").slice(0, 3).join(".")}.9` },
  });
  try {
    const vp = await visitor.newPage();
    const link = new URL(address);
    await vp.goto(`${link.pathname}${link.search}`);
    await expect(vp.getByText(HANDSHAKE_LINE)).toBeVisible();
    await expect(vp.locator("input[type=hidden][name=capture]")).toHaveValue(link.searchParams.get("capture") ?? "");
    await vp.locator("input[name=name]").fill("Meera Visitor");
    await vp.locator("input[name=email]").fill(`e2e-hs-${randomBytes(4).toString("hex")}@example.com`);
    await vp.locator("input[value=follow_up]").check();
    const send = vp.getByRole("button", { name: "Send" });
    await expect(send).toBeEnabled({ timeout: 30_000 });
    await send.click();
    await vp.waitForURL(/\/c\/r\/[A-Za-z0-9_-]+/);
    await expect(vp.getByRole("heading", { level: 1, name: "Your receipt" })).toBeVisible();
    // The same QR again on the visitor's phone: the plain booth form (single use).
    await vp.goto(`${link.pathname}${link.search}`);
    await expect(vp.getByText(HANDSHAKE_LINE)).toHaveCount(0);
  } finally {
    await visitor.close();
  }

  // The rep's phone hears that the visitor answered, and the card shows the receipt and the draft.
  await expect(dialog.locator(".expo-hs-line")).toHaveText(/^The visitor answered on their phone\./, { timeout: 30_000 });
  await expect(qr).toBeHidden();
  await dialog.getByRole("link", { name: "Open this card" }).click();
  await page.waitForURL(/\/captures\/[0-9a-f-]{36}#visitor-answer$/);
  const answer = page.getByRole("region", { name: "The visitor's own answer" });
  await expect(answer).toContainText("Answered on their own phone on");
  await expect(answer).toContainText("Receipt: Follow-up by email. Consent valid, signed and recorded with this card.");
  await expect(async () => {
    await page.reload();
    await expect(answer.getByRole("list", { name: "Drafts from their answer" })).toContainText(/Follow-up: (Draft waiting|Blocked by the consent check)/, { timeout: 1_000 });
  }).toPass({ timeout: 30_000, intervals: [1_000, 2_000] });
  await expect(answer).not.toContainText("Meera");
  await expect(answer.getByRole("link", { name: "Open the Approval desk" })).toHaveAttribute("href", "/approvals");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolationsInAllThemes(page);
  info.annotations.push({ type: "CR2", description: "W2-E7 two browser contexts" });
});

test("CR2-R23.1 offline: the dialog says the linked QR needs the card on the server and shows the booth QR; back online it makes the QR", async ({ page, context }) => {
  await openExpo(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await expect(status(page)).toHaveText(/^Offline\./);
  await capture(page, "Cold");
  await page.locator(".expo-ask").getByRole("button", { name: "Show a QR linked to this card" }).click();
  const dialog = handshakeDialog(page);
  await expect(dialog.locator(".expo-hs-line")).toHaveText(/^Offline: this visitor's QR needs the card on the server first/);
  await expect(dialog.getByRole("img", { name: "Visitor QR code that opens the booth form for this event" })).toBeVisible();
  await expect(dialog.getByRole("img", { name: "QR code that opens the booth form for this visitor" })).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await context.setOffline(false);
  // The queue syncs on its own once the network is back, and then the linked QR is made.
  await expect(dialog.getByRole("img", { name: "QR code that opens the booth form for this visitor" })).toBeVisible({ timeout: 30_000 });
  await expect(dialog.locator(".expo-hs-expiry")).toHaveText(/^Works once, until /);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
});

test("CR2-R12.6: the agreement never carries over: after a 'card given' save the next card has nothing chosen, also after a reload", async ({ page }) => {
  await openExpo(page);
  const agree = page.getByRole("group", { name: "How did they agree?" });
  const hint = page.locator("#expo-agree-hint");
  const nothing = "Nothing chosen: the card is saved as not asked, and no follow-up is drafted.";
  await agree.getByRole("radio", { name: "They gave me their card for a follow-up" }).check();
  await capture(page, "Hot");
  for (const radio of await agree.getByRole("radio").all()) await expect(radio).not.toBeChecked();
  await expect(hint).toHaveText(nothing);
  await page.reload();
  await expect(page.locator(".expo[data-ready=true]")).toBeVisible();
  for (const radio of await page.getByRole("group", { name: "How did they agree?" }).getByRole("radio").all()) await expect(radio).not.toBeChecked();
  await expect(page.locator("#expo-agree-hint")).toHaveText(nothing);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("ap-expo-agree:"))), "no answer is kept on the phone").toEqual([]);
});

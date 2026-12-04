// The public showcase home and the Judge_Tour (CR-01 tasks 37.1, 37.2 and 38.1): CR1-R25.1 to CR1-R25.5, CR1-P5, CR1-R24.1 to
// CR1-R24.4, CR1-R23.3 and CR1-P4 (no motion at off), Addendum 15.6, 15.14 D1, 16.8 and 16.12. Needs DEMO_ENABLED=true.
//   Signed out, / shows the hero (h1, three pills, the launch card), the Venn, the X-ray curtain, the playground, the product
//   cycle and the two teasers, with the showcase chrome; each persona button lands on its page in a new demo copy.
//   The Judge_Tour opens from its header, keeps ticks across reloads, and a step link starts one copy and opens the step's page;
//   later steps reuse that copy.
//   "With the database stopped" (CR1-P5): a browser test cannot stop the server's Postgres, so it checks the part the browser can
//   see. Every /api/* request is aborted and recorded, and / must render completely without one. The server side is covered by
//   tests/unit/showcase-imports.test.ts (the showcase reaches no store, web-data or pg) and by app/page.tsx, which reads no
//   session (so opens no database connection) when the request has no session cookie. The phase gate also runs this spec with
//   Postgres stopped.
import type { Locator, Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";
import { settled } from "./demo-helpers.ts";

test.describe.configure({ timeout: 120_000 });

const H1 = "Every conversation you already had becomes one consented pipeline.";
const PILLS = ["Frankenstein · Stitch four sources", "DPDP receipts built in", "All facts link to evidence"];
const LAUNCH = ["Enter as founder", "Expo booth staff (one-hand app)", "Admissions and minors rule"];
const CYCLE = ["Today and Kanban", "The Stitch Board", "Autopsy and outcome desk", "Consent chain and Expo"];

const tour = (page: Page): Locator => page.getByRole("complementary", { name: "Judge Mode tour" });
const tourHead = (page: Page): Locator => tour(page).getByRole("button", { name: /^Judge Mode \(3-minute tour · \d+\/11\)$/ });
const launch = (page: Page): Locator => page.getByRole("region", { name: "Try in 3 minutes with sample data" });
const cycle = (page: Page): Locator => page.getByRole("region", { name: "Explore every closed loop" });
const sessionCookie = async (page: Page): Promise<string | undefined> => (await page.context().cookies()).find((c) => c.name === "ap_session")?.value;

/** Opens / without a session (and, unless kept, without stored tour progress). */
async function showcase(page: Page, opts: { keepStorage?: boolean } = {}): Promise<void> {
  await page.context().clearCookies();
  await page.goto("/");
  if (!opts.keepStorage) {
    await page.evaluate(() => localStorage.removeItem("ap-judge-tour"));
    await page.reload();
  }
  await settled(page);
  await expect(page.getByRole("heading", { level: 1, name: H1 })).toBeVisible();
}

/** Opens the tour panel if it is folded, and returns its body's steps. */
async function openTour(page: Page): Promise<Locator> {
  const head = tourHead(page);
  await expect(head).toBeVisible();
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  return tour(page).getByRole("listitem");
}

test("signed out, / is the showcase: hero, launch card, Venn, curtain, playground, product cycle and teasers", async ({ page }) => {
  await showcase(page);
  const pills = page.getByRole("list", { name: "Highlights" }).getByRole("listitem");
  await expect(pills).toHaveText(PILLS);
  await expect(pills.nth(2).locator(".spark-dot")).toHaveCount(1);
  for (const name of LAUNCH) await expect(launch(page).getByRole("button", { name })).toBeVisible();
  await expect(launch(page).getByText("Simulated sandbox")).toBeVisible();
  await expect(page.locator("#venn-stage")).toBeVisible();
  await expect(page.locator("#venn-stage")).toContainText("Sample data");
  await expect(page.getByRole("region", { name: "Drag the curtain: noisy Hinglish exports to a verified pipeline card." })).toBeVisible();
  await expect(page.getByRole("region", { name: "Test Indian trade-talk patterns and the Consent Gate rules" })).toBeVisible();
  const cards = cycle(page).getByRole("listitem");
  await expect(cards).toHaveCount(4);
  for (const [i, name] of CYCLE.entries()) await expect(cards.nth(i)).toContainText(name);
  await expect(cycle(page).getByRole("link", { name: /Consent chain and Expo/ })).toHaveAttribute("href", "/trust");
  await expect(page.getByRole("link", { name: "See how it works" })).toHaveAttribute("href", "/how-it-works");
  await expect(page.getByRole("link", { name: "See pricing" })).toHaveAttribute("href", "/pricing");
  // The chrome: the showcase nav, the Simulated demo tag and the sample-data sentence.
  const nav = page.getByRole("navigation", { name: "Main" });
  for (const name of ["Product", "How it works", "Pricing", "Trust", "Kiro Lab", "Try the demo"]) await expect(nav.getByRole("link", { name, exact: true })).toHaveCount(1);
  await expect(page.locator(".ap-topbar").getByRole("button", { name: "Simulated demo" })).toBeVisible();
  await expect(page.locator(".ap-legal")).toContainText("All contact names, quotes and phones here are sample data.");
  await expect(tourHead(page)).toBeVisible();
});

test("/ renders completely without any /api request (CR1-P5; see the note at the top on the stopped database)", async ({ page }) => {
  const apiCalls: string[] = [];
  await page.route("**/api/**", (route) => {
    apiCalls.push(new URL(route.request().url()).pathname);
    return route.abort();
  });
  await page.context().clearCookies();
  await page.goto("/");
  await settled(page);
  await expect(page.getByRole("heading", { level: 1, name: H1 })).toBeVisible();
  await expect(page.locator("#venn-stage")).toBeVisible();
  await expect(page.locator(".playground-output")).toBeVisible();
  // Running the playground and moving the curtain stay in the browser too.
  await page.getByRole("button", { name: "Extract facts and check consent" }).click();
  // CR2-R17.2 (W1-K2): the range input moves the split at every width; below 640 px it replaces the hidden handle
  // (showcase-islands.spec.ts).
  const split = page.getByLabel("X-ray split position");
  await expect(split).toBeVisible();
  await split.fill("30");
  await page.waitForLoadState("networkidle");
  expect(apiCalls).toEqual([]);
});

// CR2-R8.3 (W1-A3): with JavaScript off, / and /pricing show their content, not the old root "Loading…" (app/loading.tsx is
// gone; tests/unit/loading-states.test.ts keeps every signed-in route's own skeleton). Nothing here waits for a script.
test.describe("with JavaScript off", () => {
  test.use({ javaScriptEnabled: false });

  test("CR2-R8.3: / and /pricing render their content, not Loading…", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: H1 })).toBeVisible();
    await expect(launch(page)).toBeVisible();
    await expect(cycle(page)).toBeVisible();
    for (const name of LAUNCH) await expect(launch(page).getByRole("button", { name })).toBeVisible();
    await expect(page.getByText("Loading…")).toHaveCount(0);
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
    await expectNoHorizontalScroll(page);

    await page.goto("/pricing");
    await expect(page.getByRole("heading", { level: 1, name: "Plans and prices" })).toBeVisible();
    await expect(page.getByText("Loading…")).toHaveCount(0);
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });
});

test("Enter as founder lands on Today in a new demo copy; / then stays Today for that member", async ({ page }) => {
  await showcase(page);
  await launch(page).getByRole("button", { name: "Enter as founder" }).click();
  await page.waitForURL((u) => u.pathname === "/" && u.search === "");
  await settled(page);
  await expect(page.getByRole("heading", { level: 1, name: /Today/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Demo actions" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: H1 })).toHaveCount(0);
  await page.reload();
  await settled(page);
  await expect(page.getByRole("region", { name: "Demo actions" })).toBeVisible();
  // In the copy the tour is still there, and the showcase is one step away.
  await expect(tourHead(page)).toBeVisible();
  await page.goto("/?view=showcase");
  await settled(page);
  await expect(page.getByRole("heading", { level: 1, name: H1 })).toBeVisible();
});

test("Expo booth staff open Expo Mode and admissions open the student under 18 on his guardian request, each in a new copy", async ({ page }) => {
  await showcase(page);
  await launch(page).getByRole("button", { name: "Expo booth staff (one-hand app)" }).click();
  await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
  await showcase(page);
  await launch(page).getByRole("button", { name: "Admissions and minors rule" }).click();
  // CR1-R25.4, CR1-R46.2: the minor's page, on its guardian card.
  await page.waitForURL(/\/people\/[0-9a-f-]{36}#guardian$/);
  await settled(page);
  await expect(page.getByRole("heading", { level: 1, name: "Aarav Patel" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Guardian consent" })).toContainText("Minor · guardian request · pending");
});

test("a product cycle card starts a copy and opens its page; the Stitch Board card opens the stitched sample person", async ({ page }) => {
  await showcase(page);
  await cycle(page).getByRole("button", { name: /The Stitch Board/ }).click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  await settled(page);
  await expect(page.locator("main")).toContainText("Priya Nair");
});

test("Judge Mode: the header button toggles the panel, ticks persist across reloads, and the current step is highlighted", async ({ page }) => {
  await showcase(page);
  const head = tourHead(page);
  // CR2-R33.2 (W5-05): 11 steps (was 9); ticking 1 and 9 still stores [1,9], as before.
  await expect(head).toHaveText(/Judge Mode \(3-minute tour · 0\/11\)/);
  const steps = await openTour(page);
  await expect(steps).toHaveCount(11);
  await expect(tour(page).getByRole("link", { name: /^1\. Try the Hinglish playground/ })).toHaveAttribute("aria-current", "step");
  await tour(page).getByRole("checkbox", { name: /^1\. / }).check();
  await tour(page).getByRole("checkbox", { name: /^9\. / }).check();
  await expect(head).toHaveText(/· 2\/11\)/);
  // Each row is one 44 px label holding the checkbox and the link.
  const box = await tour(page).locator(".ap-hud-step").first().boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await page.reload();
  await settled(page);
  await expect(tourHead(page)).toHaveText(/· 2\/11\)/);
  await openTour(page);
  await expect(tour(page).getByRole("checkbox", { name: /^1\. / })).toBeChecked();
  await expect(tour(page).getByRole("checkbox", { name: /^9\. / })).toBeChecked();
  await expect(tour(page).getByRole("checkbox", { name: /^3\. / })).not.toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem("ap-judge-tour"))).toContain('"done":[1,9]');
  // Closing it folds the panel to the header, and that is remembered too.
  await tourHead(page).click();
  await expect(tourHead(page)).toHaveAttribute("aria-expanded", "false");
  await expect(tour(page).getByRole("listitem")).toHaveCount(0);
  await page.reload();
  await settled(page);
  await expect(tourHead(page)).toHaveAttribute("aria-expanded", "false");
});

test("Judge Mode: a step link signed out starts one demo copy and opens the step; later steps reuse that copy (16.12)", async ({ page }) => {
  await showcase(page);
  await openTour(page);
  await tour(page).getByRole("link", { name: /^3\. Cross-filter the pipeline funnel/ }).click();
  await page.waitForURL((u) => u.pathname === "/pipeline");
  await settled(page);
  const copy = await sessionCookie(page);
  expect(copy, "the step started a demo copy").toBeTruthy();
  await openTour(page);
  await expect(tour(page).getByRole("link", { name: /^3\. / })).toHaveAttribute("aria-current", "step");
  // Inside the copy each step is a plain link: no new sign-in, so the session stays the same.
  await tour(page).getByRole("link", { name: /^4\. Hover the facts/ }).click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  await settled(page);
  await openTour(page);
  await expect(tour(page).getByRole("link", { name: /^4\. / })).toHaveAttribute("aria-current", "step");
  await tour(page).getByRole("link", { name: /^6\. Move the clock 30 days/ }).click();
  await page.waitForURL((u) => u.pathname === "/revival");
  await settled(page);
  await openTour(page);
  await expect(tour(page).getByRole("link", { name: /^1\. / })).toHaveAttribute("href", "/?view=showcase");
  await tour(page).getByRole("link", { name: /^1\. / }).click();
  await page.waitForURL((u) => u.pathname === "/" && u.search === "?view=showcase");
  await settled(page);
  await expect(page.getByRole("heading", { level: 1, name: H1 })).toBeVisible();
  expect(await sessionCookie(page), "one copy for the whole tour").toBe(copy);
  // W5-03 (CR2-R32.7): inside the copy the persona page is part of the app and offers a fresh copy instead: its buttons carry
  // no `next`, so nothing is reused from there (before W5-03, "Sign in as owner" with `next` reused this copy).
  await page.goto("/demo?next=%2Fpipeline");
  await settled(page);
  await expect(page.getByRole("button", { name: "Start a fresh copy as owner", exact: true })).toBeVisible();
  await expect(page.getByText("This replaces your current demo copy.", { exact: true })).toBeVisible();
  // The link's `next` is not carried inside a copy. W6-04 (CR2-R32.9): the owner's button sends none, so it makes a new copy;
  // the staff buttons send their own "expo".
  const sent = (p: string) => page.locator(`main .app-list form[action="/api/auth/demo"]:has(input[name=persona][value=${p}]) input[name=next]`);
  await expect(sent("owner")).toHaveCount(0);
  for (const p of ["booth_staff", "admissions_officer"]) await expect(sent(p)).toHaveValue("expo");
  expect(await sessionCookie(page), "opening the persona page changes nothing").toBe(copy);
});

// CR2-R33.2 (W5-05): step 9 used to link to /lab; it now opens Expo Mode, whose event exists only in a copy, so a visitor's
// link starts one, as do the new steps 10 (paste and stitch) and 11 (the quick lead).
test("Judge Mode: steps 9 to 11 start a demo copy for a visitor: Expo Mode, the paste box and the quick lead", async ({ page }) => {
  await showcase(page);
  await openTour(page);
  await expect(tour(page).getByRole("link", { name: /^9\. / })).toHaveAttribute("href", "/demo?next=expo");
  // W6-01 (CR2-R5.4): /lab is public, so a visitor's "Kiro Lab" link in step 9 opens it straight away.
  await expect(tour(page).getByRole("link", { name: "Kiro Lab", exact: true })).toHaveAttribute("href", "/lab");
  await expect(tour(page).getByRole("link", { name: /^10\. Paste a chat and watch it stitch to Priya Nair$/ })).toHaveAttribute("href", "/demo?next=%2Fdemo%23paste");
  await expect(tour(page).getByRole("link", { name: /^11\. Add a quick lead$/ })).toHaveAttribute("href", "/demo?next=%2Fpeople%2Fnew");
  await expect(tour(page).locator(".ap-hud-note")).toHaveText("Steps 3 to 11 open in your own demo copy, made as the owner with sample data.");
});

test("nothing scrolls sideways at 320 px, and at 360 px the tour starts as its header button alone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await showcase(page);
  await expectNoHorizontalScroll(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.evaluate(() => localStorage.removeItem("ap-judge-tour"));
  await page.reload();
  await settled(page);
  await expectNoHorizontalScroll(page);
  await expect(tourHead(page)).toHaveAttribute("aria-expanded", "false");
  const box = await tour(page).boundingBox();
  expect(box?.height ?? 999, "folded to the header").toBeLessThanOrEqual(60);
  // Open, it still fits the screen.
  await openTour(page);
  await expectNoHorizontalScroll(page);
});

test("the tour folds while the legal strip is on screen, so the strip is never covered", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await showcase(page);
  await openTour(page);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(tourHead(page)).toHaveAttribute("aria-expanded", "false");
  const strip = await page.locator(".ap-legal").boundingBox();
  const panel = await tour(page).boundingBox();
  expect(strip && panel ? strip.y + strip.height <= panel.y + 1 || panel.x >= strip.x + strip.width : false, "the panel header sits clear of the strip").toBe(true);
});

test("/ passes axe in every theme, with the tour open", async ({ page }) => {
  await showcase(page);
  await openTour(page);
  await expectNoAxeViolationsInAllThemes(page);
});

test("at the off motion level nothing animates on /, even after hovering a card and a button", async ({ page }) => {
  await showcase(page);
  await page.evaluate(() => localStorage.setItem("ap-motion", "off"));
  await page.reload();
  await settled(page);
  await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
  await cycle(page).getByRole("link", { name: /Consent chain and Expo/ }).hover();
  await launch(page).getByRole("button", { name: "Enter as founder" }).hover();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await page.evaluate(() => localStorage.removeItem("ap-motion"));
});

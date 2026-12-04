// Shell chrome (tasks 14.2, 15.1, 15.2): CR1-R18.2, CR1-R18.3, CR1-R18.4, CR1-R19.1 to CR1-R19.4, CR1-R20.1, CR1-R20.2,
// CR1-R20.4, CR1-R21.1, CR1-R22.1, CR1-R22.2, AC-R34.4, AC-R34.6, AC-R34.10. Runs in each Playwright project (1440, 360 and
// 320 px). /signin and /demo need no account; the signed-in checks make a fresh owner.
// CR-02 W5-03 (CR2-R32.7): the top bar on /demo for the three viewers: a visitor and a member of a real workspace get the
// showcase nav as before, a member of a demo copy gets the member nav and Sign out, as on Today. WRITTEN IN WAVE 5, NOT RUN.
// CR-02 W6-01 (CR2-R5.4): a demo copy's member nav ends with Kiro Lab (/lab); a real workspace's has none. WRITTEN, NOT RUN.
import type { Locator, Page } from "@playwright/test";
import { expect, expectNoHorizontalScroll, newOwner, test } from "./fixtures.ts";
import { open, persona } from "./demo-helpers.ts";

const THEMES = [
  ["light", "Light"],
  ["dark", "Dark"],
  ["kiroween", "Kiroween"],
  ["system", "System"],
] as const;
const LEVELS = [
  ["full", "Full"],
  ["calm", "Calm"],
  ["off", "Off"],
] as const;

const bar = (page: Page) => page.locator("header#ap-topbar");
const themeGroup = (page: Page) => page.getByRole("group", { name: "Theme" });
const motionGroup = (page: Page) => page.getByRole("group", { name: "Motion level" });
const strip = (page: Page) => page.getByRole("contentinfo");

/** The islands have hydrated once the theme switch has read <html> and pressed one button. */
async function hydrated(page: Page): Promise<void> {
  await expect(themeGroup(page).locator('[aria-pressed="true"]')).toHaveCount(1);
  await expect(motionGroup(page).locator('[aria-pressed="true"]')).toHaveCount(1);
}

async function box(l: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const b = await l.boundingBox();
  expect(b, "element has a box").not.toBeNull();
  return b ?? { x: 0, y: 0, width: 0, height: 0 };
}

/**
 * Records <html data-theme>, data-motion and data-motion-chosen at the moment <body> is created, which is before anything
 * can be painted, so the values come from the nonced init script in <head> and not from the islands.
 */
async function recordBeforePaint(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __apAtBody?: { theme: string | null; motion: string | null; chosen: boolean } };
    const observer = new MutationObserver(() => {
      if (!document.body) return;
      const root = document.documentElement;
      w.__apAtBody = { theme: root.getAttribute("data-theme"), motion: root.getAttribute("data-motion"), chosen: root.hasAttribute("data-motion-chosen") };
      observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true });
  });
}

const atBody = (page: Page) =>
  page.evaluate(() => (window as unknown as { __apAtBody?: { theme: string | null; motion: string | null; chosen: boolean } }).__apAtBody ?? null);

/** The bar, brand and switches; every control in the bar is at least 44 px high; the page heading is not under the bar. */
async function expectBar(page: Page): Promise<void> {
  await hydrated(page);
  await expect(bar(page)).toBeVisible();
  await expect(bar(page).getByRole("link", { name: "ActionPotential" })).toBeVisible();
  for (const [, label] of THEMES) await expect(themeGroup(page).getByRole("button", { name: label, exact: true })).toBeVisible();
  for (const [, label] of LEVELS) await expect(motionGroup(page).getByRole("button", { name: label, exact: true })).toBeVisible();
  // The skip link is left out: it is a 1 px box until it has focus (checked in its own test).
  for (const control of await bar(page).locator("a:visible:not(.ap-skip), button:visible").all()) {
    expect((await box(control)).height, await control.innerText()).toBeGreaterThanOrEqual(44);
  }
  // The clearance island measures the bar after hydration, so poll until the page has moved below it.
  const heading = page.getByRole("heading", { level: 1 }).first();
  await expect
    .poll(async () => {
      const b = await box(bar(page));
      return (await box(heading)).y - (b.y + b.height);
    }, { message: "the page heading starts below the bar" })
    .toBeGreaterThanOrEqual(0);
  await expectNoHorizontalScroll(page);
}

/**
 * The nav is on its own row under the brand (below 980 px as Addendum 15.3 asks, and also wider, where it does not fit beside
 * the brand and the switches). At 1440 px every link is in view; narrower, the nav scrolls inside itself, never the page.
 */
async function expectNavRow(page: Page, nav: Locator): Promise<void> {
  const width = page.viewportSize()?.width ?? 0;
  const brand = await box(bar(page).getByRole("link", { name: "ActionPotential" }));
  const n = await box(nav);
  expect(n.y, "nav on its own row").toBeGreaterThanOrEqual(brand.y + brand.height);
  expect(n.x + n.width, "nav inside the viewport").toBeLessThanOrEqual(width);
  if (width >= 1440) {
    const { scroll, client } = await nav.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(scroll, "every nav link in view at 1440 px").toBeLessThanOrEqual(client);
  }
}

test("sign-in shows the bar with the brand and both switches but no nav, and nothing scrolls sideways", async ({ page }) => {
  await open(page, "/signin");
  await expectBar(page);
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await expect(bar(page).getByRole("button", { name: "Simulated demo" })).toHaveCount(0);
});

test("a signed-in member gets the member nav with the current page and Sign out", async ({ page }) => {
  await newOwner(page);
  await open(page, "/");
  await expectBar(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "People" })).not.toHaveAttribute("aria-current", /.*/);
  await expect(nav.getByRole("link", { name: "Admin" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Settings" })).toHaveCount(0);
  // W6-01 (CR2-R5.4): Kiro Lab is in a demo copy's member nav only, never a real workspace's.
  await expect(nav.getByRole("link", { name: "Kiro Lab" })).toHaveCount(0);
  await expect(nav.getByRole("button", { name: "Sign out" })).toHaveCount(1);
  await expectNavRow(page, nav);

  await open(page, "/people");
  await expect(nav.getByRole("link", { name: "People" })).toHaveAttribute("aria-current", "page");
  await expectNoHorizontalScroll(page);
});

test("/demo is a showcase page: the showcase nav, the Simulated demo tag and the sample-data sentence", async ({ page }) => {
  await open(page, "/demo");
  await expectBar(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  for (const name of ["Product", "How it works", "Pricing", "Trust", "Kiro Lab"]) await expect(nav.getByRole("link", { name, exact: true })).toHaveCount(1);
  await expect(nav.getByRole("link", { name: "Try the demo" })).toHaveAttribute("aria-current", "page");
  await expectNavRow(page, nav);
  await expect(bar(page).getByRole("button", { name: "Simulated demo" })).toBeVisible();
  await expect(strip(page)).toContainText("All contact names, quotes and phones here are sample data.");
  // W5-03: still the visitor's bar: no Sign out and no "Search or jump".
  await expect(nav.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  await expect(bar(page).getByRole("button", { name: /^Search or jump/ })).toHaveCount(0);
});

test("/demo in a demo copy has the app's own bar: the member nav and Sign out, as on Today, with the Simulated demo tag (CR2-R32.7)", async ({ page }) => {
  await persona(page, "Owner");
  const nav = page.getByRole("navigation", { name: "Main" });
  const today = await nav.getByRole("link").allInnerTexts();
  await open(page, "/demo");
  await expectBar(page);
  expect(await nav.getByRole("link").allInnerTexts()).toEqual(today);
  await expect(nav.getByRole("link", { name: "Today" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Consent" })).toBeVisible();
  await expect(nav.locator("[aria-current=page]")).toHaveCount(0);
  await expect(nav.getByRole("button", { name: "Sign out" })).toHaveCount(1);
  // W6-01 (CR2-R5.4): "Kiro Lab" left this list of showcase links: in a copy it is the member nav's last link, to /lab.
  for (const name of ["Product", "How it works", "Pricing", "Trust", "Try the demo"]) await expect(nav.getByRole("link", { name, exact: true })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Kiro Lab", exact: true })).toHaveAttribute("href", "/lab");
  await expect(nav.getByRole("link").last()).toHaveText("Kiro Lab");
  await expectNavRow(page, nav);
  await expect(bar(page).getByRole("button", { name: /^Search or jump/ })).toBeVisible();
  await expect(bar(page).getByRole("button", { name: "Simulated demo" })).toBeVisible();
  await expect(strip(page)).toContainText("All contact names, quotes and phones here are sample data.");
  // Other showcase pages keep the showcase nav inside a copy.
  await open(page, "/trust");
  await expect(nav.getByRole("link", { name: "Try the demo" })).toBeVisible();
});

test("/demo for a member of a real workspace is unchanged: the showcase nav, no Sign out (CR2-R32.7)", async ({ page }) => {
  await newOwner(page);
  await open(page, "/demo");
  await expectBar(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  for (const name of ["Product", "How it works", "Pricing", "Trust", "Kiro Lab"]) await expect(nav.getByRole("link", { name, exact: true })).toHaveCount(1);
  await expect(nav.getByRole("link", { name: "Try the demo" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Today" })).toHaveCount(0);
  await expect(nav.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  await expect(bar(page).getByRole("button", { name: /^Search or jump/ })).toBeVisible();
  await expect(bar(page).getByRole("button", { name: "Simulated demo" })).toBeVisible();
});

test("each theme is applied at once, fires aptheme, persists across a reload and is on <html> before first paint", async ({ page }) => {
  await recordBeforePaint(page);
  await open(page, "/signin");
  await hydrated(page);
  await page.evaluate(() => {
    const w = window as unknown as { __apThemes?: unknown[] };
    w.__apThemes = [];
    window.addEventListener("aptheme", (e) => w.__apThemes?.push((e as CustomEvent).detail));
  });
  for (const [theme, label] of THEMES) {
    await test.step(theme, async () => {
      const button = themeGroup(page).getByRole("button", { name: label, exact: true });
      await button.click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(button).toHaveAttribute("aria-pressed", "true");
      await expect(themeGroup(page).locator('[aria-pressed="true"]')).toHaveCount(1);
      expect(await page.evaluate(() => localStorage.getItem("ap-theme"))).toBe(theme);
      expect(await page.evaluate(() => (window as unknown as { __apThemes?: unknown[] }).__apThemes?.at(-1))).toEqual({ theme });

      await page.reload();
      expect((await atBody(page))?.theme, "set by the init script before <body>").toBe(theme);
      await expect(themeGroup(page).getByRole("button", { name: label, exact: true })).toHaveAttribute("aria-pressed", "true");
      await page.evaluate(() => {
        const w = window as unknown as { __apThemes?: unknown[] };
        w.__apThemes = [];
        window.addEventListener("aptheme", (e) => w.__apThemes?.push((e as CustomEvent).detail));
      });
    });
  }
});

test("the motion choice is applied, marked chosen, and persists across a reload before first paint", async ({ page }) => {
  await recordBeforePaint(page);
  await open(page, "/signin");
  await hydrated(page);
  for (const [level, label] of [LEVELS[1], LEVELS[2], LEVELS[0]]) {
    await test.step(level, async () => {
      const button = motionGroup(page).getByRole("button", { name: label, exact: true });
      await button.click();
      await expect(page.locator("html")).toHaveAttribute("data-motion", level);
      await expect(page.locator("html")).toHaveAttribute("data-motion-chosen", "");
      await expect(button).toHaveAttribute("aria-pressed", "true");
      expect(await page.evaluate(() => localStorage.getItem("ap-motion"))).toBe(level);

      await page.reload();
      expect(await atBody(page)).toMatchObject({ motion: level, chosen: true });
      await expect(motionGroup(page).getByRole("button", { name: label, exact: true })).toHaveAttribute("aria-pressed", "true");
    });
  }
});

test("the skip link is hidden until focused and moves focus to #main", async ({ page }) => {
  await open(page, "/signin");
  await hydrated(page);
  const skip = page.getByRole("link", { name: "Skip to content" });
  expect((await box(skip)).width, "visually hidden before focus").toBeLessThanOrEqual(1);
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  expect((await box(skip)).height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("main");
  await expect(page.locator("#main main")).toHaveCount(1);
});

test("the legal strip ends the page with the fixed text and pill, once, and no sample-data sentence outside a demo", async ({ page }) => {
  await open(page, "/signin");
  await expect(strip(page)).toHaveCount(1);
  await expect(strip(page)).toContainText("Not legal advice. Keeps signed records of what each person agreed to and lets them withdraw at any time.");
  await expect(strip(page)).toContainText("Click-to-send hand-over. Nothing is sent automatically.");
  await expect(strip(page)).not.toContainText("sample data");
  await expect(page.getByText("Not legal advice.")).toHaveCount(1);
  const main = await box(page.locator("#main"));
  expect((await box(strip(page))).y).toBeGreaterThanOrEqual(main.y + main.height);
  await expectNoHorizontalScroll(page);
});

test("the toast region is a polite status; a toast shows for about 2.6 seconds, as text", async ({ page }) => {
  await open(page, "/signin");
  await hydrated(page);
  const region = page.locator(".ap-toast-region");
  await expect(region).toHaveCount(1);
  await expect(region).toHaveAttribute("role", "status");
  await expect(region).toHaveAttribute("aria-live", "polite");
  await expect(region).toBeEmpty();

  await page.evaluate(() => window.dispatchEvent(new CustomEvent("aptoast", { detail: { message: "<b>Saved</b> to drafts" } })));
  await expect(region).toHaveText("<b>Saved</b> to drafts");
  await expect(region.locator("b")).toHaveCount(0);
  await page.waitForTimeout(1_500);
  await expect(region).toHaveText("<b>Saved</b> to drafts");
  await expect(region).toBeEmpty({ timeout: 3_000 });
});

test("the modal opens from the Simulated demo tag, traps focus, closes on Esc and returns focus to its opener", async ({ page }) => {
  await open(page, "/demo");
  await hydrated(page);
  const opener = bar(page).getByRole("button", { name: "Simulated demo" });
  const dialog = page.getByRole("dialog", { name: "About this demo" });
  await expect(dialog).toHaveCount(0);

  await opener.click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("sample data");
  await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
  // The page behind a modal <dialog> is inert: Tab never reaches it (focus may only leave for the browser itself).
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Tab");
    const outside = await dialog.evaluate((d) => {
      const el = document.activeElement;
      return el !== null && el !== document.body && !d.contains(el);
    });
    expect(outside, "focus never lands on the page behind the dialog").toBe(false);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();

  await opener.click();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

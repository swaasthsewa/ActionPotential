// Motion level before first paint and CR1-P4 (tasks 13.2, 14.1): CR1-R21.1, CR1-R21.2, CR1-R23.3, CR1-R23.4, AC-R34.7, AC-R34.8.
// The level is read from localStorage `ap-motion` by the nonced init script and set on <html data-motion>. At off, and under
// emulated reduced motion with nothing stored, no CSS animation or transition may run, even after hovering a button.
import type { Page } from "@playwright/test";
import { expect, newOwner, test } from "./fixtures.ts";
import { open, settled } from "./demo-helpers.ts";

const LEVELS = ["full", "calm", "off"] as const;
type Level = (typeof LEVELS)[number];
const SWEEP_STEP: Record<Level, string> = { full: "140ms", calm: "220ms", off: "0ms" };

/** Stores a motion level for this origin (or clears it), then reloads so the init script reads it before first paint. */
async function storeMotion(page: Page, level: Level | null): Promise<void> {
  await page.evaluate((l) => (l ? localStorage.setItem("ap-motion", l) : localStorage.removeItem("ap-motion")), level);
  await page.reload();
  await settled(page);
}

async function motionState(page: Page): Promise<{ motion: string | null; chosen: boolean; sweep: string; scroll: string }> {
  return page.evaluate(() => {
    const root = document.documentElement;
    const style = getComputedStyle(root);
    return {
      motion: root.getAttribute("data-motion"),
      chosen: root.hasAttribute("data-motion-chosen"),
      sweep: style.getPropertyValue("--sweep-step").trim(),
      scroll: style.scrollBehavior,
    };
  });
}

/** Hovers the first visible button (or link when the page has no button), then counts the running animations. */
async function animationsAfterHover(page: Page): Promise<number> {
  const target = (await page.getByRole("button").count()) > 0 ? page.getByRole("button").first() : page.getByRole("link").first();
  await target.hover();
  // Give a transition time to start: one frame is enough for getAnimations() to list it.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return page.evaluate(() => document.getAnimations().length);
}

test("each stored motion level is applied before first paint on /signin and on a signed-in page", async ({ page }) => {
  await open(page, "/signin");
  for (const level of LEVELS) {
    await storeMotion(page, level);
    expect(await motionState(page), `/signin at ${level}`).toEqual({
      motion: level,
      chosen: true,
      sweep: SWEEP_STEP[level],
      scroll: level === "off" ? "auto" : "smooth",
    });
  }

  await page.evaluate(() => localStorage.removeItem("ap-motion"));
  await newOwner(page);
  await open(page, "/settings");
  for (const level of LEVELS) {
    await storeMotion(page, level);
    const state = await motionState(page);
    expect(state.motion, `/settings at ${level}`).toBe(level);
    expect(state.chosen).toBe(true);
    expect(state.sweep).toBe(SWEEP_STEP[level]);
  }
});

test("with nothing stored the level is full and nothing is marked chosen", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page, "/signin");
  await storeMotion(page, null);
  expect(await motionState(page)).toEqual({ motion: "full", chosen: false, sweep: "140ms", scroll: "smooth" });
});

test("CR1-P4: at off no animation or transition runs after hovering a button", async ({ page }) => {
  await open(page, "/signin");
  await storeMotion(page, "off");
  expect(await animationsAfterHover(page), "/signin at off").toBe(0);

  await newOwner(page);
  await open(page, "/settings");
  expect((await motionState(page)).motion).toBe("off");
  expect(await animationsAfterHover(page), "/settings at off").toBe(0);
});

test("CR1-P4: under reduced motion with nothing stored the level is off and no animation or transition runs", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/signin");
  await storeMotion(page, null);
  expect(await motionState(page)).toEqual({ motion: "off", chosen: false, sweep: "0ms", scroll: "auto" });
  expect(await animationsAfterHover(page), "/signin under reduced motion").toBe(0);

  await newOwner(page);
  await open(page, "/settings");
  expect((await motionState(page)).motion).toBe("off");
  expect(await animationsAfterHover(page), "/settings under reduced motion").toBe(0);
});

test("a stored full level wins over reduced motion, because the user chose it", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/signin");
  await storeMotion(page, "full");
  expect(await motionState(page)).toEqual({ motion: "full", chosen: true, sweep: "140ms", scroll: "smooth" });
});

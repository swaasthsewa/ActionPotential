// Motion level before first paint and CR1-P4 (tasks 13.2, 14.1): CR1-R21.1, CR1-R21.2, CR1-R23.3, CR1-R23.4, AC-R34.7, AC-R34.8.
// The level is read from localStorage `ap-motion` by the nonced init script and set on <html data-motion>. At off, and under
// emulated reduced motion with nothing stored, no CSS animation or transition may run, even after hovering a button.
// CR-02 W2-K5 (CR2-R26.3): the paste-and-stitch board on /demo draws in at full and shows its end state at once at off.
// The CR-02 test was written in Wave 2 and not run by the zone (owner rule: local e2e runs only at the end of a wave, by Z0).
import type { Page } from "@playwright/test";
import { expect, newOwner, test } from "./fixtures.ts";
import { open, persona, settled } from "./demo-helpers.ts";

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
      // In milliseconds: the production CSS minifier may write 140ms as .14s (Next.js 16, Turbopack), which is the same time.
      sweep: ((v: string) => {
        const m = /^(-?[\d.]+)(ms|s)$/.exec(v);
        return m ? `${Math.round(Number(m[1]) * (m[2] === "s" ? 1000 : 1))}ms` : v;
      })(style.getPropertyValue("--sweep-step").trim()),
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
  await open(page, "/admin");
  for (const level of LEVELS) {
    await storeMotion(page, level);
    const state = await motionState(page);
    expect(state.motion, `/admin at ${level}`).toBe(level);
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
  await open(page, "/admin");
  expect((await motionState(page)).motion).toBe("off");
  expect(await animationsAfterHover(page), "/admin at off").toBe(0);
});

test("CR1-P4: under reduced motion with nothing stored the level is off and no animation or transition runs", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/signin");
  await storeMotion(page, null);
  expect(await motionState(page)).toEqual({ motion: "off", chosen: false, sweep: "0ms", scroll: "auto" });
  expect(await animationsAfterHover(page), "/signin under reduced motion").toBe(0);

  await newOwner(page);
  await open(page, "/admin");
  expect((await motionState(page)).motion).toBe("off");
  expect(await animationsAfterHover(page), "/admin under reduced motion").toBe(0);
});

test("a stored full level wins over reduced motion, because the user chose it", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/signin");
  await storeMotion(page, "full");
  expect(await motionState(page)).toEqual({ motion: "full", chosen: true, sweep: "140ms", scroll: "smooth" });
});

test("CR2-R26.3: the paste board draws in at full, and at off shows the joined end state with nothing running", async ({ page }) => {
  test.setTimeout(120_000);
  await persona(page, "Owner");
  await open(page, "/demo");
  const paste = page.getByRole("region", { name: "Paste a chat and watch it stitch" });
  await paste.getByRole("button", { name: "Paste and stitch" }).click();
  await page.waitForURL((u) => u.pathname === "/demo" && u.searchParams.has("pasted"));
  await expect(async () => {
    await page.reload();
    await expect(page.locator(".demo-stitch[data-stage=joined]")).toHaveCount(1, { timeout: 1_000 });
  }).toPass({ timeout: 90_000, intervals: [1_000, 2_000] });

  await storeMotion(page, "full");
  const running = await page.evaluate(() => document.getAnimations().filter((a) => (a.effect as KeyframeEffect | null)?.target?.closest?.(".demo-stitch")).length);
  expect(running, "the veins and the hub animate at full").toBeGreaterThan(0);

  await storeMotion(page, "off");
  expect(await page.evaluate(() => document.getAnimations().length), "nothing runs at off").toBe(0);
  const end = await page.evaluate(() => ({
    veins: [...document.querySelectorAll(".demo-stitch-vein")].map((v) => getComputedStyle(v).strokeDashoffset),
    hub: getComputedStyle(document.querySelector(".demo-stitch-hub-group") as Element).opacity,
  }));
  expect(end.veins.length).toBe(2);
  for (const o of end.veins) expect(["0", "0px"]).toContain(o);
  expect(end.hub).toBe("1");
  await expect(page.locator(".demo-stitch-sentence")).toHaveText(/^The pasted chat joined Priya Nair: 2 sources, one person\./);
});

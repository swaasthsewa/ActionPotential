// The showcase islands on / signed out (CR-01 tasks 37.3, 37.4 and 37.5): CR1-R26.1 to CR1-R26.3, CR1-R27.1 to CR1-R27.4,
// CR1-R28.1 to CR1-R28.4, CR1-P6, OD-L = B, CR1-R23.1, Addendum 15.14 D1; CR2-R17.2 (CR-02 W1-K2).
//   Venn: every region by click, Enter and Space fills the inspector; parallax at full and 640 px and wider only.
//   X-ray curtain: arrow keys, Home and End, the range input and a pointer drag move one split (--xray through the CSSOM);
//   at 360 px, 320 px and the off motion level the handle and divider hide and the labelled range input, visible and 44 px
//   high, moves the split from the keyboard (CR2-R17.2). The split runs from 25 to 85 and every page show starts at 52: on
//   load, after leaving and coming back, and after a back-forward cache restore; nothing focuses the handle or the range on
//   load, and at 25 the raw panel's first message is whole at 1440 px (CR2-R17.3, W6-02).
//   Playground: the three presets, the first loaded on page load (also in the server render,
//   before any of the App's script), HTML input shown as text with no
//   dialog, and no network request on run.
//   axe on the three islands in every theme, wide and at 360 px.
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect, expectNoHorizontalScroll, test, THEMES, withoutAppScript } from "./fixtures.ts";
import { settled } from "./demo-helpers.ts";

const venn = (page: Page): Locator => page.locator("#venn-stage");
const inspector = (page: Page): Locator => venn(page).locator(".venn-inspector");
const curtain = (page: Page): Locator => page.getByRole("region", { name: "Drag the curtain: noisy Hinglish exports to a verified pipeline card." });
const handle = (page: Page): Locator => curtain(page).getByRole("slider", { name: "Drag to compare raw input and stitched output" });
const range = (page: Page): Locator => curtain(page).getByLabel("X-ray split position");
const playground = (page: Page): Locator => page.getByRole("region", { name: "Test Indian trade-talk patterns and the Consent Gate rules" });
const output = (page: Page): Locator => playground(page).locator(".playground-output");
const runButton = (page: Page): Locator => playground(page).getByRole("button", { name: "Extract facts and check consent" });

/** The --xray value the island wrote on the curtain through the CSSOM. */
async function xray(page: Page): Promise<string> {
  return curtain(page).locator(".curtain-wrap").evaluate((el) => (el as HTMLElement).style.getPropertyValue("--xray"));
}

/** Opens / signed out and waits until the islands are interactive (the curtain writes its first split on mount). */
async function showcase(page: Page): Promise<void> {
  await page.context().clearCookies();
  await page.goto("/");
  await settled(page);
  await expect.poll(() => xray(page)).toBe("52%");
}

async function storeMotion(page: Page, level: "full" | "calm" | "off"): Promise<void> {
  await page.evaluate((l) => localStorage.setItem("ap-motion", l), level);
  await page.reload();
  await settled(page);
  await expect.poll(() => xray(page)).toBe("52%");
}

/** axe (WCAG 2 A and AA) on the three islands, in each theme, once colours have settled. */
async function axeIslands(page: Page): Promise<void> {
  for (const theme of THEMES) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"), undefined, { timeout: 5_000 });
    const results = await new AxeBuilder({ page }).include("#venn-stage").include(".curtain-section").include(".playground").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const summary = results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
    expect(summary, `axe violations in the ${theme} theme`).toEqual([]);
  }
}

test.describe("the Venn (CR1-R26)", () => {
  test("every circle and node is a named button; click, Enter and Space fill the inspector and the header pill", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await showcase(page);
    await expect(venn(page).locator(".kicker").first()).toHaveText("Interactive Venn · Move pointer or click regions");
    await expect(venn(page).getByText("Sample data", { exact: true })).toBeVisible();
    await expect(venn(page).locator("svg")).toHaveAttribute("viewBox", "0 0 420 290");
    await expect(venn(page).locator("g.plx-back .venn-memory, g.plx-mid .venn-evidence, g.plx-front .venn-consent")).toHaveCount(3);
    await expect(venn(page).locator("g.plx-front .venn-gate, g.plx-front .venn-core")).toHaveCount(2);
    await expect(inspector(page)).toHaveAttribute("aria-live", "polite");

    const regions = venn(page).getByRole("button");
    await expect(regions).toHaveCount(5);
    const names = await regions.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
    expect(names.map((n) => n.split(":")[0])).toEqual(["Conversation memory", "Grounded evidence", "Signed consent passport", "Consent Gate", "Core"]);
    // The core is chosen when the page loads, and its count shows on the node.
    // The name holds the node's drawn words in order, "6 ready" then "Act now" (WCAG 2.5.3, label in name).
    const core = venn(page).getByRole("button", { name: /^Core: \d+ ready, act now$/ });
    await expect(core).toHaveAttribute("aria-pressed", "true");
    await expect(core.locator("text").first()).toHaveText(/^\d+ ready$/);
    await expect(inspector(page).locator("strong")).toHaveText(/^\d+ ready$/);

    const expected: [RegExp, string, RegExp][] = [
      [/^Conversation memory: /, "Conversation memory", /people? found across chats, mail and cards\. Role emails and shared phones are never merged automatically\./],
      [/^Grounded evidence: /, "Grounded evidence", /points? to a quote or a card region\. Uncertain ones go to Review/],
      [/^Signed consent passport: /, "Signed consent passport", /^\d+ active receipts?, \d+ withdrawn, \d+ minors? protected\./],
      [/^Consent Gate: /, "Consent Gate", /held back by the Consent Gate until a basis is recorded\./],
      [/^Core: /, "", /in memory, with evidence behind every fact and a valid consent basis\./],
    ];
    for (const how of ["click", "Enter", " "] as const) {
      for (const [name, title, description] of expected) {
        // Start from another region each time, so every activation is seen on its own.
        const other = expected.find((e) => e[0] !== name)?.[0] ?? /^Core: /;
        await venn(page).getByRole("button", { name: other }).click();
        const region = venn(page).getByRole("button", { name });
        if (how === "click") await region.click();
        else {
          await region.focus();
          await page.keyboard.press(how);
        }
        await expect(region, `${how} on ${name}`).toHaveAttribute("aria-pressed", "true");
        await expect(venn(page).locator('[role="button"][aria-pressed="true"]')).toHaveCount(1);
        if (title) await expect(inspector(page).locator("strong")).toHaveText(title);
        await expect(inspector(page).locator("p")).toHaveText(description);
        await expect(venn(page).locator(".venn-pill")).toContainText(title || "Core");
      }
    }
    // Space does not scroll the page.
    const y = await page.evaluate(() => window.scrollY);
    await core.focus();
    await page.keyboard.press(" ");
    expect(await page.evaluate(() => window.scrollY)).toBe(y);
  });

  test("parallax moves the layers at full and 640 px or wider, and never at off or at 360 px (CR1-R23.1)", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await showcase(page);
    const front = venn(page).locator("g.plx-front");
    const transform = () => front.evaluate((el) => getComputedStyle(el).transform);
    await venn(page).scrollIntoViewIfNeeded();
    await page.mouse.move(1270, 890);
    await expect.poll(transform).not.toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);

    await storeMotion(page, "off");
    await page.mouse.move(10, 10);
    await page.mouse.move(1270, 890);
    expect(await transform()).toBe("none");
    // At off the node does not lift on hover either.
    await venn(page).getByRole("button", { name: /^Core: / }).hover();
    expect(await venn(page).locator(".venn-core").evaluate((el) => getComputedStyle(el).transform)).toBe("none");

    await storeMotion(page, "full");
    await page.setViewportSize({ width: 360, height: 740 });
    await page.mouse.move(350, 730);
    expect(await transform()).toBe("none");
  });
});

/** Below 640 px and at off: no handle or divider; the range is visible, labelled, 44 px high, and the keyboard moves the split. */
async function rangeOnly(page: Page, label: string, width: number): Promise<void> {
  await expect(handle(page), label).toBeHidden();
  await expect(curtain(page).locator(".curtain-divider"), label).toBeHidden();
  await expect(range(page), label).toBeVisible();
  await expect(curtain(page).locator(".curtain-range label"), label).toBeVisible();
  await expect(curtain(page).locator(".curtain-range label"), label).toHaveText("X-ray split position");
  await expect(range(page), label).toHaveAccessibleDescription("Move the slider, or use the arrow keys, to show more of the raw input or more of the stitched card.");
  const box = await range(page).boundingBox();
  if (!box) throw new Error(`${label}: the range is not laid out`);
  expect(box.height, `${label}: 44 px target`).toBeGreaterThanOrEqual(44);
  expect(box.x, `${label}: inside the viewport`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${label}: inside the viewport`).toBeLessThanOrEqual(width);

  // Keyboard: Tab reaches the range; arrows, Home and End move the one split, written to --xray.
  await range(page).focus();
  await expect(range(page), label).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(range(page), label).toHaveValue("53");
  expect(await xray(page), label).toBe("53%");
  await page.keyboard.press("Home");
  await expect(range(page), label).toHaveValue("25");
  expect(await xray(page), label).toBe("25%");
  await page.keyboard.press("End");
  await expect(range(page), label).toHaveValue("85");
  expect(await xray(page), label).toBe("85%");
  // The raw panel still lies over the stitched card and is clipped at the split, so the range changes what is shown.
  expect(await curtain(page).locator(".curtain-before").evaluate((el) => getComputedStyle(el).clipPath), label).not.toBe("none");
  await expect(curtain(page).getByText("Raw input: WhatsApp .txt + scanned card + .eml"), label).toBeVisible();
  await page.keyboard.press("Home");
  await expect(curtain(page).getByRole("link", { name: "Draft revival" }), label).toBeVisible();
  // Still only the island's one CSSOM write, no style attribute anywhere else.
  expect(await curtain(page).locator("[style]").evaluateAll((els) => els.map((e) => e.getAttribute("style"))), label).toEqual(["--xray: 25%;"]);
}

test.describe("the X-ray curtain (CR1-R27)", () => {
  test("arrow keys, Home, End and the range move one split, written to --xray; the panels carry the sample's content", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await showcase(page);
    await expect(curtain(page).locator(".kicker")).toHaveText("Before and after X-ray slider");
    await expect(handle(page)).toHaveAttribute("aria-valuemin", "25");
    await expect(handle(page)).toHaveAttribute("aria-valuemax", "85");
    await expect(handle(page)).toHaveAttribute("aria-valuenow", "52");
    await expect(range(page)).toHaveValue("52");
    const box = await handle(page).boundingBox();
    expect(box && Math.round(box.width)).toBe(46);

    await handle(page).focus();
    await page.keyboard.press("ArrowRight");
    await expect(handle(page)).toHaveAttribute("aria-valuenow", "57");
    await expect(range(page)).toHaveValue("57");
    expect(await xray(page)).toBe("57%");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(handle(page)).toHaveAttribute("aria-valuenow", "47");
    await page.keyboard.press("Home");
    await expect(handle(page)).toHaveAttribute("aria-valuenow", "25");
    expect(await xray(page)).toBe("25%");
    await page.keyboard.press("End");
    await expect(handle(page)).toHaveAttribute("aria-valuenow", "85");
    await page.keyboard.press("ArrowRight");
    await expect(handle(page)).toHaveAttribute("aria-valuenow", "85");

    await range(page).fill("30");
    await expect(handle(page)).toHaveAttribute("aria-valuenow", "30");
    expect(await xray(page)).toBe("30%");
    // The clip and the divider follow the split once the eased move ends: the raw panel covers 30% of the curtain.
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"), undefined, { timeout: 5_000 });
    expect(await curtain(page).locator(".curtain-before").evaluate((el) => getComputedStyle(el).clipPath)).not.toBe("none");
    const wrapBox = await curtain(page).locator(".curtain-wrap").boundingBox();
    const line = await curtain(page).locator(".curtain-divider").boundingBox();
    if (!wrapBox || !line) throw new Error("the curtain is not laid out");
    expect(Math.abs(line.x + line.width / 2 - (wrapBox.x + wrapBox.width * 0.3))).toBeLessThan(3);

    // Content of D1, from the sample, as text.
    const before = curtain(page).locator(".curtain-before");
    await expect(before.getByText("Raw input: WhatsApp .txt + scanned card + .eml")).toBeVisible();
    await expect(before.locator(".curtain-noise")).toHaveText(/^Noise filtered: \d+ newsletters? skipped$/);
    expect(await before.locator(".curtain-bubbles").first().locator("li").count()).toBeGreaterThan(0);
    await expect(before.locator(".curtain-meta").first()).toHaveText(/ · /);
    const after = curtain(page).locator(".curtain-after");
    await expect(after.getByText("Merged across 3 sources")).toBeVisible();
    await expect(after.locator("h3")).not.toBeEmpty();
    // The stall line shows only when the sample person is stalled.
    for (const line of await after.locator(".curtain-stalled").all()) await expect(line).toHaveText(/^Stalled: .+ \(\d+ days? quiet\)$/);
    await expect(after.locator(".curtain-fact-label")).toHaveText(["Quoted price", "Tracked promise"]);
    await expect(after.getByRole("heading", { name: "Rules in force" })).toBeVisible();
    await expect(after.getByRole("link", { name: "Open Stitch Board" })).toHaveAttribute("href", /^\/|^#$/);
    await expect(after.getByRole("link", { name: "Draft revival" })).toHaveAttribute("href", /^\/|^#$/);
    expect(await curtain(page).locator("[style]").evaluateAll((els) => els.map((e) => e.getAttribute("style")))).toEqual(["--xray: 30%;"]);

    // A link that gets keyboard focus under the raw panel is uncovered.
    await handle(page).focus();
    await page.keyboard.press("End");
    await after.getByRole("link", { name: "Open Stitch Board" }).focus();
    await expect.poll(async () => Number(await handle(page).getAttribute("aria-valuenow"))).toBeLessThan(85);
  });

  test("a pointer drags the handle with pointer capture, across the curtain and past its ends", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await showcase(page);
    await curtain(page).scrollIntoViewIfNeeded();
    const wrap = await curtain(page).locator(".curtain-wrap").boundingBox();
    const h = await handle(page).boundingBox();
    if (!wrap || !h) throw new Error("the curtain is not laid out");
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(wrap.x + wrap.width * 0.25, h.y + h.height / 2, { steps: 8 });
    await expect.poll(async () => Number(await handle(page).getAttribute("aria-valuenow"))).toBeLessThanOrEqual(26);
    expect(Number(await handle(page).getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(24);
    // The capture keeps the drag going outside the curtain; the split stops at 85.
    await page.mouse.move(wrap.x + wrap.width + 200, h.y + 300, { steps: 8 });
    await expect(handle(page)).toHaveAttribute("aria-valuenow", "85");
    await page.mouse.up();
    await expect(range(page)).toHaveValue("85");
    await expect(handle(page)).toBeFocused();
  });

  for (const width of [360, 320]) {
    test(`at ${width} px the handle and divider hide and the range input is visible and keyboard usable (CR2-R17.2)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 740 });
      await showcase(page);
      await curtain(page).scrollIntoViewIfNeeded();
      await rangeOnly(page, `${width} px`, width);
      await expectNoHorizontalScroll(page);
    });
  }

  for (const width of [1440, 360, 320]) {
    test(`at ${width} px every page show starts at 52, with nothing focused on load (CR2-R17.3)`, async ({ page }) => {
      await page.setViewportSize({ width, height: width > 640 ? 900 : 740 });
      await showcase(page);
      // At 640 px and below the handle is hidden and the range input is the control (CR2-R17.2), so the handle's own
      // value is read only where it shows.
      const wide = width > 640;
      const atStart = async (when: string): Promise<void> => {
        if (wide) await expect(handle(page), when).toHaveAttribute("aria-valuenow", "52");
        await expect(range(page), when).toHaveValue("52");
        expect(await xray(page), when).toBe("52%");
        if (wide) await expect(handle(page), when).not.toBeFocused();
        await expect(range(page), when).not.toBeFocused();
      };
      await atStart("on load");

      // Moved to the end, then away to another page and back: the browser does not restore the old value (autocomplete off).
      await range(page).focus();
      await page.keyboard.press("End");
      await expect(range(page)).toHaveValue("85");
      await page.goto("/how-it-works");
      await settled(page);
      await page.goBack();
      await settled(page);
      await expect.poll(() => xray(page)).toBe("52%");
      await atStart("after Back");
      await page.goForward();
      await settled(page);
      await page.goBack();
      await settled(page);
      await expect.poll(() => xray(page)).toBe("52%");
      await atStart("after Forward and Back");

      // Playwright's Chromium runs without the back-forward cache, so a cache restore is the pageshow event it fires, with
      // persisted set: the dragged split goes back to 52 and the focused range lets go, so Page Down scrolls the page again.
      await range(page).focus();
      await page.keyboard.press("Home");
      await expect(range(page)).toHaveValue("25");
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
      await atStart("after a back-forward cache restore");
    });
  }

  test("at the minimum the raw panel's first message is visible and no word of its first line is cut, at 1440 px (CR2-R17.3)", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await showcase(page);
    await range(page).focus();
    await page.keyboard.press("Home");
    await expect(handle(page)).toHaveAttribute("aria-valuenow", "25");
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"), undefined, { timeout: 5_000 });
    const first = curtain(page).locator(".curtain-before .curtain-bubble").first();
    await first.scrollIntoViewIfNeeded();
    await expect(first.locator(".curtain-meta")).toBeVisible();
    await expect(first.locator(".curtain-text")).toBeVisible();
    // The raw panel is clipped at --xray of its own width (clip-path: inset(0 calc(100% - var(--xray)) 0 0)). The words of a
    // line are measured with a Range over the text, not the span's box (a grid item as wide as its column): the first line
    // of the time and author and of the message ends inside the clip, so no word on it is cut.
    const lines = await curtain(page).locator(".curtain-before").evaluate((panel) => {
      const box = panel.getBoundingClientRect();
      const clipRight = box.left + (box.width * parseFloat(getComputedStyle(panel.closest(".curtain-wrap") ?? panel).getPropertyValue("--xray"))) / 100;
      const bubble = panel.querySelector(".curtain-bubble");
      return [".curtain-meta", ".curtain-text"].map((sel) => {
        const el = bubble?.querySelector(sel);
        const range = document.createRange();
        if (el) range.selectNodeContents(el);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        const top = Math.min(...rects.map((r) => r.top));
        const firstLine = rects.filter((r) => Math.abs(r.top - top) < 2);
        return {
          sel,
          text: el?.textContent ?? "",
          left: Math.min(...firstLine.map((r) => r.left)),
          right: Math.max(...firstLine.map((r) => r.right)),
          panelLeft: box.left,
          clipRight,
        };
      });
    });
    for (const l of lines) {
      expect(l.text.trim().length, `${l.sel} has text`).toBeGreaterThan(0);
      expect(l.left, `${l.sel} starts inside the raw panel`).toBeGreaterThanOrEqual(l.panelLeft);
      expect(l.right, `${l.sel}: the first line "${l.text}" ends inside the clip at 25%`).toBeLessThanOrEqual(l.clipRight);
    }
  });

  test("at the off level the handle and divider hide and the range input is visible and keyboard usable (CR2-R17.2)", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await showcase(page);
    await expect(handle(page)).toBeVisible();
    await storeMotion(page, "off");
    await curtain(page).scrollIntoViewIfNeeded();
    await rangeOnly(page, "off", 1280);
    // At off the split jumps: nothing animates.
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  });
});

test.describe("the playground (CR1-R28, CR1-P6, OD-L = B)", () => {
  test("the first preset is loaded on page load; each chip fills the snippet and its result", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await showcase(page);
    await expect(playground(page).locator(".kicker")).toHaveText("Zero-signup live playground");
    await expect(playground(page).locator(".sim-tag")).toHaveText("Simulated extractor · no network call");
    await expect(playground(page).locator(".sim-tag em")).toHaveText("Simulated");
    const chips = playground(page).getByRole("group", { name: "Sample snippets" }).getByRole("button");
    await expect(chips).toHaveText(["Hinglish WhatsApp + ₹ price", "Industrial machinery .eml thread", "College fair minor (under 18, guardian gate)"]);
    await expect(chips.nth(0)).toHaveAttribute("aria-pressed", "true");
    const box = playground(page).getByLabel("Editable source snippet");
    await expect(box).not.toHaveValue("");
    await expect(output(page)).toHaveAttribute("aria-live", "polite");

    const want: [number, string, RegExp][] = [
      [0, "Consent valid · draft ready for approval", /₹/],
      [1, "Consent valid · draft ready for approval", /Rs|INR|₹|lakh|L/],
      [2, "Held: under 18, needs a guardian receipt", /^None quoted$/],
    ];
    for (const [i, badge, amount] of want) {
      await chips.nth(i).click();
      await expect(chips.nth(i)).toHaveAttribute("aria-pressed", "true");
      await expect(playground(page).locator('.chip[aria-pressed="true"]')).toHaveCount(1);
      await expect(box).not.toHaveValue("");
      await expect(output(page).locator(".playground-badge")).toHaveText(badge);
      await expect(output(page).locator(".playground-person")).not.toHaveText("No name found");
      await expect(output(page).locator(".playground-row").nth(0).locator("dd")).toHaveText(amount);
      await expect(output(page).locator(".playground-row").nth(2).locator("dd")).toHaveText(/\.$/);
    }

    // Editing the snippet unpresses the chip; the button reads the new text.
    await box.fill("Meera: Abhi nahi chahiye, message band karo");
    await expect(playground(page).locator('.chip[aria-pressed="true"]')).toHaveCount(0);
    await runButton(page).click();
    await expect(output(page).locator(".playground-badge")).toHaveText("Blocked: withdrawn or clear no");
    await expect(output(page).locator(".playground-person")).toHaveText("Meera");
    await expect(output(page).locator(".playground-row").nth(0).locator("dd")).toHaveText("None quoted");
    await expect(output(page).locator(".playground-row").nth(1).locator("dd")).toHaveText("Review the thread");
    await expect(output(page).locator(".playground-row").nth(2).locator("dd")).toHaveText(/^Blocked: the text says “nahi chahiye”/);
  });

  test("without the App's script the first preset and its result are already on the page", async ({ browser }) => {
    // The server render, never hydrated (withoutAppScript explains why the browser's script switch is not used).
    const context = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": "10.200.0.7" } });
    await withoutAppScript(context);
    const page = await context.newPage();
    await page.goto("/");
    await settled(page);
    await expect(output(page).locator(".playground-badge")).toHaveText("Consent valid · draft ready for approval");
    await expect(playground(page).getByLabel("Editable source snippet")).not.toHaveValue("");
    await expect(playground(page).locator('.chip[aria-pressed="true"]')).toHaveText("Hinglish WhatsApp + ₹ price");
    await expect(inspector(page).locator("strong")).toHaveText(/^\d+ ready$/);
    await context.close();
  });

  test("HTML typed into the snippet is shown as text: no element is made and no dialog opens (CR1-P6)", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await showcase(page);
    const dialogs: string[] = [];
    page.on("dialog", async (d) => {
      dialogs.push(d.message());
      await d.dismiss();
    });
    const box = playground(page).getByLabel("Editable source snippet");
    await box.fill("<img src=x onerror=alert(1)>");
    await runButton(page).click();
    await expect(output(page).locator(".playground-person")).toHaveText("No name found");
    await expect(box).toHaveValue("<img src=x onerror=alert(1)>");

    // A next step that holds the markup comes back as the same characters.
    await box.fill("Meera: Please send <img src=x onerror=alert(1)>");
    await runButton(page).click();
    await expect(output(page).locator(".playground-row").nth(1).locator("dd")).toHaveText("send <img src=x onerror=alert(1)>");
    await box.fill('Meera: <script>alert(1)</script> not interested <svg onload="alert(2)">');
    await runButton(page).click();
    await expect(output(page).locator(".playground-badge")).toHaveText("Blocked: withdrawn or clear no");

    await expect(playground(page).locator("img, script, svg[onload]")).toHaveCount(0);
    expect(await page.locator("img[src='x']").count()).toBe(0);
    await page.waitForTimeout(300);
    expect(dialogs).toEqual([]);
  });

  test("running the rules and choosing presets makes no network request (CR1-R28.3, OD-L = B)", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await showcase(page);
    await page.waitForLoadState("networkidle");
    const requests: string[] = [];
    page.on("request", (r) => requests.push(`${r.method()} ${r.url()}`));
    const chips = playground(page).getByRole("group", { name: "Sample snippets" }).getByRole("button");
    for (let i = 0; i < 3; i++) {
      await chips.nth(i).click();
      await runButton(page).click();
    }
    await playground(page).getByLabel("Editable source snippet").fill("From: Rajesh Iyer <rajesh@tools.example.com>\nRs 4.5 lakh, share the spec sheet by Friday");
    await runButton(page).click();
    await expect(output(page).locator(".playground-person")).toHaveText("Rajesh Iyer");
    await page.waitForTimeout(500);
    expect(requests).toEqual([]);
  });
});

test("the three islands pass axe in every theme, wide and at 360 px", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await showcase(page);
  await axeIslands(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.reload();
  await settled(page);
  await expectNoHorizontalScroll(page);
  await axeIslands(page);
});

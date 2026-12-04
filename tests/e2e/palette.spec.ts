// The command palette (CR-01 task 46.1): CR1-R47.1, with CR1-R18.3 (a native modal dialog that returns focus) and AC-R34.6
// (axe in every theme). Each test signs in as the owner Demo_Persona, so it has its own Demo_Copy of the seed. Ctrl K (or
// Cmd K) and the top bar's "Search or jump" button open it; typing a name finds the person through GET /api/palette, the
// arrow keys move the active option, Enter goes there, Esc closes it and hands focus back. Runs in each Playwright project
// (1440, 360 and 320 px).
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";
import { open, persona } from "./demo-helpers.ts";

test.describe.configure({ timeout: 120_000 });

const bar = (page: Page) => page.locator("header#ap-topbar");
const palette = (page: Page) => page.getByRole("dialog", { name: "Search or jump" });
const combobox = (page: Page) => palette(page).getByRole("combobox", { name: "Search or jump to a page, a person or an action" });
const listbox = (page: Page) => palette(page).getByRole("listbox", { name: "Results" });
/** The visible empty state; the same words are in the visually hidden status line for screen readers. */
const empty = async (page: Page): Promise<void> => {
  await expect(palette(page).locator(".ap-palette-empty")).toHaveText("No match. Try a name or a page.");
  await expect(palette(page).getByRole("status")).toHaveText("No match. Try a name or a page.");
};
const paletteButton = (page: Page) => bar(page).getByRole("button", { name: /^Search or jump, (Ctrl|Cmd) K$/ });

/** The islands have hydrated once the theme switch has read <html> and pressed one button. */
async function hydrated(page: Page): Promise<void> {
  await expect(page.getByRole("group", { name: "Theme" }).locator('[aria-pressed="true"]')).toHaveCount(1);
}

/** The active option, by the combobox's aria-activedescendant. */
async function activeOption(page: Page): Promise<string> {
  const id = await combobox(page).getAttribute("aria-activedescendant");
  expect(id, "an option is active").toBeTruthy();
  const option = page.locator(`[id="${id}"]`);
  await expect(option).toHaveAttribute("role", "option");
  await expect(option).toHaveAttribute("aria-selected", "true");
  return (await option.locator(".ap-palette-option-label").innerText()).trim();
}

async function signedIn(page: Page): Promise<void> {
  await persona(page, "Owner");
  await hydrated(page);
}

test("Ctrl K opens it; typing Kabir finds him (no contact details); Enter opens his page; Esc returns focus", async ({ page }) => {
  await signedIn(page);
  const people = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "People" });
  await people.focus();

  await page.keyboard.press("Control+k");
  await expect(palette(page)).toBeVisible();
  await expect(combobox(page)).toBeFocused();
  await expect(palette(page).getByText("Search or jump to a page, a person or an action")).toBeVisible();
  await expect(combobox(page)).toHaveAttribute("aria-expanded", "true");
  await expect(combobox(page)).toHaveAttribute("aria-controls", (await listbox(page).getAttribute("id")) ?? "missing");

  const answer = page.waitForResponse((r) => r.url().includes("/api/palette?q=Kabir"));
  await combobox(page).fill("Kabir");
  const res = await answer;
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { people: Record<string, unknown>[] };
  expect(body.people.length).toBeGreaterThan(0);
  expect(body.people.length).toBeLessThanOrEqual(8);
  for (const p of body.people) expect(Object.keys(p).sort()).toEqual(["id", "name", "organisation"]);
  expect(JSON.stringify(body)).not.toMatch(/@|\+91/);

  const kabir = listbox(page).getByRole("group", { name: "People" }).getByRole("option", { name: /Kabir Mehta/ });
  await expect(kabir).toBeVisible();
  expect(await activeOption(page)).toBe("Kabir Mehta");

  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
  await expect(people).toBeFocused();

  await page.keyboard.press("Control+k");
  await expect(combobox(page)).toBeFocused();
  await expect(combobox(page)).toHaveValue("");
  await combobox(page).fill("Kabir");
  await expect(kabir).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  // CR-02 W2-C6: the person page is on AppPage ("People: <name>").
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^People:\s?Kabir Mehta/);
});

test("Cmd K opens it too; the arrow keys walk the pages and actions; a miss shows the empty state; Enter runs an action", async ({ page }) => {
  await signedIn(page);
  await page.keyboard.press("Meta+k");
  await expect(combobox(page)).toBeFocused();
  // An empty query lists the pages (with the /admin tabs for the owner) and the actions, Today first.
  await expect(listbox(page).getByRole("group", { name: "Pages" }).getByRole("option", { name: "Admin: Members and roles" })).toHaveCount(1);
  await expect(listbox(page).getByRole("group", { name: "Actions" }).getByRole("option", { name: /Add an event/ })).toHaveCount(1);
  expect(await activeOption(page)).toBe("Today");
  await page.keyboard.press("ArrowDown");
  expect(await activeOption(page)).toBe("Events");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  expect(await activeOption(page), "up from the first option wraps to the last").toBe("Copy weekly team brief");

  await combobox(page).fill("zzqx");
  await empty(page);
  await expect(listbox(page)).toBeHidden();
  await expect(combobox(page)).not.toHaveAttribute("aria-activedescendant", /.+/);

  await combobox(page).fill("approval desk");
  expect(await activeOption(page)).toBe("Open the Approval desk");
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => u.pathname === "/approvals");
});

test("the top bar button opens it (an icon with its name on a phone) and Close hands focus back to the button", async ({ page }) => {
  await signedIn(page);
  const button = paletteButton(page);
  await expect(button).toBeVisible();
  expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  const width = page.viewportSize()?.width ?? 0;
  if (width < 640) {
    await expect(button.locator(".ap-palette-button-text")).toBeHidden();
    await expect(button.locator("svg")).toBeVisible();
  } else {
    await expect(button).toContainText("Search or jump");
    await expect(button).toContainText("Ctrl K");
  }
  await expectNoHorizontalScroll(page);

  await button.click();
  await expect(palette(page)).toBeVisible();
  await expect(combobox(page)).toBeFocused();
  await expectNoHorizontalScroll(page);
  const box = await palette(page).boundingBox();
  expect((box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= width, "the dialog fits the viewport").toBe(true);
  await palette(page).getByRole("button", { name: "Close" }).click();
  await expect(palette(page)).toBeHidden();
  await expect(button).toBeFocused();

  // Tapping an option goes there.
  await button.click();
  await combobox(page).fill("pipeline");
  await listbox(page).getByRole("option", { name: "Pipeline" }).first().click();
  await page.waitForURL((u) => u.pathname === "/pipeline");
});

test("axe finds nothing with the palette open, in every theme", async ({ page }) => {
  await signedIn(page);
  await page.keyboard.press("Control+k");
  await combobox(page).fill("Kabir");
  await expect(listbox(page).getByRole("option", { name: /Kabir Mehta/ })).toBeVisible();
  await expectNoAxeViolationsInAllThemes(page);
  await combobox(page).fill("zzqx");
  await empty(page);
  await expectNoAxeViolationsInAllThemes(page);
});

// CR-02 W6-01 (CR2-R5.4): in a demo copy the palette lists Kiro Lab as a page. WRITTEN, NOT RUN.
test("in a demo copy typing Kiro finds the Kiro Lab page, and Enter opens /lab", async ({ page }) => {
  await signedIn(page);
  await page.keyboard.press("Control+k");
  await expect(combobox(page)).toBeFocused();
  await combobox(page).fill("Kiro");
  await expect(listbox(page).getByRole("group", { name: "Pages" }).getByRole("option", { name: "Kiro Lab" })).toHaveCount(1);
  expect(await activeOption(page)).toBe("Kiro Lab");
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => u.pathname === "/lab");
});

test("a signed-out visitor gets no palette and no button, and Ctrl K does nothing", async ({ page }) => {
  await open(page, "/");
  await hydrated(page);
  await expect(paletteButton(page)).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Search or jump" })).toHaveCount(0);
  // Without a session cookie the edge guard sends the request to sign-in; the route itself would answer 401.
  const res = await page.request.get("/api/palette?q=Kabir", { maxRedirects: 0 });
  expect([303, 401]).toContain(res.status());
  expect(await res.text()).not.toContain("Kabir");
});

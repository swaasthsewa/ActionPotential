// The public marketing pages, signed out (CR-01 tasks 54.1 to 54.4): CR1-R52.1 to CR1-R52.5, CR1-R52.7, CR1-P4, CR1-P5, OD-X = A,
// Addendum 12.5 and 16.8. Written for the phase F gate; run with `npx playwright test tests/e2e/marketing.spec.ts`.
//   /how-it-works: the h1, the three workflows with their diagrams and numbered steps, every step link (the demo sign-in when
//   signed out, the page itself in a demo copy), and the two closing statements last.
//   /features: the h1, "What is real and what is simulated", one card per area with what it does not do, its tests and a link.
//   /pricing: "Pricing is being finalised" with every plan a draft; after a test plan is published through SQL (pricing-db.ts),
//   the plan, its limits and its yearly price, with the billing switch working without the App's script.
//   Every page: the showcase nav, no horizontal scroll at 320 px, no animation at motion off, and axe in all four themes.
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test, withoutAppScript } from "./fixtures.ts";
import { open, persona, settled } from "./demo-helpers.ts";
import { publishTestPlan, publishedPlanCount, removeTestPlan } from "./pricing-db.ts";
import { whileNothingPublished } from "./catalogue-lock.ts";
import { HOW_IT_WORKS_CLOSING, WORKFLOWS, demoLink } from "../../src/views/marketing.ts";
import { FINALISING_TEXT, NO_CONTACT_TEXT } from "../../src/views/pricing.ts";

test.describe.configure({ timeout: 120_000 });

const PAGES = [
  { path: "/how-it-works", h1: "Three workflows, from the booth to the record a person can check", nav: "How it works" },
  { path: "/features", h1: "What each part does, and what it does not do", nav: "Product" },
  { path: "/pricing", h1: "Plans and prices", nav: "Pricing" },
] as const;

const main = (page: Page) => page.locator("#main main");

async function openAllDetails(page: Page): Promise<void> {
  await page.evaluate(() => document.querySelectorAll("details").forEach((d) => d.setAttribute("open", "")));
}

for (const p of PAGES) {
  test(`${p.path}: public, its h1, the showcase nav with this page current, and no horizontal scroll at 320 px`, async ({ page }) => {
    const res = await page.goto(p.path);
    expect(res?.status()).toBe(200);
    await settled(page);
    expect(new URL(page.url()).pathname, "no redirect to sign in").toBe(p.path);
    await expect(page.getByRole("heading", { level: 1, name: p.h1 })).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link")).toHaveText(["Product", "How it works", "Pricing", "Trust", "Kiro Lab", "Try the demo"]);
    await expect(nav.getByRole("link", { name: p.nav })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Try the demo" })).toHaveAttribute("href", "/demo");
    await expectNoHorizontalScroll(page);
    await page.setViewportSize({ width: 320, height: 640 });
    await openAllDetails(page);
    await expectNoHorizontalScroll(page);
    await expect(page.locator("footer.ap-legal")).toContainText("Not legal advice.");
  });

  test(`${p.path}: axe finds nothing serious in light, dark, Kiroween and system`, async ({ page }) => {
    await open(page, p.path);
    await openAllDetails(page);
    await expectNoAxeViolationsInAllThemes(page);
  });

  test(`${p.path}: no animation or transition runs at motion off (CR1-P4)`, async ({ page }) => {
    await open(page, p.path);
    await page.evaluate(() => localStorage.setItem("ap-motion", "off"));
    await page.reload();
    await settled(page);
    await page.locator("#main a.btn").first().hover();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  });
}

test("/how-it-works: three workflows with diagrams and numbered steps; links open the demo sign-in; it ends with the two statements", async ({ page }) => {
  await open(page, "/how-it-works");
  for (const w of WORKFLOWS) {
    const section = main(page).getByRole("region", { name: w.title });
    await expect(section).toBeVisible();
    await expect(section.getByRole("img", { name: new RegExp(`^${w.title}: ${w.steps.length} steps`) })).toBeVisible();
    await expect(section.locator("ol.mk-steps > li")).toHaveCount(w.steps.length);
    await expect(section.getByRole("heading", { level: 3 })).toHaveText(w.steps.map((s, i) => `Step ${i + 1}: ${s.title}`));
    const hrefs = await section.locator("a.mk-step-link").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
    expect(hrefs).toEqual(w.steps.map((s) => demoLink(s.target, false).href));
  }
  await expect(main(page).locator("svg animate, svg animateTransform, svg animateMotion")).toHaveCount(0);
  // The closing statements are the last thing in the page.
  const lastTitles = await page.locator("#main main > section:last-child h2").allInnerTexts();
  expect(lastTitles).toEqual(HOW_IT_WORKS_CLOSING.map((c) => c.title));
  await expect(main(page).getByText("Nothing is sent by ActionPotential", { exact: true })).toBeVisible();
  await expect(main(page).getByText("Not legal advice", { exact: true })).toBeVisible();

  // A signed-out step link opens the persona sign-in, which carries the page to open; signing in opens it in the new copy.
  await main(page).getByRole("link", { name: "See the Stitch Board in the demo" }).first().click();
  await page.waitForURL((u) => u.pathname === "/demo" && u.searchParams.get("next") === "stitch");
  await page.getByRole("button", { name: "Sign in as owner" }).click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  await settled(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("/how-it-works in a demo copy: every step link opens its page, not the sign-in", async ({ page }) => {
  await persona(page, "Owner");
  await open(page, "/how-it-works");
  const hrefs = [...new Set(await main(page).locator("a.mk-step-link").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? "")))];
  expect(hrefs.filter((h) => h.startsWith("/demo"))).toEqual([]);
  expect(hrefs.sort()).toEqual([...new Set(WORKFLOWS.flatMap((w) => w.steps.map((s) => demoLink(s.target, true).href)))].sort());
  for (const href of hrefs) {
    await test.step(href, async () => {
      // A link with a fragment is loaded without it, then the fragment's target must be on that page. (`goto` to the page the
      // browser is already on plus a hash is a same-document jump with no response, so it cannot report the status.)
      const [path, hash] = href.split("#");
      const res = await page.goto(path);
      expect(res?.status(), href).toBe(200);
      await settled(page);
      expect(new URL(page.url()).pathname, href).not.toMatch(/^\/(signin|demo)$/);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      if (hash) await expect(page.locator(`[id="${hash}"]`), `${href} names an element on the page`).toHaveCount(1);
    });
  }
});

test("/features: the real and simulated section, then one card per area with what it does not do, its tests and a demo link", async ({ page }) => {
  await open(page, "/features");
  const real = main(page).getByRole("region", { name: "What is real and what is simulated" });
  await expect(real).toContainText("Real");
  await expect(real.locator(".sim-tag")).toHaveText("Simulated");
  await expect(real).toContainText("Live AI is optional");
  const areas = ["Expo capture", "Imports", "Stitch Board", "Pipeline and Kanban", "Revival and approvals", "Consent passport and ledger", "MCP and the Kiro power", "Admin"];
  const cards = main(page).locator("article.mk-feature");
  await expect(cards).toHaveCount(areas.length);
  await expect(cards.getByRole("heading", { level: 3 })).toHaveText(areas);
  for (let i = 0; i < areas.length; i++) {
    const card = cards.nth(i);
    await expect(card.locator(".mk-feature-not")).toContainText("What it does not do.");
    await expect(card.locator(".mk-tested .mono")).toHaveText(/^(AC-R|CR1-R)\d+/);
    await expect(card.locator("a.btn")).toHaveAttribute("href", /^\/(demo(\?next=[\w%-]+)?|trust)$/);
  }
  await expect(cards.filter({ hasText: "Revival and approvals" })).toContainText("Never sends a message: you hand it over to your own WhatsApp or mail.");
  await expect(main(page)).not.toContainText(/DPDP certified|100% compliant|legally verified/i);
});

test.describe("/pricing with no published plan, then with a published test plan", () => {
  // Publishing writes to the shared database, so this runs in one project, one test at a time.
  test.describe.configure({ mode: "serial" });
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== "desktop-1440", "publishes a plan in the shared database: desktop only");
  });

  test("while every plan is a draft: plan names, proposed limits and 'Pricing is being finalised. Contact us.'", async ({ page }) => {
    // Other specs publish test plans for a while: wait until none is, and keep it so while this looks (catalogue-lock.ts).
    test.setTimeout(240_000);
    await whileNothingPublished(async () => {
      expect(await publishedPlanCount(), "the seed is all drafts").toBe(0);
      await open(page, "/pricing");
      const notice = main(page).getByRole("status");
      await expect(notice).toContainText(FINALISING_TEXT);
      const contact = process.env.PUBLIC_CONTACT_EMAIL;
      if (contact) await expect(notice.getByRole("link", { name: contact })).toHaveAttribute("href", /^mailto:/);
      else await expect(notice).toContainText(NO_CONTACT_TEXT);
      await expect(main(page).getByRole("list", { name: "Plans" }).getByRole("heading", { level: 3 })).toHaveText(["Starter", "Growth", "Custom"]);
      await expect(main(page).getByRole("navigation", { name: "Billing period" })).toHaveCount(0);
      const table = main(page).getByRole("table");
      await expect(table.getByRole("columnheader")).toHaveText(["Limit", "Starter", "Growth", "Custom"]);
      await expect(table.getByRole("row", { name: /Team members/ })).toContainText("2 members");
      await expect(main(page).getByRole("region", { name: "Service charges" })).toContainText("Booth kit");
      await expect(main(page).getByRole("region", { name: "Service charges" })).toContainText("Price being finalised");
      for (const q of ["What happens when a workspace reaches a limit?", "What is never limited?", "Do prices include GST?", "How do I pay?", "How do I cancel and take my data with me?"]) {
        await expect(main(page).locator("summary", { hasText: q })).toBeVisible();
      }
      await main(page).locator("summary", { hasText: "How do I pay?" }).click();
      await expect(main(page)).toContainText("You receive an invoice; nothing is charged through the App yet.");
    });
  });

  test.describe("without the App's script", () => {
    // The server render, never hydrated: the billing switch must be a plain link (withoutAppScript explains why the browser's
    // script switch is not used).
    test.beforeEach(async ({ page }) => {
      await withoutAppScript(page);
    });

    test("a published test plan shows with its limits; the yearly switch is a link that works without the App's script", async ({ page }) => {
      const plan = await publishTestPlan();
      try {
        await page.goto("/pricing");
        const card = main(page).getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name: plan.name }) });
        await expect(card).toContainText("₹1,499");
        await expect(card).toContainText("a month");
        await expect(card).toContainText("excluding GST");
        await expect(card.getByRole("link", { name: /^(Request this plan|Try the demo)/ })).toBeVisible();
        await expect(main(page).getByText(FINALISING_TEXT)).toHaveCount(0);
        const table = main(page).getByRole("table");
        await expect(table.getByRole("columnheader", { name: plan.name })).toBeVisible();
        await expect(table.getByRole("row", { name: /Booth captures/ })).toContainText("800 a month");

        const billing = main(page).getByRole("navigation", { name: "Billing period" });
        await expect(billing.getByRole("link", { name: "Monthly" })).toHaveAttribute("aria-current", "page");
        await billing.getByRole("link", { name: "Yearly" }).click();
        await page.waitForURL(/\/pricing\?billing=yearly$/);
        const yearly = main(page).getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name: plan.name }) });
        await expect(yearly).toContainText("₹14,990");
        await expect(yearly).toContainText("a year");
        await expect(yearly).toContainText("Saves ₹2,998 against 12 monthly payments.");
        await expect(main(page).getByRole("navigation", { name: "Billing period" }).getByRole("link", { name: "Yearly" })).toHaveAttribute("aria-current", "page");
        await expectNoHorizontalScroll(page);
      } finally {
        await removeTestPlan(plan.code);
      }
    });
  });
});

test("/pricing: below 720 px the limits table stacks, each value labelled with its plan", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page, "/pricing");
  const cell = main(page).locator("table.mk-limits tbody td").first();
  expect(await cell.evaluate((td) => getComputedStyle(td).display)).toBe("block");
  expect(await cell.evaluate((td) => getComputedStyle(td, "::before").content)).toMatch(/^".+"$/);
  await expectNoHorizontalScroll(page);
  await page.setViewportSize({ width: 1024, height: 800 });
  expect(await cell.evaluate((td) => getComputedStyle(td).display)).toBe("table-cell");
});

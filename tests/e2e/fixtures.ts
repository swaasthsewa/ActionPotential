// Shared helpers for the browser specs. Each test makes its own account, so tests do not depend on each other or on seed data.
import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";

export const THEMES = ["light", "dark", "kiroween", "system"] as const;

/** A throwaway password for test accounts. Not a secret: the database is a CI service container. */
export const TEST_PASSWORD = "e2e-throwaway-passphrase";

const hex = (n: number): string => randomBytes(n).toString("hex");

export const test = base.extend<{ clientIp: string }>({
  // `next start` has no socket address for the guard, so the public routes and sign-in need an X-Forwarded-For entry.
  // A fresh address per test also keeps the per-IP rate limits from counting other tests.
  clientIp: async ({}, use) => {
    const b = randomBytes(3);
    await use(`10.${b[0]}.${b[1]}.${b[2] || 1}`);
  },
  context: async ({ context, clientIp }, use) => {
    // Locally only. Against a deployed site (E2E_BASE_URL) Caddy replaces X-Forwarded-For with the real address, so the header
    // does nothing there, and the browser would also send it on its direct uploads to S3, whose CORS rule allows only the two
    // headers the presigned URL signs: S3 then refuses the upload (found on the live site, 2026-12-04).
    if (!process.env.E2E_BASE_URL) await context.setExtraHTTPHeaders({ "x-forwarded-for": clientIp });
    await use(context);
  },
});

export { expect };

export const newEmail = (): string => `e2e-${hex(6)}@example.com`;

/** Fills the sign-up form and returns the credentials. The app then shows /signin with a notice. */
export async function signUp(page: Page, email = newEmail(), workspaceName = "E2E workspace"): Promise<{ email: string; password: string }> {
  await page.goto("/signup");
  await page.locator("input[name=email]").fill(email);
  await page.locator("input[name=password]").fill(TEST_PASSWORD);
  await page.locator("input[name=workspaceName]").fill(workspaceName);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/signin\?notice=/);
  return { email, password: TEST_PASSWORD };
}

export async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/signin");
  await page.locator("input[name=email]").fill(email);
  await page.locator("input[name=password]").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Signs up, signs in, sets the grievance contact, adds an event and returns the path of its public Visitor_Form. */
export async function createBoothEvent(page: Page): Promise<string> {
  return (await createBoothEventAsOwner(page)).formPath;
}

/** As createBoothEvent, and also returns the owner's sign-in and the event's page, for specs that come back as the owner. */
export async function createBoothEventAsOwner(page: Page): Promise<{ formPath: string; eventPath: string; email: string; password: string }> {
  const { email, password } = await signUp(page);
  await signIn(page, email, password);
  await page.waitForURL((u) => u.pathname === "/");

  await page.goto("/admin?tab=workspace");
  await page.locator("input[name=grievanceContact]").fill("grievance@example.com");
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.waitForURL(/\/admin\?tab=workspace&saved=1/);

  await page.goto("/events/new");
  await page.locator("input[name=name]").fill("E2E trade show");
  await page.getByRole("button", { name: "Create event" }).click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);

  const eventPath = new URL(page.url()).pathname;
  const url = (await page.locator(".poster-url").innerText()).trim();
  const path = new URL(url).pathname;
  expect(path).toMatch(/^\/c\/e\/[A-Za-z0-9_-]+$/);
  return { formPath: path, eventPath, email, password };
}

/** Signs up and signs in a fresh owner, landing on Today. */
export async function newOwner(page: Page): Promise<{ email: string; password: string }> {
  const creds = await signUp(page);
  await signIn(page, creds.email, creds.password);
  await page.waitForURL((u) => u.pathname === "/");
  return creds;
}

/** Submits the public Visitor_Form with one box ticked and returns the Receipt_Page path. */
export async function submitVisitorForm(page: Page, formPath: string): Promise<string> {
  await page.goto(formPath);
  await page.locator("input[name=name]").fill("Asha Visitor");
  await page.locator("input[name=email]").fill(newEmail());
  await page.locator("input[value=follow_up]").check();
  // The proof-of-work script enables the button when it has found its nonce.
  const send = page.getByRole("button", { name: "Send" });
  await expect(send).toBeEnabled({ timeout: 30_000 });
  await send.click();
  await page.waitForURL(/\/c\/r\/[A-Za-z0-9_-]+/);
  return new URL(page.url()).pathname;
}

/**
 * Blocks the App's script bundles (/_next/static/…/*.js), so the page stays exactly what the server sent and is never
 * hydrated: links and forms are plain HTML and no island runs. React's small inline scripts still run. A page under a
 * loading.tsx streams behind it, and those inline scripts are what swap the streamed page in, so on such a page a browser with
 * all script turned off keeps showing the skeleton; this is the way to test the server render there. Since CR2-R8.3 there is
 * no root loading state, so / and the public pages without their own also render with script off (showcase.spec.ts).
 */
export async function withoutAppScript(target: Page | BrowserContext): Promise<void> {
  await target.route(/\/_next\/static\/.+\.js(\?.*)?$/, (route) => route.abort());
}

/** Fails if the page is wider than the viewport, which is what makes a horizontal scroll bar appear. */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(scroll, `page is ${scroll}px wide in a ${client}px viewport`).toBeLessThanOrEqual(client);
}

/** Runs axe (WCAG 2 A and AA rules) in each theme. The themes are set on the html element, as app/layout.tsx does with data-theme. */
export async function expectNoAxeViolationsInAllThemes(page: Page): Promise<void> {
  for (const theme of THEMES) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    // Colours ease between themes (about 0.2 s at the full motion level); axe must read the settled colours, not a mid-way one.
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"), undefined, { timeout: 5_000 });
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const summary = results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
    expect(summary, `axe violations in the ${theme} theme`).toEqual([]);
  }
}

// Gallery screenshots (task 32.2, AC-R48.3, AC-R18.5): signs in as the owner Demo_Persona, fills the Demo_Copy through the demo
// actions (sample chat and mailbox, a visitor at the booth, a revived deal, one card captured in Expo Mode), then saves a
// full-page screenshot of each key page at 1440 px and 360 px into docs/gallery/ (light theme). Synthetic data only.
// Usage: node --experimental-strip-types scripts/gallery.ts [baseUrl] [outDir]   (defaults: http://localhost:3000, docs/gallery)
// Needs the site and the Worker running with DEMO_ENABLED=true (locally: `npm run start` and `npm run start:worker`).
// Against `next start` on localhost there is no proxy, so each browser context sends an X-Forwarded-For entry, as the
// browser specs do (tests/e2e/fixtures.ts).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { chromium, type Page } from "@playwright/test";
import { cardPhoto } from "./lib/card-photo.ts";
import { isMain } from "./lib/files.ts";

export const WIDTHS = [
  { name: "1440", viewport: { width: 1440, height: 900 }, touch: false },
  { name: "360", viewport: { width: 360, height: 740 }, touch: true },
] as const;

/** The pages in the gallery, in the order of the demo. `path` null means the page the setup step left open. */
export const SHOTS: { file: string; title: string }[] = [
  { file: "demo", title: "Demo sign-in (/demo)" },
  { file: "today", title: "Today, with the demo actions (/)" },
  { file: "import-chat", title: "Import result: the sample WhatsApp chat" },
  { file: "import-mailbox", title: "Import result: the sample mailbox" },
  { file: "imports", title: "Imports list (/imports)" },
  { file: "review", title: "Review queue (/review)" },
  { file: "people", title: "People (/people)" },
  { file: "person", title: "A person's Timeline (/people/[id])" },
  { file: "pipeline", title: "Pipeline board (/pipeline)" },
  { file: "revival", title: "Revival (/revival)" },
  { file: "approvals", title: "Approval desk (/approvals)" },
  { file: "receipt", title: "A visitor's receipt (/c/r/[token])" },
  { file: "consent", title: "Consent ledger (/consent)" },
  { file: "events", title: "Events (/events)" },
  { file: "event", title: "Event page with the booth poster and QR (/events/[id])" },
  { file: "expo-mode", title: "Expo Mode (/capture/[eventId])" },
  { file: "card-review", title: "Card review (/captures/[id])" },
  { file: "settings", title: "Settings (/settings)" },
  { file: "docs", title: "Docs index (/docs)" },
  { file: "doc-page", title: "A docs page (/docs/consent)" },
];

const until = async (what: string, ms: number, check: () => Promise<boolean>): Promise<void> => {
  for (let waited = 0; waited < ms; waited += 1000) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`timed out waiting for ${what}`);
};

/** Waits until a streamed page has replaced its loading state (loading.tsx marks itself aria-busy). */
async function settled(page: Page): Promise<void> {
  await page.waitForLoadState("load");
  await until("the page content", 15_000, async () => (await page.locator("[aria-busy=true]").count()) === 0);
}

async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await settled(page);
}

async function demoAction(page: Page, label: string): Promise<void> {
  await open(page, "/");
  await page.getByRole("region", { name: "Demo actions" }).getByRole("button", { name: label }).click();
  await page.waitForLoadState("load");
}

async function importFinished(page: Page): Promise<void> {
  await until("the import to finish", 120_000, async () => {
    await page.reload();
    await settled(page);
    return (await page.locator(".app-status").first().innerText()) === "Finished";
  });
}

async function shoot(page: Page, outDir: string, file: string, width: string): Promise<string> {
  await settled(page);
  const path = join(outDir, `${file}-${width}.png`);
  await page.screenshot({ path, fullPage: true });
  return path;
}

/** One width: a fresh Demo_Copy, the setup steps, and every shot. Returns the files written. */
export async function galleryAt(baseUrl: string, outDir: string, w: (typeof WIDTHS)[number]): Promise<string[]> {
  const browser = await chromium.launch();
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(baseUrl);
  const b = randomBytes(3);
  const context = await browser.newContext({
    baseURL: baseUrl,
    viewport: w.viewport,
    hasTouch: w.touch,
    extraHTTPHeaders: local ? { "x-forwarded-for": `10.${b[0]}.${b[1]}.${b[2] || 1}` } : {},
  });
  const page = await context.newPage();
  const out: string[] = [];
  const shot = async (file: string) => out.push(await shoot(page, outDir, file, w.name));
  try {
    await open(page, "/demo");
    await shot("demo");
    await page.getByRole("button", { name: "Sign in as owner" }).click();
    await page.waitForURL((u) => u.pathname === "/");
    await shot("today");

    await demoAction(page, "Import the sample WhatsApp chat");
    await page.waitForURL(/\/imports\/[0-9a-f-]{36}/);
    await importFinished(page);
    await shot("import-chat");
    await demoAction(page, "Import the sample mailbox");
    await page.waitForURL(/\/imports\/[0-9a-f-]{36}/);
    await importFinished(page);
    await shot("import-mailbox");
    await open(page, "/imports");
    await shot("imports");
    await open(page, "/review");
    await shot("review");
    await open(page, "/people");
    await shot("people");
    await open(page, "/people?q=Sunita");
    await page.locator("main li.app-card a").first().click();
    await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
    await shot("person");
    await open(page, "/pipeline");
    await shot("pipeline");
    await open(page, "/revival");
    await shot("revival");

    // A revived deal and a visitor at the booth put drafts on the Approval desk.
    const deal = page.locator("li.app-card").filter({ hasText: "Kabir Mehta" });
    await deal.locator("select[name=channel]").selectOption("email");
    await deal.locator("input[name=reasonNow]").fill("Our new term prices start next month.");
    await deal.getByRole("button", { name: "Revive" }).click();
    await page.waitForURL((u) => u.pathname === "/approvals");
    await demoAction(page, "Simulate a visitor consenting at the booth");
    await page.waitForURL(/\/c\/r\//);
    await settled(page);
    await shot("receipt");
    await open(page, "/approvals");
    await shot("approvals");
    await open(page, "/consent");
    await shot("consent");

    await open(page, "/events");
    await shot("events");
    await page.getByRole("link", { name: "Delhi Stationery Expo" }).click();
    await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
    const eventPath = new URL(page.url()).pathname;
    await shot("event");
    await page.getByRole("link", { name: "Open Expo Mode" }).click();
    await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
    await page.getByRole("radio", { name: "They gave me their card for a follow-up" }).check();
    await shot("expo-mode");
    await page.locator(".expo-shutter input[type=file]").setInputFiles(cardPhoto(0));
    await page.getByRole("button", { name: "Hot", exact: true }).click();
    await until("the capture to sync", 30_000, async () => /Nothing waiting to sync/.test(await page.locator(".expo-status").innerText()));
    await until("the card to be read", 60_000, async () => {
      await open(page, eventPath);
      return (await page.getByText("Waiting to be read", { exact: false }).count()) === 0 && (await page.locator("li.app-card").filter({ hasText: "Kavya Reddy" }).count()) > 0;
    });
    await page.locator("li.app-card").filter({ hasText: "Kavya Reddy" }).getByRole("link", { name: "Review this card" }).click();
    await page.waitForURL(/\/captures\/[0-9a-f-]{36}$/);
    await settled(page);
    await page.locator("input[name='name:0']").focus();
    await shot("card-review");

    await open(page, "/settings");
    await shot("settings");
    await open(page, "/docs");
    await shot("docs");
    await open(page, "/docs/consent");
    await shot("doc-page");
    return out;
  } finally {
    await browser.close();
  }
}

export async function gallery(baseUrl: string, outDir: string): Promise<string[]> {
  mkdirSync(outDir, { recursive: true });
  const files: string[] = [];
  for (const w of WIDTHS) files.push(...(await galleryAt(baseUrl, outDir, w)));
  return files;
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  gallery(args[0] ?? "http://localhost:3000", args[1] ?? "docs/gallery").then(
    (files) => {
      console.log(`gallery: ${files.length} screenshots written`);
      for (const f of files) console.log(`  ${f}`);
    },
    (e) => {
      console.error(`gallery failed: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    },
  );
}

// Gallery screenshots (CR-01 task 47.1; CR1-R48.1, AC-R48.3, CR-U06; first built for original task 32.2, AC-R18.5; CR-02 W4-02
// adds /demo, /campaigns/new and /verify). Every
// key page, full page, in the light, dark and Kiroween themes at 1440 px, plus a 360 px light set of the pages people use on
// a phone (Expo Mode at 360 px in all three themes). The signed-out showcase pages come first; then the owner Demo_Persona
// fills a Demo_Copy through the demo actions (the sample chat and mailbox, a revived deal, a visitor at the booth, a student
// under 18 at the college fair) and each product page is taken. Synthetic data only.
// Motion is settled before each shot: the motion level is stored as `off` before any page loads, and the shot waits until no
// animation runs. The theme is stored the same way and the page reloaded, so the nonced init script applies it before paint
// and every island draws in that theme. The Judge_Tour panel (fixed bottom right in a demo copy and on the showcase) is hidden
// for the shot, because a full-page shot draws a fixed panel where the first screen ends, over the middle of a long page. It
// is hidden through the CSSOM (style.setProperty), which the CSP allows; a style tag would be refused. Device scale factor 1. When sharp (Apache-2.0; installed with Next.js as its image
// optimiser) loads, each PNG is re-encoded as an indexed palette PNG; without it the Playwright PNG is kept as it is.
// Afterwards the PNGs in the folder that the list no longer names are deleted, and docs/gallery/README.md is written from the
// same list.
// Usage: node --experimental-strip-types scripts/gallery.ts [baseUrl] [outDir]   (defaults: http://localhost:3000, docs/gallery)
// Needs the site and the Worker running with DEMO_ENABLED=true (locally: `npm run start` and `npm run start:worker`).
// Against `next start` on localhost there is no proxy, so each browser context sends an X-Forwarded-For entry, as the
// browser specs do (tests/e2e/fixtures.ts).
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { chromium, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { isMain } from "./lib/files.ts";

export const THEMES = ["light", "dark", "kiroween"] as const;
export type GalleryTheme = (typeof THEMES)[number];
const THEME_TITLES: Record<GalleryTheme, string> = { light: "Light", dark: "Dark", kiroween: "Kiroween" };

export const WIDTHS = {
  desktop: { name: "1440", viewport: { width: 1440, height: 900 }, touch: false },
  phone: { name: "360", viewport: { width: 360, height: 740 }, touch: true },
} as const;

export interface GalleryPage {
  /** The file name stem: `<file>-<theme>-<width>.png`. */
  file: string;
  title: string;
  /** Taken at 1440 px in every theme. */
  desktop: boolean;
  /** At 360 px: in every theme, in the light theme only, or not at all. */
  phone: "themes" | "light" | null;
}

/** The key pages, in the order of the gallery: the showcase, the owner's Demo_Copy, then the public consent pages. */
export const PAGES: readonly GalleryPage[] = [
  { file: "showcase", title: "Showcase, signed out (`/`)", desktop: true, phone: "light" },
  { file: "how-it-works", title: "How it works (`/how-it-works`)", desktop: true, phone: null },
  { file: "features", title: "Features (`/features`)", desktop: true, phone: null },
  { file: "pricing", title: "Pricing (`/pricing`)", desktop: true, phone: null },
  { file: "trust", title: "Trust, with the sample ledger (`/trust`)", desktop: true, phone: null },
  { file: "lab", title: "Kiro Lab (`/lab`)", desktop: true, phone: null },
  { file: "today", title: "Today, signed in (`/`)", desktop: true, phone: "light" },
  { file: "pipeline", title: "Pipeline board (`/pipeline`)", desktop: true, phone: null },
  { file: "person", title: "A person with the Stitch Board: Priya Nair (`/people/[id]`)", desktop: true, phone: "light" },
  { file: "revival", title: "Revival, with the deal autopsy (`/revival`)", desktop: true, phone: null },
  { file: "approvals", title: "Approval desk (`/approvals`)", desktop: true, phone: "light" },
  { file: "consent", title: "Consent ledger (`/consent`)", desktop: true, phone: null },
  { file: "review", title: "Review queue (`/review`)", desktop: true, phone: null },
  { file: "imports", title: "Imports (`/imports`)", desktop: true, phone: null },
  { file: "event", title: "Event page with the post-event recap (`/events/[id]`)", desktop: true, phone: null },
  { file: "expo-mode", title: "Expo Mode (`/capture/[eventId]`)", desktop: false, phone: "themes" },
  { file: "admin", title: "Admin (`/admin`)", desktop: true, phone: null },
  // CR-02 (W4-02): the pages the video adds: time travel and paste and stitch on /demo, the audience builder, verifying an export.
  { file: "demo", title: "Demo page in a copy: time travel and paste and stitch (`/demo`)", desktop: true, phone: null },
  { file: "campaigns", title: "Audience builder with live counts (`/campaigns/new`)", desktop: true, phone: null },
  { file: "verify", title: "Verify an export of your workspace (`/verify`)", desktop: true, phone: null },
  { file: "receipt", title: "A visitor's passport receipt (`/c/r/[token]`)", desktop: true, phone: "light" },
  { file: "guardian", title: "The guardian page (`/c/g/[token]`)", desktop: true, phone: "light" },
];

export const shotName = (file: string, theme: GalleryTheme, width: string): string => `${file}-${theme}-${width}.png`;

/** The themes a page is taken in at a width. */
export function themesAt(p: GalleryPage, width: keyof typeof WIDTHS): readonly GalleryTheme[] {
  if (width === "desktop") return p.desktop ? THEMES : [];
  return p.phone === "themes" ? THEMES : p.phone === "light" ? ["light"] : [];
}

/** Every file the gallery writes, in order. */
export function expectedFiles(pages: readonly GalleryPage[] = PAGES): string[] {
  const out: string[] = [];
  for (const w of ["desktop", "phone"] as const) for (const p of pages) for (const t of themesAt(p, w)) out.push(shotName(p.file, t, WIDTHS[w].name));
  return out;
}

/** The PNGs in the folder that the gallery no longer writes. */
export const stale = (present: readonly string[], expected: readonly string[]): string[] => present.filter((f) => f.endsWith(".png") && !expected.includes(f));

const link = (file: string): string => `[${file}](${file})`;

/** docs/gallery/README.md: how the gallery is made, the 1440 px table (one column per theme) and the 360 px table. */
export function readme(pages: readonly GalleryPage[] = PAGES): string {
  const desktop = pages.filter((p) => p.desktop);
  const phone = pages.filter((p) => p.phone);
  const lines = [
    "# Gallery",
    "",
    "Screenshots of every key page (CR-01 task 47.1, CR1-R48.1, AC-R48.3), taken by `scripts/gallery.ts` in the light, dark and",
    "Kiroween themes. The showcase pages are taken signed out. The product pages are taken in a Demo_Copy of the synthetic seed",
    '("Sharma Educational Supplies") after the demo actions: the sample WhatsApp chat and mailbox, a revived deal, a visitor at',
    "the booth and a student under 18 at the college fair. Every name, number and address is synthetic, and AI output in the",
    "Demo_Copy comes from the Simulator and is labelled *Simulated*. Full page, device scale factor 1, motion off. The Judge Mode",
    "panel is left out: it is fixed to the bottom right of the screen, and a full-page shot would draw it over the page.",
    "",
    "To take them again: build, start the site and the Worker with `DEMO_ENABLED=true`, then run",
    "`node --experimental-strip-types scripts/gallery.ts http://localhost:3000 docs/gallery`. The script also deletes screenshots",
    "it no longer takes and writes this file.",
    "",
    "## Desktop (1440 px)",
    "",
    `| Page | ${THEMES.map((t) => THEME_TITLES[t]).join(" | ")} |`,
    `| --- | ${THEMES.map(() => "---").join(" | ")} |`,
    ...desktop.map((p) => `| ${p.title} | ${THEMES.map((t) => link(shotName(p.file, t, WIDTHS.desktop.name))).join(" | ")} |`),
    "",
    "## Phone (360 px)",
    "",
    `| Page | ${THEMES.map((t) => THEME_TITLES[t]).join(" | ")} |`,
    `| --- | ${THEMES.map(() => "---").join(" | ")} |`,
    ...phone.map((p) => {
      const at = themesAt(p, "phone");
      return `| ${p.title} | ${THEMES.map((t) => (at.includes(t) ? link(shotName(p.file, t, WIDTHS.phone.name)) : "Light only")).join(" | ")} |`;
    }),
    "",
  ];
  return lines.join("\n");
}

// ---------- the browser part ----------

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

/** Waits for the fonts and until no animation or transition runs (the motion level is off, so this is quick). */
async function still(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"), undefined, { timeout: 8_000 }).catch(() => {
    console.warn(`gallery: an animation was still running on ${page.url()}`);
  });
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

/** The PNG re-encoder, when sharp loads: an indexed palette at high quality, which keeps text sharp. */
type Compress = (png: Buffer) => Promise<Buffer>;
async function compressor(): Promise<Compress | null> {
  try {
    const mod = (await import("sharp" as string)) as { default: (b: Buffer) => { png(o: Record<string, unknown>): { toBuffer(): Promise<Buffer> } } };
    const sharp = mod.default;
    return (png) => sharp(png).png({ palette: true, quality: 90, effort: 8, compressionLevel: 9 }).toBuffer();
  } catch {
    return null;
  }
}

interface Shooter {
  outDir: string;
  compress: Compress | null;
  written: string[];
}

/** One page in the given themes: store the theme, reload so it applies before paint, settle, then a full-page shot. */
async function shoot(s: Shooter, page: Page, file: string, themes: readonly GalleryTheme[], width: string): Promise<void> {
  for (const theme of themes) {
    await page.evaluate((t) => window.localStorage.setItem("ap-theme", t), theme);
    await page.reload();
    await settled(page);
    await still(page);
    await page.evaluate(() => document.querySelectorAll<HTMLElement>(".ap-hud").forEach((el) => el.style.setProperty("display", "none")));
    const name = shotName(file, theme, width);
    const png = await page.screenshot({ fullPage: true, animations: "disabled", caret: "hide" });
    const out = s.compress ? await s.compress(png).catch(() => png) : png;
    writeFileSync(join(s.outDir, name), out.length < png.length ? out : png);
    s.written.push(name);
  }
}

async function newContext(browser: Browser, baseUrl: string, w: (typeof WIDTHS)[keyof typeof WIDTHS], storageState?: Awaited<ReturnType<BrowserContext["storageState"]>>): Promise<BrowserContext> {
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(baseUrl);
  const b = randomBytes(3);
  const context = await browser.newContext({
    baseURL: baseUrl,
    viewport: w.viewport,
    deviceScaleFactor: 1,
    hasTouch: w.touch,
    reducedMotion: "reduce",
    extraHTTPHeaders: local ? { "x-forwarded-for": `10.${b[0]}.${b[1]}.${b[2] || 1}` } : {},
    ...(storageState ? { storageState } : {}),
  });
  // The motion level is stored as off before the init script reads it on every page (CR1-R21).
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem("ap-motion", "off");
    } catch {
      // Storage blocked: the reduced-motion emulation above still starts the page at off.
    }
  });
  return context;
}

const pageOf = (file: string): GalleryPage => {
  const p = PAGES.find((x) => x.file === file);
  if (!p) throw new Error(`no gallery page ${file}`);
  return p;
};

/** Shoots a page at a width in the themes the list gives it there. */
const take = (s: Shooter, page: Page, file: string, width: keyof typeof WIDTHS): Promise<void> => shoot(s, page, file, themesAt(pageOf(file), width), WIDTHS[width].name);

const SHOWCASE: readonly [string, string][] = [
  ["showcase", "/"],
  ["how-it-works", "/how-it-works"],
  ["features", "/features"],
  ["pricing", "/pricing"],
  ["trust", "/trust"],
  ["lab", "/lab"],
];

/** The signed-out showcase pages at both widths. */
async function showcase(s: Shooter, browser: Browser, baseUrl: string): Promise<void> {
  for (const width of ["desktop", "phone"] as const) {
    const context = await newContext(browser, baseUrl, WIDTHS[width]);
    try {
      const page = await context.newPage();
      for (const [file, path] of SHOWCASE) {
        if (themesAt(pageOf(file), width).length === 0) continue;
        await open(page, path);
        await take(s, page, file, width);
      }
    } finally {
      await context.close();
    }
  }
}

interface DemoPaths {
  person: string;
  event: string;
  expo: string;
  receipt: string;
  guardian: string;
}

/** Signs in as the owner persona and fills the Demo_Copy. Returns the paths the shots need. */
async function fillDemoCopy(page: Page): Promise<DemoPaths> {
  await open(page, "/demo");
  await page.getByRole("button", { name: "Sign in as owner" }).click();
  await page.waitForURL((u) => u.pathname === "/");
  await settled(page);

  for (const label of ["Import the sample WhatsApp chat", "Import the sample mailbox"]) {
    await demoAction(page, label);
    await page.waitForURL(/\/imports\/[0-9a-f-]{36}/);
    await importFinished(page);
  }

  // A revived deal and a visitor at the booth put drafts on the Approval desk; the visitor lands on the receipt.
  await open(page, "/revival");
  const deal = page.locator("li.autopsy-card").filter({ hasText: "Kabir Mehta" });
  await deal.locator("select[name=channel]").selectOption("email");
  await deal.locator("input[name=reasonNow]").fill("Our new term prices start next month.");
  await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
  await page.waitForURL((u) => u.pathname === "/approvals");
  await demoAction(page, "Simulate a visitor consenting at the booth");
  await page.waitForURL(/\/c\/r\//);
  const receipt = new URL(page.url()).pathname;

  await open(page, "/people?q=Priya");
  await page.locator("main li.app-card").filter({ hasText: "Priya Nair" }).first().getByRole("link", { name: "Priya Nair" }).click();
  await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
  const person = new URL(page.url()).pathname;

  await open(page, "/events");
  await page.getByRole("link", { name: "Delhi Stationery Expo" }).click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
  const event = new URL(page.url()).pathname;

  // A student under 18 at the college fair: the booth form records the name and leads to the guardian link.
  await open(page, "/events");
  await page.getByRole("link", { name: "BrightFuture College Fair" }).click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
  await settled(page);
  const form = new URL((await page.locator(".poster-url").innerText()).trim()).pathname;
  await open(page, form);
  await page.getByRole("button", { name: "No, I am under 18" }).click();
  await page.locator("input[name=name]").fill("Aarav Student");
  await page.locator("input[name=guardian_contact]").fill("kavita.patel@patel-family.example.com");
  const send = page.getByRole("button", { name: "Send" });
  await until("the form's proof of work", 30_000, () => send.isEnabled());
  await send.click();
  await page.waitForURL(/\/c\/g\/[A-Za-z0-9_-]{22}\?new=1$/);
  const guardian = new URL(page.url()).pathname;

  return { person, event, expo: event.replace("/events/", "/capture/"), receipt, guardian };
}

/** The owner's Demo_Copy at 1440 px in every theme, then the 360 px set in the same session. */
async function product(s: Shooter, browser: Browser, baseUrl: string): Promise<void> {
  const desktop = await newContext(browser, baseUrl, WIDTHS.desktop);
  let state: Awaited<ReturnType<BrowserContext["storageState"]>>;
  let paths: DemoPaths;
  try {
    const page = await desktop.newPage();
    paths = await fillDemoCopy(page);
    const shots: [string, string][] = [
      ["today", "/"],
      ["pipeline", "/pipeline"],
      ["person", paths.person],
      ["revival", "/revival"],
      ["approvals", "/approvals"],
      ["consent", "/consent"],
      ["review", "/review"],
      ["imports", "/imports"],
      ["event", paths.event],
      ["admin", "/admin"],
      ["demo", "/demo"],
      ["campaigns", "/campaigns/new"],
      ["verify", "/verify"],
      ["receipt", paths.receipt],
      ["guardian", paths.guardian],
    ];
    for (const [file, path] of shots) {
      await open(page, path);
      await take(s, page, file, "desktop");
    }
    state = await desktop.storageState();
  } finally {
    await desktop.close();
  }
  // The same session (and so the same Demo_Copy) at 360 px with touch.
  const phone = await newContext(browser, baseUrl, WIDTHS.phone, state);
  try {
    const page = await phone.newPage();
    const shots: [string, string][] = [
      ["today", "/"],
      ["person", paths.person],
      ["approvals", "/approvals"],
      ["expo-mode", paths.expo],
      ["receipt", paths.receipt],
      ["guardian", paths.guardian],
    ];
    for (const [file, path] of shots) {
      await open(page, path);
      await take(s, page, file, "phone");
    }
  } finally {
    await phone.close();
  }
}

export async function gallery(baseUrl: string, outDir: string): Promise<{ written: string[]; deleted: string[]; compressed: boolean }> {
  mkdirSync(outDir, { recursive: true });
  const compress = await compressor();
  const s: Shooter = { outDir, compress, written: [] };
  const browser = await chromium.launch();
  try {
    await showcase(s, browser, baseUrl);
    await product(s, browser, baseUrl);
  } finally {
    await browser.close();
  }
  const expected = expectedFiles();
  const missing = expected.filter((f) => !s.written.includes(f));
  if (missing.length > 0) throw new Error(`not taken: ${missing.join(", ")}`);
  const deleted = stale(readdirSync(outDir), expected);
  for (const f of deleted) rmSync(join(outDir, f));
  const readmePath = join(outDir, "README.md");
  const text = readme();
  let before = "";
  try {
    before = readFileSync(readmePath, "utf8");
  } catch {
    // No README yet: it is written below.
  }
  if (before !== text) writeFileSync(readmePath, text);
  return { written: s.written, deleted, compressed: compress !== null };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  gallery(args[0] ?? "http://localhost:3000", args[1] ?? "docs/gallery").then(
    (r) => {
      console.log(`gallery: ${r.written.length} screenshots written${r.compressed ? " (palette PNG through sharp)" : " (Playwright PNG, sharp not found)"}`);
      for (const f of r.written) console.log(`  ${f}`);
      if (r.deleted.length > 0) console.log(`gallery: deleted ${r.deleted.length} that are no longer listed: ${r.deleted.join(", ")}`);
    },
    (e) => {
      console.error(`gallery failed: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    },
  );
}

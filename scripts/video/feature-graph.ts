// Renders the feature graph for the submission video (docs/video/feature-graph.html; docs/video/README.md says where each
// picture goes). Writes, at 1920 x 1080:
//   docs/video/feature-graph.png              the whole graph
//   docs/video/feature-graph-step-<1..7>.png  one lane lit per video section (7 is the Kiro layer)
//   docs/video/end-card.png                   logo, URL and category for 2:55 to 3:00
//   video-out/feature-graph-reveal.webm       the lanes drawn in one after another (about 9 seconds; not committed)
// Usage: node --experimental-strip-types scripts/video/feature-graph.ts [publicUrlHost]
// The HTML is self-contained (the app's own fonts from public/fonts), so this needs no running site.
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { isMain } from "../lib/files.ts";

export const STAGE = { width: 1920, height: 1080 } as const;
export const STEPS = [1, 2, 3, 4, 5, 6, 7] as const;
const HTML = resolve("docs/video/feature-graph.html");
const OUT = "docs/video";
const CLIPS = "video-out";

export function graphUrl(query: Record<string, string>): string {
  const u = pathToFileURL(HTML);
  for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
  return u.href;
}

async function main(host: string): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  mkdirSync(CLIPS, { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: STAGE, deviceScaleFactor: 1 });
    const shot = async (query: Record<string, string>, file: string) => {
      await page.goto(graphUrl(query));
      await page.waitForSelector("body[data-done='1']");
      await page.screenshot({ path: join(OUT, file) });
      console.log(`wrote ${join(OUT, file)}`);
    };
    await shot({ step: "0" }, "feature-graph.png");
    for (const s of STEPS) await shot({ step: String(s) }, `feature-graph-step-${s}.png`);
    await shot({ card: "end", url: host }, "end-card.png");

    // The reveal clip: Playwright records the page from the first frame; the clip ends a second after the last lane.
    const context = await browser.newContext({ viewport: STAGE, recordVideo: { dir: CLIPS, size: STAGE } });
    const clip = await context.newPage();
    await clip.goto(graphUrl({ reveal: "1" }));
    await clip.waitForSelector("body[data-done='1']", { timeout: 30_000 });
    await clip.waitForTimeout(1000);
    const video = clip.video();
    await context.close();
    if (video) {
      await video.saveAs(join(CLIPS, "feature-graph-reveal.webm"));
      await video.delete();
      console.log(`wrote ${join(CLIPS, "feature-graph-reveal.webm")}`);
    }
  } finally {
    await browser.close();
  }
}

if (isMain(import.meta.url)) {
  main(process.argv[2] ?? "actionpotential.axontrigger.com").catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}

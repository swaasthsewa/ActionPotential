// The screenshot book (docs/manual): each user journey (tests/video/journeys.shot.ts) records its steps as it goes. On the first
// run of a journey (repeat 0) every step writes a screenshot to docs/manual/img/<journey>-<nn>.jpg and its words to
// video-out/manual/<journey>.json; scripts/video/manual.ts then builds docs/manual/README.md and the PDF from them. Later runs
// (`--repeat-each`) vary the data and only record video, so each journey is also proven to repeat.
// Every person in a journey has their own browser context, with its own video (video-out/journeys/<journey>-<person>-run<k>.webm),
// a visible pointer, the chosen theme (light by default for the book; VIDEO_THEME changes it) and the tour panel hidden.
import type { Browser, BrowserContext, Page, TestInfo } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const IMG_DIR = "docs/manual/img";
export const STEPS_DIR = "video-out/manual";
export const CLIP_DIR = "video-out/journeys";

export const DESKTOP = { width: 1440, height: 900 } as const;
export const PHONE = { width: 412, height: 915 } as const;

export interface Person {
  /** Short id for file names, for example "owner". */
  id: string;
  /** How the book names them, for example "Sanjay, the owner". */
  name: string;
  /** What they do in the product, in one line. */
  role: string;
}

export interface Journey {
  id: string;
  title: string;
  /** One paragraph: who, where, and what they want done. */
  story: string;
  people: Person[];
}

export interface BookStep {
  n: number;
  person: string;
  title: string;
  text: string;
  image: string | null;
}

export interface BookFile {
  journey: Journey;
  steps: BookStep[];
  run: number;
}

/** A visible pointer, the theme, the motion level, and the tour panel hidden, on every page of the context. */
async function dress(context: BrowserContext): Promise<void> {
  const theme = process.env.VIDEO_THEME ?? "light";
  await context.addInitScript((t) => {
    try {
      localStorage.setItem("ap-theme", t);
    } catch {
      // A page without storage keeps its default theme.
    }
    const hide = () => document.querySelectorAll<HTMLElement>(".ap-hud").forEach((el) => el.style.setProperty("display", "none"));
    new MutationObserver(hide).observe(document, { childList: true, subtree: true });
    const draw = () => {
      if (document.getElementById("video-pointer")) return;
      const dot = document.createElement("div");
      dot.id = "video-pointer";
      dot.setAttribute("aria-hidden", "true");
      const s = dot.style;
      for (const [k, v] of Object.entries({
        position: "fixed",
        left: "-40px",
        top: "-40px",
        width: "26px",
        height: "26px",
        margin: "-13px 0 0 -13px",
        borderRadius: "50%",
        border: "3px solid #ff7a1a",
        background: "rgba(255, 122, 26, 0.25)",
        zIndex: "2147483647",
        pointerEvents: "none",
      }))
        s.setProperty(k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), v);
      document.body.appendChild(dot);
      addEventListener("mousemove", (e) => {
        s.left = `${e.clientX}px`;
        s.top = `${e.clientY}px`;
      });
    };
    if (document.body) draw();
    else addEventListener("DOMContentLoaded", draw);
  }, theme);
}

export class Book {
  readonly steps: BookStep[] = [];
  private readonly contexts: { person: Person; context: BrowserContext; page: Page }[] = [];
  readonly run: number;

  constructor(
    readonly journey: Journey,
    private readonly browser: Browser,
    private readonly info: TestInfo,
  ) {
    this.run = info.repeatEachIndex;
  }

  /** True on the run that writes the book. */
  get writes(): boolean {
    return this.run === 0;
  }

  /** Opens a browser for one person of the journey, recorded on video. */
  async open(person: Person, size: { width: number; height: number } = DESKTOP): Promise<Page> {
    const phone = size.width < 700;
    const context = await this.browser.newContext({
      baseURL: this.info.project.use.baseURL,
      viewport: size,
      deviceScaleFactor: 1,
      hasTouch: phone,
      isMobile: phone,
      recordVideo: { dir: "video-out/raw", size },
    });
    await dress(context);
    // Nothing leaves for WhatsApp: the hand-over link opens a stub page that says so.
    await context.route("https://wa.me/**", (r) =>
      r.fulfill({ status: 200, contentType: "text/html", body: "<title>WhatsApp</title><p style='font:20px system-ui;padding:40px'>WhatsApp would open here with the message filled in. You press send.</p>" }),
    );
    const page = await context.newPage();
    this.contexts.push({ person, context, page });
    return page;
  }

  /** One step of the book: the words, and on the writing run a screenshot of what the person sees now. */
  async step(page: Page, person: Person, title: string, text: string, opts: { hold?: number; shot?: boolean } = {}): Promise<void> {
    await page.waitForTimeout(opts.hold ?? 900);
    const n = this.steps.length + 1;
    let image: string | null = null;
    if (this.writes && opts.shot !== false) {
      mkdirSync(IMG_DIR, { recursive: true });
      image = `${this.journey.id}-${String(n).padStart(2, "0")}.jpg`;
      await page.screenshot({ path: join(IMG_DIR, image), type: "jpeg", quality: 80, animations: "disabled", caret: "hide" });
    }
    this.steps.push({ n, person: person.id, title, text, image });
  }

  /** Closes every person's browser, keeps their videos under readable names, and writes the steps for the book. */
  async close(): Promise<void> {
    mkdirSync(CLIP_DIR, { recursive: true });
    for (const { person, context, page } of this.contexts) {
      const video = page.video();
      await page.waitForTimeout(800);
      await context.close();
      if (video) {
        await video.saveAs(join(CLIP_DIR, `${this.journey.id}-${person.id}-run${this.run + 1}.webm`));
        await video.delete();
      }
    }
    if (this.writes) {
      mkdirSync(STEPS_DIR, { recursive: true });
      const file: BookFile = { journey: this.journey, steps: this.steps, run: this.run };
      writeFileSync(join(STEPS_DIR, `${this.journey.id}.json`), JSON.stringify(file, null, 2));
    }
  }
}

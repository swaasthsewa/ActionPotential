// The screenshot book as a manual (docs/manual): builds docs/manual/README.md and docs/manual/ActionPotential-manual.pdf
// from the steps the user journeys recorded (tests/video/journeys.shot.ts writes video-out/manual/<journey>.json and the
// screenshots in docs/manual/img). Run the journeys first:
//   E2E_BASE_URL=https://actionpotential.axontrigger.com npx playwright test --config playwright.video.config.ts --project=journeys
//   node --experimental-strip-types scripts/video/manual.ts [publicUrl]
// The PDF is printed by Chromium from the same words and pictures, so the two never differ.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { isMain } from "../lib/files.ts";
import type { BookFile } from "./book-types.ts";

const STEPS_DIR = "video-out/manual";
/** The people whose journey runs on a phone (tests/video/journeys.shot.ts opens their browser at PHONE size). */
const PHONE_PEOPLE = new Set(["staff", "visitor", "student", "guardian"]);
const OUT = "docs/manual";

export function loadBook(dir = STEPS_DIR): BookFile[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as BookFile);
}

const personName = (b: BookFile, id: string): string => b.journey.people.find((p) => p.id === id)?.name ?? id;

const INTRO = (url: string): string[] => [
  "ActionPotential turns the conversations a business already has, at events, on WhatsApp and by email, into follow-ups it",
  "is allowed to send. This manual walks through it the way its users do: four journeys, six people, one step and one",
  "screenshot at a time.",
  "",
  `Every screenshot was taken on the live site, <${url}>, in demo copies: sign in on \`/demo\` as the owner, booth staff or`,
  "the admissions officer to get your own private copy of a sample business. The visitor, the student and the parent use",
  "the public pages, with no account. All names, numbers and addresses are sample data, and AI output in a demo copy comes",
  "from the Simulator and is labelled *Simulated*. Nothing is sent by ActionPotential: every message opens in the user's own",
  "WhatsApp or mail app.",
  "",
  "Not legal advice. ActionPotential keeps signed records of what each person agreed to; it does not decide what the law",
  "requires.",
];

/** docs/manual/README.md. */
export function markdown(books: BookFile[], url: string): string {
  const out: string[] = ["# ActionPotential: the manual", "", ...INTRO(url), "", "## Contents", ""];
  for (const b of books) out.push(`- [${b.journey.title}](#${slug(b.journey.title)})`);
  out.push("- [Try it yourself](#try-it-yourself)", "");
  for (const b of books) {
    out.push(`## ${b.journey.title}`, "", b.journey.story, "", "| Who | What they do |", "|---|---|");
    for (const p of b.journey.people) out.push(`| ${p.name} | ${p.role} |`);
    out.push("");
    for (const s of b.steps) {
      out.push(`### ${s.n}. ${s.title}`, "", `*${personName(b, s.person)}.* ${s.text}`, "");
      if (s.image) out.push(`![${s.title}](img/${s.image})`, "");
    }
  }
  out.push(
    "## Try it yourself",
    "",
    `1. Open <${url}/demo> and choose a role. Each sign-in gets a private copy that is removed after 24 hours.`,
    '2. The demo actions on Today load the sample chat and mailbox, a visitor at the booth, and a tamper check of the ledger.',
    "3. Judge Mode (the panel at the bottom right of a demo copy) is a nine-step tour of the same ground as this manual.",
    "",
    "This manual is made by `scripts/video/manual.ts` from the journeys in `tests/video/journeys.shot.ts`, which run against",
    "the live site like a user would. The same runs record the videos used in the submission video (`docs/video/README.md`).",
    "",
  );
  return out.join("\n");
}

const slug = (t: string): string =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9 -]/g, "")
    .trim()
    .replace(/ /g, "-");

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The printable book: a cover, then each journey with its people and steps. */
export function html(books: BookFile[], url: string, imgDir: string): string {
  const img = (f: string) => pathToFileURL(join(imgDir, f)).href;
  const steps = books
    .map((b) => {
      const people = b.journey.people.map((p) => `<li><b>${esc(p.name)}</b>: ${esc(p.role)}</li>`).join("");
      const list = b.steps
        .map((s) => {
          const phone = PHONE_PEOPLE.has(s.person);
          return `<section class="step${phone ? " phone" : ""}"><div class="words"><p class="n">Step ${s.n} · ${esc(personName(b, s.person))}</p><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p></div>${s.image ? `<img src="${img(s.image)}" alt="${esc(s.title)}">` : ""}</section>`;
        })
        .join("");
      return `<article class="journey"><h2>${esc(b.journey.title)}</h2><p class="story">${esc(b.journey.story)}</p><ul class="people">${people}</ul>${list}</article>`;
    })
    .join("");
  const contents = books.map((b, i) => `<li><span>${i + 1}</span> ${esc(b.journey.title)}</li>`).join("");
  const fonts = pathToFileURL(resolve("public/fonts")).href;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ActionPotential manual</title><style>
@font-face{font-family:"Baloo 2";font-weight:800;src:url("${fonts}/baloo-2-latin-800-normal.woff2")}
@font-face{font-family:"Nunito";font-weight:400;src:url("${fonts}/nunito-latin-400-normal.woff2")}
@font-face{font-family:"Nunito";font-weight:700;src:url("${fonts}/nunito-latin-700-normal.woff2")}
@page{size:A4 landscape;margin:14mm 14mm 16mm}
body{font-family:"Nunito",system-ui,sans-serif;color:#2a2340;font-size:11pt;line-height:1.45;margin:0}
h1,h2,h3{font-family:"Baloo 2",system-ui,sans-serif;font-weight:800;margin:0}
.cover{height:178mm;display:grid;align-content:center;gap:8mm;page-break-after:always;background:#0b0713;color:#efe9ff;padding:0 18mm;border-radius:6mm}
.cover h1{font-size:46pt}.cover h1 b{color:#ff7a1a}.cover p{font-size:15pt;color:#c5bae6;max-width:200mm}
.cover ol{list-style:none;padding:0;margin:0;font-size:13pt}.cover li{margin:2mm 0}.cover li span{display:inline-block;width:9mm;color:#b6ff3b;font-weight:700}
.cover .url{color:#b6ff3b;font-weight:700}
.intro{page-break-after:always;font-size:12pt;max-width:230mm}.intro p{margin:0 0 4mm}
.journey{page-break-before:always}.journey h2{font-size:24pt;color:#c2410c}
.story{font-size:12.5pt;max-width:240mm}.people{margin:2mm 0 6mm;padding-left:5mm}
.step{display:grid;grid-template-columns:72mm 1fr;gap:8mm;align-items:start;page-break-inside:avoid;margin:0 0 7mm;padding-top:5mm;border-top:1px solid #e7dfd2}
.step.phone{grid-template-columns:1fr 58mm}.step.phone .words{order:1}.step.phone img{order:2}
.step img{width:100%;border:1px solid #d9cfc0;border-radius:3mm}
.step .n{margin:0;color:#7a6a9a;font-weight:700;font-size:10pt;text-transform:uppercase;letter-spacing:.4pt}
.step h3{font-size:15pt;margin:1mm 0 2mm}.step p{margin:0}
.step:not(.phone) img{max-height:120mm;object-fit:contain;object-position:left top}
</style></head><body>
<section class="cover"><h1>Action<b>Potential</b></h1><p>The manual: four journeys, six people, every step on the live site.</p><ol>${contents}</ol><p class="url">${esc(url.replace(/^https:\/\//, ""))}</p></section>
<section class="intro">${INTRO(url)
    .join(" ")
    .split("  ")
    .map((p) => `<p>${esc(p.replace(/<|>/g, "").replace(/`/g, ""))}</p>`)
    .join("")}</section>
${steps}</body></html>`;
}

async function main(url: string): Promise<void> {
  const books = loadBook();
  if (books.length === 0) throw new Error(`no journeys in ${STEPS_DIR}: run the journeys project first`);
  writeFileSync(join(OUT, "README.md"), markdown(books, url));
  const page = html(books, url, resolve(OUT, "img"));
  const tmp = resolve("video-out/manual/manual.html");
  writeFileSync(tmp, page);
  const browser = await chromium.launch();
  try {
    const p = await browser.newPage();
    await p.goto(pathToFileURL(tmp).href);
    await p.evaluate(() => document.fonts.ready.then(() => undefined));
    await p.pdf({ path: join(OUT, "ActionPotential-manual.pdf"), format: "A4", landscape: true, printBackground: true, preferCSSPageSize: true });
  } finally {
    await browser.close();
  }
  const steps = books.reduce((n, b) => n + b.steps.length, 0);
  console.log(`manual: ${books.length} journeys, ${steps} steps; wrote ${OUT}/README.md and ${OUT}/ActionPotential-manual.pdf`);
}

if (isMain(import.meta.url)) {
  main((process.argv[2] ?? "https://actionpotential.axontrigger.com").replace(/\/+$/, "")).catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}

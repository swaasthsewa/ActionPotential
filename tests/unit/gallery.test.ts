// CR1-R48.1 and AC-R48.3 (CR-01 task 47.1, CR-U06): the gallery's list in scripts/gallery.ts. Every key page is taken in the
// light, dark and Kiroween themes at 1440 px (Expo Mode at 360 px), the phone pages in a 360 px light set, the files are named
// <page>-<theme>-<width>.png, the README lists exactly those files, and stale PNGs are found for deletion. The browser run
// itself needs the site, so it is not part of the unit tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PAGES, THEMES, expectedFiles, readme, shotName, stale, themesAt } from "../../scripts/gallery.ts";

const KEY_PAGES = [
  "showcase",
  "how-it-works",
  "features",
  "pricing",
  "trust",
  "lab",
  "today",
  "pipeline",
  "person",
  "revival",
  "approvals",
  "consent",
  "review",
  "imports",
  "event",
  "expo-mode",
  "admin",
  "demo",
  "campaigns",
  "verify",
  "receipt",
  "guardian",
];

test("every key page is in the gallery, each once", () => {
  assert.deepEqual(PAGES.map((p) => p.file), KEY_PAGES);
  assert.deepEqual([...THEMES], ["light", "dark", "kiroween"]);
});

test("every desktop page is taken in all three themes at 1440 px; Expo Mode in all three at 360 px", () => {
  for (const p of PAGES.filter((x) => x.file !== "expo-mode")) assert.deepEqual([...themesAt(p, "desktop")], [...THEMES], p.file);
  const expo = PAGES.find((p) => p.file === "expo-mode");
  assert.ok(expo);
  assert.deepEqual([...themesAt(expo, "phone")], [...THEMES]);
  assert.deepEqual([...themesAt(expo, "desktop")], []);
  const phoneLight = PAGES.filter((p) => p.phone === "light").map((p) => p.file);
  assert.deepEqual(phoneLight, ["showcase", "today", "person", "approvals", "receipt", "guardian"]);
});

test("files are named <page>-<theme>-<width>.png and none repeats", () => {
  const files = expectedFiles();
  assert.equal(shotName("today", "kiroween", "1440"), "today-kiroween-1440.png");
  for (const f of files) assert.match(f, /^[a-z-]+-(light|dark|kiroween)-(1440|360)\.png$/);
  assert.equal(new Set(files).size, files.length);
  assert.equal(files.length, 21 * 3 + 3 + 6);
});

test("the README links every file the gallery writes, and nothing else", () => {
  const text = readme();
  const linked = [...text.matchAll(/\]\(([^)]+\.png)\)/g)].map((m) => m[1]);
  assert.deepEqual([...linked].sort(), [...expectedFiles()].sort());
  assert.match(text, /\| Page \| Light \| Dark \| Kiroween \|/);
});

test("the committed README is the one the script writes", () => {
  const path = join(import.meta.dirname, "..", "..", "docs", "gallery", "README.md");
  assert.ok(existsSync(path));
  assert.equal(readFileSync(path, "utf8"), readme());
});

test("the committed gallery folder holds exactly the PNGs the list names", () => {
  const dir = join(import.meta.dirname, "..", "..", "docs", "gallery");
  const pngs = readdirSync(dir).filter((f) => f.endsWith(".png"));
  assert.deepEqual([...pngs].sort(), [...expectedFiles()].sort());
});

test("PNGs the list no longer names are stale; the README and other files are left alone", () => {
  assert.deepEqual(stale(["today-light-1440.png", "today-1440.png", "README.md", "notes.txt"], ["today-light-1440.png"]), ["today-1440.png"]);
});

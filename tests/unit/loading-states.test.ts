// CR2-R8.3 (W1-A3): with JavaScript off, / and /pricing render their content, not "Loading…". A loading.tsx makes Next.js
// stream its fallback first and swap the page in with an inline script, so with script off the fallback stays. So there is no
// root app/loading.tsx; each signed-in route folder has its own, and the public pages that must work without script have none.
// (This replaces CR1-R13.2's root loading state; see docs/decisions.md.) The e2e half is tests/e2e/showcase.spec.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { toPosix } from "./posix-path.ts";

/** Public route folders: they render for a signed-out visitor, so they get no new loading state from this task. */
const PUBLIC = new Set(["features", "how-it-works", "pricing", "trust", "lab", "c", "signin", "signup", "demo", "docs", "ops", "invite", "reset"]);
/** Folders whose page only redirects: a loading state would turn the redirect into a streamed page. */
const REDIRECT_ONLY = new Set(["settings"]);
/**
 * Signed-in pages that must render without script and so stream nothing in front of their content: /imports/[id] refreshes
 * itself with a <noscript> meta refresh while an import is in progress (CR2-R14.3, W1-G3), which needs the server render.
 */
const NO_SCRIPT_SIGNED_IN = new Set([
  "app/imports/[id]/page.tsx",
  // CR-02 W2-E6: the card batch pages keep a no-script form (a number of cards, then a few photos per post), so no loading
  // state sits above them: the event list and event page keep theirs inside the (list) and (detail) route groups.
  "app/events/[id]/cards/page.tsx",
  "app/events/[id]/cards/[batchId]/page.tsx",
  // CR-02 W2-C4 (CR2-R20.1): the quick lead's own page is the drawer's form without script, and every quick lead's result;
  // the /people list keeps its loading state inside the (list) route group, and /people/[id] has its own.
  "app/people/new/page.tsx",
]);
/** Public pages that must render without script (CR2-R8.3 names / and /pricing; the marketing pages and sign-in go with them). */
// /reset (CR-02 W2-A6) is a signed-out form like sign-in.
const NO_SCRIPT_PUBLIC = ["features", "how-it-works", "pricing", "trust", "lab", "signin", "signup", "reset"];

const dirs = (p: string): string[] => readdirSync(p).filter((n) => statSync(join(p, n)).isDirectory());

function pagesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...pagesUnder(p));
    else if (n === "page.tsx") out.push(p);
  }
  return out;
}

/** The nearest loading.tsx from a page's own folder up to its top-level route folder, or null. */
function loadingFor(page: string, top: string): string | null {
  let dir = page.slice(0, page.lastIndexOf("/"));
  for (;;) {
    const f = join(dir, "loading.tsx");
    if (existsSync(f)) return f;
    if (dir === top) return null;
    dir = dir.slice(0, dir.lastIndexOf("/"));
  }
}

const signedInFolders = (): string[] => dirs("app").filter((n) => n !== "api" && !PUBLIC.has(n) && !REDIRECT_ONLY.has(n) && pagesUnder(join("app", n)).length > 0);

test("CR2-R8.3: there is no root loading state, so / (the showcase, signed out) streams nothing in front of its content", () => {
  assert.equal(existsSync("app/loading.tsx"), false);
  assert.equal(existsSync("app/loading.jsx") || existsSync("app/loading.ts") || existsSync("app/loading.js"), false);
  for (const n of NO_SCRIPT_PUBLIC) assert.equal(loadingFor(pagesUnder(join("app", n))[0] ?? join("app", n, "page.tsx"), join("app", n)), null, `/${n} has no loading state`);
});

test("CR2-R8.3: every signed-in route folder has its own loading state, for every page under it", () => {
  const folders = signedInFolders();
  for (const n of ["admin", "approvals", "capture", "captures", "consent", "events", "imports", "people", "pipeline", "review", "revival"]) assert.ok(folders.includes(n), n);
  for (const n of folders) {
    for (const page of pagesUnder(join("app", n))) {
      if (NO_SCRIPT_SIGNED_IN.has(toPosix(page))) assert.equal(loadingFor(page, join("app", n)), null, `${page} renders without script, so it has no loading state`);
      else assert.ok(loadingFor(page, join("app", n)), `${page} has a loading.tsx in its folder or above it`);
    }
  }
});

test("CR2-R8.3: the new loading states reuse LoadingSkeleton and loadingView, are busy and name their page", () => {
  for (const f of ["app/admin/loading.tsx"]) {
    const src = readFileSync(f, "utf8");
    assert.match(src, /import \{ LoadingSkeleton \} from "\.\.\/\.\.\/components\/loading-skeleton\.tsx";/, f);
    assert.match(src, /loadingView\("root"\)/, f);
    assert.match(src, /title: "[^"]+", label: "Loading [^"]+"/, f);
  }
  assert.match(readFileSync("components/loading-skeleton.tsx", "utf8"), /aria-busy="true"/, "tests wait for aria-busy to clear");
});

test("CR2-R32.1 (W2-E9): the events, Expo Mode, card review and card batch loading states have the AppPage head, are busy and name their page", () => {
  const files = ["app/events/(list)/loading.tsx", "app/events/new/loading.tsx", "app/events/[id]/(detail)/loading.tsx", "app/capture/loading.tsx", "app/captures/[id]/loading.tsx"];
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    assert.match(src, /import \{ ZonePageLoading \} from "(\.\.\/)+components\/expo\/page-loading\.tsx";/, f);
    assert.match(src, /<ZonePageLoading kicker="[^"]+" label="Loading [^"]+"/, f);
  }
  // Expo Mode's skeleton keeps the compact head of the capture screen.
  assert.match(readFileSync("app/capture/loading.tsx", "utf8"), /className="expo-page"/);
  const shared = readFileSync("components/expo/page-loading.tsx", "utf8");
  assert.match(shared, /<AppPage kicker=\{kicker\} title=\{label\}/);
  assert.match(shared, /aria-busy="true"/, "tests wait for aria-busy to clear");
});

test("CR2-R8.3: the redirect-only /settings page needs no loading state", () => {
  assert.match(readFileSync("app/settings/page.tsx", "utf8"), /redirect\(settingsRedirect\(/);
  assert.equal(existsSync("app/settings/loading.tsx"), false);
});

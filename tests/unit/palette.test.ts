// CR1-R47.1 (CR-01 task 46.1, S-17): the command palette's pure rules in src/views/palette.ts and the chrome model's
// paletteView. Pages from the member nav (plus the /admin tabs for an owner), people from GET /api/palette, the role-filtered
// actions, matching and ranking, the arrow keys, the shortcut, the route's checks (cross-site, session, the per-session limit
// of 60 a minute) and that no contact detail can pass through the answer. No Postgres: palette-store-pg.test.ts covers the query.
// CR2-R8.1 (W1-A1): a workspace over its API limit gets apiLimitResponse (429 with Retry-After), not the signed-out 401.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BRIEF_BUTTON_ID,
  PALETTE_EMPTY,
  PALETTE_LIMIT_PER_MINUTE,
  PALETTE_PEOPLE_MAX,
  PALETTE_QUERY_MAX,
  activeAfterResults,
  entryHref,
  entryRank,
  flatOptions,
  fold,
  isPaletteLimited,
  isPaletteShortcut,
  matchRank,
  moveActive,
  optionDomId,
  paletteButtonName,
  paletteEntries,
  paletteQuery,
  paletteResults,
  paletteRoute,
  paletteSearchAction,
  parsePaletteAnswer,
  peopleErrorFor,
  resultsText,
  shortcutLabel,
  type PaletteEntry,
  type PalettePerson,
  type PaletteRouteDeps,
} from "../../src/views/palette.ts";
import { paletteView, topBarView } from "../../components/shell/chrome-model.ts";
import { navLinks } from "../../components/nav-model.ts";
import { createRateLimiter } from "../../src/platform/security/rate-limit.ts";

const KABIR: PalettePerson = { id: "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b", name: "Kabir Mehta", organisation: "Mehta Traders" };
const PRIYA: PalettePerson = { id: "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c", name: "Priya Nair", organisation: "Kabir Schools" };
const EVENT = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5d";

const owner = (): PaletteEntry[] => paletteEntries("owner", navLinks("owner", "/"));
const staff = (): PaletteEntry[] => paletteEntries("staff", navLinks("staff", "/"));
const labels = (entries: readonly PaletteEntry[]): string[] => entries.map((e) => e.label);

test("pages are the member nav in nav order, plus the /admin tabs for an owner only", () => {
  const o = owner().filter((e) => e.kind === "page");
  // The owner nav has Campaigns since Wave 2 (CR2-R33.1), so its length is read rather than fixed.
  const nav = navLinks("owner", "/");
  assert.ok(nav.some((l) => l.href === "/campaigns"));
  assert.deepEqual(
    o.slice(0, nav.length).map((e) => [e.label, e.href]),
    nav.map((l) => [l.label, l.href]),
  );
  assert.deepEqual(
    o.slice(nav.length).map((e) => e.href),
    ["workspace", "business", "members", "integrations", "ai", "privacy", "audit", "plan"].map((t) => `/admin?tab=${t}`),
  );
  assert.equal(o.find((e) => e.href === "/admin?tab=members")?.label, "Admin: Members and roles");
  const s = staff().filter((e) => e.kind === "page");
  assert.deepEqual(labels(s), ["Today", "Events", "Imports", "Review", "People", "Pipeline", "Revival", "Approvals"]);
  assert.ok(!s.some((e) => e.href.startsWith("/admin") || e.href === "/consent"), "staff get no owner pages");
});

test("actions: Add an event for owners only, then the same six for everyone", () => {
  const five = ["Start an import", "Add a person", "Open Expo Mode for the latest event", "Open the revival queue", "Open the Approval desk", "Copy weekly team brief"];
  assert.deepEqual(labels(owner().filter((e) => e.kind === "action")), ["Add an event", ...five]);
  assert.deepEqual(labels(staff().filter((e) => e.kind === "action")), five);
  const byLabel = new Map(owner().map((e) => [e.label, e]));
  assert.equal(byLabel.get("Add an event")?.href, "/events/new");
  assert.equal(byLabel.get("Start an import")?.href, "/imports/new");
  assert.equal(byLabel.get("Open the revival queue")?.href, "/revival");
  assert.equal(byLabel.get("Open the Approval desk")?.href, "/approvals");
  assert.equal(byLabel.get("Copy weekly team brief")?.href, `/#${BRIEF_BUTTON_ID}`);
  assert.equal(byLabel.get("Copy weekly team brief")?.special, "brief");
  // CR2-R20.1 (W2-C4): the quick lead drawer from the palette, with /people/new as the page without the drawer.
  assert.equal(byLabel.get("Add a person")?.href, "/people/new");
  assert.equal(byLabel.get("Add a person")?.special, "quick_lead");
});

test("Expo Mode for the latest event goes to /capture/<id>, or to Events when there is no event yet", () => {
  const expo = owner().find((e) => e.special === "expo");
  assert.ok(expo);
  assert.equal(entryHref(expo, EVENT), `/capture/${EVENT}`);
  assert.equal(entryHref(expo, null), "/events");
  assert.equal(entryHref(expo, "../../admin"), "/events", "only a uuid makes a link");
  const page = owner()[0];
  assert.ok(page);
  assert.equal(entryHref(page, EVENT), "/", "other entries keep their link");
});

test("every entry id is unique and every DOM id made from it is safe", () => {
  const all = [...owner(), ...[KABIR, PRIYA].map((p) => paletteResults([], [p], p.name)[0]?.options[0]).filter((e): e is PaletteEntry => !!e)];
  assert.equal(new Set(all.map((e) => e.id)).size, all.length);
  for (const e of all) assert.match(optionDomId(":r1:", e.id), /^:r1:-[A-Za-z0-9_-]+$/);
});

test("matching folds case and accents, and ranks whole, start, word start, then anywhere", () => {
  assert.equal(fold("  Kábir   MEHTA "), "kabir mehta");
  assert.equal(matchRank("today", "today"), 0);
  assert.equal(matchRank("kabir mehta", "kab"), 1);
  assert.equal(matchRank("kabir mehta", "meh"), 2);
  assert.equal(matchRank("kabir mehta", "bir"), 3);
  assert.equal(matchRank("kabir mehta", "xyz"), null);
  assert.equal(matchRank("kabir mehta", ""), null);
  const revival = owner().find((e) => e.href === "/revival");
  assert.ok(revival);
  assert.equal(entryRank(revival, "Rev"), 1);
  assert.equal(entryRank(revival, "stalled"), 4, "a whole keyword ranks below any label match");
  assert.equal(entryRank(revival, "stall"), 5);
});

test("an empty query lists every page and action and no people; the groups keep the order Pages, People, Actions", () => {
  const groups = paletteResults(owner(), [KABIR], "  ");
  assert.deepEqual(groups.map((g) => g.label), ["Pages", "Actions"]);
  assert.equal(flatOptions(groups).length, owner().length);
  const typed = paletteResults(owner(), [KABIR, PRIYA], "kabir");
  assert.deepEqual(typed.map((g) => g.label), ["People"]);
  // Kabir Mehta by his name first, then Priya Nair by her organisation ("Kabir Schools").
  assert.deepEqual(labels(flatOptions(typed)), ["Kabir Mehta", "Priya Nair"]);
  assert.equal(flatOptions(typed)[0]?.href, `/people/${KABIR.id}`);
  assert.equal(flatOptions(typed)[1]?.hint, "Kabir Schools");
});

test("a typed query keeps only matches, best first, with ties in their order", () => {
  const groups = paletteResults(owner(), [], "re");
  const pages = groups.find((g) => g.kind === "page")?.options ?? [];
  // "Review" and "Revival" start with "re" (rank 1), ahead of pages that only contain it ("Admin: Members and roles").
  assert.deepEqual(labels(pages).slice(0, 2), ["Review", "Revival"]);
  assert.ok(labels(groups.find((g) => g.kind === "action")?.options ?? []).includes("Open the revival queue"));
  assert.deepEqual(paletteResults(owner(), [], "zzqx"), [], "nothing matches: no groups");
  assert.equal(resultsText(0), PALETTE_EMPTY);
  assert.equal(PALETTE_EMPTY, "No match. Try a name or a page.");
  assert.equal(resultsText(1), "1 result");
  assert.equal(resultsText(12), "12 results");
});

test("people from an earlier, shorter query that the current one does not match are not shown", () => {
  const groups = paletteResults(owner(), [KABIR, PRIYA], "Priya");
  assert.deepEqual(labels(flatOptions(groups)), ["Priya Nair"]);
});

test("at most PALETTE_PEOPLE_MAX people are shown", () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a${String(i).padStart(2, "0")}`, name: `Asha ${i}`, organisation: null }));
  assert.equal(PALETTE_PEOPLE_MAX, 8);
  assert.equal(flatOptions(paletteResults([], many, "asha")).length, 8);
});

test("the arrow keys wrap, other keys are left to the input, and the active option survives new results", () => {
  assert.equal(moveActive(-1, 3, "ArrowDown"), 0);
  assert.equal(moveActive(0, 3, "ArrowDown"), 1);
  assert.equal(moveActive(2, 3, "ArrowDown"), 0);
  assert.equal(moveActive(0, 3, "ArrowUp"), 2);
  assert.equal(moveActive(-1, 3, "ArrowUp"), 2);
  assert.equal(moveActive(2, 3, "ArrowUp"), 1);
  assert.equal(moveActive(7, 3, "ArrowUp"), 2, "a stale index lands inside the list");
  assert.equal(moveActive(0, 0, "ArrowDown"), -1);
  for (const key of ["Enter", "Escape", "Home", "End", "a", "Tab"]) assert.equal(moveActive(1, 3, key), null, key);
  const options = owner();
  assert.equal(activeAfterResults(null, options), 0);
  assert.equal(activeAfterResults(options[3]?.id ?? null, options), 3);
  assert.equal(activeAfterResults("person:gone", options), 0);
  assert.equal(activeAfterResults("page:/", []), -1);
});

test("Ctrl K and Cmd K open it; with another modifier, or another key, they do not", () => {
  const k = { key: "k", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  assert.equal(isPaletteShortcut({ ...k, ctrlKey: true }), true);
  assert.equal(isPaletteShortcut({ ...k, metaKey: true }), true);
  assert.equal(isPaletteShortcut({ ...k, key: "K", ctrlKey: true }), true, "Caps Lock on");
  assert.equal(isPaletteShortcut(k), false);
  assert.equal(isPaletteShortcut({ ...k, ctrlKey: true, shiftKey: true }), false);
  assert.equal(isPaletteShortcut({ ...k, ctrlKey: true, altKey: true }), false);
  assert.equal(isPaletteShortcut({ ...k, key: "j", ctrlKey: true }), false);
  assert.equal(shortcutLabel("MacIntel"), "Cmd K");
  assert.equal(shortcutLabel("macOS"), "Cmd K");
  assert.equal(shortcutLabel("iPhone"), "Cmd K");
  assert.equal(shortcutLabel("Win32"), "Ctrl K");
  assert.equal(shortcutLabel(null), "Ctrl K");
  assert.equal(paletteButtonName("Ctrl K"), "Search or jump, Ctrl K");
  assert.equal(paletteButtonName("Cmd K"), "Search or jump, Cmd K");
});

test("the query is trimmed, single-spaced and cut at PALETTE_QUERY_MAX", () => {
  assert.equal(paletteQuery("  Kabir \n  Mehta "), "Kabir Mehta");
  assert.equal(paletteQuery(null), "");
  assert.equal(paletteQuery("x".repeat(500)).length, PALETTE_QUERY_MAX);
});

test("the chrome model gives the palette and its button to signed-in members only", () => {
  assert.equal(paletteView({ path: "/people", role: null, demo: false }), null);
  assert.equal(topBarView({ path: "/people", role: null, demo: false }).palette, false);
  assert.equal(topBarView({ path: "/", role: null, demo: false }).palette, false, "the signed-out showcase");
  for (const path of ["/", "/people/abc", "/docs", "/capture/ev", "/pricing"]) {
    assert.equal(topBarView({ path, role: "staff", demo: true }).palette, true, path);
    assert.ok((paletteView({ path, role: "staff", demo: true }) ?? []).length > 0, path);
  }
  assert.deepEqual(paletteView({ path: "/people", role: "owner", demo: false }), owner());
});

// ---------- the route view ----------

function routeDeps(over: Partial<PaletteRouteDeps> & { calls?: { ws: string; q: string; limit: number }[]; rows?: unknown[] } = {}): PaletteRouteDeps {
  const calls = over.calls ?? [];
  return {
    secFetchSite: "same-origin",
    session: async () => ({ userId: "u1", workspaceId: "ws-1" }),
    limiter: createRateLimiter(PALETTE_LIMIT_PER_MINUTE, 60_000, () => 0),
    store: async () => ({
      search: async (ws, q, limit) => {
        calls.push({ ws, q, limit });
        return { people: (over.rows ?? [KABIR]) as PalettePerson[], latestEventId: EVENT };
      },
    }),
    onError: () => undefined,
    ...over,
  };
}

test("the route answers people of the session's workspace, at most 8, and the latest event", async () => {
  const calls: { ws: string; q: string; limit: number }[] = [];
  const a = await paletteRoute(routeDeps({ calls }), "  Kabir ");
  assert.equal(a.status, 200);
  assert.deepEqual(a.body, { ok: true, people: [KABIR], latestEventId: EVENT });
  assert.deepEqual(calls, [{ ws: "ws-1", q: "Kabir", limit: 8 }]);
});

test("an empty query asks for no people but still names the latest event", async () => {
  const calls: { ws: string; q: string; limit: number }[] = [];
  const a = await paletteRoute(routeDeps({ calls }), null);
  assert.deepEqual(a.body, { ok: true, people: [], latestEventId: EVENT });
  assert.deepEqual(calls, [{ ws: "ws-1", q: "", limit: 0 }]);
});

test("the answer copies only id, name and organisation, so a contact detail can never reach the browser", async () => {
  const leaky = { ...KABIR, email: "kabir@example.com", phone: "+91 99999 01234", title: "Buyer" };
  const many = [leaky, ...Array.from({ length: 11 }, () => PRIYA)];
  const a = await paletteSearchAction({ workspaceId: "ws-1", search: async () => ({ people: many, latestEventId: "not-a-uuid" }) }, "a");
  assert.equal(a.people.length, 8);
  assert.deepEqual(Object.keys(a.people[0] ?? {}).sort(), ["id", "name", "organisation"]);
  const text = JSON.stringify(a);
  assert.doesNotMatch(text, /example\.com|99999|Buyer/);
  assert.equal(a.latestEventId, null, "a value that is not a uuid is dropped");
});

test("the route refuses a cross-site fetch and a missing session before it searches, and says why", async () => {
  const calls: { ws: string; q: string; limit: number }[] = [];
  const cross = await paletteRoute(routeDeps({ calls, secFetchSite: "cross-site" }), "Kabir");
  assert.equal(cross.status, 403);
  assert.match(cross.body.ok ? "" : cross.body.message, /another site/);
  const out = await paletteRoute(routeDeps({ calls, session: async () => null }), "Kabir");
  assert.equal(out.status, 401);
  assert.equal(out.body.ok ? "" : out.body.error, "signed_out");
  assert.match(out.body.ok ? "" : out.body.message, /Sign in again/);
  assert.deepEqual(calls, [], "nothing was searched");
});

test("the route allows 60 searches a minute per session, then answers 429 with Retry-After; other sessions are not counted", async () => {
  let t = 0;
  const limiter = createRateLimiter(PALETTE_LIMIT_PER_MINUTE, 60_000, () => t);
  const deps = routeDeps({ limiter });
  for (let i = 0; i < 60; i++) assert.equal((await paletteRoute(deps, "k")).status, 200, `search ${i + 1}`);
  const refused = await paletteRoute(deps, "k");
  assert.equal(refused.status, 429);
  assert.equal(refused.body.ok ? "" : refused.body.error, "rate_limited");
  assert.equal(refused.headers["Retry-After"], "60");
  assert.equal((await paletteRoute({ ...deps, session: async () => ({ userId: "u2", workspaceId: "ws-1" }) }, "k")).status, 200, "another user");
  t = 60_000;
  assert.equal((await paletteRoute(deps, "k")).status, 200, "a new minute");
});

test("CR2-R8.1: a workspace over its API limit gets the limiter's refusal back (the route answers apiLimitResponse), never 401", async () => {
  const calls: { ws: string; q: string; limit: number }[] = [];
  const refusal = { status: 429 as const, text: "The workspace reached its limit.", retryAfterSeconds: 17, redirect: "/people?error=limit_api_calls_minute" };
  const base = routeDeps({ calls });
  const limited = await paletteRoute<typeof refusal>({ ...base, session: async () => ({ limited: refusal }) }, "Kabir");
  assert.ok(isPaletteLimited(limited), "the limiter's refusal, for apiLimitResponse");
  assert.equal(limited.limited, refusal);
  assert.deepEqual(calls, [], "nothing was searched");
  const out = await paletteRoute<typeof refusal>({ ...base, session: async () => null }, "Kabir");
  assert.ok(!isPaletteLimited(out));
  assert.equal(out.status, 401, "signed out still answers 401");
  const ok = await paletteRoute<typeof refusal>({ ...base }, "Kabir");
  assert.ok(!isPaletteLimited(ok) && ok.status === 200);
  const cross = await paletteRoute<typeof refusal>({ ...base, secFetchSite: "cross-site", session: async () => ({ limited: refusal }) }, "Kabir");
  assert.ok(!isPaletteLimited(cross) && cross.status === 403, "a cross-site fetch is refused before the session is read");
  // The route maps the refusal to apiLimitResponse and a missing session to null (the 401).
  const route = readFileSync("app/api/palette/route.ts", "utf8");
  assert.match(route, /if \(isPaletteLimited\(answer\)\) return apiLimitResponse\(answer\.limited\);/);
  assert.match(route, /return gate\.limited \? \{ limited: gate\.limited \} : null;/);
});

test("a failing session read or store answers 503 in plain words and logs the error", async () => {
  const errors: unknown[] = [];
  const store = await paletteRoute(routeDeps({ onError: (e) => errors.push(e), store: async () => Promise.reject(new Error("db down")) }), "k");
  assert.equal(store.status, 503);
  assert.match(store.body.ok ? "" : store.body.message, /could not be searched just now/);
  const session = await paletteRoute(routeDeps({ onError: (e) => errors.push(e), session: async () => Promise.reject(new Error("auth down")) }), "k");
  assert.equal(session.status, 503);
  assert.equal(errors.length, 2);
});

test("the island reads only a well-formed answer, and maps refusals to their words", () => {
  assert.deepEqual(parsePaletteAnswer({ ok: true, people: [KABIR], latestEventId: EVENT }), { people: [KABIR], latestEventId: EVENT });
  assert.deepEqual(parsePaletteAnswer({ ok: true, people: [{ ...KABIR, email: "x@example.com" }], latestEventId: null }), { people: [KABIR], latestEventId: null });
  assert.equal(parsePaletteAnswer({ ok: false }), null);
  assert.equal(parsePaletteAnswer({ ok: true, people: [{ id: "../x", name: "A" }] }), null);
  assert.equal(parsePaletteAnswer("nope"), null);
  assert.equal(peopleErrorFor(429), "rate_limited");
  assert.equal(peopleErrorFor(401), "signed_out");
  assert.equal(peopleErrorFor(503), "unavailable");
});

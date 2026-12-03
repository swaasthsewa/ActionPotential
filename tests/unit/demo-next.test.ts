// Demo sign-in targets (CR-01 tasks 37.2 and 38.1): CR1-R24.3 (a step starts a copy and opens its page), CR1-R25.4 (each persona
// opens its page), Addendum 16.12 (one copy is reused). The `next` value is an allow-list, never a free redirect.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSeed } from "../../seed/index.ts";
import { copyHref, DEMO_NEXT_PATHS, DEMO_NEXT_PEOPLE, demoStartHref, parseDemoNext, resolveDemoNext, reusesCopy, type DemoNextLookups } from "../../src/views/demo-next.ts";

const lookups = (booth: string | null, people: Record<string, string>): DemoNextLookups & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    boothEvent: async () => {
      calls.push("booth");
      return booth;
    },
    personByName: async (name) => {
      calls.push(`person:${name}`);
      return people[name] ?? null;
    },
  };
};

test("allow-listed paths and keys parse; anything else is ignored", () => {
  for (const p of DEMO_NEXT_PATHS) assert.deepEqual(parseDemoNext(p), { kind: "path", path: p }, p);
  assert.deepEqual(parseDemoNext("expo"), { kind: "expo" });
  assert.deepEqual(parseDemoNext("stitch"), { kind: "person", key: "stitch", name: "Priya Nair", hash: "" });
  assert.deepEqual(parseDemoNext("card-xray"), { kind: "person", key: "card-xray", name: "Rohan Mehta", hash: "#card-xray" });
  for (const bad of [null, undefined, 3, "", "https://example.com/", "//example.com", "/\\example.com", "/admin", "/people/abc", "/pipeline?x=1", "javascript:alert(1)", "/ ", "EXPO", `/${"a".repeat(80)}`]) {
    assert.equal(parseDemoNext(bad), null, String(bad));
  }
});

test("the people the keys open are in every owner copy of the seed", () => {
  const seed = buildSeed(new Date("2026-12-01T09:00:00.000Z"));
  const saved = seed.events.flatMap((e) => e.captures.filter((c) => c.savedAsPerson).map((c) => c.name));
  assert.ok(saved.includes(DEMO_NEXT_PEOPLE.stitch.name), "Priya Nair is the saved card");
  const card = seed.cases.find((c) => c.capture?.card);
  assert.equal(card?.person.name, DEMO_NEXT_PEOPLE["card-xray"].name, "Rohan Mehta's card is kept for review");
});

test("a target resolves inside the copy: a path as it is, Expo Mode on the copy's trade show, a person's page by name", async () => {
  const l = lookups("ev-1", { "Priya Nair": "p-1", "Rohan Mehta": "p-2" });
  assert.equal(await resolveDemoNext({ kind: "path", path: "/pipeline" }, l), "/pipeline");
  assert.equal(l.calls.length, 0, "a path needs no lookup");
  const expo = parseDemoNext("expo");
  const stitch = parseDemoNext("stitch");
  const xray = parseDemoNext("card-xray");
  assert.ok(expo && stitch && xray);
  assert.equal(await resolveDemoNext(expo, l), "/capture/ev-1");
  assert.equal(await resolveDemoNext(stitch, l), "/people/p-1");
  assert.equal(await resolveDemoNext(xray, l), "/people/p-2#card-xray");
});

test("a copy without the target falls back to the list the page belongs to", async () => {
  const l = lookups(null, {});
  const expo = parseDemoNext("expo");
  const stitch = parseDemoNext("stitch");
  assert.ok(expo && stitch);
  assert.equal(await resolveDemoNext(expo, l), "/events");
  assert.equal(await resolveDemoNext(stitch, l), "/people");
});

test("ids are encoded into the path", async () => {
  const stitch = parseDemoNext("stitch");
  assert.ok(stitch);
  assert.equal(await resolveDemoNext(stitch, lookups(null, { "Priya Nair": "a/b?c" })), "/people/a%2Fb%3Fc");
});

test("links: a visitor's link goes to the persona page with next; inside a copy a path is direct and a key uses the open route", () => {
  assert.equal(demoStartHref("/revival"), "/demo?next=%2Frevival");
  assert.equal(demoStartHref("stitch"), "/demo?next=stitch");
  assert.equal(copyHref("/revival"), "/revival");
  assert.equal(copyHref("/consent#passport-wallet"), "/consent#passport-wallet");
  assert.equal(copyHref("stitch"), "/api/demo/open?to=stitch");
  assert.equal(copyHref("https://example.com"), "/", "an unknown target links home");
});

test("Addendum 16.12: an owner sign-in with next reuses the visitor's live owner copy; nothing else does", () => {
  const next = parseDemoNext("/pipeline");
  const owner = { role: "owner", demoCopy: true };
  assert.equal(reusesCopy({ persona: "owner", next, member: owner }), true);
  assert.equal(reusesCopy({ persona: "owner", next: null, member: owner }), false, "/demo without next always makes a new copy");
  assert.equal(reusesCopy({ persona: "booth_staff", next, member: owner }), false, "another persona gets its own copy");
  assert.equal(reusesCopy({ persona: "owner", next, member: null }), false);
  assert.equal(reusesCopy({ persona: "owner", next, member: { role: "owner", demoCopy: false } }), false, "a real workspace is never reused");
  assert.equal(reusesCopy({ persona: "owner", next, member: { role: "staff", demoCopy: true } }), false);
});

test("the /features and /how-it-works deep links are allowed (CR2-R5.2)", () => {
  for (const p of ["/admin?tab=integrations", "/trust#trust-passport-h"]) assert.deepEqual(parseDemoNext(p), { kind: "path", path: p }, p);
});

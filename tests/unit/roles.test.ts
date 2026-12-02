import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTION_REFUSAL, OWNER_ACTIONS, OWNER_PAGES, PAGE_REFUSAL, RoleError, isOwnerPage, isRole, requireOwnerAction, requireOwnerPage,
} from "../../src/platform/auth/roles.ts";

test("only owner and staff are roles", () => {
  assert.ok(isRole("owner") && isRole("staff"));
  assert.ok(!isRole("admin") && !isRole(undefined));
});

for (const action of OWNER_ACTIONS) {
  test(`owner may ${action}, staff is refused with the owner message`, () => {
    assert.doesNotThrow(() => requireOwnerAction("owner", action));
    assert.throws(() => requireOwnerAction("staff", action), (e: unknown) => e instanceof RoleError && e.kind === "action" && e.message === "only an owner can do it");
  });
}

test("staff may capture, review, import and approve", () => {
  for (const a of ["capture", "review", "import", "approve"] as const) {
    assert.doesNotThrow(() => requireOwnerAction("staff", a));
    assert.doesNotThrow(() => requireOwnerAction("owner", a));
  }
});

for (const page of OWNER_PAGES) {
  test(`owner may open ${page}, staff is refused`, () => {
    assert.doesNotThrow(() => requireOwnerPage("owner", page));
    assert.throws(() => requireOwnerPage("staff", page), (e: unknown) => e instanceof RoleError && e.kind === "page" && e.message === "the page is for the owner");
  });
}

test("owner page match covers sub-paths, query, hash and trailing slash, but not look-alikes", () => {
  for (const p of ["/settings/", "/settings?tab=x", "/consent#top", "/events/new/", "/settings/team", "/admin", "/admin?tab=members", "/admin/"]) assert.ok(isOwnerPage(p), p);
  for (const p of ["/events", "/events/123", "/settings-help", "/capture", "/today", "/", "/administrator", "/invite/tok"]) assert.ok(!isOwnerPage(p), p);
});

test("staff may open capture, review and event pages", () => {
  for (const p of ["/capture", "/today", "/events", "/events/123", "/review"]) assert.doesNotThrow(() => requireOwnerPage("staff", p));
});

test("refusal messages match the requirement wording", () => {
  assert.equal(ACTION_REFUSAL, "only an owner can do it");
  assert.equal(PAGE_REFUSAL, "the page is for the owner");
});

// Task 16.2: the owner-only refusal, the error and not-found pages and the loading states (CR1-R13.1, CR1-R13.2, AC-R35.2,
// AC-R34.11). The views hold fixed text only, so nothing from a URL or an error object can reach the page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { OWNER_PAGES } from "../../src/platform/auth/roles.ts";
import { NEUTRAL_LOADING, OWNER_ONLY_TEXT, errorPageView, loadingView, notFoundView, ownerOnlyView, type LoadingRoute } from "../../src/views/error-pages.ts";

test("a staff member on every owner page gets the refusal with a link to Today; the owner gets none", () => {
  assert.equal(OWNER_ONLY_TEXT, "Only the owner can open this page. Ask the owner if you need it.");
  for (const path of [...OWNER_PAGES, "/settings/", "/consent?check=ok"]) {
    assert.deepEqual(ownerOnlyView("staff", path), { message: OWNER_ONLY_TEXT, link: { label: "Go to Today", href: "/" } }, path);
    assert.equal(ownerOnlyView("owner", path), null, path);
  }
  assert.equal(ownerOnlyView("staff", "/approvals"), null, "pages staff may open are not refused");
});

test("every owner page shows the refusal itself instead of redirecting to /?error=owner-only", () => {
  const pages: Record<string, string> = { "/consent": "app/consent/page.tsx", "/events/new": "app/events/new/page.tsx", "/admin": "app/admin/page.tsx" };
  // CR1-R51.1: /settings is now only a redirect to /admin?tab=workspace, where the refusal is shown.
  const redirects: Record<string, string> = { "/settings": "app/settings/page.tsx" };
  assert.deepEqual([...Object.keys(pages), ...Object.keys(redirects)].sort(), [...OWNER_PAGES].sort(), "a new owner page needs the refusal too");
  for (const file of Object.values(redirects)) {
    const src = readFileSync(file, "utf8");
    assert.match(src, /redirect\(settingsRedirect\(/, `${file} sends the browser to the Workspace tab of /admin`);
    assert.ok(!src.includes("ownerOnlyView") && !src.includes("settingsStore"), `${file} reads nothing itself`);
  }
  for (const [path, file] of Object.entries(pages)) {
    const src = readFileSync(file, "utf8");
    assert.ok(src.includes(`ownerOnlyView(session.role, "${path}")`), file);
    assert.ok(src.includes("<OwnerOnly "), file);
    assert.ok(!src.includes("error=owner-only") && !/\bredirect\(/.test(src), `${file} no longer redirects with a hidden error`);
  }
});

test("the error page has plain words and a retry, and shows nothing from the error", () => {
  const v = errorPageView();
  assert.equal(v.retryLabel, "Try again");
  assert.deepEqual(v.link, { label: "Go to Today", href: "/" });
  assert.match(v.message, /Nothing you saved was lost/);
  const src = readFileSync("app/error.tsx", "utf8");
  assert.match(src, /^"use client";/, "an error boundary is a client component");
  assert.match(src, /onClick=\{\(\) => reset\(\)\}/);
  for (const leak of ["error.message", "error.stack", "digest}", "{error"]) assert.ok(!src.includes(leak), `app/error.tsx does not show ${leak}`);
});

test("the not-found page says the page does not exist and links to Today and the demo", () => {
  const v = notFoundView();
  assert.equal(v.message, "This page does not exist.");
  assert.deepEqual(v.links.map((l) => l.href), ["/", "/demo"]);
});

test("the root loading state is neutral: no page name, so it fits public routes too", () => {
  const v = loadingView("root");
  assert.equal(v.label, NEUTRAL_LOADING);
  assert.equal(v.label, "Loading…");
  assert.equal(v.title, null);
  assert.ok(v.blocks.length > 0);
  // CR2-R8.3: app/loading.tsx is gone (tests/unit/loading-states.test.ts); signed-in routes reuse this shape with their name.
});

test("public routes have their own skeletons shaped like their content", () => {
  const files: Record<Exclude<LoadingRoute, "root">, string> = {
    event_signup: "app/c/e/[eventToken]/loading.tsx",
    receipt: "app/c/r/[receiptToken]/loading.tsx",
    demo: "app/demo/loading.tsx",
    docs: "app/docs/loading.tsx",
  };
  for (const [route, file] of Object.entries(files) as [Exclude<LoadingRoute, "root">, string][]) {
    const v = loadingView(route);
    assert.ok(v.blocks.length >= 3, route);
    assert.ok(!/today/i.test(v.label), `${route} does not mention Today`);
    assert.ok(readFileSync(file, "utf8").includes(`loadingView("${route}")`), file);
  }
  // The sign-up form: notice card, fields and the agreement card; the receipt: one card per agreement.
  assert.equal(loadingView("event_signup").publicPage, true);
  assert.ok(loadingView("event_signup").blocks.filter((b) => b === "bar").length >= 4);
  assert.equal(loadingView("receipt").publicPage, true);
  assert.equal(loadingView("receipt").title, "Your receipt");
  assert.equal(loadingView("event_signup").title, null, "the event name is what loads, so it is not guessed");
});

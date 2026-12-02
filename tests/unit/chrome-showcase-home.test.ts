// The chrome on the public home page and the Judge_Tour's visibility (CR-01 tasks 37.1 and 38.1): CR1-R25.1 (`/` is the
// showcase without a session and Today for a member), CR1-R19.2 (the showcase nav), CR1-R22.2 (the sample-data sentence),
// CR1-R24.1 and CR1-R24.4 (the tour on showcase pages and in demo copies, never in a real workspace).
import { test } from "node:test";
import assert from "node:assert/strict";
import { SAMPLE_DATA_TEXT, isSampleContext, isShowcaseView, legalStripView, showsJudgeTour, topBarView, type ShellInput } from "../../components/shell/chrome-model.ts";

const visitor = (path: string | null): ShellInput => ({ path, role: null, demo: false });
const member = (path: string, demo = false): ShellInput => ({ path, role: "owner", demo });

test("signed out on /: the showcase nav, the Simulated demo tag and the sample-data sentence", () => {
  const bar = topBarView(visitor("/"));
  assert.equal(bar.nav.kind, "showcase");
  assert.equal(bar.simulated, true);
  if (bar.nav.kind === "showcase") {
    assert.deepEqual(bar.nav.links.map((l) => l.label), ["Product", "How it works", "Pricing", "Trust", "Kiro Lab", "Try the demo"]);
    assert.deepEqual(bar.nav.links.filter((l) => l.current), [], "no showcase link is the home page");
  }
  assert.equal(legalStripView(visitor("/")).sample, SAMPLE_DATA_TEXT);
  assert.equal(isShowcaseView(visitor("/")), true);
});

test("a member of a real workspace on / gets Today's chrome: the member nav, no tag, no sample sentence", () => {
  const bar = topBarView(member("/"));
  assert.equal(bar.nav.kind, "member");
  assert.equal(bar.simulated, false);
  if (bar.nav.kind === "member") assert.deepEqual(bar.nav.links.filter((l) => l.current).map((l) => l.href), ["/"]);
  assert.equal(legalStripView(member("/")).sample, null);
  assert.equal(isShowcaseView(member("/")), false);
  assert.equal(isSampleContext(member("/")), false);
});

test("a demo-copy member on / keeps the member nav and the Simulated demo tag", () => {
  const bar = topBarView(member("/", true));
  assert.equal(bar.nav.kind, "member");
  assert.equal(bar.simulated, true);
  assert.equal(legalStripView(member("/", true)).sample, SAMPLE_DATA_TEXT);
});

test("other showcase pages are showcase pages for everyone; member pages stay member pages", () => {
  for (const p of ["/trust", "/demo", "/lab"]) {
    assert.equal(isShowcaseView(visitor(p)), true, p);
    assert.equal(isShowcaseView(member(p)), true, p);
  }
  for (const p of ["/people", "/pipeline", "/signin", "/c/r/tok"]) assert.equal(isShowcaseView(visitor(p)), false, p);
});

test("the Judge_Tour: a visitor on showcase pages, anyone in a demo copy, never a real workspace (CR1-R24.4)", () => {
  for (const p of ["/", "/trust", "/demo", "/lab"]) assert.equal(showsJudgeTour(visitor(p)), true, p);
  for (const p of ["/signin", "/signup", "/people", "/c/e/tok", "/c/r/tok", "/docs", null]) assert.equal(showsJudgeTour(visitor(p)), false, String(p));
  for (const p of ["/", "/pipeline", "/people/abc", "/consent", "/trust", "/capture/ev"]) assert.equal(showsJudgeTour(member(p, true)), true, `demo ${p}`);
  for (const p of ["/", "/pipeline", "/trust", "/demo", "/lab"]) assert.equal(showsJudgeTour(member(p)), false, `real ${p}`);
  assert.equal(showsJudgeTour({ path: "/trust", role: "staff", demo: false }), false);
});

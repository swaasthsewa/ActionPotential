// Shell chrome models (task 15.1): CR1-R19.1, CR1-R19.2, CR1-R19.3, CR1-R19.4, CR1-R22.1, CR1-R22.2, AC-R35.1, AC-R35.2.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isCurrentPath, navLinks } from "../../components/nav-model.ts";
import { SHOWCASE_PATHS, isShowcasePath, showcaseLinks } from "../../components/showcase-nav.ts";
import {
  HANDOVER_PILL,
  LEGAL_LEAD,
  LEGAL_TEXT,
  SAMPLE_DATA_TEXT,
  isSampleContext,
  isShowcaseView,
  legalStripView,
  paletteView,
  showsJudgeTour,
  topBarView,
  tourMayStartOpen,
  tourStartsOpen,
  type ShellInput,
} from "../../components/shell/chrome-model.ts";
import { startsOpen } from "../../src/platform/judge-tour.ts";
import { BAR_HEIGHT_VAR, MAIN_ID, TOP_BAR_ID, barHeightValue } from "../../src/platform/ui/bar.ts";

const visitor = (path: string | null): ShellInput => ({ path, role: null, demo: false });

test("a link is current on its own path and below it; / only on /", () => {
  assert.equal(isCurrentPath("/", "/"), true);
  assert.equal(isCurrentPath("/", "/people"), false);
  assert.equal(isCurrentPath("/people", "/people"), true);
  assert.equal(isCurrentPath("/people", "/people/abc"), true);
  assert.equal(isCurrentPath("/people", "/peoplex"), false);
  assert.equal(isCurrentPath("/review", "/revival"), false);
});

test("member links: owner pages for the owner only, one current link, the same order as before (AC-R35.1, AC-R35.2)", () => {
  const staff = navLinks("staff", "/people/abc").map((l) => l.label);
  assert.deepEqual(staff, ["Today", "Events", "Imports", "Review", "People", "Pipeline", "Revival", "Approvals"]);
  // CR1-R51.1: Admin replaces Settings; /consent stays.
  const owner = navLinks("owner", "/admin");
  assert.deepEqual(owner.slice(-2).map((l) => ({ href: l.href, label: l.label })), [{ href: "/consent", label: "Consent" }, { href: "/admin", label: "Admin" }]);
  assert.deepEqual(owner.filter((l) => l.current).map((l) => l.href), ["/admin"]);
  assert.ok(!owner.some((l) => l.href === "/settings" || l.label === "Settings"));
  assert.deepEqual(navLinks("owner", "/unknown").filter((l) => l.current), []);
});

test("showcase links: Product, How it works, Pricing, Trust, Kiro Lab, then Try the demo as the one primary link", () => {
  const links = showcaseLinks("/trust");
  assert.deepEqual(
    links.map((l) => [l.label, l.href]),
    [
      ["Product", "/features"],
      ["How it works", "/how-it-works"],
      ["Pricing", "/pricing"],
      ["Trust", "/trust"],
      ["Kiro Lab", "/lab"],
      ["Try the demo", "/demo"],
    ],
  );
  assert.deepEqual(links.filter((l) => l.primary).map((l) => l.label), ["Try the demo"]);
  assert.deepEqual(links.filter((l) => l.current).map((l) => l.href), ["/trust"]);
  assert.deepEqual(showcaseLinks("/demo").filter((l) => l.current).map((l) => l.href), ["/demo"]);
});

test("showcase paths are matched exactly, with one trailing slash allowed (CR1-R25.1, CR1-R52.1)", () => {
  assert.deepEqual([...SHOWCASE_PATHS], ["/", "/demo", "/features", "/how-it-works", "/pricing", "/trust", "/lab"]);
  for (const p of SHOWCASE_PATHS) assert.equal(isShowcasePath(p), true, p);
  for (const p of ["/trust/", "/pricing/", "/how-it-works/", "/features/"]) assert.equal(isShowcasePath(p), true, p);
  for (const p of [null, "", "/demox", "/demo/x", "/trusted", "/pricing/x", "/featuresx", "/how-it-works/x", "/people", "/c/r/tok", "/signin"]) {
    assert.equal(isShowcasePath(p), false, String(p));
  }
});

test("on each marketing page the showcase nav marks that page current, and only that page (CR1-R52.1)", () => {
  for (const [path, label] of [["/features", "Product"], ["/how-it-works", "How it works"], ["/pricing", "Pricing"], ["/pricing/", "Pricing"]] as const) {
    const current = showcaseLinks(path).filter((l) => l.current);
    assert.deepEqual(current.map((l) => l.label), [label], path);
  }
  // On the signed-out home page no showcase link is current.
  assert.deepEqual(showcaseLinks("/").filter((l) => l.current), []);
  assert.deepEqual(showcaseLinks("/pricing").find((l) => l.primary), { href: "/demo", label: "Try the demo", primary: true, current: false });
});

test("the top bar shows the member nav to a member on product pages (CR1-R19.2)", () => {
  const v = topBarView({ path: "/people/abc", role: "owner", demo: false });
  assert.equal(v.nav.kind, "member");
  assert.ok(v.nav.kind === "member" && v.nav.links.some((l) => l.href === "/people" && l.current));
  assert.equal(v.simulated, false);
});

test("the top bar shows the showcase nav on showcase pages, signed in or not (CR1-R19.2)", () => {
  for (const role of [null, "owner", "staff"] as const) {
    const v = topBarView({ path: "/demo", role, demo: false });
    assert.equal(v.nav.kind, "showcase", String(role));
    assert.equal(v.simulated, true);
  }
});

test("sign-in, the visitor form, the receipt, Expo Mode, the docs and a signed-out visitor get the brand and switches only", () => {
  for (const path of ["/signin", "/signup", "/c/e/tok", "/c/r/tok", "/docs", "/docs/build-log", null]) {
    assert.equal(topBarView(visitor(path)).nav.kind, "none", String(path));
  }
  for (const path of ["/people", "/consent", "/no-such-page"]) assert.equal(topBarView(visitor(path)).nav.kind, "none", path);
  // CR1-R25.1: a signed-out visitor on / gets the showcase.
  assert.equal(topBarView(visitor("/")).nav.kind, "showcase");
  // A member on a page that never had member navigation keeps the plain bar.
  assert.equal(topBarView({ path: "/capture/ev", role: "staff", demo: true }).nav.kind, "none");
});

test("the Simulated demo tag and the sample-data sentence show on showcase pages and in a demo copy only (CR1-R19.1, CR1-R22.2)", () => {
  assert.equal(isSampleContext(visitor("/demo")), true);
  assert.equal(isSampleContext({ path: "/people", role: "owner", demo: true }), true);
  assert.equal(isSampleContext({ path: "/capture/ev", role: "staff", demo: true }), true);
  assert.equal(isSampleContext({ path: "/people", role: "owner", demo: false }), false);
  assert.equal(isSampleContext(visitor("/c/r/tok")), false);
  assert.equal(topBarView({ path: "/", role: "owner", demo: true }).simulated, true);
  assert.equal(topBarView({ path: "/", role: "owner", demo: false }).simulated, false);
});

test("the legal strip has the fixed text and pill everywhere, and the sample-data sentence where data is sample (CR1-R22.1, CR1-R22.2)", () => {
  assert.equal(`${LEGAL_LEAD} ${LEGAL_TEXT}`, "Not legal advice. Keeps signed records of what each person agreed to and lets them withdraw at any time.");
  assert.equal(HANDOVER_PILL, "Click-to-send hand-over. Nothing is sent automatically.");
  assert.equal(SAMPLE_DATA_TEXT, "All contact names, quotes and phones here are sample data.");
  const real = legalStripView({ path: "/consent", role: "owner", demo: false });
  assert.deepEqual(real, { lead: LEGAL_LEAD, text: LEGAL_TEXT, sample: null, pill: HANDOVER_PILL });
  assert.equal(legalStripView({ path: "/consent", role: "owner", demo: true }).sample, SAMPLE_DATA_TEXT);
  assert.equal(legalStripView(visitor("/pricing")).sample, SAMPLE_DATA_TEXT);
  assert.equal(legalStripView(visitor("/signin")).sample, null);
});

test("the bar height is written as whole pixels, rounded up; nonsense is dropped", () => {
  assert.equal(barHeightValue(68.2), "69px");
  assert.equal(barHeightValue(121), "121px");
  for (const bad of [0, -4, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(barHeightValue(bad), null, String(bad));
  assert.equal(MAIN_ID, "main");
  assert.equal(TOP_BAR_ID, "ap-topbar");
  assert.match(BAR_HEIGHT_VAR, /^--/);
});

test("/campaigns is in the owner nav since ZH's pages shipped (CR2-R5.1, CR2-R33.1), and never in staff's", async () => {
  const nav = await import("../../components/nav-model.ts");
  assert.equal(nav.CAMPAIGNS_IN_NAV, true);
  assert.ok(nav.navLinks("owner", "/").some((l) => l.href === "/campaigns"));
  assert.ok(!nav.navLinks("staff", "/").some((l) => l.href === "/campaigns"));
  assert.deepEqual(Object.keys(nav.navLinks("owner", "/")[0] ?? {}).sort(), ["current", "href", "label"]);
});

// ---------- W5-03 (CR2-R32.7): /demo inside a demo copy, and where the Judge_Tour starts open ----------
const copy = (path: string | null, role: "owner" | "staff" = "owner"): ShellInput => ({ path, role, demo: true });
const real = (path: string | null): ShellInput => ({ path, role: "owner", demo: false });

test("W5-03: /demo in a demo copy gets the member nav with Sign out, as on Today; a visitor and a real member keep the showcase nav (CR2-R32.7, CR1-R19.2)", () => {
  for (const role of ["owner", "staff"] as const) {
    for (const path of ["/demo", "/demo/"]) {
      const v = topBarView(copy(path, role));
      assert.equal(v.nav.kind, "member", `${role} ${path}`);
      if (v.nav.kind === "member") {
        // W6-01 (CR2-R5.4): Today in a copy now ends with Kiro Lab, so "the same links as on Today" includes it.
        assert.deepEqual(v.nav.links.map((l) => l.href), [...navLinks(role, "/").map((l) => l.href), "/lab"], "the same links as on Today");
        assert.deepEqual(v.nav.links.filter((l) => l.current), [], "no nav link is /demo");
      }
      assert.equal(v.simulated, true, "the Simulated demo tag stays");
      assert.equal(v.palette, true);
      assert.equal(isShowcaseView(copy(path, role)), false);
      assert.equal(isSampleContext(copy(path, role)), true);
      assert.equal(showsJudgeTour(copy(path, role)), true);
      assert.equal(legalStripView(copy(path, role)).sample, SAMPLE_DATA_TEXT);
    }
  }
  // Unchanged: a visitor and a member of a real workspace get the showcase nav on /demo.
  for (const input of [visitor("/demo"), real("/demo"), { path: "/demo", role: "staff", demo: false } as ShellInput]) {
    const v = topBarView(input);
    assert.equal(v.nav.kind, "showcase", String(input.role));
    assert.ok(v.nav.kind === "showcase" && v.nav.links.some((l) => l.href === "/demo" && l.current));
    assert.equal(v.simulated, true);
    assert.equal(isShowcaseView(input), true);
  }
  assert.equal(topBarView(visitor("/demo")).palette, false);
  assert.equal(showsJudgeTour(real("/demo")), false);
  // Other showcase pages stay showcase pages inside a copy.
  for (const p of ["/trust", "/pricing", "/lab", "/features", "/how-it-works"]) assert.equal(topBarView(copy(p)).nav.kind, "showcase", p);
});

test("W5-03: the Judge_Tour may start open on /demo and on Today only (CR2-R32.7)", () => {
  for (const p of ["/demo", "/demo/"]) {
    assert.equal(tourMayStartOpen(visitor(p)), true, `visitor ${p}`);
    assert.equal(tourMayStartOpen(copy(p)), true, `copy ${p}`);
  }
  // Today is / for a signed-in member of a demo copy; signed out, / is the showcase home, not Today.
  assert.equal(tourMayStartOpen(copy("/")), true);
  assert.equal(tourMayStartOpen(copy("/", "staff")), true);
  assert.equal(tourMayStartOpen(visitor("/")), false);
  for (const p of ["/trust", "/pricing", "/lab", "/features", "/how-it-works"]) assert.equal(tourMayStartOpen(visitor(p)), false, `visitor ${p}`);
  for (const p of ["/pipeline", "/people/abc", "/revival", "/consent", "/events", "/capture/ev", "/trust", "/lab", "/demox", "/demo/x", null]) {
    assert.equal(tourMayStartOpen(copy(p)), false, `copy ${String(p)}`);
  }
  // No tour in a real workspace, so never open there.
  for (const p of ["/", "/demo", "/people"]) assert.equal(tourMayStartOpen(real(p)), false, `real ${p}`);
});

test("W5-03: the panel starts folded everywhere else and below 640 px; on /demo and Today it opens as the judge left it (CR2-R32.7, CR1-R24.1)", () => {
  const left = (open: boolean | null) => ({ done: [], open });
  for (const open of [null, true, false]) {
    for (const wide of [true, false]) {
      assert.equal(tourStartsOpen(false, wide, startsOpen(left(open), wide)), false, `elsewhere, open ${String(open)}, wide ${wide}`);
      // At 360 px the panel is its header button alone, even if it was left open, so it covers no primary button.
      if (!wide) assert.equal(tourStartsOpen(true, wide, startsOpen(left(open), wide)), false, `narrow, open ${String(open)}`);
    }
  }
  // On /demo and Today on a wide screen: open the first time, then as the judge left it (still kept under ap-judge-tour).
  assert.equal(tourStartsOpen(true, true, startsOpen(left(null), true)), true);
  assert.equal(tourStartsOpen(true, true, startsOpen(left(true), true)), true);
  assert.equal(tourStartsOpen(true, true, startsOpen(left(false), true)), false);
});

// ---------- W6-01 (CR2-R5.4): Kiro Lab in a demo copy's member nav and command palette ----------
const LAB = { href: "/lab", label: "Kiro Lab", current: false };

test("W6-01: in a demo copy the member nav ends with Kiro Lab for the owner and for staff (CR2-R5.4, CR1-R19.2)", () => {
  for (const role of ["owner", "staff"] as const) {
    for (const path of ["/", "/people", "/people/abc", "/pipeline", "/demo"]) {
      const v = topBarView(copy(path, role));
      assert.equal(v.nav.kind, "member", `${role} ${path}`);
      if (v.nav.kind !== "member") continue;
      assert.deepEqual(v.nav.links, [...navLinks(role, path), LAB], `${role} ${path}: the member links, then Kiro Lab last`);
      assert.equal(v.nav.links.filter((l) => l.href === "/lab").length, 1, "one Kiro Lab link");
    }
  }
});

test("W6-01: a real workspace's member nav has no Kiro Lab link and is as before (CR2-R5.4, AC-R35.1)", () => {
  for (const role of ["owner", "staff"] as const) {
    for (const path of ["/", "/people", "/pipeline"]) {
      const v = topBarView({ path, role, demo: false });
      assert.equal(v.nav.kind, "member", `${role} ${path}`);
      if (v.nav.kind !== "member") continue;
      assert.deepEqual(v.nav.links, navLinks(role, path), `${role} ${path}`);
      assert.ok(!v.nav.links.some((l) => l.href === "/lab"), `${role} ${path}: no Kiro Lab`);
    }
  }
});

test("W6-01: in a demo copy the command palette lists Kiro Lab as a page, after the nav pages; a real workspace's does not (CR2-R5.4, CR1-R47.1)", () => {
  for (const role of ["owner", "staff"] as const) {
    for (const path of ["/", "/people/abc", "/capture/ev", "/pricing"]) {
      const entries = paletteView(copy(path, role)) ?? [];
      const lab = entries.filter((e) => e.href === "/lab");
      assert.equal(lab.length, 1, `${role} ${path}: one Kiro Lab entry`);
      assert.equal(lab[0]?.kind, "page");
      assert.equal(lab[0]?.label, "Kiro Lab");
      const pages = entries.filter((e) => e.kind === "page" && !e.id.startsWith("page:admin:")).map((e) => e.href);
      assert.equal(pages[pages.length - 1], "/lab", `${role} ${path}: Kiro Lab is the last nav page`);
    }
    const real = paletteView({ path: "/people", role, demo: false }) ?? [];
    assert.ok(real.length > 0);
    assert.ok(!real.some((e) => e.href === "/lab"), `${role}: no Kiro Lab in a real workspace's palette`);
  }
});

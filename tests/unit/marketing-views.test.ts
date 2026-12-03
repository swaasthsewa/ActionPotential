// /how-it-works and /features view models (CR-01 tasks 54.2 and 54.3): CR1-R52.1, CR1-R52.2, CR1-R52.3, CR1-R52.7, CR1-P5, OD-U;
// Addendum 12.5 and 16.8. Also the route loaders of the three marketing pages (CR1-P5): what each page may read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEMO_ENTRY,
  FEATURE_AREAS,
  HOW_IT_WORKS_CLOSING,
  REAL_AND_SIMULATED,
  WORKFLOWS,
  demoLink,
  featuresView,
  flowLayout,
  howItWorksView,
} from "../../src/views/marketing.ts";
import { checkText } from "../../scripts/check-copy.ts";
import { copyHref, demoStartHref, parseDemoNext } from "../../src/views/demo-next.ts";

const sentences = (s: string): number => s.split(/(?<=[.!?])\s+/).filter(Boolean).length;

test("the three workflows of Addendum 12.5, with their steps in order", () => {
  assert.deepEqual(WORKFLOWS.map((w) => w.title), ["The booth floor", "Messy history", "The person's trust"]);
  const steps = (id: string) => WORKFLOWS.find((w) => w.id === id)?.steps.map((s) => s.title);
  assert.deepEqual(steps("booth"), ["Poster QR or Expo capture", "Offline queue", "Sync", "Card read", "A draft through the Consent Gate", "Hand-over", "Record what happened"]);
  assert.deepEqual(steps("history"), ["Upload", "Safe decode", "AI checks with Evidence", "Review and stitch", "One unified person", "Board and revival", "Approvals and outcome"]);
  assert.deepEqual(steps("trust"), ["Receipt link", "Withdraw", "Export or erase", "Tamper check"]);
  for (const w of WORKFLOWS) {
    for (const s of w.steps) {
      assert.ok(s.short.length > 0 && s.short.length <= 14, `${s.title}: diagram label "${s.short}" fits under its circle`);
      assert.ok(sentences(s.body) >= 1 && sentences(s.body) <= 3, `${s.title}: one to three sentences`);
      assert.ok(/^\/[a-z/-]*([?#][\w=-]+)?$/.test(s.target.next) || parseDemoNext(s.target.next)?.kind !== "path", `${s.title}: a local path or a demo key`);
      assert.ok(s.target.next.startsWith("/trust") || parseDemoNext(s.target.next) !== null, `${s.title}: on the demo-next allow-list`);
    }
  }
});

/** The href a step or feature target gets, by the rules of src/views/demo-next.ts. */
function expectedHref(next: string, signedIn: boolean): string {
  if (next.startsWith("/trust")) return next;
  const allowed = parseDemoNext(next) !== null;
  if (signedIn) return allowed ? copyHref(next) : next;
  return allowed ? demoStartHref(next) : DEMO_ENTRY;
}

test("signed out, each step opens the demo sign-in with the page to open next; the public trust pages open directly", () => {
  const view = howItWorksView(false);
  for (const w of view) {
    for (const s of w.steps) {
      const target = WORKFLOWS.find((x) => x.id === w.id)?.steps[s.n - 1]?.target.next ?? "";
      assert.equal(s.link.href, expectedHref(target, false), s.title);
      assert.equal(s.link.viaSignIn, !target.startsWith("/trust"), s.title);
      if (s.link.viaSignIn) assert.match(s.link.href, /^\/demo\?next=/, `${s.title}: every step target is on the demo-next allow-list`);
    }
  }
  assert.equal(DEMO_ENTRY, "/demo");
  const booth = view.find((w) => w.id === "booth");
  assert.equal(booth?.signInHint, "Links open the demo sign-in first. Choose Owner: that role sees every page of these steps.");
  assert.deepEqual(booth?.steps[0]?.link, { href: "/demo?next=expo", text: "See Expo Mode in the demo", viaSignIn: true });
  assert.equal(view.find((w) => w.id === "history")?.steps[4]?.link.href, "/demo?next=stitch");
  assert.equal(view.find((w) => w.id === "trust")?.steps[2]?.link.href, "/demo?next=%2Fconsent");
});

test("signed in (a demo copy or a workspace), each step opens its page directly, keys through the read-only open route", () => {
  const view = howItWorksView(true);
  for (const w of view) {
    assert.equal(w.signInHint, null);
    w.steps.forEach((s, i) => {
      const target = WORKFLOWS.find((x) => x.id === w.id)?.steps[i]?.target;
      assert.deepEqual([s.link.href, s.link.text, s.link.viaSignIn], [expectedHref(target?.next ?? "", true), `Open ${target?.label}`, false]);
    });
  }
  assert.equal(view[0]?.steps[0]?.link.href, "/api/demo/open?to=expo");
  assert.equal(view[0]?.steps[2]?.link.href, "/events");
  assert.deepEqual(demoLink({ next: "/docs/consent", label: "the guide" }, false), { href: "/docs/consent", text: "Open the guide", viaSignIn: false });
  assert.deepEqual(demoLink({ next: "/admin", label: "Admin" }, false), { href: DEMO_ENTRY, text: "See Admin in the demo", viaSignIn: true }, "a page outside the allow-list opens the plain persona page");
  assert.equal(demoLink({ next: "/admin", label: "Admin" }, true).href, "/admin");
  assert.equal(demoLink({ next: "/trusted", label: "x" }, false).href, DEMO_ENTRY, "only the real public paths skip the sign-in");
});

test("the page ends with 'Nothing is sent by ActionPotential' and 'Not legal advice', in that order", () => {
  assert.deepEqual(HOW_IT_WORKS_CLOSING.map((c) => c.title), ["Nothing is sent by ActionPotential", "Not legal advice"]);
  const page = readFileSync("app/how-it-works/page.tsx", "utf8");
  const main = page.slice(page.indexOf("<main"), page.indexOf("</main>"));
  assert.ok(main.lastIndexOf("HOW_IT_WORKS_CLOSING") > main.lastIndexOf("<NextSteps"), "the closing statements come last");
  assert.ok(main.lastIndexOf("HOW_IT_WORKS_CLOSING") > main.lastIndexOf("<WorkflowSection"));
});

test("the diagram is a snake of at most 4 a row, inside its view box, with one seam per pair of steps", () => {
  for (const n of [1, 3, 4, 5, 7, 8]) {
    const labels = Array.from({ length: n }, (_, i) => `S${i + 1}`);
    const l = flowLayout(labels);
    assert.equal(l.nodes.length, n);
    assert.equal(l.seams.length, n - 1);
    for (const node of l.nodes) {
      assert.ok(node.x - l.radius >= 0 && node.x + l.radius <= l.width, `node ${node.n} x`);
      assert.ok(node.y - l.radius >= 0 && node.y + l.radius + 30 <= l.height, `node ${node.n} y and its label`);
    }
    const spots = new Set(l.nodes.map((p) => `${p.x},${p.y}`));
    assert.equal(spots.size, n, "no two steps share a spot");
    // Each seam starts at its step and ends at the next one, on a circle's edge.
    l.seams.forEach((d, i) => {
      const nums = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
      const [a, b] = [l.nodes[i], l.nodes[i + 1]];
      assert.ok(a && b);
      assert.equal(Math.abs(nums[0] - a.x), l.radius, `seam ${i + 1} starts on circle ${a.n}`);
      assert.equal(nums[1], a.y);
      assert.equal(Math.abs((nums.at(-2) ?? 0) - b.x), l.radius, `seam ${i + 1} ends on circle ${b.n}`);
      assert.equal(nums.at(-1), b.y);
      if (a.y !== b.y) assert.match(d, / C /, "a row change curves outside the column");
    });
  }
  const seven = flowLayout(Array.from({ length: 7 }, (_, i) => String(i)));
  assert.deepEqual(seven.nodes.map((p) => [p.x, p.y]), [[60, 30], [160, 30], [260, 30], [360, 30], [360, 134], [260, 134], [160, 134]]);
  assert.deepEqual([seven.width, seven.height], [420, 186]);
  assert.match(seven.seams[3] ?? "", /^M 378 30 C 406 30, 406 134, 378 134$/, "the turn bulges out to the right");
});

test("one feature card per area of Addendum 16.8, each with what it does and does not do, its tests and a demo link", () => {
  assert.deepEqual(FEATURE_AREAS.map((f) => f.title), ["Expo capture", "Imports", "Stitch Board", "Pipeline and Kanban", "Revival and approvals", "Consent passport and ledger", "MCP and the Kiro power", "Admin"]);
  for (const f of FEATURE_AREAS) {
    assert.ok(f.does.length >= 2 && f.does.length <= 3, `${f.title}: two or three sentences`);
    for (const s of f.does) assert.equal(sentences(s), 1, `${f.title}: "${s}" is one sentence`);
    assert.ok(f.doesNot.length > 20, `${f.title}: what it does not do`);
    assert.match(f.testedBy, /^(AC-R\d+|CR1-R\d+[a-z]?)(, (AC-R\d+|CR1-R\d+[a-z]?))*$/, `${f.title}: requirement ids`);
    assert.ok(/^\/[a-z/-]*(\?[\w=]+)?$/.test(f.demo.next) || parseDemoNext(f.demo.next) !== null, f.demo.next);
  }
  const revival = FEATURE_AREAS.find((f) => f.id === "revival");
  assert.equal(revival?.doesNot, "Never sends a message: you hand it over to your own WhatsApp or mail.");
  // Every requirement named exists in a spec.
  const specs = readFileSync(".kiro/specs/action-potential/requirements.md", "utf8") + readFileSync(".kiro/specs/action-potential-cr-01/requirements.md", "utf8");
  for (const id of FEATURE_AREAS.flatMap((f) => f.testedBy.split(", "))) assert.ok(specs.includes(id.startsWith("CR1") ? `Requirement ${id}:` : `(${id})`), `${id} is a requirement`);
});

test("feature demo links go through the sign-in when signed out, straight to the page when signed in", () => {
  for (const [out, inn, f] of featuresView(false).map((v, i) => [v, featuresView(true)[i], FEATURE_AREAS[i]] as const)) {
    assert.ok(inn && f);
    assert.equal(inn.link.href, expectedHref(f.demo.next, true), f.title);
    assert.equal(out.link.href, expectedHref(f.demo.next, false), f.title);
  }
});

test("'What is real and what is simulated' labels Simulator output Simulated and calls live AI optional", () => {
  assert.equal(REAL_AND_SIMULATED.title, "What is real and what is simulated");
  assert.deepEqual(REAL_AND_SIMULATED.items.map((i) => i.label), ["Real", "Simulated", "Optional"]);
  assert.match(REAL_AND_SIMULATED.items[1]?.text ?? "", /labelled \*Simulated\*/);
  assert.match(REAL_AND_SIMULATED.items[2]?.text ?? "", /^Live AI is optional/);
});

test("no marketing copy claims compliance or uses a banned word (CR1-R52.7)", () => {
  const all = [
    ...WORKFLOWS.flatMap((w) => [w.title, w.lede, ...w.steps.flatMap((s) => [s.title, s.body])]),
    ...FEATURE_AREAS.flatMap((f) => [f.title, ...f.does, f.doesNot]),
    ...HOW_IT_WORKS_CLOSING.flatMap((c) => [c.title, c.body]),
    ...REAL_AND_SIMULATED.items.map((i) => i.text),
  ].join("\n");
  assert.deepEqual(checkText("app/features/page.tsx", all), []);
  // The one mention is the disclaimer on the consent card.
  assert.equal(all.split("no claim of compliance").length - 1, 1);
  assert.doesNotMatch(all.replace("no claim of compliance", ""), /complian|certif|legally/i, "no claim of compliance");
  assert.doesNotMatch(all, /!/, "no exclamation marks");
  assert.match(all, /Keeps signed records of what each person agreed to/);
});

// CR1-P5: the marketing pages read only fixed copy, plus the two published views on /pricing; none reads workspace data.
const valueImports = (file: string): string[] =>
  [...readFileSync(file, "utf8").matchAll(/^\s*import\s+(?!type\b)[^'";]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1] as string);

test("the route loaders: /how-it-works and /features import no store; /pricing reads only the pricing views", () => {
  for (const page of ["app/how-it-works/page.tsx", "app/features/page.tsx"]) {
    const imports = valueImports(page);
    assert.ok(!imports.some((i) => /-store\.ts$|web-data\.ts$|pg-|gateway|simulators/.test(i)), `${page}: ${imports.join(", ")}`);
  }
  const pricing = readFileSync("app/pricing/page.tsx", "utf8");
  const stores = valueImports("app/pricing/page.tsx").filter((i) => /-store\.ts$/.test(i));
  assert.deepEqual(stores, ["../../src/views/pricing-store.ts"]);
  assert.match(pricing, /import \{ dataPool, publicContact, signupOpen \} from "\.\.\/\.\.\/src\/web-data\.ts";/, "only the pool, the contact and the sign-up rule (CR2-R8.2) from the Web wiring");
  const store = readFileSync("src/views/pricing-store.ts", "utf8");
  const tables = [...store.matchAll(/\bFROM\s+(\w+)/g)].map((m) => m[1]);
  assert.deepEqual(tables, ["published_plans", "published_service_charges"]);
  assert.match(store, /BEGIN TRANSACTION READ ONLY/);
  assert.doesNotMatch(store, /app\.workspace_id|set_config/, "no workspace scope: platform views only");
  // A failed read becomes the "being finalised" state, never an error page.
  assert.match(pricing, /catch \(e\) \{\s+logFailure\("\/pricing", e\);\s+return \{ ok: false \};/);
});

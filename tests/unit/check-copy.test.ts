import { test } from "node:test";
import assert from "node:assert/strict";
import { checkText, defaultTargets, PUBLIC_COPY_FILES, run } from "../../scripts/check-copy.ts";

const rules = (file: string, text: string) => checkText(file, text).map((v) => v.rule);

test("clean copy passes", () => {
  assert.deepEqual(checkText("docs/a.md", "We help you follow up with people who agreed to hear from you."), []);
});

for (const w of ["guaranteed", "100%", "revolutionary", "game-changing", "skyrocket", "unlock", "supercharge", "effortless", "legally compliant", "certified"]) {
  test(`banned word fails: ${w}`, () => {
    assert.ok(rules("docs/a.md", `This is ${w} stuff.`).includes("word"));
  });
}

test("spam fails except in 'not spam' help text", () => {
  assert.ok(rules("docs/a.md", "No spam here").includes("word"));
  assert.deepEqual(checkText("docs/a.md", "This is not spam, it is consented."), []);
});

for (const c of ["DPDP certified", "100% compliant", "legally verified", "Consent Manager"]) {
  test(`banned claim fails: ${c}`, () => {
    assert.ok(rules("docs/a.md", `We are ${c}.`).includes("claim"));
  });
}

test("allow marker exempts a line", () => {
  assert.deepEqual(checkText("docs/a.md", "Banned: guaranteed <!-- check-copy:allow -->"), []);
});

test("compliance page needs 'Not legal advice'", () => {
  assert.ok(rules("app/compliance/page.tsx", "<p>Hello</p>").includes("compliance-page"));
  assert.deepEqual(checkText("app/compliance/page.tsx", "<p>Not legal advice</p>"), []);
});

test("simulated output needs the *Simulated* label", () => {
  assert.ok(rules("components/Thread.tsx", "Show simulated output here").includes("simulated-label"));
  assert.deepEqual(checkText("components/Thread.tsx", "*Simulated* output here"), []);
  assert.ok(rules("components/SimulatedReply.tsx", "<div/>").includes("simulated-label"));
});

// CR1-R52.7: the copy check covers the marketing routes: their pages and components, and the view modules holding their words.
test("the default run covers /how-it-works, /features and /pricing, and their copy is clean", () => {
  const targets = defaultTargets().map((f) => f.replace(/\\/g, "/"));
  for (const f of ["app/how-it-works/page.tsx", "app/features/page.tsx", "app/pricing/page.tsx", ...PUBLIC_COPY_FILES]) {
    assert.ok(targets.includes(f), `${f} is scanned`);
  }
  assert.ok(targets.some((f) => f.startsWith("components/marketing/")), "the marketing components are scanned");
  const marketing = targets.filter((f) => /^(app\/(how-it-works|features|pricing)\/|components\/marketing\/|src\/views\/(marketing|pricing)\.ts$)/.test(f));
  assert.deepEqual(run(marketing), []);
});

// CR2-R45.1 (W3-Z2): the wider default scan and the explicit compliance route list.
test("CR2-R45.1: a full run scans src/views, components, README, prompts and power as well as app and docs", async () => {
  const { COPY_DIRS, COPY_FILES } = await import("../../scripts/check-copy.ts");
  for (const d of ["src/views", "components", "prompts", "power", "app", "docs"]) assert.ok(COPY_DIRS.includes(d), d);
  assert.ok(COPY_FILES.includes("README.md"));
  const targets = defaultTargets().map((f) => f.replace(/\\/g, "/"));
  for (const f of ["src/views/today.ts", "components/shell/app-page.tsx", "README.md", "power/skills/consent-audit/SKILL.md"]) assert.ok(targets.includes(f), f);
  assert.ok(targets.some((f) => f.startsWith("prompts/")), "a prompt file is scanned");
  assert.deepEqual(run([]), [], "the repository passes");
});

test("CR2-R45.1: every compliance route must exist and say Not legal advice, through the legal strip or its own words", async () => {
  const { checkComplianceRoutes, COMPLIANCE_ROUTES, COMPLIANCE_DOCS } = await import("../../scripts/check-copy.ts");
  const { readFileSync } = await import("node:fs");
  const real = (f: string): string | null => {
    try {
      return readFileSync(f, "utf8");
    } catch {
      return null;
    }
  };
  assert.deepEqual(checkComplianceRoutes(real), []);
  for (const r of ["/consent", "/trust", "/verify", "/c/r/[receiptToken]", "/c/e/[eventToken]", "/c/g/[token]"]) assert.ok(COMPLIANCE_ROUTES.some((x) => x.route === r), r);
  // A missing page is named, so the list follows a renamed route.
  const missing = checkComplianceRoutes((f) => (f === "app/trust/page.tsx" ? null : real(f)));
  assert.deepEqual(missing.map((v) => v.file), ["app/trust/page.tsx"]);
  // Without the legal strip in the layout, each page must say it itself.
  const noStrip = checkComplianceRoutes((f) => (f === "app/layout.tsx" ? "export default function Root() { return null; }" : real(f)));
  const own = COMPLIANCE_ROUTES.filter((r) => /Not legal advice/.test(real(r.page) ?? "")).map((r) => r.page);
  assert.deepEqual(
    noStrip.map((v) => v.file).sort(),
    COMPLIANCE_ROUTES.map((r) => r.page).filter((p) => !own.includes(p)).sort(),
  );
  // The docs pages say it in their own text.
  const docGone = checkComplianceRoutes((f) => (f === COMPLIANCE_DOCS[0] ? "# Consent\nNo disclaimer here." : real(f)));
  assert.deepEqual(docGone.map((v) => v.file), [COMPLIANCE_DOCS[0]]);
});

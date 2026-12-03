// CI workflow shape (CR1-R16.1, OD-D = A, AC-R23.1 to AC-R23.12). Parses .github/workflows/ci.yml and checks the triggers,
// the jobs and their steps. Nothing here runs GitHub Actions. The e2e operator console keys: CR1-R53 (CR-01 task 56.2).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { opsEnabled, parseOpsEnv } from "../../src/platform/config/index.ts";

// js-yaml ships no types; this is the one function the test needs.
const { load } = createRequire(import.meta.url)("js-yaml") as { load: (src: string) => unknown };

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  with?: Record<string, unknown>;
  env?: Record<string, unknown>;
}
interface Job {
  if?: string;
  needs?: string | string[];
  services?: Record<string, { image?: string }>;
  env?: Record<string, unknown>;
  steps: Step[];
}
interface Workflow {
  on: Record<string, unknown>;
  concurrency?: { "cancel-in-progress"?: unknown };
  jobs: Record<string, Job>;
}

const read = (p: string): string => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const parse = (p: string): Workflow => {
  const doc = load(read(p));
  assert.ok(doc && typeof doc === "object", `${p} is a YAML mapping`);
  return doc as Workflow;
};

const ci = parse(".github/workflows/ci.yml");
const job = (id: string): Job => {
  const j = ci.jobs[id];
  assert.ok(j, `ci.yml has a ${id} job`);
  return j;
};
const runs = (j: Job): string[] => j.steps.map((s) => s.run ?? "").filter((r) => r !== "");
const hasRun = (j: Job, cmd: string): boolean => runs(j).some((r) => r.includes(cmd));

test("ci runs on pull requests to main, on push to main and by hand", () => {
  assert.deepEqual(Object.keys(ci.on).sort(), ["pull_request", "push", "workflow_dispatch"]);
  assert.deepEqual((ci.on.pull_request as { branches: string[] }).branches, ["main"]);
  assert.deepEqual((ci.on.push as { branches: string[] }).branches, ["main"]);
  assert.equal("schedule" in ci.on, false);
});

test("the jobs are checks, unit, unit-windows, docker, infra, build and e2e", () => {
  assert.deepEqual(Object.keys(ci.jobs).sort(), ["build", "checks", "docker", "e2e", "infra", "unit", "unit-windows"]);
});

test("unit-windows runs npm test on windows-latest", () => {
  const j = job("unit-windows") as Job & { "runs-on"?: string };
  assert.equal(j["runs-on"], "windows-latest");
  assert.ok(hasRun(j, "npm test"));
});

test("docker builds the Dockerfile without pushing", () => {
  const build = job("docker").steps.find((s) => s.uses?.startsWith("docker/build-push-action@"));
  assert.ok(build, "docker job uses docker/build-push-action");
  assert.equal(build.with?.push, false);
});

test("only e2e is limited to manual runs and pushes to main; the others run on every pull request", () => {
  for (const id of ["checks", "unit", "unit-windows", "docker", "infra", "build"]) assert.equal(job(id).if, undefined, `${id} must run on pull requests`);
  const cond = job("e2e").if ?? "";
  assert.match(cond, /github\.event_name == 'workflow_dispatch'/);
  assert.match(cond, /github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
  assert.doesNotMatch(cond, /pull_request/);
});

test("every job installs with npm ci and the setup-node npm cache", () => {
  for (const [id, j] of Object.entries(ci.jobs)) {
    if (id === "docker") continue; // builds inside the image (npm ci in the Dockerfile); no Node on the runner
    const setup = j.steps.find((s) => s.uses?.startsWith("actions/setup-node@"));
    assert.ok(setup, `${id} sets up Node`);
    assert.equal(setup.with?.["node-version"], 22, `${id} uses Node 22`);
    assert.equal(setup.with?.cache, "npm", `${id} uses the npm cache`);
    assert.ok(hasRun(j, "npm ci"), `${id} runs npm ci`);
    assert.equal(hasRun(j, "npm install"), false, `${id} must not run npm install`);
  }
  assert.equal(job("infra").steps.find((s) => s.uses?.startsWith("actions/setup-node@"))?.with?.["cache-dependency-path"], "infra/package-lock.json");
});

test("the checks job runs every static check, including the generated-file checks", () => {
  const checks = job("checks");
  for (const cmd of [
    "npm run lint",
    "npm run typecheck",
    "npm run check:contrast",
    "npm run check:licences",
    "npm run scan:secrets",
    "npm run check:copy",
    "npm run check:kiro",
    "npm run check:migrations",
    "npm run check:append-only",
    "npm run spec:sync",
    "npm run redteam",
    "node --experimental-strip-types scripts/build-tokens.ts --check",
    "node --experimental-strip-types scripts/task-status.ts --check",
    "node --experimental-strip-types scripts/build-sample.ts --check",
  ]) assert.ok(hasRun(checks, cmd), `checks runs ${cmd}`);
});

test("each script run with --check supports --check", () => {
  const scripts = runs(job("checks")).flatMap((r) => [...r.matchAll(/(scripts\/[\w-]+\.ts) --check/g)].map((m) => m[1] as string));
  assert.equal(scripts.length, 3);
  for (const s of scripts) assert.match(read(s), /process\.argv\.includes\("--check"\)/, `${s} reads --check`);
});

test("the unit job migrates a Postgres service twice and runs the tests with the Postgres-guarded files enabled", () => {
  const unit = job("unit");
  assert.match(unit.services?.postgres?.image ?? "", /^postgres:16/);
  const migrate = unit.steps.filter((s) => s.run?.includes("npm run db:migrate"));
  assert.equal(migrate.length, 2, "a first run and the idempotence run");
  assert.ok(migrate[1]?.run?.includes('grep -q "^0 applied"'));
  const tests = unit.steps.find((s) => s.run?.startsWith("npm test"));
  assert.ok(tests, "the unit job runs npm test");
  assert.ok(tests.env && "AP_TEST_DATABASE_URL" in tests.env, "AP_TEST_DATABASE_URL is set for the tests");
  assert.ok(unit.env && "FAST_CHECK_SEED" in unit.env, "the property-test seed is printed for replay");
});

test("no step label names a fixed migration range", () => {
  for (const [id, j] of Object.entries(ci.jobs)) {
    for (const s of j.steps) assert.doesNotMatch(s.name ?? "", /\b\d{4}\b/, `${id}: "${s.name}" must not carry migration numbers`);
  }
});

test("the infra job runs the CDK tests with the infra lockfile", () => {
  assert.ok(hasRun(job("infra"), "cd infra && npm ci --no-audit --no-fund && npm test"));
});

test("the build job runs next build", () => {
  assert.ok(runs(job("build")).includes("npm run build"));
});

test("e2e keeps its environment, its login users and the Playwright run that starts the Web and the Worker", () => {
  const e2e = job("e2e");
  const env = e2e.env ?? {};
  for (const k of ["ADMIN_DATABASE_URL", "APP_BASE_URL", "DATABASE_URL", "AUTH_DATABASE_URL", "AUTH_SECRET", "CONSENT_MASTER_KEY", "SANDBOX_MODE", "AI_MODE"]) {
    assert.ok(k in env, `e2e sets ${k}`);
  }
  assert.equal(env.DEMO_ENABLED, "true");
  assert.equal(env.AI_MODE, "simulator");
  assert.ok(hasRun(e2e, "CREATE ROLE ap_e2e_app LOGIN"));
  assert.ok(hasRun(e2e, "CREATE ROLE ap_e2e_web LOGIN"));
  // The operator console (CR-01 tasks 56.2, 59.1, 59.2, 62 to 65): its ap_ops login user and throwaway keys, valid for the
  // config check, and one operator email per console test and viewport.
  assert.ok(hasRun(e2e, "CREATE ROLE ap_e2e_ops LOGIN PASSWORD 'ci_only_e2e_ops' NOSUPERUSER NOBYPASSRLS IN ROLE ap_ops"));
  const ops = parseOpsEnv(Object.fromEntries(Object.entries(env).map(([k, v]) => [k, String(v)])));
  assert.equal(opsEnabled(ops), true, "the console is on in e2e");
  assert.match(String(env.OPS_DATABASE_URL), /^postgres:\/\/ap_e2e_ops:ci_only_/);
  assert.equal(Buffer.from(String(ops.get("OPS_TOTP_KEY")), "base64").toString("utf8"), "ci_only_ops_totp_key_not_secret!");
  assert.deepEqual(ops.get("OPS_ALLOWED_CIDRS"), ["10.0.0.0/8"]);
  for (const project of ["desktop-1440", "mobile-360", "narrow-320"]) {
    for (const name of ["signin", "code", "idle", "zone", "tabs", "purge", "people", "plans", "requests", "golive", "reset"]) assert.ok(ops.get("OPS_ALLOWED_EMAILS").includes(`ops-e2e-${name}-${project}@example.com`), `${name} ${project}`);
  }
  assert.ok(hasRun(e2e, "npm run build"));
  assert.ok(hasRun(e2e, "npx playwright test --project=${{ matrix.project }}"));
  // Playwright starts `next start` and the Worker (webServer); the e2e job relies on that.
  assert.match(read("playwright.config.ts"), /npm run start:worker/);
});

test("runs on pull requests are cancelled by a newer commit; runs on main are not", () => {
  assert.equal(ci.concurrency?.["cancel-in-progress"], "${{ github.event_name == 'pull_request' }}");
});

test("the other workflows still parse and keep their triggers", () => {
  const judged = parse(".github/workflows/judged-branch.yml");
  assert.deepEqual(Object.keys(judged.on).sort(), ["pull_request", "push", "workflow_dispatch"]);
  const deploy = parse(".github/workflows/deploy.yml");
  assert.deepEqual(Object.keys(deploy.on), ["workflow_dispatch"]);
  const daily = parse(".github/workflows/daily-demo.yml");
  assert.deepEqual(Object.keys(daily.on).sort(), ["schedule", "workflow_dispatch"]);
});

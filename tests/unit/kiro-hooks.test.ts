// Static checks on the Kiro hooks H1 to H10 in .kiro/hooks/ (tasks 4.1 to 4.3). AC-R17.1, AC-R17.2, AC-R17.7.
// Every hook file follows the Kiro v1 hook schema, and every command references only npm scripts in package.json, files that
// exist and Playwright projects defined in playwright.config.ts. The H1 guard script is exercised on real importer files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { IMPORTER_TESTS, failingPart, importerOf, pathFromEvent } from "../../scripts/hooks/h1-parser-guard.ts";

interface Hook {
  name: string;
  trigger: string;
  matcher?: string;
  timeout?: number;
  action: { type: string; command?: string; prompt?: string };
}
interface HookFile {
  version: string;
  hooks: Hook[];
}

const TRIGGERS = new Set([
  "SessionStart", "Stop", "SubagentStop", "UserPromptSubmit", "PreTaskExec", "PostTaskExec", "PreToolUse", "PermissionRequest",
  "PostToolUse", "PostFileCreate", "PostFileSave", "PostFileDelete", "PreCompact", "PostCompact",
]);
// Written by the a11y task in parallel; reported as a todo (not a failure) until it lands, then checked like any other file.
const PENDING_FILES = new Set(["tests/e2e/a11y.spec.ts"]);

const hookFiles = readdirSync(".kiro/hooks").filter((f) => f.endsWith(".json")).sort();
const hooks = hookFiles.flatMap((f) => (JSON.parse(readFileSync(`.kiro/hooks/${f}`, "utf8")) as HookFile).hooks.map((h) => ({ file: f, ...h })));
const commands = hooks.filter((h) => h.action.type === "command").map((h) => ({ name: h.name, command: h.action.command ?? "" }));
const scripts = new Set(Object.keys((JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts));
const projects = new Set([...readFileSync("playwright.config.ts", "utf8").matchAll(/\bname:\s*"([^"]+)"/g)].map((m) => m[1] as string));

/** npm script names a command runs, through `npm run` or spawnSync('npm',['run',...]). */
function npmScriptsIn(command: string): string[] {
  const direct = [...command.matchAll(/npm run (?:--silent )?([\w:.-]+)/g)].map((m) => m[1] as string);
  const spawned = [...command.matchAll(/\[\s*'run'\s*,\s*(?:'--silent'\s*,\s*)?'([\w:.-]+)'/g)].map((m) => m[1] as string);
  return [...direct, ...spawned];
}
/** Repository files a command names (scripts, tests, seed). */
function filesIn(command: string): string[] {
  return [...command.matchAll(/(?:^|[\s"'])((?:scripts|tests|seed|src)\/[\w./-]+\.(?:ts|js|mjs|sh))/g)].map((m) => m[1] as string);
}

test("hooks H1 to H10 exist, one per file, in the v1 schema", () => {
  assert.equal(hookFiles.length, 10);
  const ids = hooks.map((h) => /^H(\d+)\b/.exec(h.name)?.[1]).map(Number).sort((a, b) => a - b);
  assert.deepEqual(ids, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  for (const f of hookFiles) {
    const j = JSON.parse(readFileSync(`.kiro/hooks/${f}`, "utf8")) as HookFile;
    assert.equal(j.version, "v1", f);
    assert.ok(Array.isArray(j.hooks) && j.hooks.length === 1, f);
  }
  for (const h of hooks) {
    assert.ok(TRIGGERS.has(h.trigger), `${h.name}: unknown trigger ${h.trigger}`);
    assert.ok(h.action.type === "command" || h.action.type === "agent", h.name);
    if (h.action.type === "command") assert.ok(h.action.command, `${h.name} has no command`);
    if (h.matcher !== undefined && h.trigger.startsWith("PostFile")) assert.doesNotThrow(() => new RegExp(h.matcher ?? ""), h.name);
    if (h.timeout !== undefined) assert.ok(Number.isInteger(h.timeout) && h.timeout >= 0, h.name);
  }
});

test("hook commands use npm scripts or node, never npx (npx can fetch a package that is not a dependency)", () => {
  for (const c of commands) {
    assert.doesNotMatch(c.command, /\bnpx\b/, c.name);
    assert.doesNotMatch(c.command, /\bvitest\b|\bjest\b/, `${c.name}: the project uses node:test`);
  }
});

test("every npm script a hook runs exists in package.json", () => {
  let seen = 0;
  for (const c of commands) {
    for (const s of npmScriptsIn(c.command)) {
      seen++;
      assert.ok(scripts.has(s), `${c.name} runs npm script "${s}", which package.json does not define`);
    }
  }
  assert.ok(seen >= 9, `found ${seen} npm script references`);
});

test("every file a hook names exists", (t) => {
  const pending: string[] = [];
  for (const c of commands) {
    for (const f of filesIn(c.command)) {
      if (existsSync(f)) continue;
      if (PENDING_FILES.has(f)) pending.push(`${c.name}: ${f}`);
      else assert.fail(`${c.name} names ${f}, which does not exist`);
    }
  }
  if (pending.length) t.todo(`not written yet: ${pending.join(", ")}`);
});

test("every Playwright project a hook names is defined in playwright.config.ts", () => {
  assert.deepEqual([...projects].sort(), ["desktop-1440", "mobile-360", "narrow-320"]);
  for (const c of commands) {
    for (const m of c.command.matchAll(/--project[= ]([\w-]+)/g)) assert.ok(projects.has(m[1] as string), `${c.name}: no Playwright project ${m[1]}`);
  }
  const h6 = commands.find((c) => c.name.startsWith("H6 "));
  assert.match(h6?.command ?? "", /check:contrast/);
  assert.match(h6?.command ?? "", /tests\/e2e\/a11y\.spec\.ts/);
});

test("the reference helpers find scripts and files in the inline node commands too", () => {
  assert.deepEqual(npmScriptsIn("sh('npm',['run','--silent','check:copy','--',p])"), ["check:copy"]);
  assert.deepEqual(npmScriptsIn("npm run --silent spec:sync && npm run lint"), ["spec:sync", "lint"]);
  assert.deepEqual(filesIn('node --experimental-strip-types scripts/hooks/h1-parser-guard.ts "{{filePath}}"'), ["scripts/hooks/h1-parser-guard.ts"]);
});

test("H1 maps every importer module to test files that exist", () => {
  const modules = readdirSync("src/modules").filter((d) => d.startsWith("import-")).sort();
  assert.deepEqual(modules, ["import-mailbox", "import-whatsapp"]);
  for (const m of modules) {
    const files = IMPORTER_TESTS[m] ?? [];
    assert.ok(files.length > 0, `${m} has no tests mapped`);
    for (const f of files) assert.ok(existsSync(f), `${f} missing`);
    assert.ok(files.some((f) => !f.includes("property")) && files.some((f) => f.includes("property")), `${m} needs unit and property tests`);
  }
});

test("H1 finds the importer in relative, absolute and Windows paths and ignores other files", () => {
  assert.equal(importerOf("src/modules/import-whatsapp/index.ts"), "import-whatsapp");
  assert.equal(importerOf("/home/me/ActionPotential/src/modules/import-mailbox/parse.ts"), "import-mailbox");
  assert.equal(importerOf("C:\\code\\ap\\src\\modules\\import-mailbox\\index.ts"), "import-mailbox");
  assert.equal(importerOf("src/modules/imports/index.ts"), undefined);
  assert.equal(importerOf("src/modules/import-whatsapp/README.md"), undefined);
  // The hook matcher and importerOf agree.
  const h1 = hooks.find((h) => h.name.startsWith("H1 "));
  assert.match("src/modules/import-whatsapp/index.ts", new RegExp(h1?.matcher ?? "^$"));
});

test("H1 reads the saved path from the event JSON and tolerates bad input", () => {
  assert.equal(pathFromEvent('{"file_path":"a.ts"}'), "a.ts");
  assert.equal(pathFromEvent('{"tool_input":{"path":"b.ts"}}'), "b.ts");
  assert.equal(pathFromEvent("not json"), "");
  assert.equal(pathFromEvent("null"), "");
});

test("H1 keeps the failing-tests summary of the spec reporter for the agent", () => {
  const out = "✔ a\n✖ b\nℹ tests 2\n✖ failing tests:\n\ntest at x.ts:1:1\n✖ b\n  AssertionError: 1 !== 2";
  assert.match(failingPart(out), /^failing tests:[\s\S]*AssertionError/);
  assert.equal(failingPart("l1\nl2\nl3", 2), "l2\nl3");
});

const runH1 = (args: string[], input = "") =>
  spawnSync(process.execPath, ["--experimental-strip-types", "scripts/hooks/h1-parser-guard.ts", ...args], { input, encoding: "utf8" });

test("H1 runs the mailbox importer tests on save and exits 0 when they pass", () => {
  const r = runH1([], JSON.stringify({ file_path: "src/modules/import-mailbox/index.ts" }));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /H1: import-mailbox tests passed/);
});

test("H1 does nothing for other files and fails with a reason for an importer without tests", () => {
  assert.equal(runH1(["src/views/today.ts"]).status, 0);
  assert.equal(runH1(["{{filePath}}"], "{}").status, 0);
  const r = runH1(["src/modules/import-cards/index.ts"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no tests are mapped for import-cards/);
});

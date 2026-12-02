// Kiro hooks H1 to H10 in .kiro/hooks/ (tasks 4.1 to 4.3; CR-01 task 9.2). AC-R17.1 to AC-R17.12, CR1-R9.2, CR1-R9.3.
// Every hook file follows the Kiro v1 hook schema, and every command is `node --experimental-strip-types
// scripts/hooks/<hook>.ts`, so cmd, PowerShell and sh all run it unchanged. Every hook script runs here with a Windows-style
// payload and a POSIX payload (`--dry-run` prints the planned steps), and H1, H3, H5, H7 and H10 also run for real.
// Scratch files go under os.tmpdir() (set TMPDIR to move them).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { IMPORTER_TESTS, failingPart, importerOf } from "../../scripts/hooks/h1-parser-guard.ts";
import { purposeOf } from "../../scripts/hooks/h4-prompt-red-team.ts";
import { AXE_STEP } from "../../scripts/hooks/h6-contrast-and-axe.ts";
import { H10_MESSAGE } from "../../scripts/hooks/h10-docs-page.ts";
import { ROOT, findGitCommit, isGitCommit, parseEvent, pathFromEvent, shellWords, stringsIn, toPosix, type Step } from "../../scripts/hooks/lib.ts";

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
const commands = hooks.filter((h) => h.action.type === "command").map((h) => ({ file: h.file, name: h.name, trigger: h.trigger, command: h.action.command ?? "" }));
const scripts = new Set(Object.keys((JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts));
const projects = new Set([...readFileSync("playwright.config.ts", "utf8").matchAll(/\bname:\s*"([^"]+)"/g)].map((m) => m[1] as string));
const scriptOf = (file: string): string => `scripts/hooks/${file.replace(/\.json$/, ".ts")}`;
const hookSources = commands.map((c) => ({ name: c.name, source: readFileSync(scriptOf(c.file), "utf8") }));

/** npm script names a hook script runs through `npm run`. */
function npmScriptsIn(source: string): string[] {
  return [...source.matchAll(/"run",\s*"--silent",\s*"([\w:.-]+)"/g)].map((m) => m[1] as string);
}
/** Repository files a hook script names (scripts, tests, seed). */
function filesIn(source: string): string[] {
  return [...source.matchAll(/["'`]((?:scripts|tests|seed|src)\/[\w./-]+\.(?:ts|js|mjs|sh))["'`]/g)].map((m) => m[1] as string);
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

test("every hook command only starts its script in scripts/hooks/, with nothing for a shell to escape (CR1-R9.2)", () => {
  assert.equal(commands.length, 10);
  for (const c of commands) {
    const base = `node --experimental-strip-types ${scriptOf(c.file)}`;
    // File hooks may also pass Kiro's {{filePath}}; the script reads the event JSON on stdin either way.
    const allowed = c.trigger.startsWith("PostFile") ? [base, `${base} "{{filePath}}"`] : [base];
    assert.ok(allowed.includes(c.command), `${c.name}: ${c.command}`);
    assert.ok(existsSync(scriptOf(c.file)), `${scriptOf(c.file)} exists`);
    assert.doesNotMatch(c.command, /&&|\|\||[;|\\'`$]|\bnode -e\b/, `${c.name} has shell syntax`);
  }
});

test("hook scripts use node or npm scripts, never npx (npx can fetch a package that is not a dependency)", () => {
  for (const s of hookSources) {
    assert.doesNotMatch(s.source, /\bnpx\b/, s.name);
    assert.doesNotMatch(s.source, /\bvitest\b|\bjest\b/, `${s.name}: the project uses node:test`);
  }
});

test("every npm script a hook script runs exists in package.json", () => {
  let seen = 0;
  for (const s of hookSources) {
    for (const name of npmScriptsIn(s.source)) {
      seen++;
      assert.ok(scripts.has(name), `${s.name} runs npm script "${name}", which package.json does not define`);
    }
  }
  assert.ok(seen >= 1, `found ${seen} npm script references`);
});

test("every file a hook script names exists", (t) => {
  const pending: string[] = [];
  let seen = 0;
  for (const s of hookSources) {
    for (const f of filesIn(s.source)) {
      seen++;
      if (existsSync(f)) continue;
      if (PENDING_FILES.has(f)) pending.push(`${s.name}: ${f}`);
      else assert.fail(`${s.name} names ${f}, which does not exist`);
    }
  }
  assert.ok(seen >= 10, `found ${seen} file references`);
  if (pending.length) t.todo(`not written yet: ${pending.join(", ")}`);
});

test("every Playwright project H6 names is defined in playwright.config.ts", () => {
  assert.deepEqual([...projects].sort(), ["desktop-1440", "mobile-360", "narrow-320"]);
  const named = AXE_STEP.args.flatMap((a) => /^--project=([\w-]+)$/.exec(a)?.[1] ?? []);
  assert.deepEqual(named, ["desktop-1440", "mobile-360"]);
  for (const p of named) assert.ok(projects.has(p), `no Playwright project ${p}`);
  assert.ok(AXE_STEP.args.includes("tests/e2e/a11y.spec.ts"));
});

test("the reference helpers find npm scripts and files in hook script sources", () => {
  assert.deepEqual(npmScriptsIn(`args: ["run", "--silent", "test:e2e", "--"]`), ["test:e2e"]);
  assert.deepEqual(filesIn(`nodeScript("scripts/check-copy.ts", path)`), ["scripts/check-copy.ts"]);
});

// ---------- event parsing and git … commit ----------

test("events parse to objects; anything else is an empty event", () => {
  assert.deepEqual(parseEvent('{"file_path":"a.ts"}'), { file_path: "a.ts" });
  for (const raw of ["not json", "null", "[1]", "3", ""]) assert.deepEqual(parseEvent(raw), {}, raw);
});

test("the saved path comes from the common event fields, always with / separators", () => {
  assert.equal(pathFromEvent({ file_path: "a.ts" }), "a.ts");
  assert.equal(pathFromEvent({ filePath: "C:\\code\\ap\\prompts\\card_extract\\v1.md" }), "C:/code/ap/prompts/card_extract/v1.md");
  assert.equal(pathFromEvent({ tool_input: { path: "src\\modules\\import-mailbox\\index.ts" } }), "src/modules/import-mailbox/index.ts");
  assert.equal(pathFromEvent({ tool_input: { file_path: "b.ts" } }), "b.ts");
  assert.equal(pathFromEvent({ file_path: 3 }), "");
  assert.equal(toPosix("a\\b/c"), "a/b/c");
});

test("shell words keep quoted paths whole and split on control operators", () => {
  assert.deepEqual(shellWords(`git -C "C:\\Users\\Asha Test\\ap" commit -m 'a b'`), ["git", "-C", "C:\\Users\\Asha Test\\ap", "commit", "-m", "a b"]);
  assert.deepEqual(shellWords("cd x && git commit; echo $(git log)"), ["cd", "x", "&&", "git", "commit", ";", "echo", "(", "git", "log", ")"]);
  assert.deepEqual(shellWords("a | b || c & d\r\ne"), ["a", "|", "b", "||", "c", "&", "d", "\n", "\n", "e"]);
});

test("H7 matches git … commit in POSIX and Windows forms (CR1-R9.2, AC-R17.8)", () => {
  const commits = [
    "git commit -m \"Add importer\"",
    "git -C /home/asha/ap commit -m x",
    "git -C \"C:\\Users\\Asha Test\\ap\" commit -am x",
    "git -c user.name=Asha -c core.hooksPath=.githooks commit",
    "git --no-pager -P commit --amend",
    "git --git-dir=.git --work-tree . commit",
    "cd ap && git add -A && git commit -m x",
    "git add . ; git   commit",
    "/usr/bin/git commit",
    "C:\\Program Files\\Git\\cmd\\git.exe commit -m x",
    "\"C:\\Program Files\\Git\\cmd\\git.exe\" -C ap commit",
    "& git.exe commit -m 'x'",
    "GIT_AUTHOR_NAME=Asha git commit",
    "bash -lc \"git -C ap commit -m x\"",
    "pwsh -Command \"git commit -m x\"",
    "cmd /c \"git commit -m x\"",
    "git\tcommit",
    "git status\ngit commit -m x",
  ];
  for (const c of commits) assert.equal(isGitCommit(c), true, c);
  const others = [
    "git status",
    "git log --grep commit",
    "git commit-tree HEAD^{tree}",
    "git -C commit status",
    "git show HEAD:commit",
    "echo commit",
    "gitk commit",
    "npm run commit",
    "git log | grep commit",
    "",
  ];
  for (const c of others) assert.equal(isGitCommit(c), false, c);
  assert.deepEqual(findGitCommit("git -C a -C b/c commit")?.dirs, ["a", "b/c"]);
  assert.deepEqual(findGitCommit("git -C \"C:\\Users\\Asha Test\\ap\" commit")?.dirs, ["C:/Users/Asha Test/ap"]);
  assert.deepEqual(findGitCommit("git commit")?.dirs, []);
});

test("H7 looks at every string in the tool input, so a renamed command field is still checked", () => {
  assert.deepEqual(stringsIn({ command: "a", nested: { list: ["b", 1, { c: "d" }] } }), ["a", "b", "d"]);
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

test("H4 finds the prompt purpose in normalised paths", () => {
  assert.equal(purposeOf("prompts/card_extract/v1.md"), "card_extract");
  assert.equal(purposeOf(toPosix("C:\\code\\ap\\prompts\\revival_draft\\v2.md")), "revival_draft");
  assert.equal(purposeOf("prompts/README.md"), undefined);
});

test("H1 keeps the failing-tests summary of the spec reporter for the agent", () => {
  const out = "✔ a\n✖ b\nℹ tests 2\n✖ failing tests:\n\ntest at x.ts:1:1\n✖ b\n  AssertionError: 1 !== 2";
  assert.match(failingPart(out), /^failing tests:[\s\S]*AssertionError/);
  assert.equal(failingPart("l1\nl2\nl3", 2), "l2\nl3");
});

// ---------- every hook script, run with a Windows-style and a POSIX payload (CR1-R9.3) ----------

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
  steps: Step[];
}
function runHook(file: string, payload: unknown, args: string[] = []): Run {
  const r = spawnSync(process.execPath, ["--experimental-strip-types", scriptOf(file), ...args], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
  });
  const steps = r.stdout.split("\n").flatMap((l) => (l.startsWith('{"step":') ? [(JSON.parse(l) as { step: Step }).step] : []));
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, steps };
}
const dry = (file: string, payload: unknown, status = 0, extra: string[] = []) => runHook(file, payload, [...extra, `--dry-run=${status}`]);
const node = (...args: string[]) => ["--experimental-strip-types", ...args];
const root = resolve(ROOT);
const MIGRATION = "db/migrations/0003_core_schema_append_only.sql";
const fileEvent = (path: string, cwd: string) => ({ hook_event_name: "PostFileSave", cwd, file_path: path });
const WIN_CWD = "C:\\Users\\Asha Test\\ActionPotential";
const POSIX_CWD = "/home/asha/ActionPotential";

interface Case {
  file: string;
  windows: unknown;
  posix: unknown;
  /** The steps both payloads plan, as program + args. */
  steps: (payload: "windows" | "posix") => { program: string; args: string[] }[];
}
const CASES: Case[] = [
  {
    file: "h1-parser-guard.json",
    windows: fileEvent("C:\\Users\\Asha Test\\ActionPotential\\src\\modules\\import-mailbox\\index.ts", WIN_CWD),
    posix: fileEvent("/home/asha/ActionPotential/src/modules/import-mailbox/index.ts", POSIX_CWD),
    steps: () => [{ program: "node", args: node("--test", "--test-reporter=spec", ...(IMPORTER_TESTS["import-mailbox"] ?? [])) }],
  },
  {
    file: "h2-rls-guard.json",
    windows: { hook_event_name: "PostFileCreate", cwd: WIN_CWD, file_path: "db\\migrations\\0099_new.sql" },
    posix: { hook_event_name: "PostFileCreate", cwd: POSIX_CWD, file_path: "db/migrations/0099_new.sql" },
    steps: () => [{ program: "node", args: node("scripts/check-migration-rls.ts", "--fix") }],
  },
  {
    // A relative Windows path, so this machine can read the migration after the slashes are turned round.
    file: "h3-append-only-guard.json",
    windows: fileEvent(MIGRATION.replace(/\//g, "\\"), WIN_CWD),
    posix: fileEvent(MIGRATION, POSIX_CWD),
    steps: () => [{ program: "node", args: node("scripts/check-append-only.ts", MIGRATION) }],
  },
  {
    file: "h4-prompt-red-team.json",
    windows: fileEvent("C:\\Users\\Asha Test\\ActionPotential\\prompts\\card_extract\\v1.md", WIN_CWD),
    posix: fileEvent("/home/asha/ActionPotential/prompts/card_extract/v1.md", POSIX_CWD),
    steps: () => [{ program: "node", args: node("scripts/redteam.ts", "card_extract") }],
  },
  {
    file: "h5-copy-and-claims.json",
    windows: fileEvent("C:\\Users\\Asha Test\\ActionPotential\\docs\\demo.md", WIN_CWD),
    posix: fileEvent("/home/asha/ActionPotential/docs/demo.md", POSIX_CWD),
    steps: (p) => [{ program: "node", args: node("scripts/check-copy.ts", p === "windows" ? "C:/Users/Asha Test/ActionPotential/docs/demo.md" : "/home/asha/ActionPotential/docs/demo.md") }],
  },
  {
    file: "h6-contrast-and-axe.json",
    windows: fileEvent("C:\\Users\\Asha Test\\ActionPotential\\styles\\tokens.json", WIN_CWD),
    posix: fileEvent("/home/asha/ActionPotential/styles/tokens.json", POSIX_CWD),
    steps: () => [{ program: "node", args: node("scripts/check-contrast.ts") }, { program: AXE_STEP.program, args: AXE_STEP.args }],
  },
  {
    file: "h7-secret-scan.json",
    windows: { hook_event_name: "PreToolUse", cwd: WIN_CWD, tool_name: "execute_pwsh", tool_input: { command: "git -C \"C:\\Users\\Asha Test\\ActionPotential\" commit -m \"Add importer\"" } },
    posix: { hook_event_name: "PreToolUse", cwd: POSIX_CWD, tool_name: "execute_bash", tool_input: { command: "git -C /home/asha/ActionPotential commit -m 'Add importer'" } },
    steps: () => [{ program: "node", args: node(join(root, "scripts", "scan-secrets.ts"), "--staged") }],
  },
  {
    file: "h8-spec-sync.json",
    windows: fileEvent("C:\\Users\\Asha Test\\ActionPotential\\.kiro\\specs\\action-potential\\requirements.md", WIN_CWD),
    posix: fileEvent("/home/asha/ActionPotential/.kiro/specs/action-potential/requirements.md", POSIX_CWD),
    steps: () => [{ program: "node", args: node("scripts/spec-sync.ts") }],
  },
  {
    file: "h9-demo-seed-refresh.json",
    windows: fileEvent("C:\\Users\\Asha Test\\ActionPotential\\seed\\index.ts", WIN_CWD),
    posix: fileEvent("/home/asha/ActionPotential/seed/index.ts", POSIX_CWD),
    steps: () => [{ program: "node", args: node("seed/refresh.ts") }, { program: "node", args: node("--test", "tests/unit/demo.test.ts", "tests/unit/seed.test.ts") }],
  },
  {
    file: "h10-docs-page.json",
    windows: { hook_event_name: "PostTaskExec", cwd: WIN_CWD },
    posix: { hook_event_name: "PostTaskExec", cwd: POSIX_CWD },
    steps: () => [],
  },
];

test("the payload table covers every hook file", () => {
  assert.deepEqual(CASES.map((c) => c.file).sort(), hookFiles);
});

for (const c of CASES) {
  for (const kind of ["windows", "posix"] as const) {
    test(`${c.file.replace(/\.json$/, "")} with a ${kind === "windows" ? "Windows-style" : "POSIX"} payload plans its steps and passes their status on`, () => {
      const ok = dry(c.file, c[kind]);
      assert.equal(ok.status, 0, ok.stderr);
      assert.deepEqual(ok.steps.map((s) => ({ program: s.program, args: s.args })), c.steps(kind));
      for (const s of ok.steps) if (c.file !== "h7-secret-scan.json") assert.equal(s.cwd, root, "steps run in the repository root");
      if (c.file === "h10-docs-page.json") assert.ok(ok.stdout.includes(H10_MESSAGE));
      if (c.steps(kind).length === 0) return;
      const failed = dry(c.file, c[kind], 1);
      const expected = c.file === "h7-secret-scan.json" ? 2 : 1;
      assert.equal(failed.status, expected, `a failing step makes ${c.file} exit ${expected}`);
      assert.equal(failed.steps.length, 1, "a failing first step stops the hook");
    });
  }
}

test("the same hooks given the path as {{filePath}} plan the same steps as from stdin", () => {
  const windowsPath = "C:\\Users\\Asha Test\\ActionPotential\\docs\\demo.md";
  const viaArg = dry("h5-copy-and-claims.json", "", 0, [windowsPath]);
  assert.deepEqual(viaArg.steps.map((s) => s.args), [node("scripts/check-copy.ts", toPosix(windowsPath))]);
  const unexpanded = dry("h5-copy-and-claims.json", fileEvent("docs/demo.md", POSIX_CWD), 0, ["{{filePath}}"]);
  assert.deepEqual(unexpanded.steps.map((s) => s.args), [node("scripts/check-copy.ts", "docs/demo.md")], "an unexpanded {{filePath}} falls back to stdin");
});

test("file hooks do nothing for files outside their scope, an empty event or bad JSON", () => {
  for (const payload of ["", "not json", "{}", fileEvent("C:\\code\\ap\\src\\views\\today.ts", WIN_CWD)]) {
    for (const f of ["h1-parser-guard.json", "h3-append-only-guard.json", "h5-copy-and-claims.json"]) {
      if (f === "h5-copy-and-claims.json" && typeof payload !== "string") continue; // H5 checks any file Kiro hands it
      const r = dry(f, payload);
      assert.equal(r.status, 0, `${f} ${JSON.stringify(payload)}`);
      assert.deepEqual(r.steps, [], `${f} ${JSON.stringify(payload)}`);
    }
  }
  const plain = dry("h3-append-only-guard.json", fileEvent("db\\migrations\\0001_extensions_and_roles.sql", WIN_CWD));
  assert.deepEqual(plain.steps, [], "a migration without append-only tables is not checked");
});

test("H4 runs every red-team set when the path names no purpose", () => {
  const r = dry("h4-prompt-red-team.json", fileEvent("C:\\code\\ap\\prompts\\README.md", WIN_CWD));
  assert.deepEqual(r.steps.map((s) => s.args), [node("scripts/redteam.ts")]);
});

test("H7 lets every other shell command through without scanning", () => {
  for (const command of ["git status", "git log --grep commit", "npm test", "Get-ChildItem C:\\code"]) {
    const r = dry("h7-secret-scan.json", { hook_event_name: "PreToolUse", tool_name: "execute_pwsh", tool_input: { command } }, 1);
    assert.equal(r.status, 0, command);
    assert.deepEqual(r.steps, [], command);
  }
  assert.equal(dry("h7-secret-scan.json", "not json", 1).status, 0);
});

test("H7 scans in the event's folder and then each -C folder, as git does", () => {
  const r = dry("h7-secret-scan.json", { cwd: "/home/asha", tool_input: { command: "git -C projects -C ActionPotential commit -m x" } });
  // Resolved as git does on this platform: on Windows a rooted "/home/asha" becomes "C:\\home\\asha".
  assert.equal(r.steps[0]?.cwd, resolve("/home/asha", "projects", "ActionPotential"));
  const noCwd = dry("h7-secret-scan.json", { tool_input: { command: "git commit" } });
  assert.equal(noCwd.steps[0]?.cwd, root, "without a cwd the scan runs in the repository root");
});

// ---------- real runs ----------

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
  const r = runH1(["C:\\code\\ap\\src\\modules\\import-cards\\index.ts"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no tests are mapped for import-cards/);
});

const scratch = realpathSync(mkdtempSync(join(tmpdir(), "kiro-hooks-")));

test("H3 passes a real append-only migration and fails one without the triggers, with the reason", () => {
  const good = runHook("h3-append-only-guard.json", fileEvent(MIGRATION.replace(/\//g, "\\"), WIN_CWD));
  assert.equal(good.status, 0, good.stderr);
  const bad = join(scratch, "0099 audit change.sql");
  writeFileSync(bad, "ALTER TABLE audit_log ADD COLUMN note text;\n");
  const r = runHook("h3-append-only-guard.json", fileEvent(bad, POSIX_CWD));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /audit_log is missing no_update_trigger/);
  assert.match(r.stderr, /H3: this migration touches an append-only table/);
});

test("H5 passes clean copy and fails a banned word, for a path with a space", () => {
  const clean = join(scratch, "clean page.md");
  writeFileSync(clean, "Import a chat and review what it found.\n");
  assert.equal(runHook("h5-copy-and-claims.json", fileEvent(clean, POSIX_CWD)).status, 0);
  const banned = join(scratch, "banned page.md");
  writeFileSync(banned, `Results are ${"guaran"}teed.\n`);
  const r = runHook("h5-copy-and-claims.json", fileEvent(banned, POSIX_CWD));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /banned page\.md:1 \[word\]/);
});

test("H7 blocks git -C <repo> commit when that repository's staged changes hold a secret, and allows a clean one", () => {
  const repo = join(scratch, "Asha Test repo");
  mkdirSync(repo);
  execFileSync("git", ["init", "-q"], { cwd: repo });
  writeFileSync(join(repo, "notes.txt"), "Plain notes.\n");
  execFileSync("git", ["add", "notes.txt"], { cwd: repo });
  const event = (command: string) => ({ hook_event_name: "PreToolUse", cwd: scratch, tool_name: "execute_bash", tool_input: { command } });
  const clean = runHook("h7-secret-scan.json", event(`git -C "${repo}" commit -m "Add notes"`));
  assert.equal(clean.status, 0, clean.stderr);
  writeFileSync(join(repo, "config.ts"), `export const key = "${"AKIA"}${"ABCDEFGHIJKLMNOP"}";\n`);
  execFileSync("git", ["add", "config.ts"], { cwd: repo });
  const blocked = runHook("h7-secret-scan.json", event(`git -C "Asha Test repo" -c user.name=Asha commit -m "Add config"`));
  assert.equal(blocked.status, 2, "exit 2 blocks the tool call");
  assert.match(blocked.stderr, /config\.ts:1 \[aws-access-key\]/);
  assert.match(blocked.stderr, /H7: the staged changes hold a secret/);
});

test("H10 prints its reminder and exits 0", () => {
  const r = runHook("h10-docs-page.json", { hook_event_name: "PostTaskExec" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), H10_MESSAGE);
});

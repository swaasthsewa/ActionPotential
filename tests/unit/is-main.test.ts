// The shared entry-point check (CR1-R9.1, CR-T01; restores AC-R17.2 to AC-R17.10, AC-R22.2). Windows-style paths, paths
// with a space, symlinks and an argv[1] without an extension all count as "started with this file"; anything else does not.
// Scratch files go under os.tmpdir() (set TMPDIR to move them).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isMain } from "../../src/platform/entry/index.ts";
import { isMain as scriptsIsMain } from "../../scripts/lib/files.ts";

const missing = (p: string): string => {
  throw new Error(`ENOENT: ${p}`);
};
const WIN_URL = "file:///C:/Users/Asha%20Test/ActionPotential/scripts/check-copy.ts";

test("scripts/lib/files.ts re-exports the same helper, so every entry point uses one check", () => {
  assert.equal(scriptsIsMain, isMain);
});

test("a Windows-style argv[1] matches its file URL, whatever the case and slash style", () => {
  const win = (argv1: string) => isMain(WIN_URL, { argv1, platform: "win32", realpath: missing });
  assert.equal(win("C:\\Users\\Asha Test\\ActionPotential\\scripts\\check-copy.ts"), true);
  assert.equal(win("c:\\users\\asha test\\actionpotential\\SCRIPTS\\check-copy.ts"), true, "Windows paths are case-insensitive");
  assert.equal(win("C:/Users/Asha Test/ActionPotential/scripts/check-copy.ts"), true, "forward slashes");
  assert.equal(win("C:\\Users\\Asha Test\\ActionPotential\\scripts\\..\\scripts\\check-copy.ts"), true, "dot segments resolve");
  assert.equal(win("C:\\Users\\Asha Test\\ActionPotential\\scripts\\check-copy"), true, "no extension means .ts");
  assert.equal(win("C:\\Users\\Asha Test\\ActionPotential\\scripts\\scan-secrets.ts"), false, "another script");
  assert.equal(win("D:\\Users\\Asha Test\\ActionPotential\\scripts\\check-copy.ts"), false, "another drive");
});

test("the old pathname comparison is what failed on Windows and on spaces", () => {
  // Kept as a record of CR-T01: these are the two comparisons the old isMain made.
  assert.notEqual(new URL(WIN_URL).pathname, "C:\\Users\\Asha Test\\ActionPotential\\scripts\\check-copy.ts");
  assert.equal(new URL(WIN_URL).pathname.includes("%20"), true);
});

test("POSIX paths stay case-sensitive and need the same file", () => {
  const url = "file:///home/asha/ActionPotential/scripts/check-copy.ts";
  const posix = (argv1: string) => isMain(url, { argv1, platform: "linux", realpath: missing });
  assert.equal(posix("/home/asha/ActionPotential/scripts/check-copy.ts"), true);
  assert.equal(posix("/home/asha/ActionPotential/scripts/check-copy"), true, "no extension means .ts");
  assert.equal(posix("/home/asha/actionpotential/scripts/check-copy.ts"), false, "case matters on POSIX");
  assert.equal(posix("/home/asha/ActionPotential/scripts/check-copy.js"), false);
});

test("no argv[1] (a REPL or node -e) and a non-file URL are never main", () => {
  assert.equal(isMain("file:///x/a.ts", { argv1: undefined }), false);
  assert.equal(isMain("file:///x/a.ts", { argv1: "" }), false);
  assert.equal(isMain("data:text/javascript,1", { argv1: "/x/a.ts" }), false);
});

// Real files on disk: a folder name with a space, a symlinked file and a symlinked folder.
const root = realpathSync(mkdtempSync(join(tmpdir(), "is-main-")));
const spaced = join(root, "Asha Test", "scripts");
mkdirSync(spaced, { recursive: true });
const file = join(spaced, "entry.ts");
const entry = pathToFileURL(join(process.cwd(), "src/platform/entry/index.ts")).href;
writeFileSync(file, `import { isMain } from ${JSON.stringify(entry)};\nconsole.log(isMain(import.meta.url) ? "main" : "imported");\n`);
writeFileSync(join(spaced, "importer.ts"), `import "./entry.ts";\n`);
const fileLink = join(root, "link to entry.ts");
const dirLink = join(root, "linked folder");
// Windows allows symlinks only with Developer Mode or an elevated shell (EPERM otherwise); "junction" needs no privilege for
// folders. Where a link cannot be made, the symlink cases are skipped with the reason instead of failing the whole file.
function link(target: string, path: string, type: "file" | "dir"): boolean {
  try {
    symlinkSync(target, path, process.platform === "win32" && type === "dir" ? "junction" : type);
    return true;
  } catch (e) {
    if ((e as { code?: string }).code === "EPERM") return false;
    throw e;
  }
}
const fileLinked = link(file, fileLink, "file");
const dirLinked = link(join(root, "Asha Test"), dirLink, "dir");
const noLinks: string | false = fileLinked && dirLinked ? false : "this account may not create symbolic links (on Windows, turn on Developer Mode)";
const url = pathToFileURL(file).href;

test("a path with a space matches, though its file URL holds %20", () => {
  assert.match(url, /Asha%20Test/);
  assert.equal(isMain(url, { argv1: file }), true);
  assert.equal(isMain(url, { argv1: join(spaced, "entry") }), true, "no extension means .ts");
  assert.equal(isMain(url, { argv1: join(spaced, "importer.ts") }), false);
});

test("a symlink to the file, or through a symlinked folder, matches the real file", { skip: noLinks }, () => {
  assert.equal(isMain(url, { argv1: fileLink }), true);
  assert.equal(isMain(url, { argv1: join(dirLink, "scripts", "entry.ts") }), true);
  assert.equal(isMain(pathToFileURL(join(dirLink, "scripts", "entry.ts")).href, { argv1: file }), true, "a symlinked module URL too");
});

const run = (argv1: string) => spawnSync(process.execPath, ["--experimental-strip-types", argv1], { encoding: "utf8" });

test("node started on the file, through a symlink or a spaced path, runs the entry; an import does not", { skip: noLinks }, () => {
  for (const p of [file, fileLink, join(dirLink, "scripts", "entry.ts")]) {
    const r = run(p);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), "main", p);
  }
  const imported = run(join(spaced, "importer.ts"));
  assert.equal(imported.status, 0, imported.stderr);
  assert.equal(imported.stdout.trim(), "imported");
});

test("a repository check script started through a spaced symlink really runs (it no longer exits 0 silently)", { skip: noLinks }, () => {
  const repoLink = join(root, "Action Potential checkout");
  link(process.cwd(), repoLink, "dir");
  const planted = join(root, "planted.txt");
  writeFileSync(planted, `const k = "${"AKIA"}${"ABCDEFGHIJKLMNOP"}";\n`);
  const r = spawnSync(process.execPath, ["--experimental-strip-types", join(repoLink, "scripts", "scan-secrets.ts"), planted], { encoding: "utf8" });
  assert.equal(r.status, 1, "the scan found the planted key and failed");
  assert.match(r.stderr, /planted\.txt:1 \[aws-access-key\]/);
});

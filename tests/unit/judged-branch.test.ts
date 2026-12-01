// Judged-branch guard (task 32.4). AC-R49.14, AC-R48.7. Runs the check on throwaway git repositories; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkJudgedBranch, judge, parseLog, trailerIds } from "../../scripts/check-judged-branch.ts";

const REAL_LOG = readFileSync("docs/permitted-fixes.md", "utf8");
const entry = (id: string, category: string): string => `\n### ${id}\n- Date: 2026-12-10\n- Category: ${category}\n- What and why: fixes the demo sign-in.\n`;

function repo(): { dir: string; git: (...a: string[]) => string; commit: (msg: string, file?: string, body?: string) => void } {
  const dir = mkdtempSync(join(tmpdir(), "judged-"));
  const git = (...a: string[]) =>
    execFileSync("git", ["-c", "user.email=ci@example.com", "-c", "user.name=CI", "-c", "commit.gpgsign=false", ...a], { cwd: dir, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  mkdirSync(join(dir, "docs"));
  const commit = (msg: string, file = "app.txt", body = msg) => {
    writeFileSync(join(dir, file), body);
    git("add", "-A");
    git("commit", "-q", "-m", msg);
  };
  writeFileSync(join(dir, "docs/permitted-fixes.md"), REAL_LOG);
  commit("judged build");
  return { dir, git, commit };
}

test("the real change log parses with no entries and its format example is not read as an entry", () => {
  assert.equal(parseLog(REAL_LOG).size, 0);
  assert.match(REAL_LOG, /### PF-001/);
  assert.deepEqual([...parseLog(`${REAL_LOG}${entry("PF-001", "broken")}`)], [["PF-001", "broken"]]);
});

test("trailers are read from the end of a commit message", () => {
  assert.deepEqual(trailerIds("fix sign-in\n\nWhy.\n\nPermitted-Fix: PF-002\n"), ["PF-002"]);
  assert.deepEqual(trailerIds("Permitted-Fix: PF-1"), []);
});

test("judge flags unknown categories, missing trailers, unknown ids and edited entries", () => {
  const head = `${REAL_LOG}${entry("PF-001", "feature")}`;
  const p = judge([{ hash: "a".repeat(40), subject: "x", message: "x\n\nPermitted-Fix: PF-009" }, { hash: "b".repeat(40), subject: "y", message: "y" }], head, head);
  assert.equal(p.length, 3, p.join("\n"));
  const edited = judge([], `${REAL_LOG}${entry("PF-001", "docs")}`, `${REAL_LOG}${entry("PF-001", "broken")}`);
  assert.ok(edited.some((x) => /removed or changed/.test(x)));
});

test("passes with a notice before the submission tag exists", () => {
  const r = repo();
  r.commit("more work");
  assert.deepEqual(checkJudgedBranch(r.dir), { status: "no-tag" });
});

test("a recorded permitted fix after the tag passes", () => {
  const r = repo();
  r.git("tag", "submission");
  writeFileSync(join(r.dir, "docs/permitted-fixes.md"), `${REAL_LOG}${entry("PF-001", "broken")}`);
  r.commit("Fix the demo sign-in\n\nPermitted-Fix: PF-001", "app.txt", "fixed");
  assert.deepEqual(checkJudgedBranch(r.dir), { status: "ok", commits: 1 });
});

test("a non-permitted change after the tag fails", () => {
  const r = repo();
  r.git("tag", "submission");
  r.commit("Add a new feature", "feature.txt", "new");
  const v = checkJudgedBranch(r.dir);
  assert.equal(v.status, "fail");
  assert.match(v.status === "fail" ? v.problems.join("\n") : "", /no "Permitted-Fix: PF-<number>" trailer/);
});

test("a rewritten history (tag not an ancestor) fails", () => {
  const r = repo();
  r.git("tag", "submission");
  r.git("checkout", "-q", "--orphan", "other");
  r.commit("unrelated");
  assert.equal(checkJudgedBranch(r.dir).status, "fail");
});

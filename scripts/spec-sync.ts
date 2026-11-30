// Spec sync report (AC-R17.10), used by hook H8.
// Lists the tasks and tests that cite changed requirement ids, and every requirement with no task.
// Usage: spec-sync.ts [--changed AC-R1.1,AC-R2.3] [--requirements f] [--tasks f] [--tests dir]
// Without --changed, the ids on added lines of `git diff HEAD` for the requirements file are used.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { isMain, walk } from "./lib/files.ts";

const ID = /AC-[RP]\d+(?:\.\d+[a-z]?)?/g;

export interface Report {
  changed: string[];
  tasks: Record<string, string[]>;
  tests: Record<string, string[]>;
  uncovered: string[];
}

/** Requirement ids defined as `**AC-Rn.m**` in requirements.md. */
export function definedIds(requirements: string): string[] {
  return [...new Set([...requirements.matchAll(/\*\*(AC-[RP]\d+(?:\.\d+[a-z]?)?)\*\*/g)].map((m) => m[1]))];
}

/**
 * Map task number -> ids in its `_Requirements:_` lines (which may wrap onto following lines)
 * and in its `**Validates: Requirements ...**` lines (property tasks).
 */
export function taskCitations(tasks: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  let task = "";
  let collecting = false;
  for (const line of tasks.split(/\r?\n/)) {
    const h = /^\s*- \[[ xX]\]\s+(\d+(?:\.\d+)*)\b/.exec(line);
    if (h) {
      task = h[1];
      collecting = false;
    }
    if (line.includes("_Requirements:") || line.includes("**Validates: Requirements")) collecting = true;
    if (collecting && task) {
      out[task] = [...new Set([...(out[task] ?? []), ...(line.match(ID) ?? [])])];
      if (line.trimEnd().endsWith("_") || line.trimEnd().endsWith("**")) collecting = false;
    }
  }
  return out;
}

export function report(opts: {
  requirements: string;
  tasks: string;
  tests: Record<string, string>;
  changed: string[];
}): Report {
  const cites = taskCitations(opts.tasks);
  const citedAll = new Set(Object.values(cites).flat());
  const tasks: Record<string, string[]> = {};
  const tests: Record<string, string[]> = {};
  for (const id of opts.changed) {
    tasks[id] = Object.entries(cites).filter(([, ids]) => ids.includes(id)).map(([t]) => t);
    tests[id] = Object.entries(opts.tests).filter(([, text]) => (text.match(ID) ?? ([] as string[])).includes(id)).map(([f]) => f);
  }
  return { changed: opts.changed, tasks, tests, uncovered: definedIds(opts.requirements).filter((id) => !citedAll.has(id)) };
}

export function format(r: Report): string {
  const lines: string[] = [];
  for (const id of r.changed) {
    lines.push(`${id}: tasks [${r.tasks[id].join(", ")}] tests [${r.tests[id].join(", ")}]`);
  }
  lines.push(`Requirements with no task (${r.uncovered.length}): ${r.uncovered.join(", ") || "none"}`);
  return lines.join("\n");
}

function arg(name: string, def: string): string {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : def;
}

if (isMain(import.meta.url)) {
  const reqFile = arg("--requirements", ".kiro/specs/action-potential/requirements.md");
  const taskFile = arg("--tasks", ".kiro/specs/action-potential/tasks.md");
  const testsDir = arg("--tests", "tests");
  const requirements = readFileSync(reqFile, "utf8");
  let changed: string[];
  const c = arg("--changed", "");
  if (c) changed = c.split(",").map((s) => s.trim()).filter(Boolean);
  else {
    try {
      const diff = execFileSync("git", ["diff", "HEAD", "-U0", "--", reqFile], { encoding: "utf8" });
      changed = [...new Set(diff.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).flatMap((l) => l.match(ID) ?? []))];
    } catch {
      changed = [];
    }
  }
  const tests: Record<string, string> = {};
  if (existsSync(testsDir)) for (const f of walk(testsDir)) tests[f] = readFileSync(f, "utf8");
  console.log(format(report({ requirements, tasks: readFileSync(taskFile, "utf8"), tests, changed })));
}

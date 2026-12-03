// Spec sync report (AC-R17.10, CR2-R4.2), used by hook H8.
// Lists the tasks and tests that cite changed requirement ids, and every requirement with no task.
// Reads the ids of all three specs: AC-R and AC-P (original), CR1-R and CR1-P (CR-01), CR2-R and CR2-P (CR-02). Task
// headings are numbered (`1.2`) or wave ids (`W1-A1`, CR-02).
// Usage: spec-sync.ts [--changed AC-R1.1,AC-R2.3] [--requirements f --tasks f] [--tests dir]
// Without --requirements and --tasks, every spec in SPECS is reported in turn.
// Without --changed, the ids on added lines of `git diff HEAD` for each requirements file are used.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { isMain, walk } from "./lib/files.ts";

const ID = /(?:AC|CR\d)-[RP]\d+(?:\.\d+[a-z]?)?/g;

/** The specs a run without --requirements and --tasks reports. */
export const SPECS: readonly { name: string; dir: string }[] = [
  { name: "original", dir: ".kiro/specs/action-potential" },
  { name: "CR-01", dir: ".kiro/specs/action-potential-cr-01" },
  { name: "CR-02", dir: ".kiro/specs/action-potential-cr-02" },
];

export interface Report {
  changed: string[];
  tasks: Record<string, string[]>;
  tests: Record<string, string[]>;
  uncovered: string[];
}

/** Requirement ids defined in bold (`**AC-Rn.m**`, `**CR1-Rn.m**`, `**CR2-Rn.m**`) in requirements.md. */
export function definedIds(requirements: string): string[] {
  return [...new Set([...requirements.matchAll(/\*\*((?:AC|CR\d)-[RP]\d+(?:\.\d+[a-z]?)?)\*\*/g)].map((m) => m[1]))];
}

/** "CR1-R53.1 to CR1-R53.4" (same requirement, whole criterion numbers) becomes the four ids it names. */
export function expandRanges(line: string): string[] {
  const out = [...(line.match(ID) ?? [])];
  for (const m of line.matchAll(/((?:AC|CR\d)-[RP]\d+)\.(\d+) to \1\.(\d+)(?!\d)/g)) {
    const from = Number(m[2]);
    const to = Number(m[3]);
    for (let n = from + 1; n < to; n++) out.push(`${m[1]}.${n}`);
  }
  return out;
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
    const h = /^\s*- \[[ xX]\]\s+(\d+(?:\.\d+)*|W\d-[A-Z]*\d+)\b/.exec(line);
    if (h) {
      task = h[1];
      collecting = false;
    }
    if (line.includes("_Requirements:") || line.includes("**Validates: Requirements")) collecting = true;
    if (collecting && task) {
      out[task] = [...new Set([...(out[task] ?? []), ...expandRanges(line)])];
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

function changedIds(reqFile: string, given: string): string[] {
  if (given) return given.split(",").map((x) => x.trim()).filter(Boolean);
  try {
    const diff = execFileSync("git", ["diff", "HEAD", "-U0", "--", reqFile], { encoding: "utf8" });
    return [...new Set(diff.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).flatMap((l) => l.match(ID) ?? []))];
  } catch {
    return [];
  }
}

if (isMain(import.meta.url)) {
  const testsDir = arg("--tests", "tests");
  const tests: Record<string, string> = {};
  if (existsSync(testsDir)) for (const f of walk(testsDir)) tests[f] = readFileSync(f, "utf8");
  const given = arg("--changed", "");
  const reqArg = arg("--requirements", "");
  const taskArg = arg("--tasks", "");
  const pairs = reqArg || taskArg
    ? [{ name: "", requirements: reqArg || `${SPECS[0].dir}/requirements.md`, tasks: taskArg || `${SPECS[0].dir}/tasks.md` }]
    : SPECS.filter((s) => existsSync(`${s.dir}/requirements.md`)).map((s) => ({ name: s.name, requirements: `${s.dir}/requirements.md`, tasks: `${s.dir}/tasks.md` }));
  for (const p of pairs) {
    if (p.name) console.log(`## ${p.name}`);
    const requirements = readFileSync(p.requirements, "utf8");
    const ids = new Set(definedIds(requirements));
    // With --changed and several specs, each spec reports only the ids it defines.
    const changed = changedIds(p.requirements, given).filter((id) => pairs.length === 1 || ids.has(id));
    console.log(format(report({ requirements, tasks: readFileSync(p.tasks, "utf8"), tests, changed })));
  }
}

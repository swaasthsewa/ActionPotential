// Judged-branch guard (task 32.4, AC-R49.14, AC-R48.7): after the `submission` tag, only permitted fixes reach the judged
// branch. Rules and categories: docs/permitted-fixes.md. Exits 1 and lists every problem; exits 0 with a notice before the tag.
// Usage: check-judged-branch.ts [--tag submission] [--head HEAD] [--repo .]
import { spawnSync } from "node:child_process";
import { isMain } from "./lib/files.ts";

export const CATEGORIES = ["hosting", "security", "broken", "docs"] as const;
export const LOG_FILE = "docs/permitted-fixes.md";
const TRAILER = /^Permitted-Fix:\s*(PF-\d{3,})\s*$/gm;

/** PF ids and their category from the "## Log" section of the change log (the format example above it is ignored). */
export function parseLog(markdown: string): Map<string, string> {
  const log = markdown.split(/^## Log\s*$/m)[1] ?? "";
  const out = new Map<string, string>();
  for (const block of log.split(/^### /m).slice(1)) {
    const id = /^(PF-\d{3,})\s*$/m.exec(block.split("\n")[0] ?? "")?.[1];
    const category = /^- Category:\s*([a-z]+)\s*$/m.exec(block)?.[1];
    if (id) out.set(id, category ?? "");
  }
  return out;
}

/** The PF ids a commit message names in Permitted-Fix trailers. */
export function trailerIds(message: string): string[] {
  return [...message.matchAll(TRAILER)].map((m) => m[1] as string);
}

export interface CommitInfo {
  hash: string;
  subject: string;
  message: string;
}

/** Problems for the commits after the tag, given the change log at the head and at the tag. Pure, for unit tests. */
export function judge(commits: readonly CommitInfo[], logAtHead: string, logAtTag: string): string[] {
  const problems: string[] = [];
  const entries = parseLog(logAtHead);
  for (const [id, category] of entries) {
    if (!(CATEGORIES as readonly string[]).includes(category)) problems.push(`${LOG_FILE}: ${id} has category "${category}"; use one of ${CATEGORIES.join(", ")}`);
  }
  // Entries are append-only: every line of an entry present at the tag must still be there.
  const entryLines = (md: string): string[] => {
    const log = md.split(/^## Log\s*$/m)[1] ?? "";
    const i = log.search(/^### /m);
    return i < 0 ? [] : log.slice(i).split("\n");
  };
  const headLines = new Set(entryLines(logAtHead));
  for (const line of entryLines(logAtTag)) {
    if (line.trim() && !headLines.has(line)) problems.push(`${LOG_FILE}: a line present at the tag was removed or changed: "${line.trim()}"`);
  }
  for (const c of commits) {
    const ids = trailerIds(c.message);
    const name = `${c.hash.slice(0, 12)} "${c.subject}"`;
    if (ids.length === 0) problems.push(`${name}: no "Permitted-Fix: PF-<number>" trailer; work after the submission tag belongs on develop`);
    for (const id of ids) if (!entries.has(id)) problems.push(`${name}: ${id} has no entry in the Log section of ${LOG_FILE}`);
  }
  return problems;
}

function git(repo: string, args: string[]): { ok: boolean; out: string } {
  const r = spawnSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, out: r.stdout ?? "" };
}

export type Verdict = { status: "no-tag" } | { status: "ok"; commits: number } | { status: "fail"; problems: string[] };

export function checkJudgedBranch(repo: string, tag = "submission", head = "HEAD"): Verdict {
  const tagged = git(repo, ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`]);
  if (!tagged.ok) return { status: "no-tag" };
  if (!git(repo, ["merge-base", "--is-ancestor", `refs/tags/${tag}`, head]).ok) {
    return { status: "fail", problems: [`the ${tag} tag is not an ancestor of ${head}: the judged history was rewritten or the wrong branch is checked`] };
  }
  const SEP = "\u001e";
  const log = git(repo, ["log", "--no-merges", `--format=%H%x1f%s%x1f%B${SEP}`, `refs/tags/${tag}..${head}`]);
  const commits = log.out
    .split(SEP)
    .map((r) => r.replace(/^\n/, ""))
    .filter((r) => r.includes("\u001f"))
    .map((r) => {
      const [hash = "", subject = "", message = ""] = r.split("\u001f");
      return { hash, subject, message };
    });
  const show = (ref: string): string => git(repo, ["show", `${ref}:${LOG_FILE}`]).out;
  const problems = judge(commits, show(head), show(`refs/tags/${tag}`));
  return problems.length ? { status: "fail", problems } : { status: "ok", commits: commits.length };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const opt = (name: string, def: string): string => {
    const i = args.indexOf(name);
    return i >= 0 ? (args[i + 1] ?? def) : def;
  };
  const tag = opt("--tag", "submission");
  const v = checkJudgedBranch(opt("--repo", "."), tag, opt("--head", "HEAD"));
  if (v.status === "no-tag") {
    console.log(`judged-branch: no ${tag} tag yet; nothing to check.`);
    process.exit(0);
  }
  if (v.status === "ok") {
    console.log(`judged-branch: ${v.commits} commit(s) after ${tag}, each a recorded permitted fix.`);
    process.exit(0);
  }
  for (const p of v.problems) console.error(`judged-branch: ${p}`);
  process.exit(1);
}

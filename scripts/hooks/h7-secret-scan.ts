// Kiro hook H7 Secret scan (AC-R17.8, CR1-R9.2): before the agent's shell tool runs `git … commit` (including
// `git -C dir commit` and `git -c k=v commit`), scan the staged changes for secrets and personal data. Exit 2 blocks the
// tool call and hands stderr to the agent; any other command passes (exit 0).
// The scan runs in the repository being committed: the event's cwd, then each `-C` folder in turn, as git applies them.
// Usage: h7-secret-scan.ts [--dry-run[=<status>]]   (the PreToolUse event JSON on stdin holds the command)
import { isAbsolute, join, resolve } from "node:path";
import { isMain } from "../lib/files.ts";
import { ROOT, findGitCommit, runHook, stringsIn, type HookContext } from "./lib.ts";

export function h7SecretScan(ctx: HookContext): number {
  const input = ctx.event.tool_input ?? ctx.event;
  const commit = stringsIn(input).map((s) => findGitCommit(s)).find((c) => c !== null);
  if (!commit) return 0;
  const start = typeof ctx.event.cwd === "string" && isAbsolute(ctx.event.cwd) ? ctx.event.cwd : ROOT;
  const r = ctx.run({
    program: "node",
    args: ["--experimental-strip-types", join(ROOT, "scripts", "scan-secrets.ts"), "--staged"],
    cwd: resolve(start, ...commit.dirs),
  });
  if (r.status === 0) return 0;
  ctx.error("H7: the staged changes hold a secret or personal data (listed above), so the commit was stopped. Remove or replace it, stage again and commit.");
  return 2;
}

if (isMain(import.meta.url)) runHook(h7SecretScan);

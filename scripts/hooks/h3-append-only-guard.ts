// Kiro hook H3 Append-only guard (AC-R17.4, CR1-R9.2): when a migration that touches audit_log, a consent_* table or
// ledger_checkpoints is saved, check that each append-only table keeps its no-update and no-delete trigger.
// Usage: h3-append-only-guard.ts [savedPath] [--dry-run[=<status>]]   (no path: the hook event JSON on stdin names the file)
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isMain } from "../lib/files.ts";
import { ROOT, hookPath, nodeScript, runHook, type HookContext } from "./lib.ts";

export const APPEND_ONLY_TABLES = /audit_log|consent_[a-z_]+|ledger_checkpoints/;

export function h3AppendOnlyGuard(ctx: HookContext): number {
  const path = hookPath(ctx);
  if (!path) return 0;
  let text: string;
  try {
    text = readFileSync(resolve(ROOT, path), "utf8");
  } catch {
    return 0;
  }
  if (!APPEND_ONLY_TABLES.test(text)) return 0;
  if (ctx.run(nodeScript("scripts/check-append-only.ts", path)).status !== 0) {
    ctx.error("H3: this migration touches an append-only table without the no-update and no-delete trigger.");
    return 1;
  }
  return 0;
}

if (isMain(import.meta.url)) runHook(h3AppendOnlyGuard);

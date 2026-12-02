// Kiro hook H2 RLS guard (AC-R17.3, CR1-R9.2): when a migration is created, add the missing workspace_id, forced row-level
// security and policy statements (check:migrations --fix), then fail with the table and what is missing if any remain.
// Usage: h2-rls-guard.ts [--dry-run[=<status>]]
import { isMain } from "../lib/files.ts";
import { nodeScript, runHook, type HookContext } from "./lib.ts";

export function h2RlsGuard(ctx: HookContext): number {
  return ctx.run(nodeScript("scripts/check-migration-rls.ts", "--fix")).status;
}

if (isMain(import.meta.url)) runHook(h2RlsGuard);

// Tenant-table RLS guard for migrations (AC-R17.3, AC-R25.1, AC-R26.1a), used by hook H2.
// Usage: check-migration-rls.ts [--fix] [files...]   (no files: every db/migrations/*.sql)
// A table is a tenant table unless it is listed in NON_TENANT or PLATFORM_TABLES, or its CREATE TABLE line carries "-- non-tenant".
import { readFileSync, writeFileSync } from "node:fs";
import { isMain, walk } from "./lib/files.ts";

export const NON_TENANT = new Set(["users", "sessions", "accounts", "verifications", "workspaces", "__drizzle_migrations"]);

/**
 * Platform tables (Addendum 16.9): they describe the service itself, not a workspace, so they have no workspace_id and no
 * row-level security. They hold no personal data, only `ap_ops` may write them, and the Web reads them only through the
 * published_* views (0029). A new platform table must be added here by name, so the default for any other table stays strict.
 */
export const PLATFORM_TABLES: ReadonlySet<string> = new Set(["plans", "plan_limits", "service_charges", "unit_costs"]);

export interface Problem {
  table: string;
  missing: "workspace_id" | "enable_rls" | "force_rls" | "policy";
}

const CREATE = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?\s*\(([^;]*?)\)\s*;/gis;

function stripComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, (m) => (m.includes("non-tenant") ? m : ""));
}

export function tenantTables(sql: string): { name: string; body: string }[] {
  const clean = stripComments(sql);
  const out: { name: string; body: string }[] = [];
  for (const m of clean.matchAll(CREATE)) {
    const end = m.index! + m[0].length;
    const eol = clean.indexOf("\n", end);
    const head = clean.slice(m.index!, eol < 0 ? clean.length : eol);
    if (NON_TENANT.has(m[1]) || PLATFORM_TABLES.has(m[1]) || /--\s*non-tenant/.test(head)) continue;
    out.push({ name: m[1], body: m[2] });
  }
  return out;
}

const q = (t: string) => `"?${t}"?`;

export function check(sql: string): Problem[] {
  const clean = stripComments(sql);
  const out: Problem[] = [];
  for (const t of tenantTables(sql)) {
    if (!/\bworkspace_id\b/i.test(t.body)) out.push({ table: t.name, missing: "workspace_id" });
    const alter = (kw: string) => new RegExp(`ALTER\\s+TABLE\\s+(?:ONLY\\s+)?(?:"?public"?\\.)?${q(t.name)}\\s+${kw}\\s+ROW\\s+LEVEL\\s+SECURITY`, "i");
    if (!alter("ENABLE").test(clean)) out.push({ table: t.name, missing: "enable_rls" });
    if (!alter("FORCE").test(clean)) out.push({ table: t.name, missing: "force_rls" });
    if (!new RegExp(`CREATE\\s+POLICY\\s+[^;]*?\\bON\\s+(?:"?public"?\\.)?${q(t.name)}\\b`, "i").test(clean)) {
      out.push({ table: t.name, missing: "policy" });
    }
  }
  return out;
}

/** Append the statements that can be generated. A missing workspace_id cannot be fixed here. */
export function fix(sql: string): string {
  let add = "";
  for (const p of check(sql)) {
    if (p.missing === "enable_rls") add += `ALTER TABLE ${p.table} ENABLE ROW LEVEL SECURITY;\n`;
    if (p.missing === "force_rls") add += `ALTER TABLE ${p.table} FORCE ROW LEVEL SECURITY;\n`;
    if (p.missing === "policy") {
      add +=
        `CREATE POLICY ${p.table}_workspace_isolation ON ${p.table}\n` +
        `  USING (workspace_id = current_setting('app.workspace_id')::uuid)\n` +
        `  WITH CHECK (workspace_id = current_setting('app.workspace_id')::uuid);\n`;
    }
  }
  return add ? sql.replace(/\s*$/, "\n\n") + add : sql;
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const doFix = args.includes("--fix");
  const given = args.filter((a) => a !== "--fix");
  const files = given.length ? given : walk("db/migrations", (p) => p.endsWith(".sql"));
  let bad = 0;
  for (const f of files) {
    let sql = readFileSync(f, "utf8");
    if (doFix) {
      const fixed = fix(sql);
      if (fixed !== sql) writeFileSync(f, fixed);
      sql = fixed;
    }
    for (const p of check(sql)) {
      bad++;
      console.error(`${f}: table ${p.table} is missing ${p.missing}`);
    }
  }
  process.exit(bad ? 1 : 0);
}

// Tenant-table RLS guard for migrations (AC-R17.3, AC-R25.1, AC-R26.1a), used by hook H2.
// Usage: check-migration-rls.ts [--fix] [files...]   (no files: every db/migrations/*.sql)
// A table is a tenant table unless it is listed in NON_TENANT or PLATFORM_TABLES, or its CREATE TABLE line carries "-- non-tenant".
// It also fails on any GRANT to the operator role ap_ops beyond platform tables, the schema and ops_ functions (CR1-R53.6).
import { readFileSync, writeFileSync } from "node:fs";
import { isMain, walk } from "./lib/files.ts";

export const NON_TENANT = new Set(["users", "sessions", "accounts", "verifications", "workspaces", "__drizzle_migrations"]);

/**
 * Platform tables (Addendum 16.9): they describe the service itself, not a workspace, so they have no workspace_id and no
 * row-level security. They hold no personal data of workspace people (operators holds the operators' own emails). Only
 * `ap_ops` may write the plan tables, which the Web reads only through the published_* views (0029); the Worker, Scheduler and
 * /api/health also upsert process_heartbeats (0034). A new platform table must be added here by name, so the default for any
 * other table stays strict.
 */
export const PLATFORM_TABLES: ReadonlySet<string> = new Set([
  "plans",
  "plan_limits",
  "service_charges",
  "unit_costs",
  // The operator console (0034, CR1-R53, CR1-R54.1).
  "operators",
  "ops_sessions",
  "ops_audit",
  "process_heartbeats",
  // Password reset (0043, CR-02 W2-A6): reset links and the Simulator's account mail outbox. Accounts are cross-workspace.
  "password_reset_tokens",
  "account_mail_outbox",
]);

/** The operator role (CR1-R53.6): it may hold grants on platform tables, the schema and the ops_ definer functions only. */
export const OPS_ROLE = "ap_ops";
/** Functions ap_ops may be granted besides the ops_ definer functions. */
const OPS_EXTRA_FUNCTIONS: ReadonlySet<string> = new Set(["uuid_v7"]);

export interface Problem {
  /** The table, or for an ops_grant problem what was granted (a table, function, role or "ALL ... IN SCHEMA"). */
  table: string;
  /** ops_grant: a GRANT to ap_ops on something other than a platform table, the schema or an ops_ function (CR1-R53.6). */
  missing: "workspace_id" | "enable_rls" | "force_rls" | "policy" | "ops_grant";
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
  for (const what of opsGrants(sql)) out.push({ table: what, missing: "ops_grant" });
  return out;
}

/** Splits on commas that are not inside parentheses (function signatures, column lists). */
function splitTop(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of list) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const bare = (name: string): string => name.trim().replace(/^(?:"?public"?\.)/i, "").replace(/"/g, "").replace(/\s*\([\s\S]*$/, "").toLowerCase();

/**
 * CR1-R53.6: every GRANT to ap_ops in the SQL that reaches past the operator's own objects. Allowed: the schema, the
 * PLATFORM_TABLES, the ops_ functions and uuid_v7. Refused: any other table or view (a workspace table), sequences, every
 * `ALL ... IN SCHEMA` form, default privileges and role membership (GRANT ap_app TO ap_ops would carry ap_app's grants).
 * Returns what was granted, for the message.
 */
export function opsGrants(sql: string): string[] {
  // Comments and dollar-quoted bodies go first: a function body may hold a GRANT in dynamic SQL and semicolons.
  const clean = sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, "").replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g, "''");
  const out: string[] = [];
  for (const raw of clean.split(";")) {
    const stmt = raw.trim().replace(/\s+/g, " ");
    const defaults = /^ALTER DEFAULT PRIVILEGES\b/i.test(stmt);
    const g = /\bGRANT (.+?) TO (.+?)(?: WITH (?:GRANT|ADMIN|INHERIT|SET) (?:OPTION|TRUE|FALSE))?(?: GRANTED BY \S+)?$/i.exec(stmt);
    if (!g || (!defaults && !/^GRANT\b/i.test(stmt))) continue;
    const roles = g[2].split(",").map((r) => r.trim().replace(/"/g, "").toLowerCase());
    if (!roles.includes(OPS_ROLE)) continue;
    if (defaults) {
      out.push("default privileges");
      continue;
    }
    const on = /^(.+?) ON (.+)$/i.exec(g[1]);
    if (!on) {
      out.push(`role ${g[1].trim()}`);
      continue;
    }
    const target = on[2].trim();
    if (/^SCHEMA\b/i.test(target)) continue;
    if (/^ALL\b/i.test(target) || /^SEQUENCE\b/i.test(target)) {
      out.push(target);
      continue;
    }
    if (/^(?:DATABASE|DOMAIN|FOREIGN|LANGUAGE|LARGE OBJECT|PARAMETER|TABLESPACE|TYPE)\b/i.test(target)) continue;
    const fn = /^(?:FUNCTION|ROUTINE|PROCEDURE) (.+)$/i.exec(target);
    if (fn) {
      for (const f of splitTop(fn[1]).map(bare)) if (!/^ops_[a-z0-9_]+$/.test(f) && !OPS_EXTRA_FUNCTIONS.has(f)) out.push(`function ${f}`);
      continue;
    }
    for (const t of splitTop(target.replace(/^TABLE /i, "")).map(bare)) if (!PLATFORM_TABLES.has(t)) out.push(t);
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
      if (p.missing === "ops_grant") {
        console.error(`${f}: ${OPS_ROLE} is granted ${p.table}; it may hold grants on platform tables, the schema and ops_ functions only`);
      } else console.error(`${f}: table ${p.table} is missing ${p.missing}`);
    }
  }
  process.exit(bad ? 1 : 0);
}

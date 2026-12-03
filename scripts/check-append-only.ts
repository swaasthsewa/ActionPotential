// Append-only guard for migrations (AC-R17.4, AC-R26.1a), used by hook H3.
// A migration that touches audit_log, a consent_* table, ledger_checkpoints, opportunity_stage_history (CR1-R31.1) or ops_audit
// (CR1-R53.5, CR1-P12) must also create a trigger that rejects UPDATE and a trigger that rejects DELETE on that table (one
// trigger may cover both).
// Usage: check-append-only.ts [files...]   (no files: every db/migrations/*.sql)
import { readFileSync } from "node:fs";
import { isMain, walk } from "./lib/files.ts";

export interface Problem {
  table: string;
  missing: "no_update_trigger" | "no_delete_trigger";
}

const TABLE = /\b(audit_log|consent_[a-z_]+|ledger_checkpoints|opportunity_stage_history|ops_audit|go_live_events)\b/gi;

function strip(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, "");
}

export function check(sql: string): Problem[] {
  const clean = strip(sql);
  const tables = new Set([...clean.matchAll(TABLE)].map((m) => m[1].toLowerCase()));
  const triggers = clean.split(";").filter((s) => /CREATE\s+(OR\s+REPLACE\s+)?TRIGGER/i.test(s));
  const out: Problem[] = [];
  for (const t of [...tables].sort()) {
    const mine = triggers.filter((s) =>
      new RegExp(`\\bON\\s+(?:"?public"?\\.)?"?${t}"?\\b`, "i").test(s) && /\b(BEFORE|INSTEAD\s+OF)\b/i.test(s),
    );
    if (!mine.some((s) => /\bUPDATE\b/i.test(s))) out.push({ table: t, missing: "no_update_trigger" });
    if (!mine.some((s) => /\bDELETE\b/i.test(s))) out.push({ table: t, missing: "no_delete_trigger" });
  }
  return out;
}

if (isMain(import.meta.url)) {
  const given = process.argv.slice(2).filter((a) => a !== "--");
  const files = given.length ? given : walk("db/migrations", (p) => p.endsWith(".sql"));
  let bad = 0;
  for (const f of files) {
    for (const p of check(readFileSync(f, "utf8"))) {
      bad++;
      console.error(`${f}: ${p.table} is missing ${p.missing}`);
    }
  }
  process.exit(bad ? 1 : 0);
}

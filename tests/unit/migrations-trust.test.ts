// Migrations 0025 and 0026 read as text (original tasks 33.1 and 35.1; CR1-R40.1, CR1-R42.1, CR1-R42.4, AC-R26.1b, AC-R26.3,
// AC-R25.1, AC-R13.2b). The Postgres behaviour is in tests/unit/erasure-pg.test.ts and tests/unit/checkpoints-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { check as rls } from "../../scripts/check-migration-rls.ts";
import { check as appendOnly } from "../../scripts/check-append-only.ts";

const dir = "db/migrations";
const strip = (s: string): string => s.replace(/--[^\n]*/g, "");
const raw25 = readFileSync(`${dir}/0025_erase_person.sql`, "utf8");
const raw26 = readFileSync(`${dir}/0026_erasure_requests.sql`, "utf8");
const sql25 = strip(raw25);
const sql26 = strip(raw26);
const listOf = (sql: string): string[] => [...(/v_tables text\[\] := ARRAY\[([\s\S]*?)\];/.exec(sql)?.[1] ?? "").matchAll(/'(\w+)'/g)].map((m) => m[1]);
const sql22 = strip(readFileSync(`${dir}/0022_stages_won_lost.sql`, "utf8"));
const fn25 = /CREATE FUNCTION erase_person[\s\S]*?\n\$\$;/.exec(sql25)?.[0] ?? "";
const trigger25 = /CREATE OR REPLACE FUNCTION reject_mutation[\s\S]*?\n\$\$;/.exec(sql25)?.[0] ?? "";

test("0025 and 0026 pass the RLS and append-only guards", () => {
  for (const s of [raw25, raw26]) {
    assert.deepEqual(rls(s), []);
    assert.deepEqual(appendOnly(s), []);
  }
});

test("0025 makes one checkpoint per seq and keeps checkpoints closed to every role", () => {
  assert.match(sql25, /CREATE UNIQUE INDEX ledger_checkpoints_seq_idx ON ledger_checkpoints \(workspace_id, seq\)/);
  assert.match(sql25, /CREATE OR REPLACE TRIGGER ledger_checkpoints_no_update_delete BEFORE UPDATE OR DELETE ON ledger_checkpoints/);
  assert.doesNotMatch(trigger25, /ledger_checkpoints|consent_events|audit_log/, "no branch opens them");
});

test("0025 erase_person is a definer owned by ap_eraser (no BYPASSRLS), callable by ap_app only, and checks the caller's workspace", () => {
  assert.match(sql25, /CREATE ROLE ap_eraser NOLOGIN NOBYPASSRLS/);
  assert.match(fn25, /RETURNS jsonb\s+LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public/);
  assert.match(fn25, /current_setting\('app\.workspace_id', true\), ''\) IS DISTINCT FROM p_workspace::text THEN\s+RAISE EXCEPTION [^;]*insufficient_privilege/);
  assert.match(fn25, /set_config\('ap\.erase_workspace', p_workspace::text, true\)/);
  assert.match(fn25, /set_config\('ap\.erase_workspace', '', true\)/);
  assert.match(fn25, /INSERT INTO public\.audit_log/);
  assert.match(fn25, /UPDATE public\.consent_receipts r SET guardian = NULL, field_salts = NULL/);
  assert.doesNotMatch(fn25, /DELETE FROM public\.(consent_receipts|consent_events|ledger_checkpoints|audit_log)\b/);
  assert.match(sql25, /ALTER FUNCTION erase_person\(uuid, uuid, text\) OWNER TO ap_eraser/);
  assert.match(sql25, /REVOKE ALL ON FUNCTION erase_person\(uuid, uuid, text\) FROM PUBLIC/);
  assert.match(sql25, /GRANT EXECUTE ON FUNCTION erase_person\(uuid, uuid, text\) TO ap_app;/);
  assert.doesNotMatch(sql25, /GRANT EXECUTE ON FUNCTION erase_person[^;]*(ap_web_login|ap_definer|PUBLIC)/);
  assert.ok(sql25.indexOf("GRANT CREATE ON SCHEMA public TO ap_eraser") < sql25.indexOf("ALTER FUNCTION erase_person"));
  assert.ok(sql25.indexOf("REVOKE CREATE ON SCHEMA public FROM ap_eraser") > sql25.indexOf("ALTER FUNCTION erase_person"));
});

test("0025 gives ap_eraser only what erase_person needs: two receipt columns, no ledger deletes", () => {
  const grants = [...sql25.matchAll(/GRANT ([^;]*?) ON\s+([^;]*?)\s+TO ap_eraser/g)].map((m) => `${m[1]} ON ${m[2].replace(/\s+/g, " ")}`);
  assert.ok(grants.includes("SELECT, UPDATE (guardian, field_salts) ON consent_receipts"));
  assert.doesNotMatch(sql25, /GRANT[^;]*\b(DELETE|TRUNCATE|ALL)\b[^;]*\bON\s+(consent_receipts|consent_events|ledger_checkpoints|audit_log)\b[^;]*TO ap_eraser/);
  assert.doesNotMatch(sql25, /GRANT[^;]*ON\s+consent_events[^;]*TO ap_eraser/);
  assert.match(sql25, /GRANT INSERT ON audit_log TO ap_eraser;/);
});

test("0025 trigger keeps the demo purger branch and opens only the erasure updates, only for ap_eraser with the flag", () => {
  assert.match(trigger25, /current_user = 'ap_demo_purger'[\s\S]*?ap\.demo_purge_workspace/);
  assert.match(trigger25, /current_user = 'ap_eraser'[\s\S]*?ap\.erase_workspace/);
  assert.match(trigger25, /TG_TABLE_NAME = 'consent_receipts' AND TG_OP = 'UPDATE'[\s\S]*?NEW\.guardian IS NULL AND NEW\.field_salts IS NULL[\s\S]*?to_jsonb\(NEW\) - 'guardian' - 'field_salts'\) = \(to_jsonb\(OLD\) - 'guardian' - 'field_salts'\)/);
  assert.match(trigger25, /TG_TABLE_NAME = 'opportunity_stage_history' AND TG_OP = 'DELETE'/);
  assert.match(trigger25, /IF TG_LEVEL = 'ROW' THEN/, "TRUNCATE stays rejected");
  assert.doesNotMatch(sql25, /DROP TRIGGER/i);
});

test("0026 erasure_requests: forced RLS, one open request per person, due 30 days after, app cannot delete or rewrite dates", () => {
  assert.match(sql26, /ALTER TABLE erasure_requests FORCE ROW LEVEL SECURITY/);
  assert.match(sql26, /CHECK \(due_at = requested_at \+ interval '30 days'\)/);
  assert.match(sql26, /CREATE UNIQUE INDEX erasure_requests_one_open_idx ON erasure_requests \(workspace_id, person_id\) WHERE completed_at IS NULL/);
  assert.match(sql26, /GRANT SELECT, INSERT ON erasure_requests TO ap_app;/);
  assert.match(sql26, /GRANT UPDATE \(completed_at, completed_by\) ON erasure_requests TO ap_app;/);
  assert.doesNotMatch(sql26, /GRANT[^;]*\bDELETE\b[^;]*ON erasure_requests TO ap_app/);
});

test("0026 purge list is the 0022 list plus erasure_requests, before what it references, and covers every tenant table", () => {
  const list = listOf(sql26);
  assert.deepEqual([...list].sort(), [...listOf(sql22), "erasure_requests"].sort());
  for (const ref of ["consent_receipts", "people", "members"]) assert.ok(list.indexOf("erasure_requests") < list.indexOf(ref), `before ${ref}`);
  assert.equal(new Set(list).size, list.length);
  assert.match(sql26, /GRANT SELECT, DELETE ON erasure_requests TO ap_demo_purger;/);
  assert.doesNotMatch(sql26, /GRANT[^;]*\b(INSERT|UPDATE|TRUNCATE|ALL)\b[^;]*TO ap_demo_purger/);
  // Every table created with a workspace_id column in any migration is purged by the latest purge function.
  const latest = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().filter((f) => /v_tables text\[\]/.test(readFileSync(`${dir}/${f}`, "utf8"))).pop() ?? "";
  const purged = new Set(listOf(strip(readFileSync(`${dir}/${latest}`, "utf8"))));
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql"))) {
    for (const m of strip(readFileSync(`${dir}/${f}`, "utf8")).matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\);/g)) {
      if (/\bworkspace_id uuid NOT NULL/.test(m[2])) assert.ok(purged.has(m[1]), `${m[1]} (${f}) is purged by ${latest}`);
    }
  }
});

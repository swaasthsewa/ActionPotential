// Migrations 0022 and 0023 read as text (tasks 19.1 and 20.1). CR1-R31.1, CR1-R32.1, AC-R13.2b, AC-R25.1, AC-R26.1a.
// The Postgres behaviour (CHECKs, RLS, append-only, purge) is in tests/unit/stages-outcomes-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { check as rls } from "../../scripts/check-migration-rls.ts";
import { check as appendOnly } from "../../scripts/check-append-only.ts";
import { DEAL_STAGES } from "../../src/modules/pipeline/board.ts";
import { OUTCOMES, MAX_NOTE_CHARS, MAX_LOST_REASON_CHARS } from "../../src/modules/outcomes/index.ts";

const dir = "db/migrations";
const strip = (s: string): string => s.replace(/--[^\n]*/g, "");
const raw22 = readFileSync(`${dir}/0022_stages_won_lost.sql`, "utf8");
const sql22 = strip(raw22);
const sql23 = strip(readFileSync(`${dir}/0023_draft_outcomes.sql`, "utf8"));
const sql17 = strip(readFileSync(`${dir}/0017_captures_demo_users.sql`, "utf8"));
const listOf = (sql: string): string[] => [...(/v_tables text\[\] := ARRAY\[([\s\S]*?)\];/.exec(sql)?.[1] ?? "").matchAll(/'(\w+)'/g)].map((x) => x[1] ?? "");

test("0022 passes the RLS and append-only guards, and the guard covers the history table", () => {
  assert.deepEqual(rls(raw22), []);
  assert.deepEqual(appendOnly(raw22), []);
  assert.ok(appendOnly("CREATE TABLE opportunity_stage_history (id int);").length === 2, "the H3 guard knows the new table");
});

test("0022 limits opportunities.stage to the six stored stages the code knows", () => {
  const m = /opportunities_stage_check\s+CHECK \(stage IN \(([^)]*)\)\)/.exec(sql22);
  assert.ok(m);
  assert.deepEqual([...(m[1] ?? "").matchAll(/'(\w+)'/g)].map((x) => x[1]), [...DEAL_STAGES]);
  assert.match(sql22, /ADD COLUMN closed_value_minor bigint/);
  assert.match(sql22, new RegExp(`ADD COLUMN lost_reason text CHECK \\(lost_reason IS NULL OR char_length\\(lost_reason\\) <= ${MAX_LOST_REASON_CHARS}\\)`));
  assert.match(sql22, /ADD COLUMN closed_at timestamptz/);
  assert.match(sql22, /\(stage IN \('won', 'lost'\)\) = \(closed_at IS NOT NULL\)/);
});

test("0022 history table: forced RLS, append-only triggers, and only SELECT and INSERT for the app", () => {
  const create = /CREATE TABLE opportunity_stage_history \(([\s\S]*?)\n\);/.exec(sql22)?.[1] ?? "";
  for (const col of ["workspace_id uuid NOT NULL", "opportunity_id uuid NOT NULL REFERENCES opportunities", "from_stage text NOT NULL", "to_stage text NOT NULL", "by_actor text NOT NULL", "at timestamptz NOT NULL"]) {
    assert.ok(create.includes(col), col);
  }
  assert.match(sql22, /ALTER TABLE opportunity_stage_history FORCE ROW LEVEL SECURITY/);
  assert.match(sql22, /BEFORE UPDATE OR DELETE ON opportunity_stage_history\s+FOR EACH ROW EXECUTE FUNCTION reject_mutation\(\)/);
  assert.match(sql22, /BEFORE TRUNCATE ON opportunity_stage_history\s+FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation\(\)/);
  assert.match(sql22, /GRANT SELECT, INSERT ON opportunity_stage_history TO ap_app;/);
  assert.doesNotMatch(sql22, /GRANT[^;]*\b(UPDATE|DELETE|TRUNCATE|ALL)\b[^;]*ON opportunity_stage_history TO ap_app/);
});

test("0022 purge list is the 0017 list plus the history table, deleted before opportunities", () => {
  const list = listOf(sql22);
  assert.deepEqual([...list].sort(), [...listOf(sql17), "opportunity_stage_history"].sort());
  assert.ok(list.indexOf("opportunity_stage_history") < list.indexOf("opportunities"));
  assert.equal(new Set(list).size, list.length);
  assert.match(sql22, /CREATE OR REPLACE FUNCTION purge_demo_workspace\(p_workspace_id uuid\) RETURNS jsonb\s+LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public/);
  assert.match(sql22, /set_config\('ap\.demo_purge_workspace', p_workspace_id::text, true\)/, "append-only rows go through the flagged purge, as audit_log's do");
  assert.match(sql22, /GRANT SELECT, DELETE ON opportunity_stage_history TO ap_demo_purger;/);
  assert.doesNotMatch(sql22, /GRANT[^;]*\b(INSERT|UPDATE|TRUNCATE|ALL)\b[^;]*TO ap_demo_purger/);
  assert.ok(sql22.indexOf("GRANT CREATE ON SCHEMA public TO ap_demo_purger") < sql22.indexOf("CREATE OR REPLACE FUNCTION purge_demo_workspace"));
  assert.ok(sql22.indexOf("REVOKE CREATE ON SCHEMA public FROM ap_demo_purger") > sql22.indexOf("CREATE OR REPLACE FUNCTION purge_demo_workspace"));
  // The users, sessions and workspace deletes of 0017 are kept, in order.
  assert.ok(sql22.indexOf("DELETE FROM public.sessions") < sql22.indexOf("DELETE FROM public.users"));
  assert.ok(sql22.indexOf("DELETE FROM public.users") < sql22.indexOf("DELETE FROM public.workspaces WHERE id"));
});

test("0023 adds the outcome columns with the five Outcomes and the note limit", () => {
  const m = /ADD COLUMN outcome text CHECK \(outcome IS NULL OR outcome IN \(([^)]*)\)\)/.exec(sql23);
  assert.ok(m);
  assert.deepEqual([...(m[1] ?? "").matchAll(/'(\w+)'/g)].map((x) => x[1]), [...OUTCOMES]);
  assert.match(sql23, /ADD COLUMN outcome_at timestamptz/);
  assert.match(sql23, new RegExp(`ADD COLUMN outcome_note text CHECK \\(outcome_note IS NULL OR char_length\\(outcome_note\\) <= ${MAX_NOTE_CHARS}\\)`));
  assert.match(sql23, /outcome IS NULL OR status = 'handed_over'/);
  assert.doesNotMatch(sql23, /CREATE TABLE/);
});
